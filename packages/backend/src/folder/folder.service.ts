import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Folder, Prisma } from '@prisma/client';
import { PrismaService } from 'src/database/prisma.service';
import { isDocumentManager } from '../document/document-access';
import {
  dropSampleKeys,
  emitDocumentChange,
  moveListings,
} from '../document/document-move';
import { LIVE_DOCUMENT, TRASHED_DOCUMENT } from '../document/live-document';
import { assertFiledInWorkspace } from './folder-filing';
import {
  WebhookEventService,
  writeWithEvents,
} from '../webhook/webhook-event.service';

/**
 * A workspace move is a fixed number of statements however large the folder,
 * but those statements grow with it, so allow more than Prisma's 5 s default.
 */
const MOVE_TIMEOUT_MS = 30_000;

/** `2 documents`, `1 folder`, or `null` for none. */
function countOf(n: number, noun: string): string | null {
  return n === 0 ? null : `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * Folder writes emit `folder.created` / `folder.updated` / `folder.deleted`
 * in the write's own transaction, attributed to `actorId`. Deleting a folder
 * reports that folder only: the sub-folders the schema cascades and the
 * documents it `SetNull`s back to the root emit nothing
 * (docs/design/webhooks.md § Event catalog). `actorId` defaults to `null`
 * (no actor) only for the integration suites that call these directly; every
 * route passes the caller.
 */
@Injectable()
export class FolderService {
  constructor(
    private prisma: PrismaService,
    private readonly webhookEvents: WebhookEventService,
  ) {}

  listByWorkspace(workspaceId: string) {
    return this.prisma.folder.findMany({
      where: { workspaceId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        parentId: true,
        authorID: true,
        createdAt: true,
      },
    });
  }

  getById(id: string): Promise<Folder | null> {
    return this.prisma.folder.findUnique({ where: { id } });
  }

  create(
    data: {
      name: string;
      workspaceId: string;
      parentId: string | null;
      authorID: number;
    },
    actorId: number | null = null,
  ): Promise<Folder> {
    return this.prisma.$transaction(async (tx) => {
      const folder = await tx.folder.create({ data });
      await assertFiledInWorkspace(tx, folder.parentId, folder.workspaceId);
      await this.webhookEvents.emitFolderEvent(tx, {
        type: 'folder.created',
        actor: actorId,
        folder,
      });
      return folder;
    });
  }

  /** A rename or re-parent; an update that changes nothing emits nothing. */
  update(
    id: string,
    data: { name?: string; parentId?: string | null },
    actorId: number | null = null,
  ): Promise<Folder> {
    return this.prisma.$transaction(async (tx) => {
      const before = this.webhookEvents.enabled
        ? await tx.folder.findUnique({ where: { id } })
        : null;
      const folder = await tx.folder.update({ where: { id }, data });
      if (data.parentId !== undefined) {
        await assertFiledInWorkspace(tx, folder.parentId, folder.workspaceId);
      }
      if (
        before &&
        (before.name !== folder.name || before.parentId !== folder.parentId)
      ) {
        await this.webhookEvents.emitFolderEvent(tx, {
          type: 'folder.updated',
          actor: actorId,
          folder,
        });
      }
      return folder;
    });
  }

  /**
   * Move a folder, every folder under it and their documents to another
   * workspace, keeping the tree. All or nothing: moving something out of a
   * workspace takes it away from that workspace's members, so the caller must
   * manage every folder and document that would go, and one they do not
   * manage refuses the move. (Within a workspace nobody loses access, so there
   * only the folder itself is checked.)
   *
   * Trashed documents stay in the workspace they were trashed in and lose
   * their folder, as when the folder is deleted; they neither move nor refuse
   * the move. Documents keep `updatedAt`: the folder moved, nobody edited them.
   *
   * To webhooks the folder leaves one workspace (`folder.deleted`) and appears
   * in the other (`folder.created`); sub-folders emit nothing, and each
   * document reports `document.moved` to both sides.
   */
  moveToWorkspace(
    { id, workspaceId: sourceId }: Pick<Folder, 'id' | 'workspaceId'>,
    target: {
      workspaceId: string;
      parentId: string | null;
      name?: string;
      /** The caller and their role in the source workspace. */
      actor: { userId: number; role: string };
    },
  ): Promise<Folder> {
    const { userId, role } = target.actor;
    return this.prisma.$transaction(
      async (tx) => {
        // Locked, so whatever is being filed into the subtree meanwhile
        // waits for the move, then finds the folder gone
        // (`assertFiledInWorkspace`).
        const folders = await tx.$queryRaw<
          Array<Pick<Folder, 'id' | 'authorID'>>
        >`
          SELECT "id", "authorID" FROM "Folder"
          WHERE "id" IN (
            WITH RECURSIVE subtree AS (
              SELECT f."id" FROM "Folder" f
              WHERE f."id" = ${id} AND f."workspaceId" = ${sourceId}
              UNION
              SELECT c."id" FROM "Folder" c
              JOIN subtree s ON c."parentId" = s."id"
              WHERE c."workspaceId" = ${sourceId}
            )
            SELECT "id" FROM subtree
          )
          ORDER BY "id"
          FOR UPDATE`;
        if (folders.length === 0) {
          throw new NotFoundException('Folder not found');
        }
        const folderIds = folders.map((f) => f.id);
        const inSubtree = {
          workspaceId: sourceId,
          folderId: { in: folderIds },
        } satisfies Prisma.DocumentWhereInput;
        // Locked too, so none is refiled or trashed between here and the
        // writes below.
        await tx.$queryRaw`
          SELECT "id" FROM "Document"
          WHERE "workspaceId" = ${sourceId}
            AND "folderId" IN (${Prisma.join(folderIds)})
          ORDER BY "id"
          FOR UPDATE`;
        const documents = await tx.document.findMany({
          where: { ...inSubtree, ...LIVE_DOCUMENT },
        });

        const blocked = (rows: Array<{ authorID: number | null }>) =>
          rows.filter((r) => !isDocumentManager(role, r.authorID, userId))
            .length;
        const refused = [
          countOf(blocked(documents), 'document'),
          countOf(blocked(folders), 'folder'),
        ].filter((part) => part !== null);
        if (refused.length > 0) {
          throw new ForbiddenException(
            `This folder contains ${refused.join(' and ')} you do not own. ` +
              'Ask the workspace owner to move it.',
          );
        }
        if (target.parentId !== null) {
          await this.assertSameWorkspace(
            target.parentId,
            target.workspaceId,
            tx,
          );
        }

        const before = await tx.folder.findUniqueOrThrow({ where: { id } });
        const documentIds = documents.map((d) => d.id);
        await tx.document.updateMany({
          where: { ...inSubtree, ...TRASHED_DOCUMENT },
          data: { folderId: null },
        });
        await dropSampleKeys(tx, documentIds, target.workspaceId);
        await tx.document.updateMany({
          where: { id: { in: documentIds } },
          data: { workspaceId: target.workspaceId },
        });
        await moveListings(tx, documentIds, target.workspaceId);
        await tx.folder.updateMany({
          where: { id: { in: folderIds } },
          data: { workspaceId: target.workspaceId },
        });
        const after = await tx.folder.update({
          where: { id },
          data: { parentId: target.parentId, name: target.name },
        });
        await assertFiledInWorkspace(tx, after.parentId, after.workspaceId);

        if (this.webhookEvents.enabled) {
          await this.webhookEvents.emitFolderEvent(tx, {
            type: 'folder.deleted',
            actor: userId,
            folder: before,
          });
          await this.webhookEvents.emitFolderEvent(tx, {
            type: 'folder.created',
            actor: userId,
            folder: after,
          });
          const batch = this.webhookEvents.batch(tx);
          await batch.preloadFolders(folderIds);
          for (const doc of documents) {
            await emitDocumentChange(
              batch,
              doc,
              { ...doc, workspaceId: target.workspaceId },
              userId,
            );
          }
          await batch.flush();
        }
        return after;
      },
      { timeout: MOVE_TIMEOUT_MS },
    );
  }

  delete(id: string, actorId: number | null = null): Promise<Folder> {
    return writeWithEvents(this.prisma, this.webhookEvents, async (tx) => {
      const folder = await tx.folder.delete({ where: { id } });
      await this.webhookEvents.emitFolderEvent(tx, {
        type: 'folder.deleted',
        actor: actorId,
        folder,
      });
      return folder;
    });
  }

  async assertNoCycle(
    folderId: string,
    newParentId: string | null,
  ): Promise<void> {
    if (newParentId === null) return;
    const visited = new Set<string>();
    let cursor: string | null = newParentId;
    while (cursor) {
      if (cursor === folderId) {
        throw new BadRequestException(
          'Cannot move a folder into itself or one of its descendants',
        );
      }
      if (visited.has(cursor)) break; // defensive: stop on any pre-existing cycle
      visited.add(cursor);
      const parent: { parentId: string | null } | null =
        await this.prisma.folder.findUnique({
          where: { id: cursor },
          select: { parentId: true },
        });
      cursor = parent?.parentId ?? null;
    }
  }

  async assertSameWorkspace(
    folderId: string,
    workspaceId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const folder = await client.folder.findUnique({
      where: { id: folderId },
      select: { workspaceId: true },
    });
    if (!folder || folder.workspaceId !== workspaceId) {
      throw new BadRequestException('Folder must belong to the same workspace');
    }
  }
}
