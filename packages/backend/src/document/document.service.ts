import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Document, Prisma } from '@prisma/client';
import { documentEntry, documentMoveEntries } from '../audit/audit-entries';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from 'src/database/prisma.service';
import {
  dropSampleKeys,
  emitDocumentChange,
  moveListings,
} from './document-move';
import { assertFiledInWorkspace } from '../folder/folder-filing';
import { LIVE_DOCUMENT, TRASHED_DOCUMENT } from './live-document';
import {
  WebhookEventService,
  writeWithEvents,
} from '../webhook/webhook-event.service';
import type { DocumentSource } from '../webhook/webhook.types';

/**
 * The interactive-transaction timeout for a bulk write of `count` documents
 * that emits webhook events: Prisma's 5 s default, plus 10 ms a document for
 * the per-document update that cannot be batched.
 */
function bulkTimeoutMs(count: number): number {
  return 5_000 + count * 10;
}

/**
 * Who a document write is attributed to in its webhook event: the acting
 * user's id, or `null` for a write with no person behind it.
 */
export type DocumentActor = number | null;

/** The ids of the updates that name a workspace, per workspace named. */
function idsByTargetWorkspace(
  updates: Array<{ id: string; data: Prisma.DocumentUpdateInput }>,
): Array<[workspaceId: string, ids: string[]]> {
  const byWorkspace = new Map<string, string[]>();
  for (const u of updates) {
    const workspaceId = u.data.workspace?.connect?.id;
    if (!workspaceId) continue;
    byWorkspace.set(workspaceId, [
      ...(byWorkspace.get(workspaceId) ?? []),
      u.id,
    ]);
  }
  return [...byWorkspace];
}

/**
 * What `createDocument` reports as `document.created`. `null` means the
 * caller emits the event itself, once the document is complete — the copy
 * path, whose row is rolled back if the content copy fails.
 */
export type DocumentCreatedEvent = {
  actorId: DocumentActor;
  source: DocumentSource;
} | null;

/**
 * Author fields surfaced on the documents-list rows. `select`ed (not the
 * whole User) so we never leak auth-provider internals to the client.
 */
export const documentListInclude = {
  author: { select: { id: true, username: true, photo: true } },
} satisfies Prisma.DocumentInclude;

export type DocumentWithAuthor = Prisma.DocumentGetPayload<{
  include: typeof documentListInclude;
}>;

/**
 * Document persistence. Every read here returns **live** documents only
 * (`LIVE_DOCUMENT`, see `live-document.ts`): a trashed row answers as if it
 * did not exist. The trash routes are the only callers that see trashed rows,
 * and they say so by name — {@link documentIncludingTrashed},
 * {@link trashedDocument} and {@link listTrash}.
 */
@Injectable()
export class DocumentService {
  constructor(
    private prisma: PrismaService,
    // Required, unlike the next one: a module that provides this service
    // without `AuditModule` must fail to boot, not go unrecorded.
    private readonly audit: AuditService,
    // Optional only so hand-built instances in tests keep compiling; the app
    // always provides it (`DocumentModule` imports `WebhookEventModule`).
    @Optional() private readonly webhookEvents?: WebhookEventService,
  ) {}

  /** A live document, or `null` when it is missing or in the trash. */
  async document(
    postWhereUniqueInput: Prisma.DocumentWhereUniqueInput,
  ): Promise<Document | null> {
    return this.prisma.document.findUnique({
      where: { ...postWhereUniqueInput, ...LIVE_DOCUMENT },
    });
  }

  /**
   * A document whether live or trashed. Only for the trash routes (restore,
   * and re-reading a row just trashed), which must reach a row every other
   * path hides.
   */
  async documentIncludingTrashed(
    where: Prisma.DocumentWhereUniqueInput,
  ): Promise<Document | null> {
    return this.prisma.document.findUnique({ where });
  }

