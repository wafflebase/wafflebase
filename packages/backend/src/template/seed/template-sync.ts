import {
  Prisma,
  type Document as DocumentModel,
  type TemplateListing,
  type TemplateSeedRecord,
} from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { ImageService } from '../../image/image.service';
import {
  assertPublicTierOpen,
  assertYorkieAuthEnforced,
} from '../template-review';
import { ADMIN_IDS_ENV, adminIdsFrom } from '../../admin/admin-ids';
import { checkFieldList, parseFieldList } from '@wafflebase/docs';
import type { TemplateService } from '../template.service';
import { normalizeTags } from '../template-taxonomy';
import { seedFamilyKey, seedLocale } from './locale';
import { seedContentHash, seedDocumentId, stableStringify } from './seed-hash';
import type { SeedContent, SeedLocale, TemplateSeed } from './types';

/**
 * The state machine behind `pnpm backend sync:templates`
 * (docs/design/template-catalog-scaling.md §3, "Idempotency, keyed on slug").
 *
 * Every step is a call to an existing, guarded `TemplateService` method —
 * `publish`, `update`, `submit`, `review` — never a direct write of a
 * `TemplateListing` column. It is a sequence of compare-and-set steps, not a
 * transaction, and every intermediate state is one the next run continues
 * from: progress is recorded in `TemplateSeedRecord` after each step, and the
 * listing's own `status` says which step comes next.
 *
 * Kept free of Nest so a unit test can drive it with plain mocks.
 */

/** A rendered thumbnail, read from `render:thumbnails`' output directory. */
export interface SeedThumbnail {
  bytes: Buffer;
  mimeType: string;
  /** sha256 of `bytes`; also the record's `thumbnailHash`. */
  sha256: string;
  /** The `contentHash` of the content it was rendered from. */
  contentHash: string;
}

export type SyncResult =
  | 'published'
  | 'approved'
  | 'updated'
  | 'unchanged'
  | 'skipped'
  | 'failed';

export interface SyncOutcome {
  slug: string;
  result: SyncResult;
  detail: string;
}

