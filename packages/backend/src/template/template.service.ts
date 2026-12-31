import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  Document as DocumentModel,
  Prisma,
  TemplateListing,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'src/database/prisma.service';
import { isDocumentManager } from '../document/document-access';
import { DocumentCopyService } from '../document/document-copy.service';
import { isValidTimeZone } from '../form/form-definition';
import { isLiveDocument, LIVE_DOCUMENT } from '../document/live-document';
import { ShareLinkService } from '../share-link/share-link.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { FolderService } from '../folder/folder.service';
import {
  BrowseTemplatesDto,
  PublishTemplateDto,
  ReviewTemplateDto,
  SubmitTemplateDto,
  ReportTemplateDto,
  UpdateTemplateDto,
  UseTemplateDto,
} from './template.dto';
import { categoryFilterValues, normalizeTags } from './template-taxonomy';
import { findExternalDataTabs } from './template-content-guard';
import {
  assertDecisionAllowed,
  assertPublicTierOpen,
  assertReviewersConfigured,
  assertYorkieAuthEnforced,
} from './template-review';
import { adminIdsFrom } from '../admin/admin-ids';
import { YorkieService } from '../yorkie/yorkie.service';
import { ImageService } from '../image/image.service';
import { NotificationService } from '../notification/notification.service';
import { servesPreviewPage } from '../share-link/share-link-preview';
import { TemplateViewDedupe } from './template-view-dedupe';

/**
 * How many pending submissions the queue page shows at once. A ceiling rather
 * than paging: the allowlist keeps the reviewer pool small by construction, so
 * a queue deeper than this is an operational signal, not a page to turn.
 */
const REVIEW_QUEUE_LIMIT = 100;

/**
 * How many public listings the reviewer Performance view returns, most viewed
 * first. A ceiling for the same reason as the queue's: the public tier is
 * reviewed by hand, so it is small by construction.
 */
const PERFORMANCE_LIMIT = 500;

/**
 * The listing fields a gallery visitor actually sees on a card. Changing one
 * of these on an approved public listing is a change to what was approved, so
 * it re-enters review; `tags` and `visibility` are excluded because they steer
 * discovery rather than represent the template.
 */
const CARD_FIELDS = [
  'title',
  'description',
  'category',
  'thumbnailId',
  // The language a card claims is something a reviewer checks — a mismatch
  // is a rejection reason (docs/design/template-catalog-scaling.md §1, §2.2).
  'locale',
] as const;

/** Treats `null` and `undefined` as the same absence, which Prisma does not. */
function isSame(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null);
}

/**
 * The write that returns an approved listing to review when its *card* changes.
 *
 * The gallery card **is** its title, description, category, thumbnail and
 * locale, so editing one of those on a `public` + `listed` listing is the same
 * bait-and-switch as editing the document — and it needs no Yorkie edit at all,
 * so `TemplateReviewSyncService` would never see it.
 *
 * Shared by `publish()` and `update()` because both are reachable on an
 * existing listing with the same fields. Having it in only one of them is a
 * gate with a door beside it.
 */
/**
 * Refuse a card edit while the listing is under review.
 *
 * The `contentAt` attestation covers the *document*: a reviewer echoes the
 * content watermark they read, and an edit between reading and approving is a
 * `409`. Card fields have no such watermark — editing a title or thumbnail
 * writes no Yorkie change, so `contentChangedAt` does not move and the
 * attestation still matches. The approval would then publish metadata the
 * reviewer never inspected, which is the same TOCTOU the content watermark
 * exists to close, on the axis it does not cover.
 *
 * Refusing is the honest fix rather than a second watermark: a submission
 * under review is a frozen thing, and the publisher has a decision coming.
 * `tags` are unaffected — they steer discovery rather than represent the
 * template, which is why they are not `CARD_FIELDS` either.
 */
function assertCardEditable(
  listing: TemplateListing,
  dto: PublishTemplateDto,
): void {
  if (listing.status !== 'pending') return;
  const changed = CARD_FIELDS.filter(
    (field) => dto[field] !== undefined && !isSame(dto[field], listing[field]),
  );
  if (changed.length === 0) return;
  throw new ConflictException(
    `This template is under review; ${changed.join(', ')} cannot change until it is decided`,
  );
}

type CardReviewReset = {
  status?: string;
  submittedAt?: Date;
  reviewedAt?: null;
  reviewedBy?: null;
  reviewNote?: null;
  reviewedContentAt?: null;
};

function cardReviewReset(
  listing: TemplateListing | null | undefined,
  dto: PublishTemplateDto,
): CardReviewReset {
  if (!listing) return {};
  if (listing.visibility !== 'public' || listing.status !== 'listed') return {};
  const changed = CARD_FIELDS.some(
    (field) => dto[field] !== undefined && !isSame(dto[field], listing[field]),
  );
  if (!changed) return {};
  return {
    status: 'pending',
    submittedAt: new Date(),
    reviewedAt: null,
    reviewedBy: null,
    reviewNote: null,
    reviewedContentAt: null,
  };
}

/**
 * Whether `dto` carries any card field at all (tags excluded) — not whether
 * it changes one. A same-value field is still written, so a stale request
 * that "changes nothing" against its own read can overwrite a card somebody
 * else changed since; it needs the version check as much as a real edit.
 */
function touchesCard(dto: PublishTemplateDto): boolean {
  return CARD_FIELDS.some((field) => dto[field] !== undefined);
}

/**
 * The version a card write is conditioned on: everything `assertCardEditable`
 * and `cardReviewReset` decided from, as it was read.
 *
 * `updatedAt` is the row version (`@updatedAt`, set by Prisma on every
 * `update`/`updateMany`/`upsert`, and every writer of this table goes through
 * Prisma). It is a `timestamp(3)` taken from each writer's own clock, so two
 * writes in one millisecond, or on replicas whose clocks disagree, can leave
 * it unchanged. The status, visibility and card fields are therefore matched
 * too: any change to what the guard used is caught whatever `updatedAt` says,
 * and what `updatedAt` alone could miss — a write that leaves all of them as
 * they were read — leaves nothing the guard decided from changed.
 */
function listingVersion(
  listing: TemplateListing,
): Pick<
  TemplateListing,
  | 'updatedAt'
  | 'status'
  | 'visibility'
  | 'title'
  | 'description'
  | 'category'
  | 'thumbnailId'
  | 'locale'
> {
  return {
    updatedAt: listing.updatedAt,
    status: listing.status,
    visibility: listing.visibility,
    title: listing.title,
    description: listing.description,
    category: listing.category,
    thumbnailId: listing.thumbnailId,
    locale: listing.locale,
  };
}

/**
 * A listing write conditioned on the version it was validated against
 * matched no row: something moved in between (a submission, a decision, a
 * card edit). `update` reports that as `P2025`; an `upsert` whose filtered
 * lookup misses falls through to its create and collides on `documentId`
 * (`P2002`).
 */
function isStaleListingWrite(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    (err.code === 'P2025' || err.code === 'P2002')
  );
}

const STALE_CARD_EDIT =
  'This template changed while you were editing it (it may have been submitted for review). Reload and try again';

/**
 * What a caller is told about a listing. Deliberately not the raw row:
 * `workspaceId` and `createdBy` are internal, and `previewToken` is a
 * capability that only a permitted viewer may receive.
 */
/**
 * In-process-only listing columns for {@link TemplateService.publish} and
 * {@link TemplateService.update} — never part of a request body.
 */
export interface ListingWriteOptions {
  /**
   * The en seed slug shared by a template's locale variants
   * (docs/design/template-catalog-scaling.md §1). Written only by
   * `sync:templates`: a publisher who could set it could attach their listing
   * to another template's family. Not a card field — it groups variants for
   * browse and is invisible on the card — so it neither returns an approved
   * listing to review nor is refused while one is pending. `undefined` leaves
   * it as it is; `null` clears it.
   */
  familyKey?: string | null;
}

