import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ChatChannelService } from '../chat/chat-channel.service';
import { ChatMessageService } from '../chat/chat-message.service';
import { PrismaService } from '../database/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { ContentReportService } from './content-report.service';
import { ReportContentDto } from './moderation.dto';
import { ShareLinkService } from '../share-link/share-link.service';

const REPORTER = 2;
const AUTHOR = 3;
const OWNER = 1;

/**
 * `ContentReportService` against a hand-rolled Prisma, with chat's
 * `resolve` stubbed. Pins access (404 for what the reporter cannot read),
 * the snapshot's source, one row per reporter per item, and who is told.
 */
function setup(
  opts: {
    message?: Record<string, unknown> | null;
    channelKind?: 'public' | 'private' | 'dm';
    resolveFails?: boolean;
    existing?: Record<string, unknown> | null;
    document?: Record<string, unknown> | null;
    members?: number[];
    owners?: number[];
    moderators?: string;
  } = {},
) {
  const {
    message = {
      id: 'm1',
      channelId: 'c1',
      authorId: AUTHOR,
      body: 'you are @[awful](3)',
      deletedAt: null,
    },
    channelKind = 'public',
    resolveFails = false,
    existing = null,
    document = { id: 'd1', workspaceId: 'w1' },
    members = [REPORTER, AUTHOR, OWNER],
    owners = [OWNER],
    moderators = '9',
  } = opts;
  const created = {
    id: 'r1',
    workspaceId: 'w1',
    reporterId: REPORTER,
    status: 'open',
  };
  const prisma = {
    chatMessage: { findUnique: jest.fn().mockResolvedValue(message) },
    document: { findFirst: jest.fn().mockResolvedValue(document) },
    workspaceMember: {
      findMany: jest.fn(
        ({ where }: { where: { role?: string; userId?: { in: number[] } } }) =>
          Promise.resolve(
            where.role === 'owner'
              ? owners.map((userId) => ({ userId }))
              : members
                  .filter((id) => !where.userId || where.userId.in.includes(id))
                  .map((userId) => ({ userId })),
          ),
      ),
    },
    contentReport: {
      findUnique: jest.fn().mockResolvedValue(existing),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...created, ...data }),
      ),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...created, ...existing, ...data }),
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const channels = {
    resolve: jest.fn(() =>
      resolveFails
        ? Promise.reject(new NotFoundException('Channel not found'))
        : Promise.resolve({
            channel: { id: 'c1', workspaceId: 'w1', kind: channelKind },
            ctx: {},
          }),
    ),
    assertWorkspaceMember: jest
      .fn()
      .mockResolvedValue({ workspaceId: 'w1', role: 'member' }),
  };
  const notifications = {
    createContentReported: jest.fn().mockResolvedValue({ created: 1 }),
    createContentReportQueued: jest.fn().mockResolvedValue({ created: 1 }),
  };
  const messages = { removeAsModerator: jest.fn().mockResolvedValue(true) };
  const config = {
    get: jest.fn((key: string) =>
      key === 'WAFFLEBASE_MODERATOR_IDS' ? moderators : undefined,
    ),
  };
  const shareLinks = {
    findByToken: jest.fn((token: string) =>
      token === 'tok-d1'
        ? Promise.resolve({ documentId: 'd1' })
        : token === 'tok-d2'
          ? Promise.resolve({ documentId: 'd2' })
          : Promise.reject(new NotFoundException('Share link not found')),
    ),
  };
  const service = new ContentReportService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
    notifications as unknown as NotificationService,
    channels as unknown as ChatChannelService,
    messages as unknown as ChatMessageService,
    shareLinks as unknown as ShareLinkService,
  );
  return { service, prisma, channels, notifications, messages };
}

const messageReport = (over: Partial<ReportContentDto> = {}) =>
  ({
    targetType: 'chat_message',
    targetId: 'm1',
    reason: 'harassment',
    ...over,
  }) as ReportContentDto;

