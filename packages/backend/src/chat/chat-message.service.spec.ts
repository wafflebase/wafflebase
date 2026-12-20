import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { AccessContext } from './chat-access';
import { ChatAgentTaskTrigger } from './chat-agent-tasks';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';
import { ChatMessageService } from './chat-message.service';
import { ChatPresenceService } from './chat-presence.service';
import { ChatUnfurlService } from './unfurl/chat-unfurl.service';
import { ChatDocumentRefService } from './chat-document-refs';

const AUTHOR = 1;

const anyDate: unknown = expect.any(Date);

type Kind = 'public' | 'private' | 'dm';

/**
 * `ChatMessageService` against a hand-rolled Prisma, with
 * `ChatChannelService.resolve` stubbed to a readable channel. Pins the
 * thread bookkeeping, the edit's bell sync and mention canonicalization; the
 * SQL (row locks, the `replyCount` recount) runs for real in
 * `test/chat.e2e-spec.ts`.
 */
function setup(
  opts: {
    kind?: Kind;
    /** The message `edit` / `remove` find. */
    message?: Record<string, unknown> | null;
    /** The root `post` checks a reply against. */
    root?: Record<string, unknown> | null;
    /** Rows the guarded root bump updates: 0 = the root was deleted. */
    rootBumped?: number;
    /** Rows the guarded soft delete updates: 0 = deleted already. */
    softDeleted?: number;
    /** Users `canonicalBody` resolves (id → username). */
    users?: Array<{ id: number; username: string }>;
    /** Who the mention lookup finds in the workspace / the channel. */
    workspaceMembers?: number[];
    channelMembers?: number[];
    /** The author's `User.kind`, read only for a body with a broadcast. */
    authorKind?: 'person' | 'bot';
    /** The channel's person members, as `mayBroadcast` counts them. */
    personMembers?: number;
    /** Who `ChatPresenceService.activeAmong` reports active. */
    active?: number[];
    /** `UserBlock` rows, as [blockerId, blockedId]. */
    blocks?: Array<[number, number]>;
    /** Message ids the caller reported. */
    reported?: string[];
    /** The caller's workspace role, read by a delete of another's message. */
    role?: 'owner' | 'member';
    /** The DM's other members, read by a post to a DM. */
    dmOthers?: number[];
    /** The channel is archived. */
    archived?: boolean;
  } = {},
) {
  const {
    kind = 'public',
    message = {
      id: 'm1',
      channelId: 'c1',
      authorId: AUTHOR,
      threadRootId: null,
      deletedAt: null,
    },
    root = null,
    rootBumped = 1,
    softDeleted = 1,
    users = [],
    workspaceMembers = [],
    channelMembers = [],
    authorKind = 'person',
    personMembers = 3,
    active = [],
    blocks = [],
    reported = [],
    role = 'member',
    dmOthers = [],
    archived = false,
  } = opts;
  const channel = {
    id: 'c1',
    workspaceId: 'w1',
    kind,
    archivedAt: null,
    lastSeq: 5n,
  };
  const ctx: AccessContext = {
    kind,
    archived,
    isWorkspaceMember: true,
    isChannelMember: true,
  };
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'm1',
    channelId: 'c1',
    seq: 6n,
    authorId: AUTHOR,
    author: { id: AUTHOR, username: 'alice', photo: null, kind: 'person' },
    body: 'hello',
    threadRootId: null,
    alsoInChannel: false,
    replyCount: 0,
    lastReplyAt: null,
    editedAt: null,
    deletedAt: null,
    createdAt: new Date('2026-11-25T00:00:00Z'),
    ...over,
  });
  let lastEditBody = '';
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ lastSeq: 6n }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    chatMessage: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(row(data)),
      ),
      updateMany: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          count: 'deletedAt' in data ? softDeleted : rootBumped,
        }),
      ),
    },
    notification: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    chatDocumentRef: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    chatMessageUnfurl: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    chatMessageReaction: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    contentReport: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const prisma = {
    chatMessage: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === 'm1' ? message : root),
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve(row({ body: lastEditBody, editedAt: new Date() })),
      ),
    },
    user: {
      findMany: jest.fn().mockResolvedValue(users),
      findUnique: jest.fn().mockResolvedValue({ kind: authorKind }),
    },
    workspaceMember: {
      findMany: jest
        .fn()
        .mockResolvedValue(workspaceMembers.map((userId) => ({ userId }))),
      findUnique: jest.fn().mockResolvedValue({ role }),
    },
    chatChannelMember: {
      findMany: jest.fn(
        ({ where }: { where: { userId?: { not?: number }; user?: unknown } }) =>
          Promise.resolve(
            // A DM post asks for everyone but the author; a broadcast asks
            // for the same with a person filter.
            (where.userId?.not !== undefined && where.user === undefined
              ? dmOthers
              : channelMembers
            ).map((userId) => ({ userId })),
          ),
      ),
      count: jest.fn().mockResolvedValue(personMembers),
    },
    /** Mirrors Prisma's filters over `blocks` for the three block reads. */
    userBlock: {
      findMany: jest.fn(
        ({
          where,
        }: {
          where: {
            blockerId?: number | { in: number[] };
            blockedId?: number | { in: number[] };
            OR?: Array<Record<string, unknown>>;
          };
        }) => {
          const match = (
            w: Record<string, unknown>,
            [blocker, blocked]: [number, number],
          ) => {
            const ok = (v: unknown, x: number) =>
              v === undefined ||
              v === x ||
              (typeof v === 'object' &&
                v !== null &&
                (v as { in: number[] }).in.includes(x));
            return ok(w.blockerId, blocker) && ok(w.blockedId, blocked);
          };
          const rows = blocks.filter((b) =>
            where.OR ? where.OR.some((w) => match(w, b)) : match(where, b),
          );
          return Promise.resolve(
            rows.map(([blockerId, blockedId]) => ({ blockerId, blockedId })),
          );
        },
      ),
    },
    contentReport: {
      findMany: jest.fn(() =>
        Promise.resolve(reported.map((targetId) => ({ targetId }))),
      ),
    },
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    /** The reaction aggregate `toDtos` runs. */
    $queryRaw: jest.fn().mockResolvedValue([]),
    /** `markRead`'s read-position update. */
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  prisma.chatMessage.updateMany.mockImplementation(
    ({ data }: { data: { body: string } }) => {
      lastEditBody = data.body;
      return Promise.resolve({ count: 1 });
    },
  );
  const channels = {
    resolve: jest.fn().mockResolvedValue({ channel, ctx }),
    announceMembership: jest.fn().mockResolvedValue(undefined),
  };
  const bus = {
    notifyMessage: jest.fn().mockResolvedValue(undefined),
    notifyUpdate: jest.fn().mockResolvedValue(undefined),
  };
  const notifications = {
    createChatMention: jest.fn().mockResolvedValue({ created: 0 }),
    createChatThreadReply: jest.fn().mockResolvedValue({ created: 0 }),
    createChatDm: jest.fn().mockResolvedValue({ created: 0 }),
    readChatDm: jest.fn().mockResolvedValue(undefined),
    syncChatMessage: jest.fn().mockResolvedValue(undefined),
  };
  const documentRefs = { sync: jest.fn().mockResolvedValue([]) };
  const agentTasks = { onPosted: jest.fn().mockResolvedValue(undefined) };
  const unfurls = {
    enabled: true,
    schedule: jest.fn().mockResolvedValue([]),
    dismiss: jest.fn().mockResolvedValue(true),
  };
  const presence = {
    activeAmong: jest.fn((ids: number[]) =>
      Promise.resolve(new Set(ids.filter((id) => active.includes(id)))),
    ),
  };
  const service = new ChatMessageService(
    prisma as unknown as PrismaService,
    channels as unknown as ChatChannelService,
    bus as unknown as ChatBus,
    notifications as unknown as NotificationService,
    documentRefs as unknown as ChatDocumentRefService,
    agentTasks as unknown as ChatAgentTaskTrigger,
    presence as unknown as ChatPresenceService,
    unfurls as unknown as ChatUnfurlService,
  );
  return {
    service,
    prisma,
    tx,
    bus,
    notifications,
    agentTasks,
    presence,
    unfurls,
  };
}