/** In-process-only options for {@link TemplateService.submit}. */
export interface SubmitOptions {
  /** Do not notify the admin allowlist of this submission. */
  quiet?: boolean;
}

/** In-process-only options for {@link TemplateService.use}. */
export interface UseOptions {
  /**
   * The workspace the caller's credential is scoped to (`/api/v1`). When set,
   * a listing outside it must be anonymously readable to be used.
   */
  readerWorkspaceId?: string;
}

export interface TemplateListingView {
  id: string;
  documentId: string;
  documentType: string;
  title: string;
  description: string | null;
  category: string | null;
  /** `en` | `ko` — the language the card and content are written in. */
  locale: string;
  tags: string[];
  thumbnailId: string | null;
  visibility: string;
  status: string;
  useCount: number;
  publishedAt: string | null;
  author: { id: number; username: string; photo: string | null } | null;
  /**
   * The `viewer` share-link token backing the read-only preview, or `null` if
   * that link was revoked — in which case the landing page shows the card
   * without a live preview rather than failing.
   */
  previewToken: string | null;
  /** Whether the caller may edit or unpublish this listing. */
  canManage: boolean;
  /**
   * The review decision, and only for a manager.
   *
   * A rejected or removed listing is one its publisher can no longer edit,
   * republish or unpublish, so "why" has to be reachable somewhere they can
   * see it. The notification carries the same note, but it is best-effort and
   * is suppressed entirely when the reviewer *is* the publisher — the listing
   * itself is the durable copy.
   *
   * Withheld from everyone else: a reviewer's note is written for the
   * publisher, not for the gallery.
   */
  review: {
    submittedAt: string | null;
    reviewedAt: string | null;
    note: string | null;
    /**
     * The content watermark as of this response. A reviewer echoes it back
     * with an approval, which is what makes the approval about the version
     * they actually read rather than about whatever the row holds by then.
     */
    contentAt: string | null;
  } | null;
}

/** Who opened a listing, as `recordView` needs it. */
export interface TemplateViewer {
  ip?: string;
  userAgent?: string;
}

/** One row of the reviewer Performance view (`GET /admin/templates/performance`). */
export interface TemplatePerformanceRow {
  id: string;
  title: string;
  documentType: string;
  category: string | null;
  status: string;
  author: string;
  publishedAt: string | null;
  viewCount: number;
  useCount: number;
  /** `useCount / viewCount`, or `null` when there are no views yet. */
  conversion: number | null;
}

/**
 * A gallery card. `TemplateListingView` minus two fields — deliberately a
 * separate type rather than optional fields, so a collection response cannot
 * grow either back by accident.
 *
 * `previewToken` is the obvious one: a page of cards would otherwise be a page
 * of non-expiring read capabilities.
 *
 * `documentId` is the less obvious one, and it matters because this collection
 * is anonymously enumerable at `scope=public`. The frontend derives Yorkie doc
 * keys from a document id by pure string concatenation (`sheet-{id}`,
 * `slides-{id}`), and with `YORKIE_AUTH_WEBHOOK_ENFORCE` off that key plus the
 * public project key is read *and write* access to the live document. The
 * gallery checks that setting when something is published, not when a card is
 * browsed, so a deployment that approves and later stops enforcing would be
 * handing out a page of live document keys. Nothing reads it off a card, so
 * there is nothing to trade for keeping it.
 */
export type TemplateCardView = Omit<
  TemplateListingView,
  'previewToken' | 'documentId'
>;

/** One open report, as the reviewer queue shows it. */
export interface TemplateReportView {
  id: string;
  reason: string;
  note: string | null;
  createdAt: string;
  listing: TemplateListingView;
}

export interface TemplateBrowsePage {
  items: TemplateCardView[];
  /** Pass back as `cursor`; `null` on the last page. */
  nextCursor: string | null;
}

type ListingWithRelations = TemplateListing & {
  document: DocumentModel;
  shareLink: { token: string } | null;
  creator: { id: number; username: string; photo: string | null } | null;
};

/**
 * The template gallery — publishing a document as a template and starting a
 * new document from one (docs/design/template-gallery.md).
 *
 * Two rules run through everything here:
 *
 * - **Publishing is manager-gated at every tier.** It hands the document's
 *   content to an audience workspace membership no longer bounds, which is the
 *   same escalation an editor share link is, so it takes the same bar.
 * - **Using inverts authorization.** Read authority comes from the listing's
 *   visibility; write authority comes from membership of the *destination*
 *   workspace. This is the only path where a document crosses a workspace
 *   boundary.
 */
@Injectable()
export class TemplateService {
  private readonly logger = new Logger(TemplateService.name);
  /** Per-viewer dedupe for `viewCount` (see `recordView`). */
  private readonly viewDedupe = new TemplateViewDedupe();

