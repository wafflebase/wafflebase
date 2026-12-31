import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Document as DocumentModel } from '@prisma/client';
import { DocumentService } from './document.service';
import { copyTitle, uniqueTitle } from './document-copy-title.util';
import { FileService } from '../file/file.service';
import { thumbnailBlobId } from './document-thumbnail';
import { VALID_FILE_ID_PATTERN } from '../file/file.constants';
import { YorkieService } from '../yorkie/yorkie.service';
import { yorkieDocKeyPrefix } from '../yorkie/yorkie-doc-key';
import {
  DocsYorkieRoot,
  documentHasTableAtNestingCap,
  readDocsRoot,
  writeDocsRoot,
} from '../yorkie/docs-tree';
import {
  NoteYorkieRoot,
  readNoteRoot,
  writeNoteRoot,
} from '../yorkie/note-content';
import { JsonRoot, snapshotJsonRoot } from '../yorkie/yorkie-json';
import { ImageService } from '../image/image.service';
import {
  collectImageRefs,
  hasWorkspaceImageLink,
  rewriteImageRefs,
  workspaceImageUrl,
} from './document-image-refs';
import { configuredPublicApiUrl } from '../oauth/oauth-config';
import { assertLiveDocument } from './live-document';

/**
 * Document types whose Yorkie root holds only plain JSON (no `Tree` / `Text`
 * CRDT), so the copy is a whole-root snapshot assignment and needs no
 * per-type knowledge — a root field added later is copied for free.
 */
// A form's root is its definition only: its publication and sheet link are
// Postgres rows (`FormPublication`, `FormLink`), so a copy starts unpublished
// and unlinked without any per-type stripping.
const JSON_ROOT_TYPES = new Set(['sheet', 'slides', 'board', 'form']);

/**
 * Document types with no CRDT content at all: their bytes are copied by
 * `CopyObject` before `copyContent` runs, so it has nothing left to do. Listed
 * explicitly so a *new* type reaches the throw below instead of silently
 * producing an empty copy reported as success.
 */
const BLOB_TYPES = new Set(['pdf', 'image', 'file']);

/**
 * Where a copy should land, when that is not "beside its source".
 *
 * Supplied only by the template gallery's "use this template"
 * (docs/design/template-gallery.md), which is the one path where a document
 * crosses a workspace boundary. `copy()` itself performs **no** authorization
 * on this — the caller must have asserted membership of `workspaceId` and that
 * `folderId` belongs to it, exactly as the documents controller does for a
 * move. Omitting `dest` entirely preserves "Make a copy" behavior.
 */
export interface CopyDestination {
  workspaceId: string;
  /** `undefined`/`null` = the workspace root, never "the source's folder". */
  folderId?: string | null;
  /** Base title, de-duplicated with `uniqueTitle` instead of `copyTitle`. */
  title?: string;
  /**
   * What to do when an image cannot be re-hosted across the workspace
   * boundary. `degrade` (the default) leaves the reference alone and reports
   * it; `fail` aborts the whole copy.
   *
   * The two callers want opposite things, and it turns on who lives with the
   * result. A member using a template asked for *their own* document — one
   * broken image beats no document, and it is theirs to fix. A reviewer
   * approving a template is publishing it to everyone, so an approved listing
   * whose frozen copy has broken first-party images is a defect handed to
   * every future user, none of whom can do anything about it.
   */
  onImageFailure?: 'degrade' | 'fail';
  /**
   * Receives what re-hosting did, once, on success. A callback rather than a
   * return value so `copy()` keeps its `DocumentModel` signature for the
   * callers that do not care, and rather than a field on the service because
   * this one is a singleton serving concurrent requests.
   */
  onImages?: (report: CopyImageReport) => void;
  /**
   * The template listing this copy is a use of. Only names the webhook
   * `document.created` source (`template` rather than `copy`); it authorizes
   * nothing.
   */
  templateId?: string;
  /**
   * The zone to give a copied form whose definition has none, so its
   * response Timestamps and `datetime` slots read in the user's time rather
   * than UTC. "Use template" passes the caller's browser zone: the catalogue's
   * forms ship without one because a template cannot know where its user is.
   * A source that already names a zone keeps it — its author chose it. The
   * caller validates it; ignored for every other type.
   */
  formTimeZone?: string;
}