const commentReport = (over: Partial<ReportContentDto> = {}) =>
  ({
    targetType: 'comment',
    targetId: 'cm1',
    reason: 'hate',
    documentId: 'd1',
    threadId: 't1',
    snapshot: 'a hateful comment',
    authorId: AUTHOR,
    ...over,
  }) as ReportContentDto;

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('ContentReportService.report (chat message)', () => {
  it('files the stored body as the snapshot, under the route workspace', async () => {
    const { service, prisma, channels } = setup();
    await service.report(REPORTER, 'acme', messageReport({ note: ' rude ' }));
    expect(channels.resolve).toHaveBeenCalledWith(REPORTER, 'c1', 'acme');
    expect(prisma.contentReport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'w1',
        reporterId: REPORTER,
        targetType: 'chat_message',
        targetId: 'm1',
        channelId: 'c1',
        targetAuthorId: AUTHOR,
        reason: 'harassment',
        note: 'rude',
        snapshot: 'you are @[awful](3)',
      }) as unknown,
    });
  });

  it('is a 404 for a message the reporter cannot read', async () => {
    const { service, prisma } = setup({ resolveFails: true });
    await expect(
      service.report(REPORTER, 'w1', messageReport()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.contentReport.create).not.toHaveBeenCalled();
  });

  it('is a 404 for a deleted message', async () => {
    const { service } = setup({
      message: {
        id: 'm1',
        channelId: 'c1',
        authorId: AUTHOR,
        body: '',
        deletedAt: new Date(),
      },
    });
    await expect(
      service.report(REPORTER, 'w1', messageReport()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses reporting your own message', async () => {
    const { service } = setup();
    await expect(
      service.report(AUTHOR, 'w1', messageReport()),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('tells owners and moderators about a new report, never naming the text', async () => {
    const { service, notifications } = setup({ owners: [OWNER, REPORTER] });
    await service.report(REPORTER, 'w1', messageReport());
    expect(notifications.createContentReported).toHaveBeenCalledWith({
      workspaceId: 'w1',
      // The reporter is an owner too, but needs no telling.
      recipientIds: [OWNER],
      target: { type: 'chat_message', channelId: 'c1', messageId: 'm1' },
      reasonLabel: 'Harassment or bullying',
    });
    expect(notifications.createContentReportQueued).toHaveBeenCalledWith(
      expect.objectContaining({ moderatorIds: [9], reportId: 'r1' }),
    );
  });

  it('asks only the owners inside a private channel or DM', async () => {
    const { service, prisma } = setup({ channelKind: 'dm' });
    await service.report(REPORTER, 'w1', messageReport());
    expect(prisma.workspaceMember.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'w1',
        role: 'owner',
        user: { chatMemberships: { some: { channelId: 'c1' } } },
      },
      select: { userId: true },
    });
  });

  it('updates a re-report without reopening it or notifying again', async () => {
    const { service, prisma, notifications } = setup({
      existing: { id: 'r1', status: 'reviewed' },
    });
    const result = await service.report(
      REPORTER,
      'w1',
      messageReport({ reason: 'spam' }),
    );
    expect(prisma.contentReport.create).not.toHaveBeenCalled();
    expect(prisma.contentReport.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { reason: 'spam', note: null } }),
    );
    expect(result.status).toBe('reviewed');
    expect(notifications.createContentReported).not.toHaveBeenCalled();
  });

  it('treats a racing duplicate insert as a re-report', async () => {
    const { service, prisma, notifications } = setup();
    prisma.contentReport.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await service.report(REPORTER, 'w1', messageReport());
    expect(prisma.contentReport.update).toHaveBeenCalled();
    expect(notifications.createContentReported).not.toHaveBeenCalled();
  });

  it('logs an error when no moderator is configured, and still files', async () => {
    const error = jest.spyOn(Logger.prototype, 'error');
    const { service, prisma } = setup({ moderators: '' });
    await service.report(REPORTER, 'w1', messageReport());
    expect(prisma.contentReport.create).toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('WAFFLEBASE_MODERATOR_IDS'),
    );
  });
});

