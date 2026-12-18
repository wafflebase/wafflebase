import { isLocale, type Locale } from '@wafflebase/core/i18n';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Document, Prisma } from '@prisma/client';
import type {
  FormDefinition,
  FormQuestion,
  FormResponsesPage,
  FormSettings,
  FormStatus,
} from '@wafflebase/core/forms';
import { formQuestions } from '@wafflebase/core/forms';
import {
  initialSpreadsheetDocument,
  type SpreadsheetDocument,
} from '@wafflebase/sheets';
import { PrismaService } from '../database/prisma.service';
import { frontendOrigin } from '../chat/chat-document-refs';
import { DocumentService } from '../document/document.service';
import { YorkieService } from '../yorkie/yorkie.service';
import { yorkieDocKeyPrefix } from '../yorkie/yorkie-doc-key';
import { unwrapJson } from '../yorkie/yorkie-json';
import {
  isValidTimeZone,
  MAX_TEXT_LENGTH,
  parseFormDefinition,
  type ParseOptions,
} from './form-definition';
import { publicApiUrl } from '../oauth/oauth-config';
import {
  createResponseTab,
  responseSheetTitle,
  FORM_SHEET_BUDGET_BYTES,
  formTabMeta,
  readResponses,
  syncHeaderTitles,
  yorkieDocBytes,
} from './form-sheet';

/** `GET .../responses` page size bounds. */
export const DEFAULT_RESPONSES_LIMIT = 50;
export const MAX_RESPONSES_LIMIT = 1000;

/**
 * The author side of forms (docs/design/forms/forms.md): status, publish
 * (snapshot the Yorkie definition into `FormPublication`), link a response
 * tab, and read responses back from that tab.
 *
 * Authorization is the v1 controller stack's — workspace membership
 * (`WorkspaceScopeGuard`) plus the API key's write scope on mutations — the
 * same bar any member's edit of a document clears. What this service adds is
 * the document check: the id must name a live `form` in the workspace.
 */
