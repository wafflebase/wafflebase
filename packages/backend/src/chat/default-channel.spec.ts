import { Prisma } from '@prisma/client';
import {
  createDefaultChannel,
  DEFAULT_CHANNEL_NAME,
  ensureDefaultChannel,
  joinDefaultChannel,
  WELCOME_BODY,
  WELCOME_SYSTEM_KIND,
} from './default-channel';

/** A transaction client with just the calls `default-channel.ts` makes. */
function fakeTx(channel: { id: string; lastSeq: bigint } | null = null) {
  const tx = {
    chatChannel: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(channel),
    },
    chatChannelMember: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    chatMessage: { create: jest.fn() },
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
  return { tx, client: tx as unknown as Prisma.TransactionClient };
}

describe('createDefaultChannel', () => {
  it('creates #general with the welcome as seq 1, in one insert', async () => {
    const { tx, client } = fakeTx();
    await createDefaultChannel(client, 'w1', 7);
    expect(tx.chatChannel.create).toHaveBeenCalledTimes(1);
    expect(tx.chatChannel.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'w1',
        kind: 'public',
        name: DEFAULT_CHANNEL_NAME,
        createdBy: 7,
        defaultKey: 'w1',
        lastSeq: 1,
        lastMessageAt: expect.any(Date) as unknown,
        // The owner's read position stays at 0: the welcome starts unread.
        members: { create: { userId: 7 } },
        messages: {
          create: {
            seq: 1,
            body: WELCOME_BODY,
            systemKind: WELCOME_SYSTEM_KIND,
          },
        },
      },
    });
    expect(tx.chatMessage.create).not.toHaveBeenCalled();
  });

  it('posts a welcome with no author', async () => {
    const { tx, client } = fakeTx();
    await createDefaultChannel(client, 'w1', 7);
    const [[arg]] = tx.chatChannel.create.mock.calls as Array<
      [{ data: { messages: { create: Record<string, unknown> } } }]
    >;
    expect(arg.data.messages.create).not.toHaveProperty('authorId');
    expect(WELCOME_SYSTEM_KIND).toBe('welcome');
  });
});

describe('ensureDefaultChannel', () => {
  it('repairs the channel without posting a welcome', async () => {
    const { tx, client } = fakeTx({ id: 'c1', lastSeq: 0n });
    await expect(ensureDefaultChannel(client, 'w1')).resolves.toBe('c1');
    expect(tx.chatChannel.create).not.toHaveBeenCalled();
    expect(tx.chatMessage.create).not.toHaveBeenCalled();
    const sql = (tx.$executeRaw.mock.calls as Array<[TemplateStringsArray]>)
      .map(([strings]) => strings.join('?'))
      .join('\n');
    expect(sql).not.toContain('"ChatMessage"');
  });
});

describe('joinDefaultChannel', () => {
  it('joins at the tail, so the welcome is history, and posts nothing', async () => {
    const { tx, client } = fakeTx({ id: 'c1', lastSeq: 1n });
    await expect(joinDefaultChannel(client, 'w1', 9)).resolves.toBe('c1');
    expect(tx.chatChannelMember.createMany).toHaveBeenCalledWith({
      data: [{ channelId: 'c1', userId: 9, lastReadSeq: 1n }],
      skipDuplicates: true,
    });
    expect(tx.chatMessage.create).not.toHaveBeenCalled();
  });
});