  constructor(
    private readonly prisma: PrismaService,
    private readonly documentCopyService: DocumentCopyService,
    private readonly shareLinkService: ShareLinkService,
    private readonly workspaceService: WorkspaceService,
    private readonly folderService: FolderService,
    private readonly yorkieService: YorkieService,
    private readonly imageService: ImageService,
    private readonly notificationService: NotificationService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Resolve the caller's authority over a document's listing, throwing unless
   * they are its manager (workspace owner or document author). Mirrors
   * `ShareLinkService.resolveCapability`: it queries `workspaceMember`
   * directly so the author-who-is-no-longer-a-member case still resolves.
   */
  private async assertManager(
    documentId: string,
    userId: number,
  ): Promise<DocumentModel> {
    // A trashed document can be neither published nor have its listing
    // edited, submitted or unpublished: it answers 404 until restored.
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId, ...LIVE_DOCUMENT },
    });
    if (!doc) throw new NotFoundException('Document not found');

    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: doc.workspaceId, userId } },
    });
    if (!isDocumentManager(membership?.role, doc.authorID, userId)) {
      throw new ForbiddenException(
        'Only the workspace owner or document owner can publish this document as a template',
      );
    }
    return doc;
  }

  /**
   * Refuse to publish a document holding a `datasource` / `lakehouse` tab.
   * Those tabs reference a workspace-scoped connection row, so a copy made in
   * someone else's workspace opens with a dead tab
   * (`template-content-guard.ts`).
   *
   * Only `sheet` documents can hold one, and only they are read — the check
   * costs a Yorkie attach, so no other type pays for it. Run from both
   * `publish()` and `use()`: the listing tracks a live document, so passing
   * once is not a property the content keeps.
   *
   * **Fails closed.** A document we could not read is not a document we can
   * clear, and publishing is a deliberate one-off action a person can repeat;
   * silently skipping the check on a transient error would make the guard
   * something an unlucky moment removes.
   */
  private async assertContentIsShareable(doc: DocumentModel): Promise<void> {
    if (doc.type !== 'sheet') return;

    let externalTabs: string[];
    try {
      externalTabs = await this.yorkieService.withDocument(
        doc.id,
        (yorkieDoc) => {
          const root = yorkieDoc.getRoot();
          return findExternalDataTabs(root.tabs, root.tabOrder);
        },
        { syncMode: 'readonly' },
      );
    } catch (err) {
      this.logger.warn(`failed to read ${doc.id} before publishing: ${err}`);
      throw new ServiceUnavailableException(
        'Could not read the document to check it for external data tabs. Try again.',
      );
    }

    if (externalTabs.length === 0) return;
    throw new BadRequestException(
      `This document cannot be published as a template because it connects to ` +
        `external data (${externalTabs.join(', ')}). A connection belongs to ` +
        `this workspace, so the tab would be empty for anyone who used the ` +
        `template.`,
    );
  }

  async publish(
    documentId: string,
    userId: number,
    dto: PublishTemplateDto,
    options: ListingWriteOptions = {},
  ): Promise<TemplateListingView> {
    const doc = await this.assertManager(documentId, userId);
    await this.assertContentIsShareable(doc);

    const existing = await this.prisma.templateListing.findUnique({
      where: { documentId },
    });

    // Every field falls back to the *existing* listing before its first-publish
    // default. `publish` is an upsert on a re-publishable route, so a partial
    // body — `{ thumbnailId }` to attach a thumbnail, say — must not blank the
    // fields it does not mention. Getting this wrong is not merely data loss:
    // `visibility` defaulting to `unlisted` would silently widen a
    // workspace-scoped listing to anyone holding its id.
    const visibility = dto.visibility ?? existing?.visibility ?? 'unlisted';
    assertPublishable(visibility, existing?.visibility);

    // A taken-down listing is not re-publishable. Everything below would
    // otherwise undo the takedown: `status` would return to `listed` and the
    // revoked preview link would be re-minted, handing the publisher a
    // one-call reversal of a moderation decision.
    if (existing?.status === 'removed') {
      throw new BadRequestException(
        'This template was removed by a reviewer and cannot be republished',
      );
    }
    if (existing) assertCardEditable(existing, dto);

    // Minted through `ShareLinkService` rather than Prisma directly so link
    // creation keeps a single source of truth. A republish reuses the live
    // link; one revoked from the Share dialog is replaced here.
    const shareLinkId =
      existing?.shareLinkId ??
      (await this.shareLinkService.create(documentId, 'viewer', userId, null))
        .id;

    const data = {
      title: dto.title ?? existing?.title ?? doc.title,
      description: dto.description ?? existing?.description ?? null,
      category: dto.category ?? existing?.category ?? null,
      locale: dto.locale ?? existing?.locale ?? 'en',
      familyKey:
        options.familyKey !== undefined
          ? options.familyKey
          : (existing?.familyKey ?? null),
      tags: dto.tags ? normalizeTags(dto.tags) : (existing?.tags ?? []),
      thumbnailId: dto.thumbnailId ?? existing?.thumbnailId ?? null,
      visibility,
      // Preserved, never reset. `publish` is an upsert on a re-publishable
      // route, and a listing under review or already decided has a review
      // state that is not the publisher's to clear: writing `'listed'` here
      // unconditionally let one republish reverse a reviewer's decision. Only
      // a first publish gets the default, which the `create` branch supplies.
      ...(existing ? { status: existing.status } : { status: 'listed' }),
      licensedAt: dto.acceptLicense
        ? new Date()
        : (existing?.licensedAt ?? null),
      publishedAt: existing?.publishedAt ?? new Date(),
      shareLinkId,
    };

    // On an existing listing the write is conditioned on the version read
    // above (`listingVersion`). `assertCardEditable` and `cardReviewReset`
    // both decided from that read, and `data` writes every card field and
    // the status back from it, so a submission, decision or card edit landing
    // in between would otherwise be overwritten — a frozen card replaced
    // after the submitter (or `sync:templates`) checked it, a `pending`
    // reverted, or a card changed on a listing approved meanwhile without
    // going back to review. Always, since this write always carries them.
    let listing: ListingWithRelations;
    try {
      listing = await this.prisma.templateListing.upsert({
        where: existing
          ? { documentId, ...listingVersion(existing) }
          : { documentId },
        create: {
          documentId,
          workspaceId: doc.workspaceId,
          createdBy: userId,
          ...data,
        },
        // The same re-review rule `update()` applies, and it has to be here
        // too: `publish` is an upsert reachable on an *existing* listing,
        // takes the same card fields, and preserves both `visibility:
        // 'public'` and `status: 'listed'`. Without this it is a second,
        // unguarded way to swap an approved gallery card for something else.
        update: { ...data, ...cardReviewReset(existing, dto) },
        include: LISTING_INCLUDE,
      });
    } catch (err) {
      if (existing && isStaleListingWrite(err)) {
        throw new ConflictException(STALE_CARD_EDIT);
      }
      throw err;
    }
    return toView(listing, true);
  }

  async update(
    id: string,
    userId: number,
    dto: UpdateTemplateDto,
    options: ListingWriteOptions = {},
  ): Promise<TemplateListingView> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
    });
    if (!listing) throw new NotFoundException('Template not found');
    await this.assertManager(listing.documentId, userId);

    const visibility = dto.visibility ?? listing.visibility;
    assertPublishable(visibility, listing.visibility);
    if (listing.status === 'removed') {
      throw new BadRequestException(
        'This template was removed by a reviewer and cannot be edited',
      );
    }
    assertCardEditable(listing, dto);

    // `assertCardEditable` and `cardReviewReset` decided from the row read
    // above; a write carrying any card field lands only on that same version
    // (`listingVersion`). Without it a card edit validated while the listing
    // was `listed` could commit after a submission froze the card — after
    // the submitter, or `sync:templates`, checked it — and `review()` would
    // approve a card nobody reviewed; or commit after the listing was
    // approved meanwhile, with `cardReviewReset` acting on the stale
    // unlisted read and so never returning the changed public card to
    // review. "Carrying", not "changing": a field equal to the stale read
    // still overwrites whatever is there now. Tags-only (and familyKey-only)
    // writes stay unconditioned, since neither is a card field.
    const guarded = touchesCard(dto);
    let updated: ListingWithRelations;
    try {
      updated = await this.prisma.templateListing.update({
        where: guarded ? { id, ...listingVersion(listing) } : { id },
        data: {
          ...cardReviewReset(listing, dto),
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
          ...(options.familyKey !== undefined
            ? { familyKey: options.familyKey }
            : {}),
          ...(dto.tags !== undefined ? { tags: normalizeTags(dto.tags) } : {}),
          ...(dto.thumbnailId !== undefined
            ? { thumbnailId: dto.thumbnailId }
            : {}),
          ...(dto.visibility !== undefined ? { visibility } : {}),
          ...(dto.acceptLicense ? { licensedAt: new Date() } : {}),
        },
        include: LISTING_INCLUDE,
      });
    } catch (err) {
      if (guarded && isStaleListingWrite(err)) {
        throw new ConflictException(STALE_CARD_EDIT);
      }
      throw err;
    }
    // A refreshed thumbnail replaces the old object rather than orphaning it —
    // "Update preview" is a repeatable action, so without this every press
    // leaks one publicly readable snapshot forever.
    if (updated.thumbnailId !== listing.thumbnailId) {
      await this.discardThumbnail(listing.thumbnailId);
    }
    return toView(updated, true);
  }

  /**
   * Deployment-level preconditions for anything public, checked at both ends
   * of the review pipeline rather than once at submission — they are settings,
   * and a setting can change between a submission and its decision.
   */
  private assertPublicTierPreconditions(): void {
    assertYorkieAuthEnforced(
      this.config.get<string>('YORKIE_AUTH_WEBHOOK_ENFORCE'),
    );
    assertReviewersConfigured(adminIdsFrom(this.config));
  }

  /**
   * Ask for the public tier.
   *
   * The one thing this does **not** do is change what anyone can see. It moves
   * `status` to `pending` and leaves `visibility` exactly where it was, so an
   * unlisted link already handed out keeps resolving and a workspace listing
   * stays workspace-scoped while a reviewer looks at it. Approval is the only
   * writer of `visibility: 'public'`.
   *
   * Manager-gated like publishing, and for the same reason: it offers the
   * document to an audience membership no longer bounds.
   *
   * `options.quiet` skips the reviewer notification. It is a separate
   * argument rather than a DTO field on purpose: no request body can reach
   * it, so only an in-process caller — `sync:templates`, which decides its own
   * submissions in the same run — can submit without telling the allowlist.
   */
  async submit(
    id: string,
    userId: number,
    dto: SubmitTemplateDto,
    options: SubmitOptions = {},
  ): Promise<TemplateListingView> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
    });
    if (!listing) throw new NotFoundException('Template not found');
    // Authorization before configuration. The tier gate and its preconditions
    // are cheaper, but running them first tells anyone who is merely signed in
    // how this deployment is configured — and answers a non-manager with "no
    // reviewers configured" when the true answer is "not yours".
    await this.assertManager(listing.documentId, userId);

    assertPublicTierOpen();
    this.assertPublicTierPreconditions();

    if (!dto.acceptLicense) {
      throw new BadRequestException(
        'Submitting to the public gallery requires granting others permission to copy and modify this template',
      );
    }
    if (listing.status === 'pending') {
      throw new BadRequestException('This template is already under review');
    }
    if (listing.status === 'removed') {
      throw new BadRequestException(
        'This template was removed by a reviewer and cannot be resubmitted',
      );
    }
    // Re-review of a listing that is *already* public is refused here, and the
    // reason is no longer "it would take the listing offline" — an edit does
    // exactly that automatically now (see `TemplateReviewSyncService`). It is
    // that a *manual* re-request is meaningless while the automatic signal
    // exists: nothing has changed, so there is nothing new to judge. A
    // publisher who wants their revision reviewed makes the revision, which
    // returns the listing to the queue on its own.
    if (listing.visibility === 'public') {
      throw new BadRequestException(
        'This template is already public. Re-reviewing a published template is not supported yet',
      );
    }

    // Conditional on the status this submission was validated against, for the
    // same reason `review()` is: without it a submit racing a reviewer's
    // takedown moves a decided listing back to `pending`, quietly undoing the
    // decision. The publisher is told to look again rather than silently
    // winning the race.
    const changed = await this.prisma.templateListing.updateMany({
      where: { id, status: listing.status },
      data: {
        status: 'pending',
        submittedAt: new Date(),
        licensedAt: listing.licensedAt ?? new Date(),
        // The previous decision is cleared, not kept: a resubmission is a new
        // question, and leaving a stale rejection note attached would show the
        // publisher a reason that no longer refers to anything.
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
      },
    });
    if (changed.count === 0) {
      throw new ConflictException(
        'This template changed while you were submitting it. Reload and try again',
      );
    }

    const updated = await this.prisma.templateListing.findUniqueOrThrow({
      where: { id },
      include: LISTING_INCLUDE,
    });

    // Best-effort, like every other notification here: the submission is
    // recorded and visible in the queue either way.
    if (!options.quiet) {
      await this.notifyReviewers(updated, userId).catch((err) => {
        this.logger.warn(`failed to notify reviewers of ${id}: ${err}`);
      });
    }
    return toView(updated, true);
  }

  /**
   * Throw unless `userId` manages `documentId` — the check `publish`,
   * `update` and `submit` start with, for an in-process caller that is about
   * to act on the document before reaching any of them. `sync:templates`
   * replaces a seed document's whole root through the backend's own Yorkie
   * identity, which the auth webhook does not gate, so it must hold the
   * document-management authority first rather than learn at `submit()` that
   * it never had it.
   */
  async assertCanManage(documentId: string, userId: number): Promise<void> {
    await this.assertManager(documentId, userId);
  }

  /**
   * The reviewer notification a quiet {@link submit} skipped. For an
   * in-process caller that submitted quietly because it meant to decide the
   * submission itself, and then could not: the listing is `pending` either
   * way, and without this nobody would be told it is waiting. Best-effort,
   * like the notification `submit` sends.
   */
  async notifyReviewQueued(id: string, actorId: number): Promise<void> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
    });
    if (!listing || listing.status !== 'pending') return;
    await this.notifyReviewers(listing, actorId).catch((err) => {
      this.logger.warn(`failed to notify reviewers of ${id}: ${err}`);
    });
  }

  /**
   * Tell the allowlist there is something to look at. Without it
   * `/admin/templates` is a page somebody has to remember to open.
   */
  private async notifyReviewers(
    listing: TemplateListing,
    actorId: number | null,
  ): Promise<void> {
    const reviewerIds = [...adminIdsFrom(this.config)];
    if (reviewerIds.length === 0) return;
    await this.notificationService.createTemplateReviewQueued({
      reviewerIds,
      listing,
      actorId,
      at: new Date(),
    });
  }

  /**
   * Decide a submission, or take a listing down.
   *
   * Authorization is the admin allowlist, checked by `AdminGuard` on the
   * route — this method is reached only by someone on it, and takes the
   * reviewer's id so the decision is attributable.
   *
   * `approve` re-checks {@link assertPublicTierOpen} rather than trusting that
   * `submit` did: the two are separate requests, and a listing could have been
   * submitted while the tier was open and decided after it closed.
   */
  async review(
    id: string,
    reviewerId: number,
    dto: ReviewTemplateDto,
  ): Promise<TemplateListingView> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });
    // A takedown stays recordable on a trashed source; approve and reject do
    // not. The publisher controls the trash and alone can restore, and a
    // restore brings the listing back as it was — so refusing a takedown here
    // would let them freeze one by trashing the document and reviving it once
    // the reviewer moved on.
    if (
      !listing ||
      (dto.decision !== 'takedown' && !isLiveDocument(listing.document))
    ) {
      throw new NotFoundException('Template not found');
    }
    assertDecisionAllowed(listing.status, dto.decision);
    if (dto.decision === 'approve') {
      assertPublicTierOpen();
      this.assertPublicTierPreconditions();
      // The reviewer echoes the content watermark their queue row carried, and
      // it must still be current. Without it the review *window* is the whole
      // attack: submit clean content, let a reviewer read it, edit the document
      // into something else, and the approve that lands afterwards publishes
      // what nobody looked at. Returning to `pending` on edit does not cover
      // this — the listing is already `pending`, so there is no transition to
      // make.
      //
      // An ETag, not a timestamp comparison: the reviewer is attesting to a
      // specific version, so "unchanged since I looked" is the only question
      // worth asking, and a `null` watermark is as much a version as a date.
      const seen = dto.contentAt ? new Date(dto.contentAt).getTime() : null;
      const actual = listing.contentChangedAt?.getTime() ?? null;
      if (seen !== actual) {
        throw new ConflictException(
          'This template changed while you were reviewing it. Reload the queue and look again',
        );
      }
    }

    const decidedAt = new Date();
    const decided = {
      reviewedAt: decidedAt,
      reviewedBy: reviewerId,
      reviewNote: dto.note ?? null,
    };

    const data =
      dto.decision === 'approve'
        ? {
            ...decided,
            status: 'listed',
            visibility: 'public',
            // What the reviewer attested to. `isVisibleTo` compares the
            // watermark against this, so an edit after approval hides the
            // listing once its event has advanced `contentChangedAt`, even if
            // the separate status flip to `pending` never lands. It does not
            // help before that event arrives, or if it never does: the
            // watermark only moves with the event, so until then the edited
            // content is served (docs/design/template-catalog-scaling.md,
            // "Residual window").
            reviewedContentAt: listing.contentChangedAt,
          }
        : dto.decision === 'reject'
          ? // `visibility` untouched: a rejection is a verdict on the gallery
            // submission, not on the publisher's own sharing, so the listing
            // keeps working at the tier it already had.
            { ...decided, status: 'rejected' }
          : { ...decided, status: 'removed', visibility: 'unlisted' };

    // One transaction, and the write is conditional on the status the decision
    // was validated against.
    //
    // Both halves matter. Without the condition, two reviewers deciding at once
    // both pass `assertDecisionAllowed` and the later write simply wins — a
    // takedown followed by a concurrent approve leaves `status: 'listed',
    // visibility: 'public'` on a listing whose preview link was already
    // deleted: a public listing nobody approved. Without the transaction, the
    // link revoke and the row update can land apart, and neither order is safe
    // (revoke-first leaves a listing that looks live with no preview; row-first
    // leaves a row reading "removed" while the content stays anonymously
    // readable). Together they are all-or-nothing, so the ordering question
    // stops existing.
    //
    // An approval is also conditional on the content watermark it was checked
    // against above. An edit's event landing between that read and this write
    // moves `contentChangedAt` without moving `status` (the listing is already
    // `pending`, so there is no transition to make), and an unconditional
    // write would record the older `reviewedContentAt` on a `public` +
    // `listed` row: hidden by `isVisibleTo`, absent from the queue, and
    // decided by nobody. A takedown is not conditioned on it — removing
    // content must never fail because the content changed.
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.templateListing.updateMany({
        where:
          dto.decision === 'approve'
            ? {
                id,
                status: listing.status,
                contentChangedAt: listing.contentChangedAt,
              }
            : { id, status: listing.status },
        data,
      });
      if (changed.count === 0) {
        throw new ConflictException(
          dto.decision === 'approve'
            ? 'This template was decided by someone else, or its content changed, while you were reviewing it. Reload the queue and look again'
            : 'This template was decided by someone else while you were reviewing it',
        );
      }
      if (dto.decision === 'takedown') {
        if (listing.shareLinkId) {
          // A manager revoking the preview link from the Share dialog in the
          // meantime must not fail a takedown, and does not: a link already
          // gone is the outcome we wanted. The audit row names no actor,
          // since the reviewer is a server admin, not one of the workspace's
          // people.
          await this.shareLinkService.revokeTemplatePreview(
            listing.shareLinkId,
            { actorUserId: null, reason: 'template_takedown' },
            tx,
          );
        }
        // A takedown answers every open report about this listing, here rather
        // than in the client that happened to trigger it: a reviewer who
        // closes the tab mid-session must not leave reports that can now never
        // be closed, because a second takedown on a `removed` listing is a
        // `400` and "dismiss" would record the opposite of what happened.
        await tx.templateReport.updateMany({
          where: { listingId: id, status: 'open' },
          data: {
            status: 'actioned',
            resolvedBy: reviewerId,
            resolvedAt: decidedAt,
          },
        });
      }
      return tx.templateListing.findUniqueOrThrow({
        where: { id },
        include: LISTING_INCLUDE,
      });
    });

    // Best-effort, like `useCount`: the decision is recorded and the publisher
    // can see it on their own listing, so a notification failure must not undo
    // a takedown or strand a reviewer mid-queue.
    await this.notificationService
      .createTemplateReviewed({
        listing: updated,
        reviewerId,
        decision: dto.decision,
        note: dto.note,
        decidedAt,
      })
      .catch((err) => {
        this.logger.warn(`failed to notify review of ${id}: ${err}`);
      });

    return toView(updated, false, true);
  }

  /**
   * Flag a listing for a reviewer.
   *
   * Deliberately thin: it records that somebody objected and nothing else. It
   * does not hide the listing, does not notify the publisher, and does not
   * count toward any threshold — a report that acted on its own would be a
   * takedown anyone could trigger, which is the shape of a heckler's veto. The
   * decision stays with the allowlist; this only makes sure they hear about it.
   *
   * Authorization is "can you see this listing", which is exactly right: you
   * cannot report what you were never shown, and it keeps the route from being
   * an oracle for whether an unlisted id exists.
   */
  async report(
    id: string,
    userId: number,
    dto: ReportTemplateDto,
  ): Promise<{ reported: true }> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });
    if (!listing) throw new NotFoundException('Template not found');
    // **Public listings only.** Not a narrowing for its own sake: a report puts
    // the listing in front of the admin allowlist, `previewToken` and all,
    // and `listForReview` bounds that capability to things a publisher
    // volunteered. A workspace or unlisted listing has a trust boundary
    // already — its members, or whoever holds the link — and routing it to
    // global reviewers would widen a capability this feature is careful about
    // everywhere else.
    if (listing.visibility !== 'public') {
      throw new NotFoundException('Template not found');
    }
    if (!(await this.isVisibleTo(listing, userId))) {
      throw new NotFoundException('Template not found');
    }

    // `upsert` on the (listing, reporter) unique index: reporting twice
    // updates your reason rather than failing or stacking the queue.
    //
    // It does **not** reset `status`. Reopening on every re-file would let a
    // reporter whose report was dismissed re-file it forever and force a
    // re-dismissal each time — the unique index bounds rows, and this bounds
    // the work each row can generate.
    await this.prisma.templateReport.upsert({
      where: { listingId_reporterId: { listingId: id, reporterId: userId } },
      create: {
        listingId: id,
        reporterId: userId,
        reason: dto.reason,
        note: dto.note ?? null,
      },
      update: { reason: dto.reason, note: dto.note ?? null },
    });
    return { reported: true };
  }

  /** Open reports, oldest first, with the listing each one is about. */
  async listReports(): Promise<TemplateReportView[]> {
    const rows = await this.prisma.templateReport.findMany({
      // Trashed sources stay in this queue on purpose (see `review`): their
      // preview resolves to nothing until restored, but a takedown can still
      // be recorded against them.
      where: { status: 'open' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: REVIEW_QUEUE_LIMIT,
      include: { listing: { include: LISTING_INCLUDE } },
    });
    return rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      listing: toView(row.listing, false, true),
    }));
  }

  /**
   * Close a report. Separate from deciding the listing, because most reports
   * do not end in a takedown and a reviewer still has to be able to clear the
   * queue — a queue that only empties when content is removed pressures the
   * person draining it toward removing content.
   */
  async resolveReport(
    reportId: string,
    reviewerId: number,
    outcome: 'dismissed' | 'actioned',
  ): Promise<{ resolved: true }> {
    const { count } = await this.prisma.templateReport.updateMany({
      where: { id: reportId, status: 'open' },
      data: { status: outcome, resolvedBy: reviewerId, resolvedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException('Report not found');
    return { resolved: true };
  }

  /**
   * What waits for an admin in the gallery, for the admin menu's count: the
   * submissions `listForReview` shows and the reports `listReports` shows,
   * under the same filters so the count matches the page.
   */
  async countAwaitingAdmin(): Promise<{ reviews: number; reports: number }> {
    const [reviews, reports] = await Promise.all([
      this.prisma.templateListing.count({
        where: { status: 'pending', document: LIVE_DOCUMENT },
      }),
      this.prisma.templateReport.count({ where: { status: 'open' } }),
    ]);
    return { reviews, reports };
  }

  /**
   * The reviewer queue: submissions awaiting a decision, **oldest first** —
   * it is a queue, so the longest wait is the next decision.
   *
   * Unlike every other collection here this **does** carry `previewToken`, and
   * that is deliberate rather than an oversight of the rule that keeps it out
   * of `browse()`. A reviewer is neither a member of the publisher's workspace
   * nor a manager of the document, so `findForViewer` would answer `404` for
   * exactly the listings they are meant to look at — and reviewing content
   * means being able to see it. The capability is bounded to submissions,
   * which their publisher volunteered for review, and to the allowlist the
   * route's guard enforces.
   */
  async listForReview(): Promise<TemplateListingView[]> {
    const rows = await this.prisma.templateListing.findMany({
      where: { status: 'pending', document: LIVE_DOCUMENT },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: REVIEW_QUEUE_LIMIT,
      include: LISTING_INCLUDE,
    });
    return rows.map((listing) => toView(listing, false, true));
  }

  /**
   * Unpublish: the listing goes, the document stays. The preview share link is
   * revoked with it — leaving it behind would keep the document anonymously
   * readable after the publisher believed they had withdrawn it.
   *
   * Order matters, and it is the opposite of the intuitive one. The share link
   * is revoked **first** and its failure is allowed to throw: the link is
   * non-expiring and nothing sweeps it, so a listing deleted before a failed
   * revoke would leave a permanent anonymous read capability with nothing left
   * in the UI to surface or revoke it. Failing first instead destroys nothing —
   * the listing still points at the live link, the caller is told the unpublish
   * failed, and a retry works. This is why the counter in `use()` may be
   * best-effort and this may not.
   */
  async unpublish(id: string, userId: number): Promise<{ deleted: true }> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
    });
    if (!listing) throw new NotFoundException('Template not found');
    await this.assertManager(listing.documentId, userId);

    // A taken-down listing is not the publisher's to delete, and the reason is
    // not tidiness. `publish` refuses to republish a `removed` row — but it
    // reads that status off the *existing* row, so deleting it first makes the
    // next publish a `create`, which mints a fresh non-expiring anonymous
    // preview link to the very content a reviewer removed. Unpublish → publish
    // would otherwise reverse a takedown with two buttons that already ship.
    // The row stays as the tombstone the state machine needs; it is already
    // invisible to everyone but its manager, so keeping it costs nothing.
    if (listing.status === 'removed') {
      throw new BadRequestException(
        'This template was removed by a reviewer and cannot be unpublished',
      );
    }

    if (listing.shareLinkId) {
      await this.shareLinkService.revokeTemplatePreview(listing.shareLinkId, {
        actorUserId: userId,
        reason: 'template_unpublished',
      });
    }
    await this.prisma.templateListing.delete({ where: { id } });
    // Only once the listing is gone: a thumbnail deleted before a failed row
    // delete would leave a live card pointing at nothing.
    await this.discardThumbnail(listing.thumbnailId);
    return { deleted: true };
  }

  /**
   * Delete a thumbnail object, best-effort.
   *
   * Deliberately best-effort, unlike the share-link revoke above, and the
   * difference is what each one grants. The link is a live capability on the
   * *document* — it keeps working, so failing to revoke it must fail the whole
   * unpublish. A thumbnail is a stale picture at an unguessable id: leaving
   * one behind costs storage and a snapshot the publisher meant to withdraw,
   * neither of which is worth stranding a listing the caller asked to delete.
   */
  private async discardThumbnail(thumbnailId: string | null): Promise<void> {
    if (!thumbnailId) return;
    await this.imageService.delete(thumbnailId).catch((err) => {
      this.logger.warn(`failed to delete thumbnail ${thumbnailId}: ${err}`);
    });
  }

  /**
   * Read a listing as `userId` (undefined = anonymous).
   *
   * A tier the caller may not see answers `404`, not `403`: whether a given
   * workspace has published a template is itself workspace information.
   */
  async findForViewer(
    id: string,
    userId?: number,
    /**
     * Who is looking, for `viewCount`. Only the HTTP route passes it — a
     * caller without one (an internal read) reads without counting.
     */
    viewer?: TemplateViewer,
  ): Promise<TemplateListingView> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });
    // A trashed source document hides its listing from everyone, managers
    // included — the listing is a window onto the document.
    if (!listing || !isLiveDocument(listing.document)) {
      throw new NotFoundException('Template not found');
    }

    const canManage = userId ? await this.isManagerOf(listing, userId) : false;
    if (!canManage && !(await this.isVisibleTo(listing, userId))) {
      throw new NotFoundException('Template not found');
    }
    if (viewer && !canManage) this.recordView(listing, userId, viewer);
    const view = toView(listing, canManage);
    // The same reasoning `toCard` applies to the collection, applied to the
    // single read the collection links to: a document id is a Yorkie doc key
    // by string concatenation, and this route serves logged-out strangers.
    // Withheld from everyone but a manager, who reaches it through
    // `findByDocument` anyway. `previewToken` stays — it is the whole point of
    // the page, and it is a `viewer` capability rather than a document key.
    return canManage ? view : { ...view, documentId: '' };
  }

  /**
   * Count a landing-page or preview open toward `viewCount`, the denominator
   * of the gallery funnel (`useCount / viewCount`).
   *
   * The guards mirror `useCount`'s, adapted to a public read:
   * - Not the listing's managers (the caller already skips them) nor its
   *   publisher — their own opens say nothing about whether a template draws
   *   people in, and the publisher iterating on a listing would otherwise
   *   dominate its numbers.
   * - Once per viewer per listing per dedupe window, keyed on the user when
   *   signed in and on the address otherwise — the stand-in for `use`'s
   *   per-user throttle, which a read must not have (it would refuse the page
   *   instead of declining to count it).
   * - Not crawlers or anything that does not claim to be a browser, by the
   *   same test the share-link preview route uses: the landing page is a
   *   public URL, and a crawler rendering it is not a person considering it.
   *
   * Fire-and-forget: the counter is best-effort, so the page a stranger asked
   * for neither waits on nor fails with the write.
   *
   * Raw SQL, not `templateListing.update`: Prisma sets `@updatedAt` on every
   * client update, and `updatedAt` is part of `listingVersion`, the
   * compare-and-set token card edits and republishes are guarded by. A page
   * view bumping it would make the publisher's unrelated edit fail with 409.
   */
  private recordView(
    listing: TemplateListing,
    userId: number | undefined,
    viewer: TemplateViewer,
  ): void {
    if (userId !== undefined && listing.createdBy === userId) return;
    if (servesPreviewPage(viewer.userAgent)) return;
    const key = userId !== undefined ? `u:${userId}` : `ip:${viewer.ip ?? ''}`;
    if (key === 'ip:') return;
    if (!this.viewDedupe.take(listing.id, key)) return;
    void this.prisma.$executeRaw`
      UPDATE "TemplateListing" SET "viewCount" = "viewCount" + 1
      WHERE "id" = ${listing.id}
    `.catch((err) => {
      this.logger.warn(
        `failed to increment viewCount for ${listing.id}: ${err}`,
      );
    });
  }

  /**
   * The reviewer Performance view: views, uses and conversion for each public
   * listing, most viewed first.
   *
   * Public listings only, for the reason `listForReview` gives: a workspace
   * or unlisted listing has its own trust boundary, and global reviewers are
   * not inside it — not even for a title and two numbers. Taken-down listings
   * are left out (nothing to tune), trashed sources likewise. No preview token
   * and no document id: this is a table of numbers, not a review surface.
   */
  async listPerformance(): Promise<TemplatePerformanceRow[]> {
    const rows = await this.prisma.templateListing.findMany({
      where: {
        visibility: 'public',
        status: { not: 'removed' },
        document: LIVE_DOCUMENT,
      },
      orderBy: [{ viewCount: 'desc' }, { useCount: 'desc' }, { id: 'asc' }],
      take: PERFORMANCE_LIMIT,
      include: {
        document: { select: { type: true } },
        creator: { select: { username: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      documentType: row.document.type,
      category: row.category,
      status: row.status,
      author: row.creator.username,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      viewCount: row.viewCount,
      useCount: row.useCount,
      // Null rather than 0 or Infinity when nothing was viewed: uses can
      // outrun views (the New-from-template picker uses a card without
      // opening its page, and views older than this counter were never
      // recorded), and a reader should see "no data", not a fake rate.
      conversion: row.viewCount > 0 ? row.useCount / row.viewCount : null,
    }));
  }

  /**
   * Start a new document from a template.
   *
   * Read authority is the listing's visibility; write authority is membership
   * of the destination workspace. The copy is authored by the caller, so the
   * audit trail names whoever used the template, not the publisher.
   */
  async use(
    id: string,
    userId: number,
    dto: UseTemplateDto,
    opts: UseOptions = {},
  ): Promise<DocumentModel> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });
    // Using a template copies its source document, and a trashed document is
    // not copyable by anyone (see live-document.ts).
    if (!listing || !isLiveDocument(listing.document)) {
      throw new NotFoundException('Template not found');
    }
    // A takedown refuses everyone, including the publisher — unlike a *read*,
    // which a manager keeps so they can see the decision and its reason. The
    // listing is what was removed, and using it is the one action that spreads
    // the content further. The publisher's own document is untouched and still
    // copyable through `POST /documents/:id/copy`.
    if (listing.status === 'removed') {
      throw new NotFoundException('Template not found');
    }
    // A workspace-scoped credential reads only what its own workspace may:
    // that workspace's listings, or what an anonymous visitor could (public
    // and approved, or unlisted). The user's memberships elsewhere — the
    // workspace tier and the manager path below — must not let a token bound
    // to one workspace copy another's private template out.
    if (
      opts.readerWorkspaceId !== undefined &&
      listing.document.workspaceId !== opts.readerWorkspaceId &&
      !(await this.isVisibleTo(listing))
    ) {
      throw new NotFoundException('Template not found');
    }
    if (
      !(await this.isVisibleTo(listing, userId)) &&
      !(await this.isManagerOf(listing, userId))
    ) {
      throw new NotFoundException('Template not found');
    }

    // `assertMember` resolves a slug, so its `workspaceId` — not the body's —
    // is the canonical destination.
    const member = await this.workspaceService.assertMember(
      dto.workspaceId,
      userId,
    );
    if (dto.folderId) {
      await this.folderService.assertSameWorkspace(
        dto.folderId,
        member.workspaceId,
      );
    }

    // Checked again here, not only at publish. A listing tracks a **live**
    // document, so a sheet published clean and given a `datasource` tab
    // afterwards would otherwise copy an inert tab into this caller's
    // workspace on every use — and the copy below reads the root as it stands
    // now, not as it stood when the listing was created. Deliberately after
    // the destination checks, so an unauthorized caller costs no Yorkie read.
    await this.assertContentIsShareable(listing.document);

    const created = await this.documentCopyService.copy(
      listing.document,
      userId,
      {
        workspaceId: member.workspaceId,
        folderId: dto.folderId ?? null,
        title: listing.title,
        templateId: listing.id,
        ...(isValidTimeZone(dto.timeZone)
          ? { formTimeZone: dto.timeZone }
          : {}),
      },
    );

    // A counter, not a ledger (docs/design/template-gallery.md): the document
    // the caller asked for exists, so a failed increment must not fail the
    // request.
    //
    // The publisher's own uses do not count. `useCount` is the gallery's
    // default rank, so the cheapest way to reach the top would otherwise be to
    // use your own template in a loop — and "how many people found this
    // useful" is the question the number is meant to answer.
    //
    // Raw SQL, not `templateListing.update`: Prisma's `@updatedAt` would move
    // `updatedAt`, which `listingVersion()` uses as the card-edit version, so
    // someone using a template could make the publisher's edit fail with 409.
    if (listing.createdBy !== userId) {
      await this.prisma.$executeRaw`
        UPDATE "TemplateListing" SET "useCount" = "useCount" + 1
        WHERE "id" = ${id}
      `.catch((err) => {
        this.logger.warn(`failed to increment useCount for ${id}: ${err}`);
      });
    }

    // The get-started checklist's "Try a template" (docs/design/onboarding.md
    // §4). Stamped once — `where … null` leaves a later use alone — and
    // best-effort like `useCount`: the copy already exists.
    await this.prisma.user
      .updateMany({
        where: { id: userId, onboardingTemplateUsedAt: null },
        data: { onboardingTemplateUsedAt: new Date() },
      })
      .catch((err) => {
        this.logger.warn(
          `failed to stamp onboardingTemplateUsedAt for ${userId}: ${err}`,
        );
      });

    return created;
  }

  /**
   * Browse listings the caller is allowed to see — the collection every
   * gallery surface reads (docs/design/template-gallery.md).
   *
   * Three properties are load-bearing and are all enforced here rather than in
   * any caller:
   *
   * - **Visibility is a query constraint, never a post-filter.** The `where`
   *   is built from what the caller may see, so a row they may not see is
   *   never fetched, let alone filtered out afterwards.
   * - **`unlisted` listings appear in no collection.** Holding the id is that
   *   tier's whole access story; listing them would hand it out wholesale.
   *   There is no scope value that selects them.
   * - **No `previewToken` in the response.** A page of cards would otherwise
   *   hand out a page of non-expiring read capabilities to render thumbnails.
   *   The token comes from `findForViewer` when a card is actually opened.
   */
  async browse(
    dto: BrowseTemplatesDto,
    userId?: number,
  ): Promise<TemplateBrowsePage> {
    const limit = dto.limit ?? 24;
    const where: Prisma.TemplateListingWhereInput = {};
    // Filters that constrain the *document* share one relation clause; Prisma
    // would otherwise let a later assignment overwrite an earlier one.
    // A listing whose source document is trashed is in no gallery.
    const documentWhere: Prisma.DocumentWhereInput = { ...LIVE_DOCUMENT };

    let membershipRole: string | undefined;
    if (dto.scope === 'workspace') {
      if (!dto.workspaceId) {
        throw new BadRequestException(
          'workspaceId is required when scope is "workspace"',
        );
      }
      if (!userId) throw new ForbiddenException('Authentication required');
      const member = await this.workspaceService.assertMember(
        dto.workspaceId,
        userId,
      );
      membershipRole = member.role;
      where.visibility = 'workspace';
      // Everything except a takedown. The status column is a *review* state,
      // and review only ever decides the public tier — so filtering a
      // workspace gallery on `status: 'listed'` would make a listing vanish
      // from its own workspace's tab the moment its owner submitted it for
      // public review, and stay gone after a rejection. Submitting is
      // deliberately observable to nobody; this is where that property is
      // kept for the workspace tier.
      where.status = { not: 'removed' };
      // The *document's* current workspace, not the listing's denormalized
      // copy — the same rule `isVisibleTo` follows, so a moved document leaves
      // its old workspace's gallery.
      documentWhere.workspaceId = member.workspaceId;
    } else {
      where.visibility = 'public';
      // The public gallery is the one place `listed` is the whole story: a
      // pending or rejected listing is not public, and a removed one is not
      // anything.
      where.status = 'listed';
    }

    if (dto.type) documentWhere.type = dto.type;
    where.document = documentWhere;
    if (dto.locale) where.locale = dto.locale;
    // A top expands to itself and its leaves; a v1 label resolves first.
    if (dto.category) {
      where.category = { in: categoryFilterValues(dto.category) };
    }
    // Never emit `has: undefined` — Prisma drops an undefined filter, which
    // turns "show me this tag" into "show me everything". The DTO already
    // refuses a value that normalizes to nothing; this is the second gate, so
    // a future caller that bypasses validation cannot widen the query either.
    const tag = dto.tag ? normalizeTags([dto.tag])[0] : undefined;
    if (tag) where.tags = { has: tag };
    if (dto.q) {
      // Tags are matched by containment against the *normalized* query, and
      // only when the whole query normalizes to one tag-shaped token. A
      // multi-word query would normalize to a phrase that no tag can equal, so
      // adding `has` for it would be a clause that never matches — and
      // splitting it into several would quietly widen a search for "weekly
      // report" into "anything tagged weekly".
      const asTag = normalizeTags([dto.q])[0];
      where.OR = [
        { title: { contains: dto.q, mode: 'insensitive' } },
        { description: { contains: dto.q, mode: 'insensitive' } },
        ...(asTag && !/\s/.test(asTag) ? [{ tags: { has: asTag } }] : []),
      ];
    }

    // `id` is the tiebreak on every sort, which is what makes the cursor
    // deterministic: Prisma's cursor needs a unique field, and a page boundary
    // inside a run of equal `useCount` would otherwise be ambiguous.
    const orderBy: Prisma.TemplateListingOrderByWithRelationInput[] =
      dto.sort === 'recent'
        ? [{ publishedAt: 'desc' }, { id: 'desc' }]
        : [{ useCount: 'desc' }, { id: 'desc' }];

    const rows = await this.prisma.templateListing.findMany({
      where,
      orderBy,
      // One past the page, so `nextCursor` is null on the last page rather
      // than pointing at an empty one.
      take: limit + 1,
      ...(dto.cursor ? { cursor: { id: dto.cursor }, skip: 1 } : {}),
      include: LISTING_INCLUDE,
    });

    const page = rows.slice(0, limit);
    return {
      items: page.map((listing) =>
        toCard(
          listing,
          isDocumentManager(
            membershipRole,
            listing.document.authorID,
            userId ?? -1,
          ),
        ),
      ),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  /**
   * Which of these listings start a fillable form
   * (docs/design/docs/docs-fillable-forms.md). For listings the caller has
   * already been shown: it checks no visibility of its own.
   */
  async fillableIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.templateListing.findMany({
      where: {
        id: { in: ids },
        document: { fieldList: { not: Prisma.DbNull } },
      },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  /**
   * The listing attached to a document, for the Share dialog's Template
   * section.
   *
   * Gated on **workspace membership**, not on the listing's own visibility.
   * An unlisted listing is readable by anyone holding its id, but that is a
   * capability the publisher hands out deliberately; reaching the same
   * `previewToken` by document id instead would let anyone who knows the
   * document — an expiring viewer share link, say — trade up to the listing's
   * non-expiring one.
   */
  async findByDocument(
    documentId: string,
    userId: number,
  ): Promise<TemplateListingView | null> {
    const listing = await this.prisma.templateListing.findUnique({
      where: { documentId },
      include: LISTING_INCLUDE,
    });
    if (!listing || !isLiveDocument(listing.document)) return null;

    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: listing.document.workspaceId,
          userId,
        },
      },
    });
    const canManage = isDocumentManager(
      membership?.role,
      listing.document.authorID,
      userId,
    );
    if (!membership && !canManage) return null;
    // A takedown refuses every non-manager read, and this is a read. Membership
    // is the gate here rather than visibility, so without this a plain member
    // of the workspace would still get the removed listing's metadata back
    // through the Share dialog's own lookup.
    if (listing.status === 'removed' && !canManage) return null;
    return toView(listing, canManage);
  }

  private async isVisibleTo(
    listing: TemplateListing & { document: DocumentModel },
    userId?: number,
  ): Promise<boolean> {
    // Before the visibility switch, not inside it. A takedown writes
    // `status: 'removed'` *and* `visibility: 'unlisted'`, and the unlisted arm
    // below returns true unconditionally — so a check placed per-tier would
    // never run for the one tier a taken-down listing is guaranteed to be in.
    if (listing.status === 'removed') return false;
    // Before the tier switch for the same reason: the unlisted arm grants on
    // the id alone, and a trashed source document must not be reachable
    // through any tier.
    if (!isLiveDocument(listing.document)) return false;
    if (listing.visibility === 'public') {
      return listing.status === 'listed' && contentMatchesApproval(listing);
    }
    // The listing id is a v4 UUID, so it carries the same 122 bits an unlisted
    // share token does: holding it *is* the capability.
    if (listing.visibility === 'unlisted') return true;
    if (!userId) return false;
    // The *document's* current workspace, not the listing's denormalized copy:
    // read authority follows the document. Moving a document to another
    // workspace must not leave its old workspace reading it through a listing.
    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: listing.document.workspaceId,
          userId,
        },
      },
    });
    return membership !== null;
  }

  private async isManagerOf(
    listing: TemplateListing & { document: DocumentModel },
    userId: number,
  ): Promise<boolean> {
    if (!isLiveDocument(listing.document)) return false;
    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: listing.document.workspaceId,
          userId,
        },
      },
    });
    return isDocumentManager(
      membership?.role,
      listing.document.authorID,
      userId,
    );
  }
}