describe('ContentReportService.reportComment', () => {
  it('files the reporter-supplied snapshot for a member', async () => {
    const { service, prisma, notifications } = setup();
    await service.reportComment(REPORTER, 'd1', commentReport());
    expect(prisma.contentReport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'w1',
        targetType: 'comment',
        targetId: 'cm1',
        documentId: 'd1',
        threadId: 't1',
        targetAuthorId: AUTHOR,
        snapshot: 'a hateful comment',
      }) as unknown,
    });
    expect(notifications.createContentReported).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'comment', documentId: 'd1', commentId: 'cm1' },
      }),
    );
  });

  it('is a 404 for a non-member and for a trashed document', async () => {
    const outsider = setup({ members: [AUTHOR] });
    await expect(
      outsider.service.reportComment(REPORTER, 'd1', commentReport()),
    ).rejects.toBeInstanceOf(NotFoundException);
    const trashed = setup({ document: null });
    await expect(
      trashed.service.reportComment(REPORTER, 'd1', commentReport()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('is a 404 under a workspace the document is not in', async () => {
    const { service } = setup({ document: { id: 'd1', workspaceId: 'w2' } });
    await expect(
      service.report(REPORTER, 'w1', commentReport()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('accepts a signed-in reader holding a share link to the document', async () => {
    const { service, prisma } = setup({ members: [AUTHOR] });
    await service.reportComment(
      REPORTER,
      'd1',
      commentReport({ shareToken: 'tok-d1' }),
    );
    expect(prisma.contentReport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reporterId: REPORTER,
        documentId: 'd1',
      }) as unknown,
    });
  });

  it("is a 404 for a share link to another document, or one that doesn't resolve", async () => {
    for (const shareToken of ['tok-d2', 'nope']) {
      const { service, prisma } = setup({ members: [AUTHOR] });
      await expect(
        service.reportComment(REPORTER, 'd1', commentReport({ shareToken })),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.contentReport.create).not.toHaveBeenCalled();
    }
  });

  it('drops a claimed author outside the workspace', async () => {
    const { service, prisma } = setup({ members: [REPORTER] });
    await service.reportComment(REPORTER, 'd1', commentReport());
    expect(prisma.contentReport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ targetAuthorId: null }) as unknown,
    });
  });

  it('refuses one without a snapshot, and your own comment', async () => {
    const { service } = setup();
    await expect(
      service.reportComment(REPORTER, 'd1', commentReport({ snapshot: ' ' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.reportComment(AUTHOR, 'd1', commentReport()),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ContentReportService.resolve', () => {
  const open = (targetType = 'chat_message', targetId = 'm1') => ({
    targetType,
    targetId,
    status: 'open',
  });

  it('closes an open report with the outcome', async () => {
    const { service, prisma, messages } = setup();
    prisma.contentReport.findUnique.mockResolvedValue(open());
    await service.resolve('r1', 9, 'reviewed', 'fine');
    expect(prisma.contentReport.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'open' },
      data: expect.objectContaining({
        status: 'reviewed',
        resolvedBy: 9,
        resolutionNote: 'fine',
      }) as unknown,
    });
    expect(messages.removeAsModerator).not.toHaveBeenCalled();
  });

  it('removes the message first; the delete itself closes the report', async () => {
    const { service, prisma, messages } = setup();
    prisma.contentReport.findUnique.mockResolvedValue(open());
    await service.resolve('r1', 9, 'reviewed', ' spam ', true);
    expect(messages.removeAsModerator).toHaveBeenCalledWith('m1', 9, 'spam');
    // Closed inside the delete's transaction, not by a second write here.
    expect(prisma.contentReport.updateMany).not.toHaveBeenCalled();
  });

  it('leaves the report open when the removal fails, so a retry works', async () => {
    const { service, prisma, messages } = setup();
    prisma.contentReport.findUnique.mockResolvedValue(open());
    messages.removeAsModerator.mockRejectedValueOnce(new Error('lock timeout'));
    await expect(
      service.resolve('r1', 9, 'actioned', undefined, true),
    ).rejects.toThrow('lock timeout');
    expect(prisma.contentReport.updateMany).not.toHaveBeenCalled();

    // The retry finds the report still open and finishes the job.
    await service.resolve('r1', 9, 'actioned', undefined, true);
    expect(messages.removeAsModerator).toHaveBeenCalledTimes(2);
  });

  it('closes the report as actioned when the message was already gone', async () => {
    const { service, prisma, messages } = setup();
    prisma.contentReport.findUnique.mockResolvedValue(open());
    messages.removeAsModerator.mockResolvedValueOnce(false);
    await service.resolve('r1', 9, 'reviewed', undefined, true);
    expect(prisma.contentReport.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'open' },
      data: expect.objectContaining({
        status: 'actioned',
        resolutionNote: 'Message already deleted',
      }) as unknown,
    });
  });

  it('refuses removing a comment from the queue', async () => {
    const { service, prisma } = setup();
    prisma.contentReport.findUnique.mockResolvedValue(open('comment', 'cm1'));
    await expect(
      service.resolve('r1', 9, 'actioned', undefined, true),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is a 404 for a report already closed, without touching the message', async () => {
    const { service, prisma, messages } = setup();
    prisma.contentReport.findUnique.mockResolvedValue({
      ...open(),
      status: 'actioned',
    });
    await expect(
      service.resolve('r1', 9, 'reviewed', undefined, true),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(messages.removeAsModerator).not.toHaveBeenCalled();
  });
});
