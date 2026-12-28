import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Refuse a write that left a document or sub-folder in a folder of another
 * workspace, where neither workspace would list it. Call it **after** the write
 * and in its transaction, so a refusal rolls the write back.
 *
 * `FolderService.assertSameWorkspace` answers the ordinary mistake before the
 * write, but a folder can change workspace between that check and the write
 * (`FolderService.moveToWorkspace`). That move holds the folder's row lock and
 * the write's foreign key waits for it, so what this reads afterwards is where
 * the folder ended up.
 */
export async function assertFiledInWorkspace(
  tx: Prisma.TransactionClient,
  folderId: string | null,
  workspaceId: string,
): Promise<void> {
  if (folderId === null) return;
  const folder = await tx.folder.findUnique({
    where: { id: folderId },
    select: { workspaceId: true },
  });
  if (folder?.workspaceId !== workspaceId) {
    throw new BadRequestException('Folder must belong to the same workspace');
  }
}