describe('ChatMessageService', () => {
  describe('thread bookkeeping', () => {
    it('refuses a reply to a deleted root before touching the channel', async () => {
      const { service, prisma } = setup({
        root: {
          channelId: 'c1',
          threadRootId: null,
          deletedAt: new Date(),
        },
      });
      await expect(
        service.post(AUTHOR, 'c1', { body: 'late', threadRootId: 'r1' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a reply whose root is deleted under the lock', async () => {
      const { service } = setup({
        root: { channelId: 'c1', threadRootId: null, deletedAt: null },
        rootBumped: 0,
      });
      await expect(
        service.post(AUTHOR, 'c1', { body: 'late', threadRootId: 'r1' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('bumps a live root only', async () => {
      const { service, tx } = setup({
        root: { channelId: 'c1', threadRootId: null, deletedAt: null },
      });
      await service.post(AUTHOR, 'c1', { body: 'reply', threadRootId: 'r1' });
      expect(tx.chatMessage.updateMany).toHaveBeenCalledWith({
        where: { id: 'r1', deletedAt: null },
        data: {
          replyCount: { increment: 1 },
          lastReplyAt: anyDate,
        },
      });
    });

    it('deleting a reply recounts its root', async () => {
      const { service, tx } = setup({
        message: {
          id: 'm1',
          channelId: 'c1',
          authorId: AUTHOR,
          threadRootId: 'r1',
          deletedAt: null,
        },
      });
      await service.remove(AUTHOR, 'm1');
      // The root is locked first, so the recount's own statement snapshot
      // sees a reply a racing post committed while it held that lock.
      const lock = tx.$queryRaw.mock.calls.find(([q]) =>
        (q as TemplateStringsArray).join('?').includes('FOR UPDATE'),
      ) as [TemplateStringsArray, ...unknown[]] | undefined;
      expect(lock).toBeDefined();
      expect(lock!.slice(1)).toEqual(['r1']);
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      const [sql, ...values] = tx.$executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      // A real recount of the replies still standing, not a decrement, so
      // a count that ever drifted heals on the next delete.
      const text = sql.join('?');
      expect(text).not.toMatch(/GREATEST/);
      expect(text).toMatch(/"replyCount" = \(\s*SELECT count\(\*\)/);
      expect(text).toMatch(/"deletedAt" IS NULL/);
      expect(values).toEqual(['r1']);
    });

    it('deleting a top-level message touches no root', async () => {
      const { service, tx } = setup();
      await service.remove(AUTHOR, 'm1');
      expect(tx.$executeRaw).not.toHaveBeenCalled();
      // Every bell row quoting it goes, the DM row included.
      expect(tx.notification.deleteMany).toHaveBeenCalledWith({
        where: {
          commentId: 'm1',
          type: { in: ['chat_mention', 'chat_thread_reply', 'chat_dm'] },
        },
      });
    });

    it("deletes the message's reactions in its transaction", async () => {
      const { service, tx } = setup();
      await service.remove(AUTHOR, 'm1');
      expect(tx.chatMessageReaction.deleteMany).toHaveBeenCalledWith({
        where: { messageId: 'm1' },
      });
    });

    it('a delete that lost the race is 404 and recounts nothing', async () => {
      const { service, tx } = setup({
        message: {
          id: 'm1',
          channelId: 'c1',
          authorId: AUTHOR,
          threadRootId: 'r1',
          deletedAt: null,
        },
        softDeleted: 0,
      });
      await expect(service.remove(AUTHOR, 'm1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('link previews', () => {
    const CARD = {
      url: 'https://a.example/',
      kind: 'link' as const,
      title: 'A',
      description: null,
      siteName: null,
      imageUrl: null,
      imageWidth: null,
      imageHeight: null,
    };

    it('answers a post with the previews already cached', async () => {
      const { service, unfurls } = setup();
      unfurls.schedule.mockResolvedValue([CARD]);
      const dto = await service.post(AUTHOR, 'c1', {
        body: 'see https://a.example/',
      });
      expect(unfurls.schedule).toHaveBeenCalledWith({
        id: dto.id,
        channelId: 'c1',
        body: 'see https://a.example/',
      });
      expect(dto.unfurls).toEqual([CARD]);
    });

    it('schedules the edited body', async () => {
      const { service, unfurls } = setup();
      await service.edit(AUTHOR, 'm1', 'now https://b.example/');
      expect(unfurls.schedule).toHaveBeenCalledWith({
        id: 'm1',
        channelId: 'c1',
        body: 'now https://b.example/',
      });
    });

    it('answers no previews while unfurl is off', async () => {
      // The re-read carries a cached `ok` preview, as `UNFURLS_INCLUDE`
      // selects it: shown while unfurl is on, emptied by the kill switch.
      const cached = [
        {
          url: 'https://a.example/',
          preview: {
            status: 'ok',
            kind: 'link',
            title: 'A',
            description: null,
            siteName: null,
            imageId: null,
            imageWidth: null,
            imageHeight: null,
          },
        },
      ];
      const withCard = (s: ReturnType<typeof setup>) => {
        const read = s.prisma.chatMessage.findUniqueOrThrow;
        const plain = read.getMockImplementation()!;
        read.mockImplementation(async () => ({
          ...(await plain()),
          unfurls: cached,
        }));
      };

      const on = setup();
      withCard(on);
      expect((await on.service.edit(AUTHOR, 'm1', 'edited')).unfurls).toEqual([
        CARD,
      ]);

      const off = setup();
      withCard(off);
      off.unfurls.enabled = false;
      expect((await off.service.edit(AUTHOR, 'm1', 'edited')).unfurls).toEqual(
        [],
      );
    });

    it("deletes the message's preview rows in its transaction", async () => {
      const { service, tx } = setup();
      await service.remove(AUTHOR, 'm1');
      expect(tx.chatMessageUnfurl.deleteMany).toHaveBeenCalledWith({
        where: { messageId: 'm1' },
      });
    });

    it('lets the author dismiss one and announces the update', async () => {
      const { service, unfurls, bus } = setup();
      await service.dismissUnfurl(AUTHOR, 'm1', 'https://a.example/');
      expect(unfurls.dismiss).toHaveBeenCalledWith('m1', 'https://a.example/');
      expect(bus.notifyUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'upd', id: 'm1' }),
      );
    });

    it('answers 404 to anyone but the author, and for a link not there', async () => {
      const { service, unfurls } = setup();
      await expect(
        service.dismissUnfurl(AUTHOR + 1, 'm1', 'https://a.example/'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(unfurls.dismiss).not.toHaveBeenCalled();
      unfurls.dismiss.mockResolvedValue(false);
      await expect(
        service.dismissUnfurl(AUTHOR, 'm1', 'https://zzz.example/'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('edit', () => {
    it('syncs the bell with the edited mentions', async () => {
      const { service, notifications } = setup({
        users: [{ id: 2, username: 'bob' }],
        workspaceMembers: [2],
        channelMembers: [2],
      });
      await service.edit(AUTHOR, 'm1', 'now @[bob](2)');
      expect(notifications.syncChatMessage).toHaveBeenCalledWith({
        workspaceId: 'w1',
        actorId: AUTHOR,
        channelId: 'c1',
        messageId: 'm1',
        threadRootId: null,
        recipients: [2],
        preview: 'now @[bob](2)',
      });
    });

    it('syncs with no recipients when every mention was edited out', async () => {
      const { service, notifications } = setup();
      await service.edit(AUTHOR, 'm1', 'no mentions now');
      expect(notifications.syncChatMessage).toHaveBeenCalledWith(
        expect.objectContaining({ recipients: [] }),
      );
    });

    it('logs a failed bell sync without the message body', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      try {
        const { service, notifications } = setup();
        const secret = 'the private plan nobody should read in a log';
        notifications.syncChatMessage.mockRejectedValue(
          Object.assign(
            new Error(`Invalid updateMany({ preview: "${secret}" })`),
            {
              name: 'PrismaClientValidationError',
            },
          ),
        );
        await service.edit(AUTHOR, 'm1', secret);
        const line = String(warn.mock.calls[0][0]);
        expect(line).toContain('PrismaClientValidationError');
        expect(line).not.toContain(secret);
      } finally {
        warn.mockRestore();
      }
    });

    it('logs a failed post notification without the message body', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      try {
        const { service, notifications } = setup({
          users: [{ id: 2, username: 'bob' }],
          workspaceMembers: [2],
          channelMembers: [2],
        });
        const secret = 'the private plan nobody should read in a log';
        notifications.createChatMention.mockRejectedValue(
          Object.assign(
            new Error(`Invalid createMany({ preview: "${secret}" })`),
            {
              name: 'PrismaClientValidationError',
            },
          ),
        );
        await service.post(AUTHOR, 'c1', { body: `${secret} @[bob](2)` });
        const lines = warn.mock.calls.map((c) => String(c[0]));
        expect(
          lines.some((l) => l.includes('PrismaClientValidationError')),
        ).toBe(true);
        expect(lines.some((l) => l.includes(secret))).toBe(false);
      } finally {
        warn.mockRestore();
      }
    });

    it("answers with the message's reactions, so the chips survive", async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValue([
        { messageId: 'm1', emoji: '👍', count: 1, me: false, userIds: [2] },
      ]);
      prisma.user.findMany.mockResolvedValue([
        { id: 2, username: 'bob', photo: null, kind: 'person' },
      ]);
      await expect(service.edit(AUTHOR, 'm1', 'x')).resolves.toMatchObject({
        reactions: [
          {
            emoji: '👍',
            count: 1,
            me: false,
            users: [{ id: 2, username: 'bob', photo: null, kind: 'person' }],
          },
        ],
      });
    });

    it('keeps the edit when the bell sync fails', async () => {
      const { service, notifications } = setup();
      notifications.syncChatMessage.mockRejectedValue(new Error('down'));
      await expect(service.edit(AUTHOR, 'm1', 'x')).resolves.toMatchObject({
        body: 'x',
      });
    });
  });

  describe('agent tasks', () => {
    it('hands a new post to the task trigger with its channel', async () => {
      const { service, agentTasks } = setup();
      const dto = await service.post(AUTHOR, 'c1', { body: 'hello' });
      expect(agentTasks.onPosted).toHaveBeenCalledWith(
        dto,
        expect.objectContaining({ id: 'c1', workspaceId: 'w1' }),
      );
    });

    it('never creates a task on an edit', async () => {
      const { service, agentTasks } = setup();
      await service.edit(AUTHOR, 'm1', 'changed');
      expect(agentTasks.onPosted).not.toHaveBeenCalled();
    });

    it('stores the task and the API key a message was posted under', async () => {
      const { service, tx } = setup();
      await service.post(AUTHOR, 'c1', {
        body: 'done',
        agentTaskId: 't1',
        apiKeyId: 'k1',
      });
      const [arg] = tx.chatMessage.create.mock.calls[0] as [
        { data: { agentTaskId: string | null; apiKeyId: string | null } },
      ];
      expect(arg.data.agentTaskId).toBe('t1');
      expect(arg.data.apiKeyId).toBe('k1');
    });

    it('stores neither for an ordinary post', async () => {
      const { service, tx } = setup();
      await service.post(AUTHOR, 'c1', { body: 'hello' });
      const [arg] = tx.chatMessage.create.mock.calls[0] as [
        { data: { agentTaskId: string | null; apiKeyId: string | null } },
      ];
      expect(arg.data.agentTaskId).toBeNull();
      expect(arg.data.apiKeyId).toBeNull();
    });

    it("reports the author's kind on the message", async () => {
      const { service } = setup();
      const dto = await service.post(AUTHOR, 'c1', { body: 'hello' });
      expect(dto.author).toEqual({
        id: AUTHOR,
        username: 'alice',
        photo: null,
        kind: 'person',
      });
    });
  });

  describe('mentions of people who cannot read the channel', () => {
    it('resolves names among channel members in a private channel', async () => {
      const { service, prisma } = setup({ kind: 'private' });
      await service.post(AUTHOR, 'c1', { body: 'hi @[bob](2)' });
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          id: { in: [2] },
          workspaceMembers: { some: { workspaceId: 'w1' } },
          chatMemberships: { some: { channelId: 'c1' } },
        },
        select: { id: true, username: true },
      });
    });

    it('flattens a mention nobody in the channel answers to', async () => {
      // bob is in the workspace but not this DM, so the lookup finds nobody.
      const { service, tx } = setup({ kind: 'dm', users: [] });
      await service.post(AUTHOR, 'c1', { body: 'hi @[bob](2)' });
      const [arg] = tx.chatMessage.create.mock.calls[0] as [
        { data: { body: string } },
      ];
      expect(arg.data.body).toBe('hi @bob');
    });

    it('resolves among workspace members in a public channel', async () => {
      const { service, prisma } = setup({ kind: 'public' });
      await service.post(AUTHOR, 'c1', { body: 'hi @[bob](2)' });
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          id: { in: [2] },
          workspaceMembers: { some: { workspaceId: 'w1' } },
        },
        select: { id: true, username: true },
      });
    });
  });

  describe('broadcast mentions (chat-presence.md)', () => {
    const storedBody = (tx: { chatMessage: { create: jest.Mock } }) =>
      (tx.chatMessage.create.mock.calls[0] as [{ data: { body: string } }])[0]
        .data.body;

    it('keeps @channel from a person, under its fixed name', async () => {
      const { service, tx } = setup();
      await service.post(AUTHOR, 'c1', { body: 'hey @[ceo](!channel)' });
      expect(storedBody(tx)).toBe('hey @[channel](!channel)');
    });

    it.each([
      ['in a DM', { kind: 'dm' as const }, {}],
      ['from a bot', { authorKind: 'bot' as const }, {}],
      ['through an API key', {}, { apiKeyId: 'k1' }],
      // An OAuth token has no apiKeyId; viaToken alone must flatten it.
      ['through an OAuth token', {}, { viaToken: true }],
      ['in a thread-only reply', {}, { threadRootId: 'r1' }],
      ['over the member cap', { personMembers: 1001 }, {}],
    ])('flattens it %s', async (_name, opts, data) => {
      const { service, tx } = setup({
        ...opts,
        root: { channelId: 'c1', threadRootId: null, deletedAt: null },
      });
      await service.post(AUTHOR, 'c1', {
        body: 'hey @[channel](!channel) @[here](!here)',
        ...data,
      });
      expect(storedBody(tx)).toBe('hey @channel @here');
    });

    it('keeps it in a reply also sent to the channel', async () => {
      const { service, tx } = setup({
        root: { channelId: 'c1', threadRootId: null, deletedAt: null },
      });
      await service.post(AUTHOR, 'c1', {
        body: '@[here](!here)',
        threadRootId: 'r1',
        alsoInChannel: true,
      });
      expect(storedBody(tx)).toBe('@[here](!here)');
    });

    it('refuses a third broadcast in the window with a 429 under the lock', async () => {
      const { service, tx, notifications } = setup();
      tx.$queryRaw
        .mockResolvedValueOnce([{ lastSeq: 6n }])
        .mockResolvedValueOnce([{ n: 2 }]);
      await expect(
        service.post(AUTHOR, 'c1', { body: '@[channel](!channel) ship it' }),
      ).rejects.toMatchObject({
        status: 429,
        response: expect.objectContaining({
          code: 'broadcast_rate_limited',
        }) as unknown,
      });
      expect(tx.chatMessage.create).not.toHaveBeenCalled();
      expect(notifications.createChatMention).not.toHaveBeenCalled();
    });

    it('does not rate-check a post without a broadcast', async () => {
      const { service, tx } = setup();
      await service.post(AUTHOR, 'c1', { body: 'plain' });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('notifies every person member for @channel, once, author excluded', async () => {
      const { service, prisma, notifications } = setup({
        users: [{ id: 2, username: 'bob' }],
        workspaceMembers: [2],
        channelMembers: [2, 3, 4],
      });
      await service.post(AUTHOR, 'c1', {
        body: '@[channel](!channel) and @[bob](2)',
      });
      const broadcastQuery = prisma.chatChannelMember.findMany.mock.calls.find(
        ([arg]) =>
          (arg as { where: { userId?: unknown } }).where.userId !== undefined &&
          !Array.isArray(
            (arg as { where: { userId: { in?: unknown } } }).where.userId.in,
          ),
      ) as [{ where: Record<string, unknown> }];
      expect(broadcastQuery[0].where).toEqual({
        channelId: 'c1',
        userId: { not: AUTHOR },
        user: {
          kind: 'person',
          workspaceMembers: { some: { workspaceId: 'w1' } },
        },
      });
      expect(notifications.createChatMention).toHaveBeenCalledWith(
        expect.objectContaining({
          recipients: [2, 2, 3, 4],
          broadcast: true,
        }),
      );
    });

    it('notifies only the active members for @here', async () => {
      const { service, notifications } = setup({
        channelMembers: [2, 3, 4],
        active: [3],
      });
      await service.post(AUTHOR, 'c1', { body: '@[here](!here) standup' });
      expect(notifications.createChatMention).toHaveBeenCalledWith(
        expect.objectContaining({ recipients: [3], broadcast: true }),
      );
    });

    it("excludes a broadcast's recipients from the thread-reply row", async () => {
      const { service, notifications } = setup({
        channelMembers: [2, 3],
        root: { channelId: 'c1', threadRootId: null, deletedAt: null },
      });
      await service.post(AUTHOR, 'c1', {
        body: '@[channel](!channel)',
        threadRootId: 'r1',
        alsoInChannel: true,
      });
      expect(notifications.createChatThreadReply).toHaveBeenCalledWith(
        expect.objectContaining({ excludeUserIds: [2, 3] }),
      );
    });

    it('never makes a broadcast into an agent task target', async () => {
      const { service, agentTasks } = setup({ channelMembers: [2] });
      await service.post(AUTHOR, 'c1', { body: '@[channel](!channel)' });
      const [message] = agentTasks.onPosted.mock.calls[0] as [{ body: string }];
      // The trigger keeps numeric ids only (chat-agent-tasks.ts).
      expect(Number('!channel')).toBeNaN();
      expect(message.body).toBe('@[channel](!channel)');
    });

    it('lets an edit keep a stored broadcast and its rows', async () => {
      const { service, notifications } = setup({
        message: {
          id: 'm1',
          channelId: 'c1',
          authorId: AUTHOR,
          threadRootId: null,
          alsoInChannel: false,
          deletedAt: null,
          body: '@[here](!here) standup',
        },
      });
      await service.edit(AUTHOR, 'm1', '@[here](!here) standup at 10');
      expect(notifications.syncChatMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          preview: '@[here](!here) standup at 10',
          keepExisting: true,
        }),
      );
    });

    it('flattens a broadcast an edit tries to introduce', async () => {
      const { service, prisma, notifications } = setup({
        message: {
          id: 'm1',
          channelId: 'c1',
          authorId: AUTHOR,
          threadRootId: null,
          alsoInChannel: false,
          deletedAt: null,
          body: 'standup',
        },
      });
      await service.edit(AUTHOR, 'm1', '@[channel](!channel) standup');
      expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            body: '@channel standup',
          }) as unknown,
        }),
      );
      const [arg] = notifications.syncChatMessage.mock.calls[0] as [
        Record<string, unknown>,
      ];
      expect(arg.keepExisting).toBeUndefined();
    });
  });

  describe('direct messages (chat_dm)', () => {
    const root = { channelId: 'c1', threadRootId: null, deletedAt: null };

    it('raises the DM row for a message in the DM', async () => {
      const { service, notifications } = setup({ kind: 'dm' });
      await service.post(AUTHOR, 'c1', { body: 'lunch?' });
      expect(notifications.createChatDm).toHaveBeenCalledWith({
        workspaceId: 'w1',
        actorId: AUTHOR,
        channelId: 'c1',
        messageId: 'm1',
        preview: 'lunch?',
        excludeUserIds: [],
      });
      expect(notifications.createChatThreadReply).not.toHaveBeenCalled();
    });

    it('leaves the people a mention reached to their mention row', async () => {
      const { service, notifications } = setup({
        kind: 'dm',
        users: [{ id: 2, username: 'bob' }],
        workspaceMembers: [2],
        channelMembers: [2],
      });
      await service.post(AUTHOR, 'c1', { body: '@[bob](2) lunch?' });
      expect(notifications.createChatDm).toHaveBeenCalledWith(
        expect.objectContaining({ excludeUserIds: [2] }),
      );
    });

    // One message, one row: a reply also sent to the DM is in its flow, so
    // the DM row stands for it and the thread-reply row would be a second.
    it('raises the DM row, not a thread-reply row, for a reply also sent to the DM', async () => {
      const { service, notifications } = setup({ kind: 'dm', root });
      await service.post(AUTHOR, 'c1', {
        body: 'agreed',
        threadRootId: 'r1',
        alsoInChannel: true,
      });
      expect(notifications.createChatDm).toHaveBeenCalled();
      expect(notifications.createChatThreadReply).not.toHaveBeenCalled();
    });

    // Posting in the DM's flow reads it to the new message, so the poster's
    // own DM row, quoting an earlier one, is read too.
    it("clears the poster's own DM row", async () => {
      const { service, notifications } = setup({ kind: 'dm' });
      await service.post(AUTHOR, 'c1', { body: 'on my way' });
      expect(notifications.readChatDm).toHaveBeenCalledWith(AUTHOR, 'c1');
    });

    it('reads no DM row for a thread-only reply', async () => {
      const { service, notifications } = setup({ kind: 'dm', root });
      await service.post(AUTHOR, 'c1', { body: 'agreed', threadRootId: 'r1' });
      expect(notifications.readChatDm).not.toHaveBeenCalled();
    });

    it('leaves a thread-only reply in a DM to the thread-reply row', async () => {
      const { service, notifications } = setup({ kind: 'dm', root });
      await service.post(AUTHOR, 'c1', { body: 'agreed', threadRootId: 'r1' });
      expect(notifications.createChatDm).not.toHaveBeenCalled();
      expect(notifications.createChatThreadReply).toHaveBeenCalled();
    });

    it('raises nothing of the kind in a channel', async () => {
      const { service, notifications } = setup({ kind: 'public' });
      await service.post(AUTHOR, 'c1', { body: 'hello' });
      expect(notifications.createChatDm).not.toHaveBeenCalled();
    });

    it('clears the DM row when the reader reads the DM', async () => {
      const { service, notifications } = setup({ kind: 'dm' });
      await service.markRead(AUTHOR, 'c1', 6);
      expect(notifications.readChatDm).toHaveBeenCalledWith(AUTHOR, 'c1');
    });

    it('keeps a committed read when the DM row fails to clear', async () => {
      const { service, notifications } = setup({ kind: 'dm' });
      notifications.readChatDm.mockRejectedValueOnce(new Error('db down'));
      await expect(service.markRead(AUTHOR, 'c1', 6)).resolves.toBeUndefined();
    });

    it('has no DM row to clear in a channel', async () => {
      const { service, notifications } = setup({ kind: 'public' });
      await service.markRead(AUTHOR, 'c1', 6);
      expect(notifications.readChatDm).not.toHaveBeenCalled();
    });
  });

  describe('toDtos', () => {
    it('reads no reactions for a deleted row and gives it none', async () => {
      const { service, prisma } = setup();
      const row = {
        id: 'gone',
        channelId: 'c1',
        seq: 1n,
        authorId: AUTHOR,
        author: null,
        body: '',
        threadRootId: null,
        alsoInChannel: false,
        replyCount: 0,
        lastReplyAt: null,
        editedAt: null,
        deletedAt: new Date(),
        createdAt: new Date(),
      };
      const [dto] = await service.toDtos([row as never], AUTHOR);
      expect(dto.reactions).toEqual([]);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('report and block (report-and-block.md)', () => {
    const VIEWER = 2;
    const live = (id: string, authorId: number) => ({
      id,
      channelId: 'c1',
      seq: 1n,
      authorId,
      author: {
        id: authorId,
        username: `u${authorId}`,
        photo: null,
        kind: 'person',
      },
      body: 'hello',
      threadRootId: null,
      alsoInChannel: false,
      replyCount: 0,
      lastReplyAt: null,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date(),
    });

    it('flags what the viewer reported and whose author they blocked', async () => {
      const { service } = setup({ blocks: [[VIEWER, 3]], reported: ['a'] });
      const dtos = await service.toDtos(
        [live('a', AUTHOR), live('b', 3), live('c', AUTHOR)] as never,
        VIEWER,
      );
      expect(dtos.map((d) => [d.id, d.reportedByMe, d.authorBlocked])).toEqual([
        ['a', true, false],
        ['b', false, true],
        ['c', false, false],
      ]);
    });

    it('does not flag a message for a block the other way round', async () => {
      const { service } = setup({ blocks: [[3, VIEWER]] });
      const [dto] = await service.toDtos([live('b', 3)] as never, VIEWER);
      expect(dto.authorBlocked).toBe(false);
    });

    it('refuses a DM to somebody who blocked the author', async () => {
      const { service, prisma } = setup({
        kind: 'dm',
        dmOthers: [VIEWER],
        blocks: [[VIEWER, AUTHOR]],
      });
      await expect(service.post(AUTHOR, 'c1', { body: 'hi' })).rejects.toThrow(
        "You can't message this person.",
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a DM to somebody the author blocked, saying how to undo it', async () => {
      const { service } = setup({
        kind: 'dm',
        dmOthers: [VIEWER],
        blocks: [[AUTHOR, VIEWER]],
      });
      await expect(service.post(AUTHOR, 'c1', { body: 'hi' })).rejects.toThrow(
        /Unblock them in Settings/,
      );
    });

    it('still posts to a shared channel past a block', async () => {
      const { service, tx } = setup({ blocks: [[VIEWER, AUTHOR]] });
      await service.post(AUTHOR, 'c1', { body: 'hi' });
      expect(tx.chatMessage.create).toHaveBeenCalled();
    });

    it("keeps a blocker's bell out of the author's mentions and thread replies", async () => {
      const { service, notifications } = setup({
        users: [
          { id: 2, username: 'bob' },
          { id: 3, username: 'cy' },
        ],
        workspaceMembers: [2, 3],
        channelMembers: [2, 3],
        blocks: [[3, AUTHOR]],
        root: { channelId: 'c1', threadRootId: null, deletedAt: null },
      });
      await service.post(AUTHOR, 'c1', {
        body: '@[bob](2) @[cy](3)',
        threadRootId: 'r1',
        alsoInChannel: true,
      });
      expect(notifications.createChatMention).toHaveBeenCalledWith(
        expect.objectContaining({ recipients: [2] }),
      );
      expect(notifications.createChatThreadReply).toHaveBeenCalledWith(
        expect.objectContaining({
          excludeUserIds: expect.arrayContaining([3]) as unknown,
        }),
      );
    });

    it("lets a workspace owner delete another member's message and closes its reports", async () => {
      const { service, tx } = setup({ role: 'owner' });
      await service.remove(VIEWER, 'm1');
      expect(tx.chatMessage.updateMany).toHaveBeenCalledWith({
        where: { id: 'm1', deletedAt: null },
        data: { body: '', deletedAt: anyDate },
      });
      expect(tx.contentReport.updateMany).toHaveBeenCalledWith({
        where: { targetType: 'chat_message', targetId: 'm1', status: 'open' },
        data: expect.objectContaining({
          status: 'actioned',
          resolvedBy: VIEWER,
        }) as unknown,
      });
    });

    it('lets an owner delete their own message in an archived channel', async () => {
      const { service, tx } = setup({ role: 'owner', archived: true });
      await service.remove(AUTHOR, 'm1');
      expect(tx.chatMessage.updateMany).toHaveBeenCalledWith({
        where: { id: 'm1', deletedAt: null },
        data: { body: '', deletedAt: anyDate },
      });
    });

    it('still refuses a plain author in an archived channel', async () => {
      const { service, tx } = setup({ archived: true });
      await expect(service.remove(AUTHOR, 'm1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(tx.chatMessage.updateMany).not.toHaveBeenCalled();
    });

    it('closes the reports with the moderator note in the same transaction', async () => {
      const { service, tx } = setup({
        message: {
          id: 'm1',
          channelId: 'c1',
          authorId: AUTHOR,
          threadRootId: null,
          deletedAt: null,
          channel: { id: 'c1', workspaceId: 'w1', kind: 'public' },
        },
      });
      await service.removeAsModerator('m1', 9, 'abusive');
      expect(tx.contentReport.updateMany).toHaveBeenCalledWith({
        where: { targetType: 'chat_message', targetId: 'm1', status: 'open' },
        data: expect.objectContaining({
          status: 'actioned',
          resolvedBy: 9,
          resolutionNote: 'abusive',
        }) as unknown,
      });
    });

    it("refuses a plain member deleting another's message as not found", async () => {
      const { service, tx } = setup({ role: 'member' });
      await expect(service.remove(VIEWER, 'm1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.chatMessage.updateMany).not.toHaveBeenCalled();
    });

    it('leaves the reports open when the author deletes their own message', async () => {
      const { service, tx } = setup();
      await service.remove(AUTHOR, 'm1');
      expect(tx.contentReport.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('welcome message', () => {
    const OWNER = 2;
    const welcome = {
      id: 'm1',
      channelId: 'c1',
      seq: 1n,
      authorId: null,
      author: null,
      body: 'Welcome to Wafflebase!',
      threadRootId: null,
      alsoInChannel: false,
      replyCount: 0,
      lastReplyAt: null,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date('2026-12-05T00:00:00Z'),
      systemKind: 'welcome',
      refs: [],
      channel: { workspaceId: 'w1' },
    };

    it('carries systemKind on the DTO, null for an ordinary message', async () => {
      const { service, prisma } = setup({ message: welcome });
      await expect(service.get(OWNER, 'm1')).resolves.toMatchObject({
        author: null,
        systemKind: 'welcome',
      });
      prisma.chatMessage.findUnique.mockResolvedValue({
        ...welcome,
        authorId: AUTHOR,
        author: { id: AUTHOR, username: 'alice', photo: null, kind: 'person' },
        systemKind: null,
      });
      await expect(service.get(OWNER, 'm1')).resolves.toMatchObject({
        systemKind: null,
      });
    });

    it('refuses an edit, even by a workspace owner', async () => {
      const { service, prisma } = setup({ message: welcome, role: 'owner' });
      await expect(service.edit(OWNER, 'm1', 'x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.chatMessage.updateMany).not.toHaveBeenCalled();
    });

    it('lets a workspace owner delete it', async () => {
      const { service, tx } = setup({ message: welcome, role: 'owner' });
      await service.remove(OWNER, 'm1');
      expect(tx.chatMessage.updateMany).toHaveBeenCalledWith({
        where: { id: 'm1', deletedAt: null },
        data: { body: '', deletedAt: anyDate },
      });
    });

    it('refuses a delete by a plain member', async () => {
      const { service, tx } = setup({ message: welcome });
      await expect(service.remove(OWNER, 'm1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.chatMessage.updateMany).not.toHaveBeenCalled();
    });
  });
});
