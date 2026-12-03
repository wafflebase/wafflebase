import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { toUserSummary, USER_SUMMARY_SELECT } from '../chat/chat-user';
import { ChatUserSummary } from '../chat/chat.types';
import { PrismaService } from '../database/prisma.service';

export interface UserBlockView {
  user: ChatUserSummary;
  createdAt: string;
}

/**
 * The caller's block list (docs/design/report-and-block.md). What a block
 * does is enforced where the content is: `assertNoDmBlock` in chat's DM
 * paths, `blockedByViewer` in its reads, `blockersOf` in its notifications.
 */
@Injectable()
export class UserBlockService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: number): Promise<{ blocks: UserBlockView[] }> {
    const rows = await this.prisma.userBlock.findMany({
      where: { blockerId: userId },
      orderBy: { createdAt: 'desc' },
      include: { blocked: { select: USER_SUMMARY_SELECT } },
    });
    return {
      blocks: rows.map((r) => ({
        user: toUserSummary(r.blocked),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Block somebody the caller shares a workspace with. Anyone else is a 404,
   * so the route cannot be used to probe which user ids exist. Blocking
   * twice is a no-op.
   */
  async block(userId: number, targetId: number): Promise<void> {
    if (targetId === userId) {
      throw new BadRequestException("You can't block yourself");
    }
    const shared = await this.prisma.workspaceMember.findFirst({
      where: {
        userId: targetId,
        workspace: { members: { some: { userId } } },
      },
      select: { id: true },
    });
    if (!shared) throw new NotFoundException('User not found');
    await this.prisma.userBlock.createMany({
      data: [{ blockerId: userId, blockedId: targetId }],
      skipDuplicates: true,
    });
  }

  /** Unblocking somebody not blocked is a no-op, so a retry is safe. */
  async unblock(userId: number, targetId: number): Promise<void> {
    await this.prisma.userBlock.deleteMany({
      where: { blockerId: userId, blockedId: targetId },
    });
  }
}