@Injectable()
export class FormService {
  private readonly logger = new Logger(FormService.name);
  /** `FRONTEND_URL`'s origin, for `respondUrl`; undefined when unset. */
  private readonly frontendOrigin: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
    config: ConfigService,
  ) {
    this.frontendOrigin = frontendOrigin(config.get<string>('FRONTEND_URL'));
  }

  /** A live `form` document of the workspace: 404 when absent, 400 when not a form. */
  async assertForm(documentId: string, workspaceId: string): Promise<Document> {
    const doc = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (doc.type !== 'form') {
      throw new BadRequestException(
        `Forms are only available on form documents; "${documentId}" is a "${doc.type}" document.`,
      );
    }
    return doc;
  }

  async status(formId: string): Promise<FormStatus> {
    const [publication, link, pending] = await Promise.all([
      this.prisma.formPublication.findUnique({ where: { formId } }),
      this.prisma.formLink.findUnique({
        where: { formId },
        include: { sheet: { select: { title: true } } },
      }),
      this.prisma.formSubmission.count({
        where: { formId, appliedAt: null },
      }),
    ]);
    return {
      documentId: formId,
      publication: publication
        ? {
            publicId: publication.publicId,
            version: publication.version,
            publishedAt: publication.publishedAt.toISOString(),
            accepting: publication.accepting,
            audience: publication.audience === 'link' ? 'link' : 'members',
          }
        : null,
      link: link
        ? {
            sheetId: link.sheetId,
            tabId: link.tabId,
            sheetTitle: link.sheet.title,
          }
        : null,
      respondUrl:
        publication && this.frontendOrigin
          ? `${this.frontendOrigin}/r/${publication.publicId}`
          : null,
      // `lastSeq` counts every accepted submission, including applied ones
      // the inbox has since purged, so it — not a row count — is the total.
      counts: {
        pending,
        applied: Math.max(0, (publication?.lastSeq ?? 0) - pending),
      },
      // Recorded at link time and after each materializer apply, so a status
      // read never attaches the sheet.
      capacity:
        link?.sheetBytes != null
          ? { used: link.sheetBytes, budget: FORM_SHEET_BUDGET_BYTES }
          : null,
    };
  }

  /** The definition as collaborators see it now, rebuilt and checked. */
  private async readDraft(
    formId: string,
    options?: ParseOptions,
  ): Promise<FormDefinition> {
    const raw = await this.yorkieService.withDocument(
      formId,
      (doc) => unwrapJson<unknown>(doc.getRoot()),
      { syncMode: 'readonly', docKeyPrefix: yorkieDocKeyPrefix('form') },
    );
    return parseFormDefinition(raw, options);
  }

  /** Where this workspace's header images may come from. */
  private imageSource(workspaceId: string): ParseOptions {
    return { workspaceId, apiBase: publicApiUrl() };
  }

  /** `GET .../definition`: the draft, through the publish-time sanitizer. */
  async getDefinition(
    workspaceId: string,
    documentId: string,
  ): Promise<FormDefinition> {
    await this.assertForm(documentId, workspaceId);
    return this.readDraft(documentId, {
      ...this.imageSource(workspaceId),
      dropBadHeaderImage: true,
    });
  }

  /**
   * `PUT .../definition`: replace the draft with `raw`, sanitized (400 naming
   * the bad path). One `doc.update` rewrites every top-level key and drops
   * any other, so collaborators see a single change. Questions are not
   * required here — only publish requires one.
   */
  async putDefinition(
    workspaceId: string,
    documentId: string,
    raw: unknown,
  ): Promise<FormDefinition> {
    const definition = parseFormDefinition(raw, this.imageSource(workspaceId));
    await this.assertForm(documentId, workspaceId);
    await this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          const target = root as Record<string, unknown>;
          for (const key of Object.keys(target)) {
            if (!(key in definition)) delete target[key];
          }
          Object.assign(target, definition);
        });
      },
      { docKeyPrefix: yorkieDocKeyPrefix('form') },
    );
    return definition;
  }

  /**
   * Snapshot the Yorkie definition. The first publish mints `publicId`;
   * later ones bump `version` and keep it, so a shared link survives.
   */
  async publish(workspaceId: string, documentId: string): Promise<FormStatus> {
    await this.assertForm(documentId, workspaceId);
    const definition = await this.readDraft(documentId, {
      ...this.imageSource(workspaceId),
      requireQuestion: true,
    });
    const snapshot = definition as unknown as Prisma.InputJsonValue;
    const fields = {
      definition: snapshot,
      audience: definition.settings.audience,
      accepting: definition.settings.accepting,
      publishedAt: new Date(),
    };
    await this.prisma.formPublication.upsert({
      where: { formId: documentId },
      create: { formId: documentId, version: 1, ...fields },
      update: { version: { increment: 1 }, ...fields },
    });
    await this.syncLinkedHeaders(documentId, definition);
    return this.status(documentId);
  }

  /**
   * `PUT .../live-settings`: change the settings that act on the live form
   * now, without a publish — `accepting` (and its `closedMessage`), `notify`
   * and `timeZone`. They are rewritten inside the published snapshot, and
   * `accepting` also in its column, which the respondent page and submit
   * read. The version stays and the questions are not re-read: flipping a
   * switch must not also publish a half-edited draft. 409 `not-published`
   * before the first publish, when there is no live form (the draft's
   * settings cover that case).
   *
   * `timeZone: null` clears the zone (UTC). A linked tab's Timestamp header
   * follows on the materializer's next apply, which syncs headers against
   * the stored definition.
   *
   * The `FOR UPDATE` read takes the publication's row lock before the
   * snapshot is rewritten, so a concurrent publish either lands first (and
   * its definition gets the change) or waits; the submit transaction's
   * re-check of `accepting` under the same lock means no response lands
   * after a close commits.
   */
  async setLiveSettings(
    workspaceId: string,
    documentId: string,
    body: unknown,
  ): Promise<FormStatus> {
    const patch = parseLiveSettings(body);
    await this.assertForm(documentId, workspaceId);
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ definition: unknown }>>`
        SELECT "definition" FROM "FormPublication"
        WHERE "formId" = ${documentId} FOR UPDATE`;
      if (!row) {
        throw new ConflictException({
          code: 'not-published',
          message: 'Publish the form before changing its live settings',
        });
      }
      const definition = row.definition as FormDefinition;
      const settings: FormSettings = { ...definition.settings };
      if (patch.accepting !== undefined) settings.accepting = patch.accepting;
      if (patch.closedMessage !== undefined) {
        settings.closedMessage = patch.closedMessage;
      }
      if (patch.notify !== undefined) settings.notify = patch.notify;
      if (patch.timeZone === null) delete settings.timeZone;
      else if (patch.timeZone !== undefined) settings.timeZone = patch.timeZone;
      await tx.formPublication.update({
        where: { formId: documentId },
        data: {
          // Keep the column and the snapshot's own copy in step, so nothing
          // reading `definition.settings.accepting` disagrees with it.
          ...(patch.accepting !== undefined && { accepting: patch.accepting }),
          definition: {
            ...definition,
            settings,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    });
    return this.status(documentId);
  }

  /**
   * `PUT .../accepting`: the older route for opening or closing the live
   * form, kept as an alias of {@link setLiveSettings}.
   */
  setAccepting(
    workspaceId: string,
    documentId: string,
    body: unknown,
  ): Promise<FormStatus> {
    return this.setLiveSettings(workspaceId, documentId, body);
  }

  /**
   * After a publish, rename the linked tab's bound header cells to the new
   * question titles — one attach. Columns for new questions are left to the
   * materializer, which adds them under its per-sheet lock. Best effort: the
   * publication is already committed, and the next apply syncs again.
   */
  private async syncLinkedHeaders(
    formId: string,
    definition: FormDefinition,
  ): Promise<void> {
    const link = await this.prisma.formLink.findUnique({ where: { formId } });
    if (!link) return;
    try {
      await this.yorkieService.withDocument(link.sheetId, (doc) => {
        // `syncHeaderTitles` writes only cells whose text differs, so an
        // unchanged form makes an empty update.
        doc.update((root) => {
          const live = formTabMeta(
            root as unknown as SpreadsheetDocument,
            link.tabId,
            formId,
          );
          if (live) syncHeaderTitles(live.meta, live.ws, definition);
        });
      });
    } catch (err) {
      this.logger.warn(
        `header sync after publishing form ${formId} failed: ${String(err)}`,
      );
    }
  }

  /**
   * The language of the server-written labels in a new response tab: the
   * linking member's chosen locale, or, when they never chose one, Korean
   * for a form whose title is in Hangul and English otherwise.
   */
  private async sheetLocale(
    userId: number,
    formTitle: string,
  ): Promise<Locale> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { locale: true },
    });
    if (isLocale(user?.locale)) return user.locale;
    return /[\uAC00-\uD7A3]/.test(formTitle) ? 'ko' : 'en';
  }

  /**
   * Link the form to a new "Form responses" tab: in `sheetId` when given
   * (a live sheet of the same workspace), else in a new sheet titled
   * "<form title> (Responses)" in the form's folder. Re-linking moves the
   * link; the old tab keeps its rows and stops receiving new ones.
   */
  async link(
    workspaceId: string,
    documentId: string,
    userId: number,
    sheetId: unknown,
  ): Promise<FormStatus> {
    if (sheetId !== undefined && sheetId !== null) {
      if (typeof sheetId !== 'string' || sheetId === '') {
        throw new BadRequestException("'sheetId' must be a non-empty string");
      }
    }
    const form = await this.assertForm(documentId, workspaceId);
    const { questions, timeZone } = await this.linkSource(documentId);
    const locale = await this.sheetLocale(userId, form.title);

    let sheet: Document;
    let fresh = false;
    if (typeof sheetId === 'string' && sheetId !== '') {
      sheet = await this.documentService.getDocumentOrThrow({
        id: sheetId,
        workspaceId,
      });
      if (sheet.type !== 'sheet') {
        throw new BadRequestException(
          `Form responses can only be linked to a sheet; "${sheetId}" is a "${sheet.type}" document.`,
        );
      }
    } else {
      sheet = await this.documentService.createDocument(
        {
          title: responseSheetTitle(form.title, locale),
          type: 'sheet',
          workspace: { connect: { id: workspaceId } },
          author: { connect: { id: userId } },
          ...(form.folderId && { folder: { connect: { id: form.folderId } } }),
        },
        { actorId: userId, source: { kind: 'blank' } },
      );
      fresh = true;
    }

    const { tabId, bytes } = await this.yorkieService.withDocument(
      sheet.id,
      (doc) => {
        let tabId = '';
        doc.update((root) => {
          ({ tabId } = createResponseTab(
            root as unknown as SpreadsheetDocument,
            documentId,
            questions,
            timeZone,
            locale,
          ));
        });
        return { tabId, bytes: yorkieDocBytes(doc) };
      },
      {
        // A sheet made for the form holds only its response tab, as Google's
        // does; an existing one is seeded canonically if never opened.
        initialRoot: fresh
          ? { tabs: {}, tabOrder: [], sheets: {} }
          : initialSpreadsheetDocument(),
      },
    );

    const measured = { sheetBytes: bytes, sheetBytesAt: new Date() };
    await this.prisma.formLink.upsert({
      where: { formId: documentId },
      create: { formId: documentId, sheetId: sheet.id, tabId, ...measured },
      update: { sheetId: sheet.id, tabId, createdAt: new Date(), ...measured },
    });
    return this.status(documentId);
  }

  /**
   * The header questions for a new response tab: the draft's, which is what
   * the author is looking at. A draft that does not parse (mid-edit, or an
   * empty form) falls back to the published version, then to no questions —
   * the materializer adds a column for each question as answers arrive.
   *
   * The time zone labels the Timestamp header, so it is the published one
   * when there is a publication — the zone the materializer writes rows in —
   * and the draft's before the first publish.
   */
  private async linkSource(
    formId: string,
  ): Promise<{ questions: FormQuestion[]; timeZone?: string }> {
    const publication = await this.prisma.formPublication.findUnique({
      where: { formId },
    });
    const published = publication
      ? (publication.definition as unknown as FormDefinition)
      : null;
    let draft: FormDefinition | null = null;
    try {
      draft = await this.readDraft(formId, { dropBadHeaderImage: true });
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
    }
    const source = draft ?? published;
    return {
      questions: source ? formQuestions(source) : [],
      timeZone: (published ?? draft)?.settings?.timeZone,
    };
  }

  /** Reads the linked tab. No link, or a missing tab, is an empty page. */
  async responses(
    workspaceId: string,
    documentId: string,
    offsetRaw: unknown,
    limitRaw: unknown,
  ): Promise<FormResponsesPage> {
    const offset = parseIntParam(
      offsetRaw,
      'offset',
      0,
      0,
      Number.MAX_SAFE_INTEGER,
    );
    const limit = parseIntParam(
      limitRaw,
      'limit',
      DEFAULT_RESPONSES_LIMIT,
      1,
      MAX_RESPONSES_LIMIT,
    );
    await this.assertForm(documentId, workspaceId);
    const [link, publication] = await Promise.all([
      this.prisma.formLink.findUnique({ where: { formId: documentId } }),
      this.prisma.formPublication.findUnique({ where: { formId: documentId } }),
    ]);
    const empty: FormResponsesPage = {
      columns: [],
      rows: [],
      rowIds: [],
      anchorColId: null,
      total: 0,
    };
    if (!link) return empty;
    const definition = publication
      ? (publication.definition as unknown as FormDefinition)
      : null;
    return this.yorkieService.withDocument(
      link.sheetId,
      (doc) => {
        const bound = formTabMeta(
          doc.getRoot() as unknown as SpreadsheetDocument,
          link.tabId,
          documentId,
        );
        if (!bound) return empty;
        return readResponses(bound.meta, bound.ws, definition, offset, limit);
      },
      { syncMode: 'readonly' },
    );
  }
}

