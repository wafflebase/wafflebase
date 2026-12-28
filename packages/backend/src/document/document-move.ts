import { Document, Prisma } from '@prisma/client';
import type {
  ActorInput,
  WebhookEventBatch,
} from '../webhook/webhook-event.service';

/**
 * What a document takes with it when it changes workspace, and how the change
 * is reported. Shared by the two ways a document moves: on its own
 * (`DocumentService`) and inside a folder (`FolderService.moveToWorkspace`).
 */

/**
 * Forget that these documents are samples, for those leaving their
 * workspace. `sampleKey` is unique per workspace — the seed's idempotency key
 * for the workspace it seeded — so carried into a workspace with its own
 * sample it would refuse the move. Run it *before* the move, in the same
 * transaction. The query is lazy.
 */
export function dropSampleKeys(
  client: Prisma.TransactionClient,
  documentIds: string[],
  targetWorkspaceId: string,
): Prisma.PrismaPromise<Prisma.BatchPayload> {
  return client.document.updateMany({
    where: {
      id: { in: documentIds },
      workspaceId: { not: targetWorkspaceId },
      sampleKey: { not: null },
    },
    data: { sampleKey: null },
  });
}

/**
 * Re-point the template listings of moved documents at their new workspace.
 * `TemplateListing` keeps a denormalized copy of that workspace that cascades
 * on its delete, so a listing left behind by a move dies with the workspace
 * its document already left. The query is lazy; run it in the same
 * transaction as the move.
 */
export function moveListings(
  client: Prisma.TransactionClient,
  documentIds: string[],
  targetWorkspaceId: string,
): Prisma.PrismaPromise<Prisma.BatchPayload> {
  return client.templateListing.updateMany({
    where: { documentId: { in: documentIds } },
    data: { workspaceId: targetWorkspaceId },
  });
}

/**
 * The rename / move events one update produced. A cross-workspace move is
 * reported to both workspaces, each half filtered on its own folder and
 * describing only its own side: the source learns which of its folders the
 * document left, the destination which of its folders it entered, and
 * neither gets the other's folder names or links into it — a webhook's
 * owner need not be a member of the other workspace.
 */
export async function emitDocumentChange(
  batch: WebhookEventBatch,
  before: Document,
  after: Document,
  actorId: ActorInput,
): Promise<void> {
  if (before.title !== after.title) {
    await batch.emitDocumentEvent({
      type: 'document.renamed',
      actor: actorId,
      document: after,
    });
  }
  const crossWorkspace = before.workspaceId !== after.workspaceId;
  if (!crossWorkspace && before.folderId === after.folderId) return;

  const fromFolder = await batch.folderRef(before.folderId);
  const toFolder = await batch.folderRef(after.folderId);
  if (!crossWorkspace) {
    await batch.emitDocumentEvent({
      type: 'document.moved',
      actor: actorId,
      document: after,
      folder: toFolder,
      filterFolderId: [before.folderId, after.folderId],
      extra: { from_folder: fromFolder, to_folder: toFolder },
    });
    return;
  }
  const workspaces = {
    from_workspace_id: before.workspaceId,
    to_workspace_id: after.workspaceId,
  };
  // The source half is described as the source knew the document (its
  // title before any rename in the same request), with no folder and no
  // links: it is no longer in this workspace, and its new place is not
  // this workspace's business.
  await batch.emitDocumentEvent({
    type: 'document.moved',
    actor: actorId,
    document: before,
    folder: null,
    links: false,
    workspaceId: before.workspaceId,
    filterFolderId: before.folderId,
    extra: { from_folder: fromFolder, to_folder: null, ...workspaces },
  });
  await batch.emitDocumentEvent({
    type: 'document.moved',
    actor: actorId,
    document: after,
    folder: toFolder,
    workspaceId: after.workspaceId,
    filterFolderId: after.folderId,
    extra: { from_folder: null, to_folder: toFolder, ...workspaces },
  });
}
