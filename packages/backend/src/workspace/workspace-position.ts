import type { Prisma } from '@prisma/client';

/**
 * The `position` a new membership of `userId` takes: one past their last
 * workspace, so a joined or created workspace lands at the end of their own
 * list (0 when they have none). Call it with the transaction that creates
 * the membership. Two joins racing for the same person can tie; ordering
 * falls back to `joinedAt`, and the next reorder rewrites both.
 */
export async function nextWorkspacePosition(
  tx: Prisma.TransactionClient,
  userId: number,
): Promise<number> {
  const { _max } = await tx.workspaceMember.aggregate({
    where: { userId },
    _max: { position: true },
  });
  return _max.position === null ? 0 : _max.position + 1;
}