const LISTING_INCLUDE = {
  document: true,
  shareLink: { select: { token: true } },
  creator: { select: { id: true, username: true, photo: true } },
} as const;

/**
 * Refuse a *transition into* the `public` tier from the publish/update routes.
 *
 * The distinction from "refuse the presence of `public`" is load-bearing, and
 * getting it wrong is not theoretical: both `publish()` and `update()` fall
 * back to the stored visibility when the body omits one, so a check on the
 * value alone would make an approved listing permanently unpublishable *and*
 * unrenamable — while this feature's whole design says a publisher keeps
 * editing their document and republishing re-enters review.
 *
 * `visibility: 'public'` has exactly one writer: the approve arm of
 * `review()`. A publisher asks for it through `submit()`, which moves `status`
 * and leaves the tier alone.
 *
 * `acceptLicense` is accepted and recorded (`licensedAt`) on these routes so a
 * publisher who granted it does not have to re-grant it at submission; it is
 * not sufficient on its own.
 */
function assertPublishable(visibility: string, current?: string): void {
  if (visibility !== 'public') return;
  if (current === 'public') return;
  throw new BadRequestException(
    'A template becomes public through review, not by publishing it as public',
  );
}

/**
 * Has this listing's content stayed where its reviewer left it?
 *
 * The second half of the bait-and-switch defence, and the half that does not
 * depend on the status write. `TemplateReviewSyncService` handles an edit's
 * event in two writes — it advances `contentChangedAt`, then moves an edited
 * public listing to `pending`, which is what removes it from the *collection*
 * query — and a status is only as good as the write that set it: the second
 * can match nothing or never run. This is a read-time re-check on the two
 * paths where content actually reaches somebody, so once the watermark has
 * moved those fail closed rather than trusting a status nobody may have
 * written.
 *
 * It is **not** independent of the event. `contentChangedAt` advances only
 * when an edit's `DocumentRootChanged` event is processed, so before that
 * event arrives — or forever, on a deployment that never registered the event
 * webhook — this returns true and the edited content is served and copyable.
 * Copies made in that window are not recalled
 * (docs/design/template-catalog-scaling.md, "Residual window").
 *
 * A listing approved before these columns existed has neither, and is treated
 * as matching: the alternative is retroactively hiding every existing approval
 * on a deployment that upgrades.
 */