/** What a copy did with the source's workspace-scoped images. */
export interface CopyImageReport {
  /** How many references were re-hosted into the destination workspace. */
  rehosted: number;
  /**
   * References left as they were. Each will 403 for the copy's readers — the
   * honest outcome for an image the destination has no right to, and the thing
   * a reviewer must see before approving.
   */
  skipped: Array<{ url: string; reason: string }>;
}

/**
 * How much re-hosting one copy may do.
 *
 * `POST /templates/:id/use` is member-reachable, and "one document's worth of
 * content" stops bounding it once every image is a server-side `CopyObject`.
 * The Miro importer bounds itself the same way; this borrows the shape along
 * with the budget rather than only the shape.
 */
const MAX_REHOSTED_IMAGES = 100;

/**
 * And how many bytes. The object count alone does not bound storage: each
 * image may be up to the upload cap, so 100 of them is gigabytes per request
 * on a route any member can call repeatedly. Mirrors the Miro importer's
 * `MAX_TOTAL_IMAGE_BYTES`.
 */
const MAX_REHOSTED_BYTES = 64 * 1024 * 1024;

/**
 * Duplicate a document — the server side of "Make a copy"
 * (docs/design/document-copy.md) and of the template gallery's "use this
 * template" (docs/design/template-gallery.md).
 *
 * The copy lands in the source's workspace and folder unless a `dest` says
 * otherwise, owned by whoever asked for it, with fresh timestamps and a fresh
 * Yorkie history. Comments, share links, presence, and analytics are
 * deliberately not carried over: the copy is a new document, and a share link
 * minted for the source must never grant access to it.
 *
 * Content is copied per type. Both blob and CRDT paths produce an *independent*
 * copy — deleting the source (which deletes its blob) cannot affect it.
 */
@Injectable()
export class DocumentCopyService {
  private readonly logger = new Logger(DocumentCopyService.name);

  constructor(
    private readonly documentService: DocumentService,
    private readonly fileService: FileService,
    private readonly yorkieService: YorkieService,
    private readonly imageService: ImageService,
    private readonly config: ConfigService,
  ) {}

  /**
   * This deployment's own public API base URL, or `undefined`.
   *
   * A stored image reference is absolute whenever the frontend was built with
   * an API base (`resolveImageUrl` prepends it), so refusing absolute URLs
   * outright would make re-hosting a no-op in exactly the deployments that
   * need it. But the string comes out of the CRDT, where a collaborator can
   * write `https://attacker.example/api/v1/workspaces/...`, so an absolute URL
   * is trusted only when its origin is ours.
   *
   * The chain is `configuredPublicApiUrl()`'s. With none of its sources set,
   * only root-relative references are eligible, which is the safe direction.
   */
  private get apiBase(): string | undefined {
    const get = (name: string) => this.config.get<string>(name);
    return (
      configuredPublicApiUrl({
        PUBLIC_API_URL: get('PUBLIC_API_URL'),
        WAFFLEBASE_API_ORIGIN: get('WAFFLEBASE_API_ORIGIN'),
        GITHUB_CALLBACK_URL: get('GITHUB_CALLBACK_URL'),
      }) ?? undefined
    );
  }