export interface TemplateSyncDeps {
  prisma: Pick<
    PrismaService,
    'document' | 'templateListing' | 'templateSeedRecord'
  >;
  templates: Pick<
    TemplateService,
    | 'publish'
    | 'update'
    | 'submit'
    | 'review'
    | 'assertCanManage'
    | 'notifyReviewQueued'
  >;
  images: Pick<ImageService, 'upload' | 'delete'>;
  /**
   * Write `content` and return a hash of the document's root right after the
   * write — what {@link readContentHash} returns while nobody else has
   * touched the document since.
   */
  writeContent: (documentId: string, content: SeedContent) => Promise<string>;
  /** Hash the document's root as it stands now (same serializer). */
  readContentHash: (
    documentId: string,
    kind: SeedContent['kind'],
  ) => Promise<string>;
  /** Reads `WAFFLEBASE_ADMIN_IDS` and `YORKIE_AUTH_WEBHOOK_ENFORCE`. */
  config: { get<T = string>(key: string): T | undefined };
  /** Measures elapsed time while waiting; never compared with Yorkie's. */
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface TemplateSyncOptions {
  authorId: number;
  /** When set, a seed document living in any other workspace is refused. */
  workspaceId?: string;
  /** How long to wait for a content write's `DocumentRootChanged` event. */
  eventTimeoutMs: number;
  pollIntervalMs: number;
  /**
   * Take over a listing published outside this command (one no seed record
   * owns — see `ownsListing`). Off by default: such a listing is skipped.
   */
  adopt?: boolean;
}

/** A step that cannot proceed; reported as the seed's outcome. */
class SeedStop extends Error {
  constructor(
    readonly result: 'skipped' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

/**
 * The listing fields `update()` takes, as far as the catalogue sets them.
 * `familyKey` is not a request field: it travels as `update()`'s in-process
 * `ListingWriteOptions`, and only `title`…`locale` are card fields.
 */
type CardFields = Partial<
  Pick<TemplateSeed, 'title' | 'description' | 'category' | 'tags'> & {
    locale: SeedLocale;
    familyKey: string;
  }
>;

/**
 * The fields where the listing differs from the catalogue — read from the
 * listing's own columns, so an edit made anywhere (the Share dialog
 * included) is seen. Tags compare after `normalizeTags`, which is what the
 * service stores; locale and family key compare against the seed's
 * effective values (`locale.ts`), so a seed that only states them through its
 * slug still drifts when the listing disagrees.
 */
export function cardDrift(
  listing: Pick<
    TemplateListing,
    'title' | 'description' | 'category' | 'tags' | 'locale' | 'familyKey'
  >,
  seed: TemplateSeed,
): CardFields {
  const drift: CardFields = {};
  const locale = seedLocale(seed);
  if (listing.locale !== locale) drift.locale = locale;
  const familyKey = seedFamilyKey(seed);
  if (listing.familyKey !== familyKey) drift.familyKey = familyKey;
  if (listing.title !== seed.title) drift.title = seed.title;
  if ((listing.description ?? null) !== (seed.description ?? null)) {
    drift.description = seed.description;
  }
  if ((listing.category ?? null) !== (seed.category ?? null)) {
    drift.category = seed.category;
  }
  const want = normalizeTags(seed.tags);
  if (
    want.length !== listing.tags.length ||
    want.some((tag, i) => tag !== listing.tags[i])
  ) {
    drift.tags = seed.tags;
  }
  return drift;
}

/**
 * The drifted fields a reviewer judges: the card minus `tags` and
 * `familyKey`, which steer discovery and are not `CARD_FIELDS`
 * (`template.service.ts`), so the service lets them change under review and
 * an approval does not attest to them.
 */
function reviewedFields(drift: CardFields): string[] {
  return Object.keys(drift).filter(
    (field) => field !== 'tags' && field !== 'familyKey',
  );
}

/** The data columns of a record, for re-saving it with one field changed. */
function pickRecord(
  r: TemplateSeedRecord,
): Omit<TemplateSeedRecord, 'documentId' | 'slug' | 'updatedAt'> {
  return {
    contentHash: r.contentHash,
    writtenHash: r.writtenHash,
    thumbnailHash: r.thumbnailHash,
    thumbnailId: r.thumbnailId,
    listingId: r.listingId,
    appliedAt: r.appliedAt,
  };
}

/**
 * Whether `record` describes `listing` — the listing instance, not merely the
 * document. A record names the listing it published or adopted; a different
 * id is a listing published since by somebody else (a manager publishing by
 * hand after our first publish failed, or after an unpublish, which leaves
 * the record behind). A record naming no listing is either a first publish of
 * ours that committed but crashed before recording the id, or one written
 * before the column existed; either way the listing shows the thumbnail that
 * record uploaded, which a hand-published listing never does (the Share
 * dialog uploads its own image).
 */
function ownsListing(
  record: Pick<TemplateSeedRecord, 'listingId' | 'thumbnailId'>,
  listing: Pick<TemplateListing, 'id' | 'thumbnailId'>,
): boolean {
  if (record.listingId !== null) return record.listingId === listing.id;
  return (
    record.thumbnailId !== null && record.thumbnailId === listing.thumbnailId
  );
}

export class TemplateSync {
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly deps: TemplateSyncDeps,
    private readonly options: TemplateSyncOptions,
  ) {
    this.now = deps.now ?? (() => new Date());
    this.sleep =
      deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.assertAuthorized();
  }

  /**
   * The gates `review(approve)` relies on its HTTP route for. The admin
   * allowlist is enforced by `AdminGuard` on the route, not inside
   * `TemplateService.review()`, so any in-process caller of this class has to
   * be held to it here — not only the CLI entry that happens to construct it.
   * Checked at construction (fail before touching anything) and again before
   * every seed, since a setting can change during a long run.
   */
  private assertAuthorized(): void {
    if (!adminIdsFrom(this.deps.config).has(this.options.authorId)) {
      throw new Error(
        `User ${this.options.authorId} is not in ${ADMIN_IDS_ENV}; ` +
          'only an admin may approve seeded templates.',
      );
    }
    assertPublicTierOpen();
    assertYorkieAuthEnforced(
      this.deps.config.get<string>('YORKIE_AUTH_WEBHOOK_ENFORCE'),
    );
  }

  /**
   * Bring one seed's listing in line with the catalogue. Never throws: a
   * failure is this seed's outcome, and the run moves on to the next one.
   */
  async syncOne(
    seed: TemplateSeed,
    thumbnail: SeedThumbnail,
  ): Promise<SyncOutcome> {
    try {
      const { result, detail } = await this.run(seed, thumbnail);
      return { slug: seed.slug, result, detail };
    } catch (err) {
      if (err instanceof SeedStop) {
        return { slug: seed.slug, result: err.result, detail: err.message };
      }
      return {
        slug: seed.slug,
        result: 'failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async run(
    seed: TemplateSeed,
    thumbnail: SeedThumbnail,
  ): Promise<{ result: SyncResult; detail: string }> {
    this.assertAuthorized();
    const { prisma } = this.deps;
    const { authorId } = this.options;
    const documentId = seedDocumentId(seed.slug);
    const doc = await prisma.document.findUnique({
      where: { id: documentId },
      omit: { fieldList: false },
    });
    this.assertSeedDocument(seed, doc);
    this.assertFieldList(seed);
    await this.assertManages(documentId);

    const contentHash = seedContentHash(seed.content, seed.fieldList);
    // The renderer echoes the content hash it was handed. A mismatch is a
    // picture of content the catalogue no longer holds, and publishing it
    // would be exactly the stale card this command exists to avoid.
    if (thumbnail.contentHash !== contentHash) {
      throw new SeedStop(
        'failed',
        'thumbnail was rendered from different content; re-run ' +
          '`template:dump` and `render:thumbnails`',
      );
    }

    let listing = await prisma.templateListing.findUnique({
      where: { documentId },
    });
    let record = await prisma.templateSeedRecord.findUnique({
      where: { documentId },
    });

    // A record without a listing is stale: the listing was unpublished (which
    // deletes the row and its preview link) since this command last ran, or a
    // first publish wrote its record and then failed or was interrupted
    // before `publish()` committed. Nothing it recorded still describes
    // anything, so it is discarded and the seed takes the first-publish path,
    // which overwrites it. Handled here rather than by
    // having `TemplateService.unpublish` know about seed records: the record
    // is this command's own bookkeeping, and the service should not grow a
    // dependency on an operator tool's table.
    if (!listing && record) record = null;

    // A takedown is terminal, and the operator path never reverses
    // moderation — not even by trying and letting the service refuse.
    if (listing?.status === 'removed') {
      throw new SeedStop('skipped', 'removed by a reviewer; left alone');
    }

    // Ownership is per listing: a record of ours on this document says
    // nothing about a listing somebody else published on it since. Such a
    // record is set aside here, and the listing is handled as one with no
    // record at all. A record that owns the listing only by its thumbnail
    // (no id yet) gets the id now, so later runs match it exactly.
    if (listing && record) {
      if (!ownsListing(record, listing)) {
        record = null;
      } else if (record.listingId === null) {
        record = await this.saveRecord(documentId, seed.slug, {
          ...pickRecord(record),
          listingId: listing.id,
        });
      }
    }

    // A listing with no record of ours was published outside this command —
    // by hand from the Share dialog, or by `register:templates` before the
    // seed kind was routed here. (Not by an interrupted first publish of
    // ours: that writes its record, with the uploaded thumbnail's id, before
    // `publish()`, and the check above recognises it.) Adopting it means
    // rewriting a live listing's card, content and thumbnail and re-approving
    // it, which takes a public listing out of the gallery until the approval
    // below lands — so it is an explicit operator act, `--adopt`. With it the
    // listing is treated as entirely changed and goes through the normal path
    // below; once that path has written a record, later runs need no flag.
    if (listing && !record && !this.options.adopt) {
      throw new SeedStop(
        'skipped',
        'published outside sync:templates; pass --adopt to take it over',
      );
    }
    const adopting = !!listing && !record;

    // No record, or no observed write of ours, counts as content changed: an
    // approval may only attest to content this command wrote and saw land.
    // A first publish therefore writes the catalogue content too, rather
    // than trusting whatever `seed:templates` (or anyone since) left there.
    let contentChanged =
      !record ||
      !record.appliedAt ||
      !record.writtenHash ||
      record.contentHash !== contentHash;
    // The list is not in the document's root, so the read-back below does not
    // see it. A row holding another one (a write that failed halfway, a
    // restored database) gets both written again, and so a new approval.
    if (
      stableStringify(doc.fieldList ?? null) !==
      stableStringify(seed.fieldList ?? null)
    ) {
      contentChanged = true;
    }
    // A seed document belongs to the catalogue, so one that no longer holds
    // what this command wrote is rewritten rather than reported on every run:
    // the stranger's edit is replaced, and what is then approved is the
    // catalogue's root, read back after our own write. Approving the
    // stranger's content stays refused (the read-back below). This also keeps
    // `unchanged` honest for a public listing whose edit event was missed.
    let rewroteForeignEdit = false;
    if (!contentChanged && listing && record) {
      const live = await this.deps.readContentHash(
        documentId,
        seed.content.kind,
      );
      if (live !== record.writtenHash) {
        contentChanged = true;
        rewroteForeignEdit = true;
      }
    }
    let applied: 'published' | 'updated' | null = null;

    if (!listing) {
      ({ listing, record } = await this.publish(documentId, seed, thumbnail));
      applied = 'published';
    } else {
      this.assertResubmittable(listing);

      // Card drift is read off the LISTING, not the record: the Share
      // dialog's `update()` edits these columns and never touches the
      // record, so a record-based check would report a hand-edited card as
      // unchanged. The record keeps only what nothing but this command
      // knows — which bytes it uploaded as which thumbnail id.
      const card = cardDrift(listing, seed);
      // Whether the listing's thumbnail is the one this command attached. A
      // different id means somebody else attached one since (an "Update
      // preview" from the dialog), or there is no record of ours at all.
      const ownThumbnail =
        !!record && record.thumbnailId === listing.thumbnailId;
      const thumbnailChanged =
        !ownThumbnail || record?.thumbnailHash !== thumbnail.sha256;

      if (Object.keys(card).length > 0 || thumbnailChanged) {
        // `assertCardEditable` freezes a card under review, and approving
        // first would publish a card the catalogue no longer describes.
        // Nothing this command may do resolves it; a reviewer's decision
        // (approve or reject) does, after which the next run applies the
        // catalogue's card. Tags and the family key are not card fields, so
        // a drift in only those is applied even while pending.
        if (listing.status === 'pending') {
          const reviewed = reviewedFields(card);
          if (reviewed.length > 0) {
            throw new SeedStop(
              'skipped',
              'pending review with a card this command has not applied ' +
                `(${reviewed.join(', ')}); decide it at /admin/templates, ` +
                'then run again',
            );
          }
          if (thumbnailChanged) {
            throw new SeedStop(
              'skipped',
              (ownThumbnail
                ? 'pending review with an older render of its thumbnail'
                : 'pending review with a thumbnail this command did not attach') +
                '; a card under review is frozen, so decide it at ' +
                '/admin/templates, then run again',
            );
          }
        }
        // Card before content: `update()` returns an approved listing to
        // `pending` synchronously, whereas a content write does so only when
        // its event lands — after which a card edit would be refused.
        const updated = await this.updateCard(listing, seed, thumbnail, {
          card,
          thumbnailChanged,
          record,
        });
        listing = updated.listing;
        record = updated.record;
        applied = 'updated';
      }
    }

    if (contentChanged) {
      // After the listing exists, so this write's event is recorded on it
      // (`TemplateReviewSyncService` keeps a watermark only for a document
      // with a listing). The baseline is read just before the write and is
      // compared only with Yorkie-issued instants — never with this
      // process's clock.
      const baseline = (await this.readListing(documentId)).contentChangedAt;
      const writtenHash = await this.deps.writeContent(
        documentId,
        seed.content,
      );
      // Written behind the content, so the listing never offers a new list on
      // the old text: a list whose lines do not match is reported as broken,
      // not filled. A failure here leaves the record as it was, and the next
      // run writes both again.
      if (seed.fieldList || doc.fieldList) {
        await prisma.document.update({
          where: { id: documentId },
          data: {
            fieldList: seed.fieldList
              ? (seed.fieldList as unknown as Prisma.InputJsonObject)
              : Prisma.DbNull,
          },
          select: { id: true },
        });
      }
      // Recorded before the wait with `appliedAt` cleared: a wait that times
      // out leaves nothing to attest, and the next run rewrites.
      record = await this.saveRecord(documentId, seed.slug, {
        contentHash,
        writtenHash,
        thumbnailHash: record?.thumbnailHash ?? thumbnail.sha256,
        thumbnailId: record?.thumbnailId ?? listing.thumbnailId,
        listingId: listing.id,
        appliedAt: null,
      });
      const observed = await this.awaitContentEvent(documentId, baseline);
      record = await this.saveRecord(documentId, seed.slug, {
        ...pickRecord(record),
        appliedAt: observed.contentChangedAt,
      });
      applied ??= 'updated';
    }

    // ---- Approval ----------------------------------------------------------
    // Only content this command wrote, and whose event it saw land, can be
    // attested. Without that there is nothing to approve.
    if (!record || !record.appliedAt || !record.writtenHash) {
      throw new SeedStop(
        'failed',
        'no observed content write to attest to; not approving',
      );
    }

    listing = await this.readListing(documentId);
    if (listing.status === 'removed') {
      throw new SeedStop('skipped', 'removed by a reviewer during the run');
    }
    this.assertResubmittable(listing);

    const healed =
      (adopting ? '; adopted a listing published outside this command' : '') +
      (rewroteForeignEdit
        ? '; the document had been edited outside this command and was rewritten'
        : '');
    if (listing.visibility === 'public' && listing.status === 'listed') {
      return applied
        ? {
            result: 'updated',
            detail: `applied; still public and listed${healed}`,
          }
        : { result: 'unchanged', detail: 'public and listed' };
    }

    // The watermark is read *before* the content, and approval echoes it.
    // An edit landing before the read below changes the content, which is
    // refused here; one whose event lands after it moves `contentChangedAt`
    // past this watermark, which `review()` refuses with a 409 (its
    // `contentAt` check and the conditional write behind it). An edit whose
    // event has not reached the backend when `review()` runs is the residual
    // window the design doc describes.
    const contentAt = listing.contentChangedAt;
    if (!contentAt) {
      throw new SeedStop('failed', 'the listing has no content watermark');
    }
    // An operator does not attest to content it did not write: the document
    // must still hold exactly what this command's write left there. This,
    // not the watermark, is what tells our own event from a stranger's — the
    // first advance after the write is not necessarily ours. A mismatch fails
    // this run; the next one rewrites the document (above) and tries again.
    const current = await this.deps.readContentHash(
      documentId,
      seed.content.kind,
    );
    if (current !== record.writtenHash) {
      throw new SeedStop(
        'failed',
        'edited by someone else during or after the sync: the document no ' +
          'longer holds what this command wrote; not approving (the next ' +
          'run rewrites it)',
      );
    }

    let submittedQuietly = false;
    try {
      if (listing.status !== 'pending') {
        // `listed` below the public tier (a first publish, or an interrupted
        // one) or `rejected`. Quiet: this run decides the submission itself,
        // and a queued notification per seed would bury the reviewers' bell.
        // If it then cannot, the catch below sends the notification it
        // skipped, so a submission is never left pending with nobody told.
        await this.deps.templates.submit(
          listing.id,
          authorId,
          { acceptLicense: true },
          { quiet: true },
        );
        submittedQuietly = true;
      }

      // Bind the approval to the card this run checked. The card was read
      // before `submit()`, and a manager could have edited it in between; a
      // pending card is frozen (`assertCardEditable`), so what is read here
      // is what `review()` will publish.
      const frozen = await this.readListing(documentId);
      if (
        frozen.status !== 'pending' ||
        reviewedFields(cardDrift(frozen, seed)).length > 0 ||
        frozen.thumbnailId !== record.thumbnailId
      ) {
        throw new SeedStop(
          'failed',
          'the card changed during the run, so it is not the card this ' +
            'command checked; not approving',
        );
      }

      // By listing id — never a title match — and echoing the watermark this
      // command observed, which `review()` re-checks under its own CAS.
      await this.deps.templates.review(listing.id, authorId, {
        decision: 'approve',
        contentAt: contentAt.toISOString(),
      });
    } catch (err) {
      if (submittedQuietly) {
        await this.deps.templates
          .notifyReviewQueued(listing.id, authorId)
          .catch(() => undefined);
      }
      throw err;
    }
    return {
      result: applied === 'published' ? 'published' : 'approved',
      detail:
        (applied ? `${applied} and approved` : 'approved (resumed)') + healed,
    };
  }

  /**
   * `--author` must manage the seeded document before anything touches it.
   * `publish`, `update` and `submit` each check this, but a seed whose card
   * needs no update reaches the content write — a whole-root replacement made
   * with the backend's own Yorkie identity — before any of them would.
   */
  private async assertManages(documentId: string): Promise<void> {
    try {
      await this.deps.templates.assertCanManage(
        documentId,
        this.options.authorId,
      );
    } catch (err) {
      throw new SeedStop(
        'failed',
        `--author ${this.options.authorId} cannot manage the seeded ` +
          `document: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private assertSeedDocument(
    seed: TemplateSeed,
    doc: DocumentModel | null,
  ): asserts doc is DocumentModel {
    if (!doc) {
      throw new SeedStop('skipped', 'not seeded; run `seed:templates` first');
    }
    if (doc.deletedAt) {
      throw new SeedStop('failed', 'the seeded document is in the trash');
    }
    if (
      this.options.workspaceId &&
      doc.workspaceId !== this.options.workspaceId
    ) {
      throw new SeedStop(
        'failed',
        `seeded into workspace ${doc.workspaceId}, not ${this.options.workspaceId}`,
      );
    }
    if (doc.type !== seed.content.kind) {
      throw new SeedStop(
        'failed',
        `the seeded document is a ${doc.type}, the catalogue says ${seed.content.kind}`,
      );
    }
  }

  /**
   * A list that does not fit the content would put answers in the wrong
   * place, so nothing of the seed is applied.
   */
  private assertFieldList(seed: TemplateSeed): void {
    if (!seed.fieldList) return;
    if (seed.content.kind !== 'doc') {
      throw new SeedStop('failed', 'only a doc seed can have a field list');
    }
    let problems: string[];
    try {
      problems = checkFieldList(
        seed.content.document,
        parseFieldList(seed.fieldList),
      );
    } catch (err) {
      problems = [err instanceof Error ? err.message : String(err)];
    }
    if (problems.length > 0) {
      throw new SeedStop(
        'failed',
        `invalid field list: ${problems.join('; ')}`,
      );
    }
  }

  /**
   * `submit()` refuses any listing that is already `public`, so a public
   * listing a reviewer rejected — re-review after an edit, then a rejection —
   * has no service path back to the gallery. Report it rather than fail at
   * the call.
   */
  private assertResubmittable(listing: TemplateListing): void {
    if (listing.visibility === 'public' && listing.status === 'rejected') {
      throw new SeedStop(
        'skipped',
        'public and rejected; the service cannot resubmit a public listing',
      );
    }
  }

  /**
   * First publish. The record is written *before* `publish()`: a listing
   * with no record is one this command leaves alone (published elsewhere),
   * so a publish that commits and is then interrupted must already have its
   * record, or every later run would skip the seed. It cannot name the
   * listing yet, so until the id is recorded right after `publish()` the
   * record owns whichever listing shows the thumbnail it uploaded
   * ({@link ownsListing}). A record whose publish never committed has no
   * listing, which the next run reads as stale and overwrites.
   */
  private async publish(
    documentId: string,
    seed: TemplateSeed,
    thumbnail: SeedThumbnail,
  ): Promise<{ listing: TemplateListing; record: TemplateSeedRecord }> {
    // The thumbnail goes in with the publish: after approval `thumbnailId`
    // would return the listing to review, and while pending it is refused.
    const thumbnailId = await this.upload(seed.slug, thumbnail);
    let record: TemplateSeedRecord;
    try {
      record = await this.saveRecord(documentId, seed.slug, {
        contentHash: '',
        writtenHash: '',
        thumbnailHash: thumbnail.sha256,
        thumbnailId,
        listingId: null,
        appliedAt: null,
      });
    } catch (err) {
      await this.discard(thumbnailId);
      throw err;
    }
    try {
      await this.deps.templates.publish(
        documentId,
        this.options.authorId,
        {
          title: seed.title,
          description: seed.description,
          category: seed.category,
          locale: seedLocale(seed),
          tags: seed.tags,
          thumbnailId,
          visibility: 'unlisted',
          acceptLicense: true,
        },
        { familyKey: seedFamilyKey(seed) },
      );
    } catch (err) {
      // As in `updateCard`: an error is not proof the publish did not
      // commit, so the upload is discarded only when a successful read shows
      // no listing attached to it. The record stays either way — with no
      // listing the next run discards it as stale.
      const shown = await this.deps.prisma.templateListing
        .findUnique({ where: { documentId } })
        .then((l) => ({ attached: l?.thumbnailId === thumbnailId }))
        .catch(() => null);
      if (shown && !shown.attached) await this.discard(thumbnailId);
      throw err;
    }
    // Re-read by document, so the listing found here is ours only if it
    // shows the thumbnail this publish just attached: a manager could have
    // replaced it in the gap. Anything else is left unnamed (the thumbnail
    // match then decides ownership next run) and this run goes no further.
    const listing = await this.readListing(documentId);
    if (listing.thumbnailId !== thumbnailId) {
      throw new SeedStop(
        'skipped',
        'the listing was replaced right after this publish; left alone',
      );
    }
    record = await this.saveRecord(documentId, seed.slug, {
      ...pickRecord(record),
      listingId: listing.id,
    });
    return { listing, record };
  }

  /**
   * Apply the catalogue's card (and thumbnail, when its bytes changed).
   *
   * The new thumbnail's id is recorded *before* `update()` attaches it: an
   * update that commits and is then interrupted would otherwise leave the
   * record naming the old id, and the next run would read our own attachment
   * as somebody else's — on a listing the update just returned to `pending`,
   * where that reading refuses the seed on every run.
   */
  private async updateCard(
    listing: TemplateListing,
    seed: TemplateSeed,
    thumbnail: SeedThumbnail,
    changed: {
      card: CardFields;
      thumbnailChanged: boolean;
      record: TemplateSeedRecord | null;
    },
  ): Promise<{ listing: TemplateListing; record: TemplateSeedRecord | null }> {
    const { documentId } = listing;
    const before = changed.record;
    let record = before;
    let thumbnailId: string | undefined;
    if (changed.thumbnailChanged) {
      thumbnailId = await this.upload(seed.slug, thumbnail);
      record = await this.saveRecord(documentId, seed.slug, {
        ...(before
          ? pickRecord(before)
          : { contentHash: '', writtenHash: '', appliedAt: null }),
        thumbnailHash: thumbnail.sha256,
        thumbnailId,
        // Ours (checked in `run`) or being adopted: either way, this listing.
        listingId: listing.id,
      });
    }
    try {
      // `update()`, not `publish()`: it never touches `shareLinkId`, so the
      // preview link already handed out survives, and it discards the old
      // thumbnail object itself.
      const { familyKey, ...card } = changed.card;
      await this.deps.templates.update(
        listing.id,
        this.options.authorId,
        { ...card, ...(thumbnailId ? { thumbnailId } : {}) },
        ...(familyKey !== undefined ? [{ familyKey }] : []),
      );
    } catch (err) {
      if (thumbnailId) {
        // An error is not proof the attachment did not commit. Only an
        // upload a *successful* read shows is not attached is ours to
        // discard; one it does show stays, and so does the record naming it.
        // A read that itself fails proves nothing either way, so it keeps the
        // upload: deleting a thumbnail the listing may show would leave it
        // pointing at a missing image, while keeping an unattached one costs
        // at most an orphaned object and a re-upload next run.
        let shown: { attached: boolean } | null = null;
        try {
          const now = await this.deps.prisma.templateListing.findUnique({
            where: { documentId },
          });
          shown = { attached: now?.thumbnailId === thumbnailId };
        } catch {
          shown = null;
        }
        if (shown && !shown.attached) await this.discard(thumbnailId);
        // The record written above names this listing. With a prior record
        // the listing was already ours, so it is put back only when the
        // upload is known not to be attached (after a failed read it stays,
        // or the next run would mistake our own attachment for a stranger's).
        // Without one this run was adopting, and a record surviving a failed
        // `--adopt` would hand the listing to the next plain run — so it is
        // removed unless the listing is seen showing the upload.
        // Best-effort: a restore that fails leaves the record as written.
        const restore = before
          ? shown && !shown.attached
            ? this.saveRecord(documentId, seed.slug, pickRecord(before))
            : null
          : !shown?.attached
            ? this.deps.prisma.templateSeedRecord.delete({
                where: { documentId },
              })
            : null;
        await restore?.catch(() => undefined);
      }
      throw err;
    }
    return { listing: await this.readListing(documentId), record };
  }

  /**
   * Wait for the `DocumentRootChanged` event of this command's own write: the
   * listing's `contentChangedAt` strictly advancing past `baseline`, the value
   * read just before the write. Both sides are Yorkie-issued instants, so the
   * sync host's clock never enters the comparison; this process's clock only
   * measures how long it has waited.
   *
   * The event is also what moves an approved listing back to `pending`
   * (`TemplateReviewSyncService`), so for a listing that was public and
   * listed the wait includes the status flip that follows the watermark in
   * the same request — approving before it would be undone by it.
   *
   * Fails closed: an event never observed (an unregistered event webhook)
   * leaves no watermark to attest to, so the seed is not approved.
   */
  private async awaitContentEvent(
    documentId: string,
    baseline: Date | null,
  ): Promise<TemplateListing & { contentChangedAt: Date }> {
    const advanced = (l: TemplateListing | null): boolean =>
      !!l?.contentChangedAt &&
      (baseline === null || l.contentChangedAt.getTime() > baseline.getTime());
    const deadline = this.now().getTime() + this.options.eventTimeoutMs;
    let last: TemplateListing | null = null;
    for (;;) {
      last = await this.deps.prisma.templateListing.findUnique({
        where: { documentId },
      });
      const flipped =
        !!last && !(last.visibility === 'public' && last.status === 'listed');
      if (advanced(last) && flipped) {
        return last as TemplateListing & { contentChangedAt: Date };
      }
      if (this.now().getTime() >= deadline) break;
      await this.sleep(this.options.pollIntervalMs);
    }
    throw new SeedStop(
      'failed',
      advanced(last)
        ? 'the content event landed but the listing never returned to review; ' +
          'not approving'
        : 'wrote the content but observed no DocumentRootChanged event within ' +
          `${Math.round(this.options.eventTimeoutMs / 1000)}s. Register the ` +
          'Yorkie event webhook (POST /internal/yorkie/events) on the project; ' +
          'without it nothing can be attested. Not approving; the next run ' +
          'rewrites and waits again',
    );
  }

  private async readListing(documentId: string): Promise<TemplateListing> {
    const listing = await this.deps.prisma.templateListing.findUnique({
      where: { documentId },
    });
    if (!listing) {
      throw new SeedStop('failed', 'the listing disappeared during the run');
    }
    return listing;
  }

  private async saveRecord(
    documentId: string,
    slug: string,
    data: Omit<TemplateSeedRecord, 'documentId' | 'slug' | 'updatedAt'>,
  ): Promise<TemplateSeedRecord> {
    return this.deps.prisma.templateSeedRecord.upsert({
      where: { documentId },
      create: { documentId, slug, ...data },
      update: data,
    });
  }

  private async upload(
    slug: string,
    thumbnail: SeedThumbnail,
  ): Promise<string> {
    const { id } = await this.deps.images.upload(
      thumbnail.bytes,
      thumbnail.mimeType,
      `${slug}.${thumbnail.mimeType === 'image/png' ? 'png' : 'webp'}`,
    );
    return id;
  }

  private async discard(thumbnailId: string): Promise<void> {
    await this.deps.images.delete(thumbnailId).catch(() => undefined);
  }
}