function contentMatchesApproval(listing: TemplateListing): boolean {
  if (!listing.contentChangedAt) return true;
  if (!listing.reviewedContentAt) return false;
  return listing.contentChangedAt <= listing.reviewedContentAt;
}

function toView(
  listing: ListingWithRelations,
  canManage: boolean,
  /**
   * Whether to include the review block. Defaults to `canManage` — the
   * publisher — and is passed explicitly by the reviewer queue, which needs
   * `submittedAt` to work a queue and is emphatically *not* a manager.
   */
  includeReview: boolean = canManage,
): TemplateListingView {
  return {
    id: listing.id,
    documentId: listing.documentId,
    documentType: listing.document.type,
    title: listing.title,
    description: listing.description,
    category: listing.category,
    locale: listing.locale,
    tags: listing.tags,
    thumbnailId: listing.thumbnailId,
    visibility: listing.visibility,
    status: listing.status,
    useCount: listing.useCount,
    publishedAt: listing.publishedAt?.toISOString() ?? null,
    author: listing.creator,
    previewToken: listing.shareLink?.token ?? null,
    canManage,
    review: includeReview
      ? {
          submittedAt: listing.submittedAt?.toISOString() ?? null,
          reviewedAt: listing.reviewedAt?.toISOString() ?? null,
          note: listing.reviewNote,
          contentAt: listing.contentChangedAt?.toISOString() ?? null,
        }
      : null,
  };
}

/**
 * A card for the collection response. Built by *destructuring away*
 * `previewToken` rather than by assembling a fresh literal, so a field added
 * to `toView` later cannot silently start appearing on cards — and the one
 * field that must never appear there is removed in a place a reviewer can see.
 */
function toCard(
  listing: ListingWithRelations,
  canManage: boolean,
): TemplateCardView {
  const { previewToken, documentId, ...card } = toView(listing, canManage);
  void previewToken;
  void documentId;
  return card;
}