  async copy(
    source: DocumentModel,
    userId: number,
    dest?: CopyDestination,
  ): Promise<DocumentModel> {
    // Defense in depth: every caller reads `source` through a live-only path
    // already, but a copy is the one action that spreads content further, so
    // a trashed source is refused here too (see live-document.ts).
    assertLiveDocument(source);
    const workspaceId = dest?.workspaceId ?? source.workspaceId;
    const folderId = dest ? (dest.folderId ?? null) : source.folderId;
    const siblings = await this.documentService.documents({
      where: { workspaceId, folderId },
    });
    // A duplicate is named `<title> (copy)`; a document started from a template
    // is named after the template. See document-copy-title.util.ts.
    const title = dest?.title
      ? uniqueTitle(
          dest.title,
          siblings.map((d) => d.title),
        )
      : copyTitle(
          source.title,
          siblings.map((d) => d.title),
        );

    // Order matters: everything that can fail without leaving a trace runs
    // first, and each later step rolls back what the earlier ones created.
    //
    // The stored id is re-validated before it reaches S3, exactly as every
    // other blob path does (document-file.controller.ts, api/v1/files.controller.ts,
    // document.controller.ts). `CopyObject` is a storage *sink* keyed by this
    // value, so a row whose `fileId` was ever written to something other than
    // a `<uuid>[.ext]` blob id must not be laundered into a fresh, servable id.
    if (source.fileId && !VALID_FILE_ID_PATTERN.test(source.fileId)) {
      throw new BadRequestException('Document has an invalid file reference');
    }
    // The copy keeps the block ids, so a form's blanks are where they were.
    const fieldList =
      source.type === 'doc'
        ? await this.documentService.fieldList(source.id)
        : null;
    const fileId = source.fileId
      ? await this.fileService.copy(source.fileId)
      : undefined;

    let created: DocumentModel;
    try {
      created = await this.documentService.createDocument(
        {
          title,
          type: source.type,
          ...(fileId
            ? {
                fileId,
                // The copied bytes are the source's bytes, so its blob metadata
                // describes them exactly.
                fileSize: source.fileSize,
                mimeType: source.mimeType,
              }
            : {}),
          ...(fieldList !== null ? { fieldList } : {}),
          author: { connect: { id: userId } },
          workspace: { connect: { id: workspaceId } },
          ...(folderId ? { folder: { connect: { id: folderId } } } : {}),
          // `document.created` waits for the content below: a copy whose content
          // write fails is rolled back, and must not have been announced.
        },
        null,
      );
    } catch (err) {
      await this.discardBlob(fileId);
      throw err;
    }

    // What re-hosting created, so a later failure can take it back with the
    // rest. `copy()`'s rollback discarded only `fileId` before this existed.
    const rehostedIds: string[] = [];
    try {
      const report = await this.copyContentWithPolicy(
        source.type,
        source.id,
        created.id,
        workspaceId === source.workspaceId
          ? undefined
          : {
              sourceWorkspaceId: source.workspaceId,
              destWorkspaceId: workspaceId,
              onFailure: dest?.onImageFailure ?? 'degrade',
              rehostedIds,
            },
        dest?.formTimeZone,
      );
      // A callback rather than a field on the service: this is a singleton, so
      // a `lastReport` property would interleave between concurrent copies and
      // hand one caller another's result.
      if (report) dest?.onImages?.(report);
    } catch (err) {
      // The objects re-hosting created go with the rest of the rollback.
      // Before this existed, a `copyContent` failure after a successful
      // re-host orphaned them with nothing to sweep them.
      await Promise.all(rehostedIds.map((id) => this.discardImage(id)));
      // Unlike the import queue — which leaves an empty document behind for a
      // retry to fill — a failed copy rolls back. "Make a copy" has no retry
      // affordance, so an empty document claiming to be a copy would read as
      // success and silently lose the content.
      const rolledBack = await this.documentService
        .deleteDocument({ id: created.id })
        .then(() => true)
        .catch((cleanupErr) => {
          this.logger.warn(
            `failed to roll back copy ${created.id}: ${cleanupErr}`,
          );
          return false;
        });
      // Only discard the blob once the row that points at it is gone. A
      // surviving row whose blob was deleted is worse than an orphaned blob:
      // the document opens and 404s on its own bytes, and nothing sweeps it.
      if (rolledBack) {
        await this.discardBlob(fileId);
      } else if (fileId) {
        this.logger.warn(
          `keeping blob ${fileId}: its document row ${created.id} survives`,
        );
      }
      throw err;
    }

    created = await this.copyThumbnail(source, created);

    // Best-effort, like the template's use counter: the document the caller
    // asked for exists, so a failed outbox insert must not fail the request.
    await this.documentService
      .emitDocumentCreated(created, {
        actorId: userId,
        source: dest?.templateId
          ? { kind: 'template', id: dest.templateId }
          : { kind: 'copy', id: source.id },
      })
      .catch((err) => {
        this.logger.warn(
          `document.created webhook event failed for ${created.id}: ${err}`,
        );
      });
    return created;
  }

