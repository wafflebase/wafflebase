import { NotFoundException } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';

type Row = {
  onboardingUseCase: string | null;
  onboardingPromptedAt: Date | null;
  onboardingChecklistDismissedAt: Date | null;
  onboardingTemplateUsedAt: Date | null;
};

const FRESH: Row = {
  onboardingUseCase: null,
  onboardingPromptedAt: null,
  onboardingChecklistDismissedAt: null,
  onboardingTemplateUsedAt: null,
};

const EARLIER = new Date('2026-12-01T00:00:00Z');

/**
 * A mock Prisma client holding one user (id 7). Each `findFirst` answers
 * from the arrays below by applying the parts of `where` the service sends,
 * so a test states facts ("a document authored by 7 exists") rather than
 * which query returns what.
 */
function makeService(
  opts: {
    user?: Row | null;
    memberships?: Array<{
      workspaceId: string;
      userId: number;
      role: string;
      kind?: string;
    }>;
    channelIds?: string[];
    documents?: Array<{ workspaceId: string; authorID: number | null }>;
    invites?: Array<{ createdBy: number }>;
    messages?: Array<{ channelId: string; authorId: number | null }>;
  } = {},
) {
  let row = opts.user === undefined ? { ...FRESH } : opts.user;
  const memberships = opts.memberships ?? [
    { workspaceId: 'ws-1', userId: 7, role: 'owner' },
  ];
  const channelIds = opts.channelIds ?? ['ch-1'];
  const documents = opts.documents ?? [];
  const invites = opts.invites ?? [];
  const messages = opts.messages ?? [];
  const hit = (found: boolean) => Promise.resolve(found ? { id: 'x' } : null);

  const prisma = {
    user: {
      findUnique: jest.fn(() => Promise.resolve(row)),
      update: jest.fn(({ data }: { data: Partial<Row> }) => {
        row = { ...(row as Row), ...data };
        return Promise.resolve(row);
      }),
    },
    workspaceMember: {
      findMany: jest.fn(({ where }: { where: { userId: number } }) =>
        Promise.resolve(memberships.filter((m) => m.userId === where.userId)),
      ),
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: {
            workspaceId: { in: string[] };
            userId: { not: number };
            user: { kind: string };
          };
        }) =>
          hit(
            memberships.some(
              (m) =>
                where.workspaceId.in.includes(m.workspaceId) &&
                m.userId !== where.userId.not &&
                (m.kind ?? 'person') === where.user.kind,
            ),
          ),
      ),
    },
    chatChannelMember: {
      findMany: jest.fn(() =>
        Promise.resolve(channelIds.map((channelId) => ({ channelId }))),
      ),
    },
    document: {
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { workspaceId: { in: string[] }; authorID: number };
        }) =>
          hit(
            documents.some(
              (d) =>
                where.workspaceId.in.includes(d.workspaceId) &&
                d.authorID === where.authorID,
            ),
          ),
      ),
    },
    workspaceInvite: {
      findFirst: jest.fn(({ where }: { where: { createdBy: number } }) =>
        hit(invites.some((i) => i.createdBy === where.createdBy)),
      ),
    },
    chatMessage: {
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { channelId: { in: string[] }; authorId: number };
        }) =>
          hit(
            messages.some(
              (m) =>
                where.channelId.in.includes(m.channelId) &&
                m.authorId === where.authorId,
            ),
          ),
      ),
    },
  };
  const service = new OnboardingService(prisma as never);
  return { service, prisma };
}

