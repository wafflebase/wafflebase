import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

/**
 * Block lookups, as plain functions over Prisma so chat can enforce a block
 * without importing the moderation module (which imports chat). See
 * docs/design/report-and-block.md § Enforcement of a block.
 */

/** Of `authorIds`, the ones `viewerId` has blocked. */
export async function blockedByViewer(
  prisma: PrismaService,
  viewerId: number,
  authorIds: number[],
): Promise<Set<number>> {
  const ids = [...new Set(authorIds)].filter((id) => id !== viewerId);
  if (ids.length === 0) return new Set();
  const rows = await prisma.userBlock.findMany({
    where: { blockerId: viewerId, blockedId: { in: ids } },
    select: { blockedId: true },
  });
  return new Set(rows.map((r) => r.blockedId));
}

/**
 * Everyone who has blocked `authorId`: whom a post by them must not reach
 * through the bell (mentions, broadcasts, thread replies). One indexed read
 * per post (`UserBlock_blockedId_idx`), however many recipients there are.
 */
export async function blockersOf(
  prisma: PrismaService,
  authorId: number,
): Promise<Set<number>> {
  const rows = await prisma.userBlock.findMany({
    where: { blockedId: authorId },
    select: { blockerId: true },
  });
  return new Set(rows.map((r) => r.blockerId));
}

/**
 * Refuse a direct message between `userId` and `others` when a block stands
 * in either direction. 403 rather than 404: the person is real and the caller
 * already knows them; what they need is why it failed. The blocker is told
 * how to undo it, and the blocked person only that they cannot message —
 * never by whom, in a group DM.
 */
export async function assertNoDmBlock(
  prisma: PrismaService,
  userId: number,
  others: number[],
): Promise<void> {
  const ids = [...new Set(others)].filter((id) => id !== userId);
  if (ids.length === 0) return;
  const rows = await prisma.userBlock.findMany({
    where: {
      OR: [
        { blockerId: userId, blockedId: { in: ids } },
        { blockedId: userId, blockerId: { in: ids } },
      ],
    },
    select: { blockerId: true },
  });
  if (rows.length === 0) return;
  if (rows.some((r) => r.blockerId === userId)) {
    throw new ForbiddenException(
      'You blocked someone in this conversation. Unblock them in Settings to message them.',
    );
  }
  throw new ForbiddenException("You can't message this person.");
}