  /**
   * Give the copy its own duplicate of the source's preview renditions
   * (docs/design/document-thumbnails.md), so the new card is not blank until
   * someone opens it. Best-effort: the copy itself already succeeded, so a
   * failure only logs, discards what it stored, and returns `created` as is.
   * The share card is deliberately not copied: it shows the title, which the
   * copy changes, so the copy's Share dialog draws its own.
   */
  private async copyThumbnail(
    source: DocumentModel,
    created: DocumentModel,
  ): Promise<DocumentModel> {
    const smSource = thumbnailBlobId(source, 'sm');
    const lgSource = thumbnailBlobId(source, 'lg');
    if (!smSource || !lgSource || !source.thumbnailHash) return created;
    const copied: string[] = [];
    try {
      copied.push(await this.fileService.copy(smSource));
      copied.push(await this.fileService.copy(lgSource));
      const result = await this.documentService.setThumbnail(created.id, {
        smId: copied[0],
        lgId: copied[1],
        hash: source.thumbnailHash,
      });
      if (result) return result.doc;
    } catch (err) {
      this.logger.warn(`failed to copy thumbnail onto ${created.id}: ${err}`);
    }
    await Promise.all(copied.map((id) => this.discardBlob(id)));
    return created;
  }

  private async discardBlob(fileId: string | undefined): Promise<void> {
    if (!fileId) return;
    await this.fileService.delete(fileId).catch((err) => {
      this.logger.warn(`failed to delete orphaned blob ${fileId}: ${err}`);
    });
  }

  /**
   * Copy the Yorkie content of `sourceId` onto the brand-new document
   * `targetId`. Blob-backed types (`pdf` / `image` / `file`) have no CRDT
   * content — their bytes were already copied — so they are a no-op here.
   *
   * The writers below are documented last-write-wins primitives, which is safe
   * precisely because the target key has never been attached to by anyone: a
   * document nobody has opened has no concurrent edit to lose.
   */
  private async discardImage(id: string): Promise<void> {
    await this.imageService.delete(id).catch((err) => {
      this.logger.warn(`failed to delete orphaned image ${id}: ${err}`);
    });
  }

  /**
   * Re-host the source's workspace-scoped images into the destination
   * workspace and rewrite the references, returning the rewritten content.
   *
   * Runs only when a copy actually crosses a workspace boundary. Within one
   * workspace the stored URLs keep resolving, so there is nothing to do and
   * nothing to pay for.
   */
  private async rehostImages<T>(
    content: T,
    opts: RehostOptions,
    report: CopyImageReport,
  ): Promise<T> {
    const found = collectImageRefs(
      content,
      opts.sourceWorkspaceId,
      this.apiBase,
    );

    // Reported, not dropped. A document whose images all name another
    // workspace would otherwise produce an empty report — indistinguishable
    // from a document with no images at all — and a reviewer would approve a
    // listing whose every image 403s.
    for (const ref of found.foreign) {
      report.skipped.push({
        url: ref.url,
        reason: 'belongs to another workspace',
      });
    }
    if (found.truncated) {
      report.skipped.push({
        url: '(document)',
        reason: 'nested too deeply to scan completely',
      });
    }

    const budgeted = found.rehostable.slice(0, MAX_REHOSTED_IMAGES);
    for (const dropped of found.rehostable.slice(MAX_REHOSTED_IMAGES)) {
      report.skipped.push({
        url: dropped.url,
        reason: `over the ${MAX_REHOSTED_IMAGES}-image limit`,
      });
    }

    const replacements = new Map<string, string>();
    let bytes = 0;
    for (const ref of budgeted) {
      const sourceKey = `${opts.sourceWorkspaceId}/${ref.imageId}`;
      try {
        // `HeadObject` first, because `CopyObject` never brings the bytes into
        // this process and so cannot report what it wrote. Without it the
        // object count is the only bound, and `POST /templates/:id/use` is a
        // member-reachable, repeatable route.
        const size = await this.imageService.size(sourceKey);
        if (bytes + size > MAX_REHOSTED_BYTES) {
          report.skipped.push({
            url: ref.url,
            reason: `over the ${MAX_REHOSTED_BYTES / 1024 / 1024} MB limit`,
          });
          continue;
        }
        const newId = await this.imageService.copy(
          // From `sourceWorkspaceId`, not from `ref.workspaceId`. They are
          // provably equal — `collectImageRefs` put this ref in `rehostable`
          // only because they matched — but reading the trusted value here
          // keeps the invariant local to the S3 call instead of inherited
          // from a filter two functions away.
          sourceKey,
          opts.destWorkspaceId,
        );
        bytes += size;
        opts.rehostedIds.push(`${opts.destWorkspaceId}/${newId}`);
        replacements.set(
          ref.url,
          workspaceImageUrl(opts.destWorkspaceId, newId),
        );
        report.rehosted += 1;
      } catch (err) {
        // One unreadable object must not decide the whole copy on its own —
        // that is what `onFailure` is for, and it is checked once by the
        // caller so a report names every problem rather than only the first.
        this.logger.warn(`failed to re-host ${ref.url}: ${err}`);
        report.skipped.push({ url: ref.url, reason: 'could not be copied' });
      }
    }

    return rewriteImageRefs(content, replacements);
  }