/** A checked `PUT .../live-settings` body; `timeZone: null` clears it. */
export type LiveSettingsPatch = {
  accepting?: boolean;
  closedMessage?: string;
  notify?: boolean;
  timeZone?: string | null;
};

/** 400 on a bad field, or when the body names none of them. */
export function parseLiveSettings(body: unknown): LiveSettingsPatch {
  const request =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const patch: LiveSettingsPatch = {};
  const { accepting, closedMessage, notify, timeZone } = request;
  if (accepting !== undefined) {
    if (typeof accepting !== 'boolean') {
      throw new BadRequestException("'accepting' must be a boolean");
    }
    patch.accepting = accepting;
  }
  // `null` reads as absent, as the `accepting` route always allowed.
  if (closedMessage !== undefined && closedMessage !== null) {
    if (typeof closedMessage !== 'string') {
      throw new BadRequestException("'closedMessage' must be a string");
    }
    if (closedMessage.length > MAX_TEXT_LENGTH) {
      throw new BadRequestException("'closedMessage' is too long");
    }
    patch.closedMessage = closedMessage;
  }
  if (notify !== undefined) {
    if (typeof notify !== 'boolean') {
      throw new BadRequestException("'notify' must be a boolean");
    }
    patch.notify = notify;
  }
  if (timeZone !== undefined) {
    if (timeZone !== null && !isValidTimeZone(timeZone)) {
      throw new BadRequestException(
        "'timeZone' must be an IANA time zone or null",
      );
    }
    patch.timeZone = timeZone;
  }
  if (Object.keys(patch).length === 0) {
    throw new BadRequestException(
      "Give at least one of 'accepting', 'closedMessage', 'notify', 'timeZone'",
    );
  }
  return patch;
}

function parseIntParam(
  raw: unknown,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === '') return fallback;
  const n = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(
      `'${name}' must be an integer from ${min} to ${max}`,
    );
  }
  return n;
}
