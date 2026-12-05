import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { OnboardingPatchDto } from './onboarding.dto';
import {
  ONBOARDING_USE_CASES,
  type OnboardingChecklistDto,
  type OnboardingStateDto,
  type OnboardingUseCase,
} from './onboarding.types';

const ONBOARDING_SELECT = {
  onboardingUseCase: true,
  onboardingPromptedAt: true,
  onboardingChecklistDismissedAt: true,
  onboardingTemplateUsedAt: true,
} as const;

type OnboardingRow = {
  onboardingUseCase: string | null;
  onboardingPromptedAt: Date | null;
  onboardingChecklistDismissedAt: Date | null;
  onboardingTemplateUsedAt: Date | null;
};

/**
 * The per-user use-case prompt and get-started checklist
 * (docs/design/onboarding.md §4).
 *
 * The checklist is derived, never ticked: each item asks whether the thing
 * already happened. The queries are scoped to the user's own workspaces and
 * channels so each one rides an existing `(workspaceId, …)` or
 * `(channelId, authorId, …)` index rather than scanning a whole table — the
 * card asks again on every window focus.
 */
@Injectable()
export class OnboardingService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: number): Promise<OnboardingStateDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: ONBOARDING_SELECT,
    });
    if (!user) throw new NotFoundException('User not found');
    return this.toState(userId, user);
  }

  /**
   * Answer or skip the prompt, or dismiss the checklist. Timestamps are
   * set once: a repeated PATCH keeps the first time. Answering after a skip
   * still records the answer.
   */
  async update(
    userId: number,
    dto: OnboardingPatchDto,
  ): Promise<OnboardingStateDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: ONBOARDING_SELECT,
    });
    if (!user) throw new NotFoundException('User not found');

    const now = new Date();
    const data: Partial<OnboardingRow> = {};
    if (dto.useCase) data.onboardingUseCase = dto.useCase;
    if ((dto.useCase || dto.skipPrompt) && !user.onboardingPromptedAt) {
      data.onboardingPromptedAt = now;
    }
    if (dto.dismissChecklist && !user.onboardingChecklistDismissedAt) {
      data.onboardingChecklistDismissedAt = now;
    }

    if (Object.keys(data).length === 0) return this.toState(userId, user);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: ONBOARDING_SELECT,
    });
    return this.toState(userId, updated);
  }

  private async toState(
    userId: number,
    user: OnboardingRow,
  ): Promise<OnboardingStateDto> {
    return {
      useCase: toUseCase(user.onboardingUseCase),
      prompted: user.onboardingPromptedAt !== null,
      checklistDismissed: user.onboardingChecklistDismissedAt !== null,
      checklist: await this.checklist(userId, user),
    };
  }

  private async checklist(
    userId: number,
    user: OnboardingRow,
  ): Promise<OnboardingChecklistDto> {
    const [memberships, channels] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { userId },
        select: { workspaceId: true, role: true },
      }),
      this.prisma.chatChannelMember.findMany({
        where: { userId },
        select: { channelId: true },
      }),
    ]);
    const workspaceIds = memberships.map((m) => m.workspaceId);
    const ownedIds = memberships
      .filter((m) => m.role === 'owner')
      .map((m) => m.workspaceId);
    const channelIds = channels.map((c) => c.channelId);

    const exists = (row: Promise<unknown>) => row.then((r) => r !== null);
    const none = Promise.resolve(false);

    const [createdDocument, sentInvite, teammateJoined, sentMessage] =
      await Promise.all([
        // Live or trashed. The seeded sample has no author, so it never
        // counts as the user's own.
        workspaceIds.length
          ? exists(
              this.prisma.document.findFirst({
                where: { workspaceId: { in: workspaceIds }, authorID: userId },
                select: { id: true },
              }),
            )
          : none,
        exists(
          this.prisma.workspaceInvite.findFirst({
            where: { createdBy: userId },
            select: { id: true },
          }),
        ),
        // Another *person* in a workspace I own; a bot I added is not a
        // teammate.
        ownedIds.length
          ? exists(
              this.prisma.workspaceMember.findFirst({
                where: {
                  workspaceId: { in: ownedIds },
                  userId: { not: userId },
                  user: { kind: 'person' },
                },
                select: { id: true },
              }),
            )
          : none,
        channelIds.length
          ? exists(
              this.prisma.chatMessage.findFirst({
                where: { channelId: { in: channelIds }, authorId: userId },
                select: { id: true },
              }),
            )
          : none,
      ]);

    return {
      createdDocument,
      invitedTeammate: sentInvite || teammateJoined,
      sentMessage,
      usedTemplate: user.onboardingTemplateUsedAt !== null,
    };
  }
}

/** A stored value outside the four (hand-edited row) reads as unanswered. */
function toUseCase(value: string | null): OnboardingUseCase | null {
  return (ONBOARDING_USE_CASES as readonly string[]).includes(value ?? '')
    ? (value as OnboardingUseCase)
    : null;
}