  /**
   * Copy content, then apply the caller's image-failure policy **once**, over
   * the whole report.
   *
   * The check lives here rather than inside `rehostImages` because not every
   * type goes through that function — a note records a skip without ever
   * calling it, and a check buried in the re-hosting loop would let a
   * `fail`-policy promotion succeed on exactly the type it should refuse.
   */
  private async copyContentWithPolicy(
    type: string,
    sourceId: string,
    targetId: string,
    rehost?: RehostOptions,
    formTimeZone?: string,
  ): Promise<CopyImageReport | null> {
    const report = await this.copyContent(
      type,
      sourceId,
      targetId,
      rehost,
      formTimeZone,
    );
    if (report && report.skipped.length > 0 && rehost?.onFailure === 'fail') {
      throw new BadRequestException(
        `${report.skipped.length} image(s) could not be carried into the destination workspace: ` +
          report.skipped.map((s) => s.reason).join('; '),
      );
    }
    return report;
  }

  private async copyContent(
    type: string,
    sourceId: string,
    targetId: string,
    rehost?: RehostOptions,
    formTimeZone?: string,
  ): Promise<CopyImageReport | null> {
    const report: CopyImageReport = { rehosted: 0, skipped: [] };
    if (type === 'doc') {
      const prefix = yorkieDocKeyPrefix('doc');
      const content = await this.yorkieService.withDocument<
        ReturnType<typeof readDocsRoot>,
        DocsYorkieRoot
      >(sourceId, (doc) => readDocsRoot(doc.getRoot()), {
        docKeyPrefix: prefix,
        syncMode: 'readonly',
      });
      // `doc` images are uploaded to the bucket root (`docsImageUploader` →
      // `POST /images`), so there is normally nothing here to re-host. The
      // pass runs anyway rather than being skipped by type: it costs one walk
      // and finds nothing, whereas skipping it asserts "docs never hold a
      // workspace-scoped URL" — a claim about every past and future writer
      // rather than about this code.
      // `readDocsRoot` truncates a table nested at `MAX_TABLE_NESTING_DEPTH`
      // to no rows — that is the readers' own stack-overflow guard — and the
      // write below is a whole-tree rewrite from exactly that model. Copying
      // such a document would therefore silently drop the rows the read
      // declined to descend into, and the copy would look like a complete one.
      // Refuse instead, the same direction `writeDocsRoot` and the editor's
      // `writeFullDocument` take; the source is untouched either way.
      if (documentHasTableAtNestingCap(content)) {
        throw new BadRequestException(
          'Cannot copy this document: it contains a table nested too deeply ' +
            'to be read completely',
        );
      }
      const rewritten = rehost
        ? await this.rehostImages(content, rehost, report)
        : content;
      await this.yorkieService.withDocument<void, DocsYorkieRoot>(
        targetId,
        (doc) => {
          doc.update((root) => {
            writeDocsRoot(root as DocsYorkieRoot, rewritten);
          });
        },
        { docKeyPrefix: prefix },
      );
      return rehost ? report : null;
    }

    if (type === 'note') {
      const prefix = yorkieDocKeyPrefix('note');
      const content = await this.yorkieService.withDocument<
        ReturnType<typeof readNoteRoot>,
        NoteYorkieRoot
      >(sourceId, (doc) => readNoteRoot(doc.getRoot()), {
        docKeyPrefix: prefix,
        syncMode: 'readonly',
      });
      await this.yorkieService.withDocument<void, NoteYorkieRoot>(
        targetId,
        (doc) => {
          doc.update((root) => {
            writeNoteRoot(root as NoteYorkieRoot, content);
          });
        },
        { docKeyPrefix: prefix },
      );
      // Notes are the one affected type this pass does not fix: the whole
      // content is a single Yorkie `Text`, so rewriting a markdown image link
      // is a CRDT edit rather than a JSON mutation. Reported rather than
      // skipped in silence, so a copy that loses its images says so — but only
      // when there is something to lose, since a report claiming lost images
      // that never existed is its own kind of lie.
      if (rehost && hasWorkspaceImageLink(content)) {
        report.skipped.push({
          url: `note:${sourceId}`,
          reason: 'markdown image links are not re-hosted yet',
        });
      }
      return rehost ? report : null;
    }

    if (BLOB_TYPES.has(type)) return rehost ? report : null;

    if (!JSON_ROOT_TYPES.has(type)) {
      // Every branch above is per-type knowledge, so a type nobody taught this
      // service about would copy as an empty document and still report
      // success. Fail loudly instead — the copy is rolled back by the caller.
      throw new BadRequestException(`Cannot copy a ${type} document`);
    }

    const prefix = yorkieDocKeyPrefix(type);
    const snapshot = await this.yorkieService.withDocument<JsonRoot, JsonRoot>(
      sourceId,
      (doc) => snapshotJsonRoot(doc),
      { docKeyPrefix: prefix, syncMode: 'readonly' },
    );
    // A document nobody has opened yet has an empty root; there is nothing to
    // write, and the copy's editor seeds it on first open exactly as it would
    // for a brand-new document.
    if (Object.keys(snapshot).length === 0) return rehost ? report : null;
    // A sticky's author tag names a member of the source workspace. Kept for
    // a copy that stays inside it (the same people read both), stripped when
    // the copy crosses into another — which is exactly when `rehost` is set.
    const stripped =
      type === 'board'
        ? stripBoardRituals(stripComments(snapshot), {
            stripAuthors: rehost !== undefined,
          })
        : type === 'form' && formTimeZone
          ? withFormTimeZone(stripComments(snapshot), formTimeZone)
          : stripComments(snapshot);
    // Re-hosting happens between reading the source and writing the target, on
    // the snapshot rather than on the live document: the source is somebody
    // else's and must not be touched, and the target does not exist yet.
    const content = rehost
      ? await this.rehostImages(stripped, rehost, report)
      : stripped;
    await this.yorkieService.withDocument<void, JsonRoot>(
      targetId,
      (doc) => {
        doc.update((root) => {
          for (const [key, value] of Object.entries(content)) {
            (root as JsonRoot)[key] = reviveLongs(value);
          }
        });
      },
      { docKeyPrefix: prefix },
    );
    return rehost ? report : null;
  }
}

