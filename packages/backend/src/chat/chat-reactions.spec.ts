import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AccessContext } from './chat-access';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';
import {
  ChatReactionService,
  MAX_REACTION_KINDS,
  MAX_SENT_EMOJI,
  ParseEmojiCodePipe,
  reactionSummaries,
  recordSentEmoji,
} from './chat-reactions';

const ME = 1;
const THUMBS = '👍';
const HEART = '❤️';
const EMOJI_ID = '0f8b2c1e-4a5d-4e6f-9a0b-1c2d3e4f5a6b';
const CUSTOM = `custom:${EMOJI_ID}`;

/** The SQL text of a tagged-template `$queryRaw` / `$executeRaw` call. */
const sqlOf = (call: unknown[]) =>
  (call[0] as TemplateStringsArray).join('?').replace(/\s+/g, ' ');

/**
 * `ChatReactionService` against a hand-rolled Prisma, with
 * `ChatChannelService.resolve` stubbed. The SQL itself (the row lock, the
 * aggregate, the recents trim) runs for real in `test/chat.e2e-spec.ts`.
 */
function setup(
  opts: {
    message?: Record<string, unknown> | null;
    ctx?: Partial<AccessContext>;
    unreadable?: boolean;
    /** Whether the row lock finds the message live. */
    live?: boolean;
    /** Emoji already on the message. */
    kinds?: string[];
    /** Rows the insert writes: 0 = the reaction existed. */
    inserted?: number;
    /** Rows the remove deletes. */
    removed?: number;
    /** Custom emoji ids of `w1`, the message's workspace. */
    customIds?: string[];
  } = {},
) {
  const {
    message = { id: 'm1', channelId: 'c1', threadRootId: 'root' },
    ctx = {},
    unreadable = false,
    live = true,
    kinds = [],
    inserted = 1,
    removed = 1,
    customIds = [],
  } = opts;
  const tx = {
    $queryRaw: jest.fn((...args: unknown[]) => {
      const sql = (args[0] as TemplateStringsArray).join('?');
      if (sql.includes('FOR UPDATE')) return Promise.resolve(live ? [{}] : []);
      if (sql.includes('"WorkspaceEmoji"')) {
        // Honours both the id and the workspace bound in the query.
        const [, id, workspaceId] = args as [unknown, string, string];
        return Promise.resolve(
          workspaceId === 'w1' && customIds.includes(id) ? [{}] : [],
        );
      }
      return Promise.resolve(kinds.map((emoji) => ({ emoji })));
    }),
    $executeRaw: jest.fn((strings: TemplateStringsArray) =>
      Promise.resolve(
        strings.join('?').includes('"ChatMessageReaction"') ? inserted : 1,
      ),
    ),
  };
  const prisma = {
    chatMessage: { findUnique: jest.fn().mockResolvedValue(message) },
    chatMessageReaction: {
      deleteMany: jest.fn().mockResolvedValue({ count: removed }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    chatEmojiRecent: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const channel = { id: 'c1', workspaceId: 'w1', kind: 'public' };
  const fullCtx: AccessContext = {
    kind: 'public',
    archived: false,
    isWorkspaceMember: true,
    isChannelMember: true,
    ...ctx,
  };
  const channels = {
    resolve: jest.fn(() =>
      unreadable
        ? Promise.reject(new NotFoundException('Channel not found'))
        : Promise.resolve({ channel, ctx: fullCtx }),
    ),
  };
  const bus = { notifyReaction: jest.fn().mockResolvedValue(undefined) };
  const service = new ChatReactionService(
    prisma as unknown as PrismaService,
    channels as unknown as ChatChannelService,
    bus as unknown as ChatBus,
  );
  return { service, prisma, tx, channels, bus };
}

describe('ParseEmojiCodePipe', () => {
  const pipe = new ParseEmojiCodePipe();

  it('normalizes a code to the canonical sequence', () => {
    expect(pipe.transform('2764')).toBe(HEART);
    expect(pipe.transform('2764-fe0f')).toBe(HEART);
    expect(pipe.transform('1f44d-1f3fd')).toBe('👍🏽');
  });

  it.each([
    ['uppercase hex', '1F44D'],
    ['a lone regional indicator', '1f1e6'],
    ['text', 'thumbsup'],
    ['too many code points', Array(11).fill('1f44d').join('-')],
  ])('refuses %s with a 400', (_label, code) => {
    expect(() => pipe.transform(code)).toThrow(BadRequestException);
  });
});

describe('ParseEmojiCodePipe and custom emoji (chat-custom-emoji.md)', () => {
  const pipe = new ParseEmojiCodePipe();

  it('passes a well-formed custom key through unchanged', () => {
    expect(pipe.transform(CUSTOM)).toBe(CUSTOM);
  });

  it.each([
    ['an uppercase uuid', `custom:${EMOJI_ID.toUpperCase()}`],
    ['a short id', 'custom:abc'],
    ['a name', 'custom:shipit'],
    ['a bare prefix', 'custom:'],
  ])('refuses %s with a 400', (_label, code) => {
    expect(() => pipe.transform(code)).toThrow(BadRequestException);
  });
});

describe('ChatReactionService.add with a custom emoji', () => {
  it('checks the emoji in the message workspace under a share lock, then inserts', async () => {
    const h = setup({ customIds: [EMOJI_ID] });

    await h.service.add(ME, 'm1', CUSTOM, 'w1');

    const reads = h.tx.$queryRaw.mock.calls.map(sqlOf);
    const check = reads.find((sql) => sql.includes('"WorkspaceEmoji"'));
    expect(check).toContain('FOR SHARE');
    const writes = h.tx.$executeRaw.mock.calls;
    expect(sqlOf(writes[0])).toContain('INSERT INTO "ChatMessageReaction"');
    expect(writes[0]).toContain(CUSTOM);
    // Recents store the key as is.
    expect(sqlOf(writes[1])).toContain('INSERT INTO "ChatEmojiRecent"');
    expect(writes[1]).toContainEqual([CUSTOM]);
    expect(h.bus.notifyReaction).toHaveBeenCalled();
  });

  it.each([
    ['an unknown id', []],
    ["another workspace's emoji", ['some-other-id']],
  ])('refuses %s with a 400 and writes nothing', async (_label, ids) => {
    const h = setup({ customIds: ids });

    await expect(h.service.add(ME, 'm1', CUSTOM, 'w1')).rejects.toThrow(
      BadRequestException,
    );
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
    expect(h.bus.notifyReaction).not.toHaveBeenCalled();
  });

  it('never looks up a Unicode emoji', async () => {
    const h = setup();

    await h.service.add(ME, 'm1', THUMBS, 'w1');

    const reads = h.tx.$queryRaw.mock.calls.map(sqlOf);
    expect(reads.some((sql) => sql.includes('"WorkspaceEmoji"'))).toBe(false);
  });
});

describe('ChatReactionService.add', () => {
  it('inserts, records the recent, trims recents and announces', async () => {
    const h = setup();

    await h.service.add(ME, 'm1', THUMBS, 'w1');

    const writes = h.tx.$executeRaw.mock.calls.map(sqlOf);
    expect(writes[0]).toContain('INSERT INTO "ChatMessageReaction"');
    expect(writes[0]).toContain('ON CONFLICT DO NOTHING');
    expect(writes[1]).toContain('INSERT INTO "ChatEmojiRecent"');
    expect(writes[2]).toContain('DELETE FROM "ChatEmojiRecent"');
    expect(h.bus.notifyReaction).toHaveBeenCalledWith({
      t: 'rct',
      c: 'c1',
      w: 'w1',
      id: 'm1',
      r: 'root',
    });
  });

  it('locks the message row before checking the cap', async () => {
    const h = setup();

    await h.service.add(ME, 'm1', THUMBS);

    expect(sqlOf(h.tx.$queryRaw.mock.calls[0])).toContain('FOR UPDATE');
  });

  it('is idempotent: an existing reaction tells nobody', async () => {
    const h = setup({ inserted: 0, kinds: [THUMBS] });

    await h.service.add(ME, 'm1', THUMBS);

    expect(h.bus.notifyReaction).not.toHaveBeenCalled();
  });

  it('refuses a deleted message with a 409', async () => {
    const h = setup({ live: false });

    await expect(h.service.add(ME, 'm1', THUMBS)).rejects.toThrow(
      'That message was deleted',
    );
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('refuses a new kind past the cap, but joins an existing one', async () => {
    const full = Array.from({ length: MAX_REACTION_KINDS }, (_, i) =>
      String.fromCodePoint(0x1f600 + i),
    );
    const h = setup({ kinds: full });

    await expect(h.service.add(ME, 'm1', THUMBS)).rejects.toThrow(
      ConflictException,
    );
    await expect(h.service.add(ME, 'm1', full[3])).resolves.toEqual([]);
  });

  it('refuses an archived channel with a 409', async () => {
    const h = setup({ ctx: { archived: true } });

    await expect(h.service.add(ME, 'm1', THUMBS)).rejects.toThrow(
      'Channel is archived',
    );
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown message or an unreadable channel', async () => {
    await expect(
      setup({ message: null }).service.add(ME, 'm1', THUMBS),
    ).rejects.toThrow(NotFoundException);
    await expect(
      setup({ unreadable: true }).service.add(ME, 'm1', THUMBS),
    ).rejects.toThrow(NotFoundException);
  });

  it('passes the path workspace to resolve, so another workspace is 404', async () => {
    const h = setup();

    await h.service.add(ME, 'm1', THUMBS, 'other-ws');

    expect(h.channels.resolve).toHaveBeenCalledWith(ME, 'c1', 'other-ws');
  });

  it('lets a public-channel previewer react without joining', async () => {
    const h = setup({ ctx: { isChannelMember: false } });

    await h.service.add(ME, 'm1', THUMBS);

    const writes = h.tx.$executeRaw.mock.calls.map(sqlOf).join('\n');
    expect(writes).not.toContain('ChatChannelMember');
  });
});

describe('ChatReactionService.remove', () => {
  it('deletes only the caller’s own row and announces', async () => {
    const h = setup();

    await h.service.remove(ME, 'm1', THUMBS);

    expect(h.prisma.chatMessageReaction.deleteMany).toHaveBeenCalledWith({
      where: { messageId: 'm1', emoji: THUMBS, userId: ME },
    });
    expect(h.bus.notifyReaction).toHaveBeenCalledTimes(1);
  });

  it('is idempotent: removing nothing tells nobody', async () => {
    const h = setup({ removed: 0 });

    await expect(h.service.remove(ME, 'm1', THUMBS)).resolves.toEqual([]);
    expect(h.bus.notifyReaction).not.toHaveBeenCalled();
  });

  it('refuses an archived channel with a 409', async () => {
    const h = setup({ ctx: { archived: true } });

    await expect(h.service.remove(ME, 'm1', THUMBS)).rejects.toThrow(
      'Channel is archived',
    );
  });
});

describe('ChatReactionService reads', () => {
  it('lists the summary on an archived channel', async () => {
    const h = setup({ ctx: { archived: true } });

    await expect(h.service.list(ME, 'm1')).resolves.toEqual([]);
  });

  it('lists who reacted, oldest first, capped', async () => {
    const h = setup();
    h.prisma.chatMessageReaction.findMany.mockResolvedValue([
      { user: { id: 2, username: 'bo', photo: null, kind: 'person' } },
    ]);

    await expect(h.service.who(ME, 'm1', THUMBS)).resolves.toEqual([
      { id: 2, username: 'bo', photo: null, kind: 'person' },
    ]);
    expect(h.prisma.chatMessageReaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { messageId: 'm1', emoji: THUMBS },
        orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
        take: 500,
      }),
    );
  });

  it('reads recents newest first', async () => {
    const h = setup();
    h.prisma.chatEmojiRecent.findMany.mockResolvedValue([
      { emoji: HEART },
      { emoji: THUMBS },
    ]);

    await expect(h.service.recents(ME)).resolves.toEqual([HEART, THUMBS]);
  });
});

describe('reactionSummaries', () => {
  const user = (id: number) => ({
    id,
    username: `u${id}`,
    photo: null,
    kind: 'person',
  });

  it('asks nothing for no messages', async () => {
    const prisma = { $queryRaw: jest.fn(), user: { findMany: jest.fn() } };

    await expect(reactionSummaries(prisma as never, [], ME)).resolves.toEqual(
      new Map(),
    );
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('reads any number of messages in two queries, in aggregate order', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([
        { messageId: 'a', emoji: HEART, count: 2, me: true, userIds: [1, 2] },
        { messageId: 'a', emoji: THUMBS, count: 1, me: false, userIds: [3] },
        { messageId: 'b', emoji: THUMBS, count: 1, me: false, userIds: [2] },
      ]),
      user: {
        findMany: jest
          .fn<Promise<unknown>, [{ where: unknown }]>()
          .mockResolvedValue([1, 2, 3].map(user)),
      },
    };
    const ids = Array.from({ length: 50 }, (_, i) => `m${i}`);

    const out = await reactionSummaries(prisma as never, ids, ME);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      id: { in: [1, 2, 3] },
    });
    expect(out.get('a')).toEqual([
      {
        emoji: HEART,
        count: 2,
        me: true,
        users: [
          { id: 1, username: 'u1', photo: null, kind: 'person' },
          { id: 2, username: 'u2', photo: null, kind: 'person' },
        ],
      },
      {
        emoji: THUMBS,
        count: 1,
        me: false,
        users: [{ id: 3, username: 'u3', photo: null, kind: 'person' }],
      },
    ]);
    expect(out.get('b')?.map((r) => r.emoji)).toEqual([THUMBS]);
  });

  it('orders by first reaction and caps the named users at five', () => {
    // The ordering and the cap live in the SQL; the e2e suite runs it.
    const prisma = {
      $queryRaw: jest.fn<Promise<unknown[]>, unknown[]>().mockResolvedValue([]),
    };
    void reactionSummaries(prisma as never, ['a'], ME);
    const sql = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(sql).toContain('[1:5]');
    expect(sql).toContain('ORDER BY r."messageId", min(r."createdAt")');
  });
});

describe('recordSentEmoji', () => {
  it('never fails the send when the emoji data cannot be read', async () => {
    // Best effort covers the index too: the post is already committed, so a
    // throw here would skip its notify, bell and agent-task steps.
    let isolated: typeof import('./chat-reactions') | undefined;
    jest.isolateModules(() => {
      jest.doMock('fs', () => ({
        ...jest.requireActual<typeof import('fs')>('fs'),
        readFileSync: () => {
          throw new Error('EACCES');
        },
      }));
      isolated =
        jest.requireActual<typeof import('./chat-reactions')>(
          './chat-reactions',
        );
    });
    const prisma = { $transaction: jest.fn() };
    await expect(
      isolated!.recordSentEmoji(prisma as never, ME, 'ship it 🚀'),
    ).resolves.toBeUndefined();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    jest.dontMock('fs');
  });

  function prismaFor() {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const prisma = {
      $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    };
    return { prisma, tx };
  }
  const record = (prisma: unknown, body: string, previous?: string) =>
    recordSentEmoji(prisma as PrismaService, ME, body, previous);
  /** The emoji array bound into the upsert. */
  const bound = (tx: { $executeRaw: jest.Mock }) =>
    (tx.$executeRaw.mock.calls[0] as unknown[]).slice(1).find(Array.isArray);

  it('upserts the emoji a body holds, in order, then trims', async () => {
    const { prisma, tx } = prismaFor();

    await record(prisma, `ship it 🎉 ${THUMBS} 🎉`);

    const writes = tx.$executeRaw.mock.calls.map(sqlOf);
    expect(writes[0]).toContain('INSERT INTO "ChatEmojiRecent"');
    expect(writes[0]).toContain('WITH ORDINALITY');
    expect(bound(tx)).toEqual(['🎉', THUMBS]);
    expect(writes[1]).toContain('DELETE FROM "ChatEmojiRecent"');
  });

  it('skips emoji inside code and ones the previous body had', async () => {
    const { prisma, tx } = prismaFor();

    await record(prisma, `${HEART} and \`🎉\` and ${THUMBS}`, `was ${HEART}`);

    expect(bound(tx)).toEqual([THUMBS]);
  });

  it('writes nothing for a body without emoji', async () => {
    const { prisma } = prismaFor();

    await record(prisma, 'hi © 2026');

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('caps one message', async () => {
    const { prisma, tx } = prismaFor();

    await record(prisma, '😀😃😄😁😆😅🤣😂🙂🙃😉😊');

    expect(bound(tx)).toHaveLength(MAX_SENT_EMOJI);
  });

  it('never fails the send', async () => {
    const prisma = {
      $transaction: jest.fn().mockRejectedValue(new Error('db down')),
    };

    await expect(record(prisma, THUMBS)).resolves.toBeUndefined();
  });
});