  /**
   * The document's field list as stored
   * (docs/design/docs/docs-fillable-forms.md), or `null`. Every other query
   * omits the column.
   */
  async fieldList(id: string): Promise<Prisma.JsonValue> {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      select: { fieldList: true },
    });
    return doc?.fieldList ?? null;
  }

  /** Whether a blob is a document of its own, trashed ones included. */
  async ownsFile(fileId: string): Promise<boolean> {
    return (await this.prisma.document.count({ where: { fileId } })) > 0;
  }

  async getDocumentOrThrow(
    where: Prisma.DocumentWhereUniqueInput,
  ): Promise<Document> {
    const doc = await this.document(where);
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }

  async documents(params: {
    skip?: number;
    take?: number;
    cursor?: Prisma.DocumentWhereUniqueInput;
    where?: Prisma.DocumentWhereInput;
    orderBy?:
      | Prisma.DocumentOrderByWithRelationInput
      | Prisma.DocumentOrderByWithRelationInput[];
  }): Promise<Document[]> {
    const { skip, take, cursor, where, orderBy } = params;
    return this.prisma.document.findMany({
      skip,
      take,
      cursor,
      where: { ...where, ...LIVE_DOCUMENT },
      orderBy,
    });
  }

  /**
   * Like {@link documents} but eager-loads the author for the documents-list
   * "Owner" column. Kept separate so callers that don't need the join
   * (e.g. the REST v1 listing) stay lean.
   */
  async listDocumentsWithAuthor(params: {
    skip?: number;
    take?: number;
    cursor?: Prisma.DocumentWhereUniqueInput;
    where?: Prisma.DocumentWhereInput;
    orderBy?:
      | Prisma.DocumentOrderByWithRelationInput
      | Prisma.DocumentOrderByWithRelationInput[];
  }): Promise<DocumentWithAuthor[]> {
    const { skip, take, cursor, where, orderBy } = params;
    return this.prisma.document.findMany({
      skip,
      take,
      cursor,
      where: { ...where, ...LIVE_DOCUMENT },
      orderBy,
      include: documentListInclude,
    });
  }

  /**
   * The trashed documents of one workspace, most recently trashed first —
   * the one list that shows what every other list hides.
   */
  async listTrash(workspaceId: string): Promise<DocumentWithAuthor[]> {
    return this.prisma.document.findMany({
      where: { workspaceId, ...TRASHED_DOCUMENT },
      orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
      include: documentListInclude,
    });
  }

  /**
   * Create a document row, emitting `document.created` in the same
   * transaction unless `event` is `null` (see {@link DocumentCreatedEvent}).
   * The parameter is required so a new creation path has to decide.
   */
  async createDocument(
    data: Prisma.DocumentCreateInput,
    event: DocumentCreatedEvent,
  ): Promise<Document> {
    const write = async (tx: Prisma.TransactionClient) => {
      const doc = await tx.document.create({ data });
      if (data.folder) {
        await assertFiledInWorkspace(tx, doc.folderId, doc.workspaceId);
      }
      if (event) await this.emitCreated(tx, doc, event);
      return doc;
    };
    // The folder check must be able to undo the create.
    return data.folder
      ? this.prisma.$transaction(write)
      : writeWithEvents(this.prisma, this.webhookEvents, write);
  }

  /**
   * `document.created` for a document a caller finished building outside
   * {@link createDocument} — a copy, once its content has landed.
   */
  async emitDocumentCreated(
    doc: Document,
    event: NonNullable<DocumentCreatedEvent>,
  ): Promise<void> {
    if (!this.webhookEvents?.enabled) return;
    await this.prisma.$transaction((tx) => this.emitCreated(tx, doc, event));
  }

  private async emitCreated(
    tx: Prisma.TransactionClient,
    doc: Document,
    event: NonNullable<DocumentCreatedEvent>,
  ): Promise<void> {
    await this.webhookEvents?.emitDocumentEvent(tx, {
      type: 'document.created',
      actor: event.actorId,
      document: doc,
      extra: { source: event.source },
    });
  }

  /**
   * Rename and/or move one document. Emits `document.renamed` when the title
   * changed and `document.moved` when its folder or workspace did — read
   * against the row as it was, so a PATCH that repeats the current value
   * reports nothing.
   */
  async updateDocument(
    params: {
      where: Prisma.DocumentWhereUniqueInput;
      data: Prisma.DocumentUpdateInput;
    },
    actorId: DocumentActor,
  ): Promise<Document> {
    const { data, where } = params;
    // A real metadata update (rename, move) is a modification, so advance
    // `updatedAt` — content edits arrive via the Yorkie webhook, but title/
    // workspace changes never touch Yorkie and would otherwise leave the doc
    // stuck at its old "Last modified" time and list position. Skip the bump
    // when there is nothing to update, so an empty / no-op PATCH does not
    // spuriously re-sort the document to the top of the list.
    const nextData =
      Object.keys(data).length > 0 ? { ...data, updatedAt: new Date() } : data;
    const moves = !!(data.workspace || data.folder);
    const write = async (tx: Prisma.TransactionClient) => {
      const before =
        moves || this.webhookEvents?.enabled
          ? await tx.document.findUnique({ where })
          : null;
      const targetWorkspaceId = data.workspace?.connect?.id;
      if (targetWorkspaceId && where.id) {
        await dropSampleKeys(tx, [where.id], targetWorkspaceId);
      }
      const after = await tx.document.update({ data: nextData, where });
      if (targetWorkspaceId) {
        await moveListings(tx, [after.id], targetWorkspaceId);
      }
      if (moves) {
        await assertFiledInWorkspace(tx, after.folderId, after.workspaceId);
      }
      if (before && moves) {
        await this.audit.recordMany(
          await documentMoveEntries(tx, [{ before, after }], actorId),
          tx,
        );
      }
      if (before && this.webhookEvents?.enabled) {
        const batch = this.webhookEvents.batch(tx);
        await emitDocumentChange(batch, before, after, actorId);
        await batch.flush();
      }
      return after;
    };
    // A move also writes the sample key and listing and checks the folder,
    // so it needs a transaction even when no webhook event does.
    return moves
      ? this.prisma.$transaction(write)
      : writeWithEvents(this.prisma, this.webhookEvents, write);
  }

  /**
   * Apply a set of document updates in a single transaction, bumping each
   * document's `updatedAt` (matching {@link updateDocument}). Used by the bulk
   * move endpoint so N relocations are atomic. Validation of who may move what
   * happens in the controller before this runs.
   */
  async moveDocuments(
    updates: Array<{ id: string; data: Prisma.DocumentUpdateInput }>,
    actorId: DocumentActor,
  ): Promise<number> {
    if (updates.length === 0) return 0;
    const at = new Date();
    const events = this.webhookEvents?.enabled ? this.webhookEvents : null;
    const byTarget = idsByTargetWorkspace(updates);
    // One `document.moved` per document, inside the move's transaction. The
    // rows before the move are read in one query and the events written in
    // one batch, so the per-document cost is the update itself; the
    // timeout still grows with the batch, since that much cannot shrink.
    await this.prisma.$transaction(
      async (tx) => {
        const beforeRows = await tx.document.findMany({
          where: { id: { in: updates.map((u) => u.id) } },
        });
        const before = new Map(beforeRows.map((d) => [d.id, d]));
        for (const [workspaceId, ids] of byTarget) {
          await dropSampleKeys(tx, ids, workspaceId);
        }
        const moved: Document[] = [];
        for (const u of updates) {
          moved.push(
            await tx.document.update({
              where: { id: u.id },
              data: { ...u.data, updatedAt: at },
            }),
          );
        }
        for (const [workspaceId, ids] of byTarget) {
          await moveListings(tx, ids, workspaceId);
        }
        // A bulk move has one destination, so this is one read, not N.
        const filed = new Map(
          moved.map((d) => [`${d.workspaceId}/${d.folderId}`, d]),
        );
        for (const { folderId, workspaceId } of filed.values()) {
          await assertFiledInWorkspace(tx, folderId, workspaceId);
        }
        await this.audit.recordMany(
          await documentMoveEntries(
            tx,
            moved.flatMap((after) => {
              const prior = before.get(after.id);
              return prior ? [{ before: prior, after }] : [];
            }),
            actorId,
          ),
          tx,
        );
        if (events) {
          const batch = events.batch(tx);
          await batch.preloadFolders(beforeRows.map((d) => d.folderId));
          for (const after of moved) {
            const prior = before.get(after.id);
            if (prior) await emitDocumentChange(batch, prior, after, actorId);
          }
          await batch.flush();
        }
      },
      { timeout: bulkTimeoutMs(updates.length) },
    );
    return updates.length;
  }

  /**
   * Move live documents to the trash. Already-trashed ids are left alone so
   * a repeated request does not reset when they were trashed. Blobs are kept:
   * a trashed document can be restored, so its bytes must survive.
   * `updatedAt` is not touched — trashing is not an edit, and a restored
   * document should sort where it did before.
   */
  async trashDocuments(ids: string[], actorId: DocumentActor): Promise<number> {
    if (ids.length === 0) return 0;
    const deletedAt = new Date();
    const events = this.webhookEvents?.enabled ? this.webhookEvents : null;
    // One compare-and-set that returns what it trashed, so
    // `document.trashed` is audited and emitted exactly for the rows this
    // call trashed — never for one a concurrent request got to first — and a
    // bulk trash costs a constant number of statements however many ids it
    // names. One audit row and one event per document, bulk or not.
    return this.prisma.$transaction(async (tx) => {
      const trashed = await tx.document.updateManyAndReturn({
        where: { id: { in: ids }, ...LIVE_DOCUMENT },
        data: { deletedAt },
      });
      await this.audit.recordMany(
        trashed.map((doc) => documentEntry('document.trashed', doc, actorId)),
        tx,
      );
      if (events) {
        const batch = events.batch(tx);
        await batch.preloadFolders(trashed.map((d) => d.folderId));
        for (const doc of trashed) {
          await batch.emitDocumentEvent({
            type: 'document.trashed',
            actor: actorId,
            document: doc,
          });
        }
        await batch.flush();
      }
      return trashed.length;
    });
  }

  /**
   * Bring a trashed document back. Returns `null` when the id is missing or
   * not in the trash. Its folder needs no handling here: deleting a folder
   * already `SetNull`s `folderId` on every document in it (trashed ones
   * included), so a document whose folder is gone returns to the root.
   */
  async restoreDocument(
    id: string,
    actorId: DocumentActor,
  ): Promise<Document | null> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.document.updateMany({
        where: { id, ...TRASHED_DOCUMENT },
        data: { deletedAt: null },
      });
      if (count === 0) return null;
      const doc = await tx.document.findUnique({
        where: { id, ...LIVE_DOCUMENT },
      });
      if (doc) {
        await this.audit.record(
          documentEntry('document.restored', doc, actorId),
          tx,
        );
        await this.webhookEvents?.emitDocumentEvent(tx, {
          type: 'document.restored',
          actor: actorId,
          document: doc,
        });
      }
      return doc;
    });
  }

  /**
   * Unconditionally delete a document row. Not a trash route: it is the
   * rollback for a copy whose content write failed, which must remove the
   * half-made row it just created, so nothing is audited: the document never
   * existed for anybody. User-facing permanent deletes go through
   * {@link purgeTrashedDocument}, which can only reach the trash.
   */
  async deleteDocument(
    where: Prisma.DocumentWhereUniqueInput,
  ): Promise<Document> {
    return this.prisma.document.delete({
      where,
    });
  }

  /**
   * A trashed document, or `null` when it is missing or live. The read half
   * of a permanent delete: only something already in the trash may be
   * destroyed (docs/design/document-trash.md).
   */
  async trashedDocument(
    where: Prisma.DocumentWhereUniqueInput,
  ): Promise<Document | null> {
    return this.prisma.document.findUnique({
      where: { ...where, ...TRASHED_DOCUMENT },
    });
  }

  /**
   * Permanently delete one document, **only if it is still in the trash**.
   * The `deletedAt IS NOT NULL` condition is part of the write itself, so it
   * is a compare-and-set: a collaborator who restored the document after the
   * caller read the trash list wins, and the now-live document survives.
   * Returns whether a row was deleted — the caller must only clean up the
   * blob when it was.
   */
  async purgeTrashedDocument(
    id: string,
    actorId: DocumentActor,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // `document.deleted` describes a row that is about to stop existing, so
      // it is read first, and reported only if the delete won.
      const doc = await tx.document.findUnique({
        where: { id, ...TRASHED_DOCUMENT },
      });
      const { count } = await tx.document.deleteMany({
        where: { id, ...TRASHED_DOCUMENT },
      });
      if (count > 0 && doc) {
        await this.audit.record(
          documentEntry('document.deleted', doc, actorId),
          tx,
        );
        await this.webhookEvents?.emitDocumentEvent(tx, {
          type: 'document.deleted',
          actor: actorId,
          document: doc,
        });
      }
      return count > 0;
    });
  }

  /**
   * {@link purgeTrashedDocument} for many ids. Each id is its own
   * compare-and-set, so the result names exactly the ids that were destroyed
   * — an id restored mid-request is left live and left out of the result, and
   * its blob is never touched. Blob cleanup for file-backed types (pdf /
   * image / file) is done best-effort by the controller after this returns.
   * Each destroyed id emits its own `document.deleted`.
   */
  async purgeTrashedDocuments(
    ids: string[],
    actorId: DocumentActor,
  ): Promise<string[]> {
    const purged: string[] = [];
    for (const id of ids) {
      if (await this.purgeTrashedDocument(id, actorId)) purged.push(id);
    }
    return purged;
  }

  /**
   * Point a live document at a new pair of thumbnail renditions
   * (docs/design/document-thumbnails.md) and stamp `thumbnailAt`. Returns the
   * updated row and the blob ids it replaced, which the caller deletes — or
   * `null` when the document is missing or trashed, in which case the caller
   * discards the blobs it just stored.
   *
   * The row is locked while the old ids are read, so two concurrent uploads
   * serialize: each sees the other's ids as "previous" and no rendition is
   * orphaned. Deliberately leaves `updatedAt` alone and emits no webhook
   * event — a preview is derived from the content, not an edit to it.
   */
  async setThumbnail(
    id: string,
    thumbnail: { smId: string; lgId: string; hash: string },
  ): Promise<{ doc: Document; previous: string[] } | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { thumbnailSmId: string | null; thumbnailLgId: string | null }[]
      >`
        SELECT "thumbnailSmId", "thumbnailLgId"
        FROM "Document"
        WHERE id = ${id} AND "deletedAt" IS NULL
        FOR UPDATE`;
      if (rows.length === 0) return null;
      const doc = await tx.document.update({
        where: { id },
        data: {
          thumbnailSmId: thumbnail.smId,
          thumbnailLgId: thumbnail.lgId,
          thumbnailHash: thumbnail.hash,
          thumbnailAt: new Date(),
        },
      });
      const previous = [rows[0].thumbnailSmId, rows[0].thumbnailLgId].filter(
        (prev): prev is string =>
          !!prev && prev !== thumbnail.smId && prev !== thumbnail.lgId,
      );
      return { doc, previous };
    });
  }

  /**
   * Point a live document at a new share card
   * (docs/design/share-link-previews.md) with the client's `key` for it, and
   * stamp `shareCardAt`. Returns the updated row and the blob id it replaced
   * (to delete), or `null` when the document is missing or trashed, in which
   * case the caller discards the blob it just stored.
   *
   * Locks the row like {@link setThumbnail}, so concurrent uploads serialize
   * and never orphan a card, and likewise leaves `updatedAt` alone and emits
   * no webhook event.
   */
  async setShareCard(
    id: string,
    card: { blobId: string; key: string },
  ): Promise<{ doc: Document; previous: string[] } | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ shareCardId: string | null }[]>`
        SELECT "shareCardId"
        FROM "Document"
        WHERE id = ${id} AND "deletedAt" IS NULL
        FOR UPDATE`;
      if (rows.length === 0) return null;
      const doc = await tx.document.update({
        where: { id },
        data: {
          shareCardId: card.blobId,
          shareCardKey: card.key,
          shareCardAt: new Date(),
        },
      });
      const prev = rows[0].shareCardId;
      return { doc, previous: prev && prev !== card.blobId ? [prev] : [] };
    });
  }

  /**
   * Advance a document's `updatedAt` to `at`, but only if it moves the time
   * forward. Used by the Yorkie `DocumentRootChanged` event webhook, whose
   * delivery is at-least-once, unordered, and retried — so this must be
   * idempotent and monotonic. A missing document (deleted, or a key we don't
   * track) is a silent no-op. Returns the number of rows updated (0 or 1).
   */
  async touchUpdatedAt(id: string, at: Date): Promise<number> {
    const { count } = await this.prisma.document.updateMany({
      where: { id, updatedAt: { lt: at } },
      data: { updatedAt: at },
    });
    return count;
  }
}