/**
 * What a cross-workspace copy needs in order to re-host images. Absent when
 * the copy stays inside one workspace, where the stored URLs keep resolving.
 */
interface RehostOptions {
  sourceWorkspaceId: string;
  destWorkspaceId: string;
  onFailure: 'degrade' | 'fail';
  /** Filled with `{workspace}/{id}` keys, so a rollback can take them back. */
  rehostedIds: string[];
}

/**
 * Drop comment threads from a whole-root snapshot. The copy is a new document,
 * so it carries no comments (docs/design/document-copy.md) — the `doc` arm gets
 * this for free because `readDocsRoot` never reads them, but the JSON arm
 * copies every root key verbatim and spreadsheet threads live *inside* the root
 * at `sheets[tabId].comments` (`Worksheet.comments` in
 * packages/sheets/src/model/workbook/worksheet-document.ts).
 *
 * The map is emptied rather than deleted: `createWorksheet` seeds `comments: {}`
 * deliberately so concurrent first comments merge instead of one LWW-clobbering
 * the other, and a copy must start with that same shared container.
 */
export function stripComments(snapshot: JsonRoot): JsonRoot {
  const out: JsonRoot = { ...snapshot };
  if (isPlainObject(out.comments)) out.comments = {};
  if (!isPlainObject(out.sheets)) return out;
  const sheets: JsonRoot = {};
  for (const [tabId, worksheet] of Object.entries(out.sheets)) {
    sheets[tabId] =
      isPlainObject(worksheet) && isPlainObject(worksheet.comments)
        ? { ...worksheet, comments: {} }
        : worksheet;
  }
  out.sheets = sheets;
  return out;
}