describe('OnboardingService.get', () => {
  it('shows the prompt and an empty checklist to a fresh account', async () => {
    const { service } = makeService();
    await expect(service.get(7)).resolves.toEqual({
      useCase: null,
      prompted: false,
      checklistDismissed: false,
      checklist: {
        createdDocument: false,
        invitedTeammate: false,
        sentMessage: false,
        usedTemplate: false,
      },
    });
  });

  it('answers 404 for a user that no longer exists', async () => {
    const { service } = makeService({ user: null });
    await expect(service.get(7)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads the stored answer and timestamps', async () => {
    const { service } = makeService({
      user: {
        onboardingUseCase: 'class',
        onboardingPromptedAt: EARLIER,
        onboardingChecklistDismissedAt: EARLIER,
        onboardingTemplateUsedAt: EARLIER,
      },
    });
    const state = await service.get(7);
    expect(state.useCase).toBe('class');
    expect(state.prompted).toBe(true);
    expect(state.checklistDismissed).toBe(true);
    expect(state.checklist.usedTemplate).toBe(true);
  });

  it('reads an unknown stored use case as unanswered', async () => {
    const { service } = makeService({
      user: { ...FRESH, onboardingUseCase: 'astronaut' },
    });
    expect((await service.get(7)).useCase).toBeNull();
  });

  describe('createdDocument', () => {
    it('ticks once the user authored a document', async () => {
      const { service } = makeService({
        documents: [{ workspaceId: 'ws-1', authorID: 7 }],
      });
      expect((await service.get(7)).checklist.createdDocument).toBe(true);
    });

    it('does not count the seeded sample, which has no author', async () => {
      const { service } = makeService({
        documents: [{ workspaceId: 'ws-1', authorID: null }],
      });
      expect((await service.get(7)).checklist.createdDocument).toBe(false);
    });

    it("does not count somebody else's document", async () => {
      const { service } = makeService({
        documents: [{ workspaceId: 'ws-1', authorID: 8 }],
      });
      expect((await service.get(7)).checklist.createdDocument).toBe(false);
    });

    it('does not ask the database without any workspace', async () => {
      const { service, prisma } = makeService({ memberships: [] });
      expect((await service.get(7)).checklist.createdDocument).toBe(false);
      expect(prisma.document.findFirst).not.toHaveBeenCalled();
    });

    it('does not filter on deletedAt, so a trashed document still counts', async () => {
      const { service, prisma } = makeService();
      await service.get(7);
      const [[args]] = prisma.document.findFirst.mock.calls as unknown as [
        [{ where: Record<string, unknown> }],
      ];
      expect(args.where).not.toHaveProperty('deletedAt');
    });
  });

  describe('invitedTeammate', () => {
    it('ticks once the user created an invite link', async () => {
      const { service } = makeService({ invites: [{ createdBy: 7 }] });
      expect((await service.get(7)).checklist.invitedTeammate).toBe(true);
    });

    it('ticks when another person joined a workspace the user owns', async () => {
      const { service } = makeService({
        memberships: [
          { workspaceId: 'ws-1', userId: 7, role: 'owner' },
          { workspaceId: 'ws-1', userId: 8, role: 'member' },
        ],
      });
      expect((await service.get(7)).checklist.invitedTeammate).toBe(true);
    });

    it('does not count a bot as a teammate', async () => {
      const { service } = makeService({
        memberships: [
          { workspaceId: 'ws-1', userId: 7, role: 'owner' },
          { workspaceId: 'ws-1', userId: 50, role: 'member', kind: 'bot' },
        ],
      });
      expect((await service.get(7)).checklist.invitedTeammate).toBe(false);
    });

    it('does not count other members of a workspace the user only joined', async () => {
      const { service, prisma } = makeService({
        memberships: [
          { workspaceId: 'ws-2', userId: 7, role: 'member' },
          { workspaceId: 'ws-2', userId: 8, role: 'owner' },
        ],
      });
      expect((await service.get(7)).checklist.invitedTeammate).toBe(false);
      expect(prisma.workspaceMember.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('sentMessage', () => {
    it('ticks once the user posted in a channel', async () => {
      const { service } = makeService({
        messages: [{ channelId: 'ch-1', authorId: 7 }],
      });
      expect((await service.get(7)).checklist.sentMessage).toBe(true);
    });

    it('does not count the system welcome message, which has no author', async () => {
      const { service } = makeService({
        messages: [{ channelId: 'ch-1', authorId: null }],
      });
      expect((await service.get(7)).checklist.sentMessage).toBe(false);
    });

    it('does not ask the database without any channel', async () => {
      const { service, prisma } = makeService({ channelIds: [] });
      expect((await service.get(7)).checklist.sentMessage).toBe(false);
      expect(prisma.chatMessage.findFirst).not.toHaveBeenCalled();
    });
  });
});

describe('OnboardingService.update', () => {
  it('answering records the use case and marks the prompt seen', async () => {
    const { service, prisma } = makeService();
    const state = await service.update(7, { useCase: 'team' });
    expect(state.useCase).toBe('team');
    expect(state.prompted).toBe(true);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: {
          onboardingUseCase: 'team',
          onboardingPromptedAt: expect.any(Date) as Date,
        },
      }),
    );
  });

  it('skipping marks the prompt seen without an answer', async () => {
    const { service } = makeService();
    const state = await service.update(7, { skipPrompt: true });
    expect(state.prompted).toBe(true);
    expect(state.useCase).toBeNull();
  });

  it('dismissing hides the checklist', async () => {
    const { service } = makeService({
      user: { ...FRESH, onboardingPromptedAt: EARLIER },
    });
    const state = await service.update(7, { dismissChecklist: true });
    expect(state.checklistDismissed).toBe(true);
  });

  it('keeps the first timestamps on a repeated PATCH', async () => {
    const { service, prisma } = makeService({
      user: {
        ...FRESH,
        onboardingPromptedAt: EARLIER,
        onboardingChecklistDismissedAt: EARLIER,
      },
    });
    await service.update(7, { skipPrompt: true, dismissChecklist: true });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('still records an answer given after a skip, keeping the skip time', async () => {
    const { service, prisma } = makeService({
      user: { ...FRESH, onboardingPromptedAt: EARLIER },
    });
    const state = await service.update(7, { useCase: 'personal' });
    expect(state.useCase).toBe('personal');
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { onboardingUseCase: 'personal' } }),
    );
  });

  it('returns the current state for an empty patch', async () => {
    const { service, prisma } = makeService();
    const state = await service.update(7, {});
    expect(state.prompted).toBe(false);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('answers 404 for a user that no longer exists', async () => {
    const { service } = makeService({ user: null });
    await expect(
      service.update(7, { skipPrompt: true }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