/**
 * Drop a board's facilitation state from a whole-root snapshot: the stamps
 * (each one a participant's reaction), the dot-voting session (its per-user
 * ballots and results) and the countdown timer. A copy, and a document started
 * from a template, is a new board for a new audience — the source's reactions,
 * votes and running clock describe a session that board never held, and a
 * vote's ballots name the source's participants.
 *
 * `stamps` is emptied rather than deleted, for the reason `stripComments`
 * empties its maps: the board seeds `stamps: {}` so two users' first stamps
 * merge instead of one LWW-clobbering the other. `voting` and `timer` are
 * optional keys a board without them already handles, so they are removed.
 */
export function stripBoardRituals(
  snapshot: JsonRoot,
  opts: { stripAuthors?: boolean } = {},
): JsonRoot {
  const out: JsonRoot = { ...snapshot };
  if (isPlainObject(out.stamps)) out.stamps = {};
  delete out.voting;
  delete out.timer;
  if (opts.stripAuthors) stripStickyAuthors(out.elements);
  return out;
}

/**
 * Remove every sticky's creator name (`data.author`) and its display toggle
 * (`data.showAuthor`) from a board's `elements`, inside groups too.
 *
 * Run when a board copy crosses a workspace boundary (a template used in
 * another workspace): the names are the source workspace's members, and the
 * copy's readers are not that audience. A same-workspace "Make a copy" keeps
 * them. See docs/design/document-copy.md.
 *
 * Mutates in place — the input is the freshly parsed snapshot nobody else
 * holds — and walks with an explicit stack rather than recursion, because the
 * group tree is stored content a collaborator wrote and may be nested deeper
 * than the call stack. Every element is visited once, so a cycle-free JSON
 * tree costs O(elements).
 */
export function stripStickyAuthors(elements: unknown): void {
  if (!Array.isArray(elements)) return;
  const stack: unknown[] = (elements as unknown[]).slice();
  while (stack.length > 0) {
    const el = stack.pop();
    if (!isPlainObject(el) || !isPlainObject(el.data)) continue;
    if (el.type === 'shape') {
      delete el.data.author;
      delete el.data.showAuthor;
    } else if (el.type === 'group' && Array.isArray(el.data.children)) {
      for (const child of el.data.children as unknown[]) stack.push(child);
    }
  }
}

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/**
 * Re-coerce out-of-32-bit-range integers to `bigint` before they are written
 * back into a Yorkie root.
 *
 * Yorkie 0.7.x classifies every integer-valued JS number as a 32-bit Integer,
 * so a value the source stored as a Long — any epoch-millisecond timestamp —
 * would be truncated to its low 32 bits when the snapshot (plain JSON numbers,
 * straight out of `JSON.parse`) is assigned onto the copy. This is the same
 * boundary conversion the frontend does when writing timestamps
 * (`toYorkieMs` in packages/frontend/src/app/spreadsheet/yorkie-worksheet-comments.ts).
 */
export function reviveLongs(value: unknown): unknown {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (value > INT32_MAX || value < INT32_MIN)
  ) {
    return BigInt(value) as unknown as number;
  }
  if (Array.isArray(value)) return value.map(reviveLongs);
  if (isPlainObject(value)) {
    const out: JsonRoot = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = reviveLongs(child);
    }
    return out;
  }
  return value;
}

function isPlainObject(value: unknown): value is JsonRoot {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A form root with `settings.timeZone` filled in when it has none. A root
 * without a `settings` object is left alone: the builder's normalizer gives
 * it default settings, and inventing a partial one here would hide them.
 */
function withFormTimeZone(root: JsonRoot, timeZone: string): JsonRoot {
  const settings = root.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return root;
  }
  const current = (settings as Record<string, unknown>).timeZone;
  if (typeof current === 'string' && current !== '') return root;
  return { ...root, settings: { ...settings, timeZone } };
}
