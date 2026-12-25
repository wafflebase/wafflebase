import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { ChatBus } from './chat-bus';
import { ChatDisabledException } from './chat-enabled';
import { ChatChannelService } from './chat-channel.service';

const CALLER = 1;
const TARGET = 2;

type Kind = 'public' | 'private' | 'dm';

/**
 * `removeMember` against a hand-rolled Prisma: enough of `resolve`'s
 * channel lookup, the owner check `update` shares, and the delete
 * transaction. The DB-backed behavior (row locks, cascades) is covered by
 * `test/chat.e2e-spec.ts`; this pins the refusals and who may remove.
 */
function setup(
  opts: {
    kind?: Kind;
    createdBy?: number | null;
    isDefault?: boolean;
    workspaceId?: string;
    /** The caller's workspace role; null = not a workspace member. */
    role?: 'owner' | 'member' | null;
    /** The target's workspace role. */
    targetRole?: 'owner' | 'member';
    callerInChannel?: boolean;
    /** Rows the delete removes: 0 = the target is not in the channel. */
    removed?: number;
    /** Members left after the delete. */
    remaining?: number;
    chatEnabled?: boolean;
  } = {},
) {
  const {
    kind = 'public',
    createdBy = CALLER,
    isDefault = false,
    workspaceId = 'w1',
    role = 'member',
    targetRole = 'member',
    callerInChannel = true,
    removed = 1,
    remaining = 1,
    chatEnabled = true,
  } = opts;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    chatChannelMember: {
      deleteMany: jest.fn().mockResolvedValue({ count: removed }),
      count: jest.fn().mockResolvedValue(remaining),
    },
    notification: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const prisma = {
    chatChannel: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'c1',
        workspaceId,
        kind,
        name: kind === 'dm' ? null : 'room',
        topic: null,
        createdBy,
        archivedAt: null,
        lastSeq: 0n,
        dmKey: null,
        defaultKey: isDefault ? workspaceId : null,
        lastMessageAt: null,
        createdAt: new Date(),
        workspace: {
          slug: 'team',
          chatEnabled,
          members: role ? [{ userId: CALLER, role }] : [],
        },
        members: callerInChannel ? [{ userId: CALLER }] : [],
      }),
    },
    workspaceMember: {
      findUnique: jest.fn(
        ({ where }: { where: { workspaceId_userId: { userId: number } } }) =>
          Promise.resolve(
            where.workspaceId_userId.userId === CALLER
              ? role
                ? { role }
                : null
              : { role: targetRole },
          ),
      ),
    },
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  Object.assign(prisma.chatChannel, {
    update: jest.fn().mockResolvedValue({}),
  });
  const bus = {
    notifyMembership: jest.fn().mockResolvedValue(undefined),
    notifyChannel: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ChatChannelService(
    prisma as unknown as PrismaService,
    bus as unknown as ChatBus,
  );
  const remove = (target = TARGET, workspace = 'w1') =>
    service.removeMember(CALLER, 'c1', target, workspace);
  return { service, prisma, tx, bus, remove };
}

describe('ChatChannelService.removeMember', () => {
  describe('who may remove', () => {
    it("lets a public channel's creator remove a member", async () => {
      const { remove, tx, bus } = setup({ createdBy: CALLER });
      await remove();
      expect(tx.chatChannelMember.deleteMany).toHaveBeenCalledWith({
        where: { channelId: 'c1', userId: TARGET },
      });
      expect(bus.notifyMembership).toHaveBeenCalledWith('c1');
    });

    it('lets a workspace owner remove from a public channel they did not create, or are not in', async () => {
      const { remove, tx } = setup({
        createdBy: 99,
        role: 'owner',
        callerInChannel: false,
      });
      await remove();
      expect(tx.chatChannelMember.deleteMany).toHaveBeenCalled();
    });

    it('refuses a plain member of a public channel they did not create', async () => {
      const { remove, tx, bus } = setup({ createdBy: 99, role: 'member' });
      await expect(remove()).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.chatChannelMember.deleteMany).not.toHaveBeenCalled();
      expect(bus.notifyMembership).not.toHaveBeenCalled();
    });

    it("lets a private channel's creator remove a member, under the row lock", async () => {
      const { remove, tx } = setup({ kind: 'private', createdBy: CALLER });
      await remove();
      // The row is locked so a concurrent leave cannot empty the channel.
      expect(tx.$queryRaw).toHaveBeenCalled();
      expect(tx.chatChannelMember.deleteMany).toHaveBeenCalled();
    });

    it("drops a removed member's bell rows for a private channel", async () => {
      const { remove, tx } = setup({ kind: 'private', createdBy: CALLER });
      await remove();
      expect(tx.notification.deleteMany).toHaveBeenCalledWith({
        where: {
          recipientId: TARGET,
          workspaceId: 'w1',
          threadId: 'c1',
          type: { in: ['chat_mention', 'chat_thread_reply', 'chat_dm'] },
        },
      });
    });

    it('keeps them for a public channel, which they can still read', async () => {
      const { remove, tx } = setup({ createdBy: CALLER });
      await remove();
      expect(tx.notification.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses a plain member of a private channel, though they may archive it', async () => {
      const { remove, tx } = setup({
        kind: 'private',
        createdBy: 99,
        role: 'member',
      });
      await expect(remove()).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.chatChannelMember.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses a creator removing a workspace owner', async () => {
      const { remove, tx } = setup({ createdBy: CALLER, targetRole: 'owner' });
      await expect(remove()).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.chatChannelMember.deleteMany).not.toHaveBeenCalled();
    });

    it('lets a workspace owner remove another owner', async () => {
      const { remove, tx } = setup({
        createdBy: 99,
        role: 'owner',
        targetRole: 'owner',
      });
      await remove();
      expect(tx.chatChannelMember.deleteMany).toHaveBeenCalled();
    });
  });

  describe('refusals', () => {
    it('404s a channel the caller cannot read', async () => {
      const { remove } = setup({ kind: 'private', callerInChannel: false });
      await expect(remove()).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404s a channel outside the route workspace', async () => {
      const { remove } = setup();
      await expect(remove(TARGET, 'elsewhere')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('404s a caller outside the workspace', async () => {
      const { remove } = setup({ role: null });
      await expect(remove()).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a DM, whose member set is its identity', async () => {
      const { remove, tx } = setup({ kind: 'dm' });
      await expect(remove()).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.chatChannelMember.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses the default channel, even for an owner', async () => {
      const { remove, tx } = setup({ isDefault: true, role: 'owner' });
      await expect(remove()).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.chatChannelMember.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses removing yourself, which is leaving', async () => {
      const { remove, tx } = setup();
      await expect(remove(CALLER)).rejects.toThrow(/members\/me/);
      expect(tx.chatChannelMember.deleteMany).not.toHaveBeenCalled();
    });

    it('404s a target who is not in the channel, and announces nothing', async () => {
      const { remove, bus } = setup({ removed: 0 });
      await expect(remove()).rejects.toThrow(/not in this channel/);
      expect(bus.notifyMembership).not.toHaveBeenCalled();
    });

    it('refuses emptying a private channel', async () => {
      const { remove, bus } = setup({ kind: 'private', remaining: 0 });
      await expect(remove()).rejects.toBeInstanceOf(ConflictException);
      expect(bus.notifyMembership).not.toHaveBeenCalled();
    });
  });

  it('still succeeds when the membership notify fails, as leave does', async () => {
    const { remove, bus } = setup();
    bus.notifyMembership.mockRejectedValue(new Error('bus down'));
    await expect(remove()).resolves.toBeUndefined();
  });
});

describe('ChatChannelService.leave', () => {
  it("drops the leaver's bell rows for a private channel", async () => {
    const { service, tx } = setup({ kind: 'private' });
    await service.leave(CALLER, 'c1');
    expect(tx.notification.deleteMany).toHaveBeenCalledWith({
      where: {
        recipientId: CALLER,
        workspaceId: 'w1',
        threadId: 'c1',
        type: { in: ['chat_mention', 'chat_thread_reply', 'chat_dm'] },
      },
    });
  });

  it('keeps them for a public channel, which stays readable', async () => {
    const { service, tx } = setup({ kind: 'public' });
    await service.leave(CALLER, 'c1');
    expect(tx.chatChannelMember.deleteMany).toHaveBeenCalled();
    expect(tx.notification.deleteMany).not.toHaveBeenCalled();
  });

  it('drops nothing when the caller was not in the channel', async () => {
    const { service, tx } = setup({ kind: 'public', removed: 0 });
    await service.leave(CALLER, 'c1');
    expect(tx.notification.deleteMany).not.toHaveBeenCalled();
  });
});

describe('ChatChannelService with chat off', () => {
  const withMember = (chatEnabled: boolean) =>
    new ChatChannelService(
      {
        workspaceMember: {
          findFirst: jest.fn().mockResolvedValue({
            workspaceId: 'w1',
            role: 'member',
            workspace: { chatEnabled },
          }),
        },
      } as unknown as PrismaService,
      {} as ChatBus,
    );

  it('refuses a channel its reader could otherwise open', async () => {
    const { service } = setup({ chatEnabled: false });
    await expect(service.resolve(CALLER, 'c1')).rejects.toBeInstanceOf(
      ChatDisabledException,
    );
  });

  it('says nothing about the setting to somebody who cannot see it', async () => {
    const { service } = setup({ chatEnabled: false, role: null });
    await expect(service.resolve(CALLER, 'c1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses a chat member check but not a plain membership check', async () => {
    const off = withMember(false);
    await expect(off.assertChatMember(CALLER, 'team')).rejects.toBeInstanceOf(
      ChatDisabledException,
    );
    await expect(off.assertWorkspaceMember(CALLER, 'team')).resolves.toEqual({
      workspaceId: 'w1',
      role: 'member',
      chatEnabled: false,
    });
    await expect(
      withMember(true).assertChatMember(CALLER, 'team'),
    ).resolves.toEqual({ workspaceId: 'w1', role: 'member' });
  });
});

describe('ChatChannelService.openDm', () => {
  /** `blocks` are `UserBlock` rows as [blockerId, blockedId]. */
  function opening(blocks: Array<[number, number]> = []) {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({
          workspaceId: 'w1',
          role: 'member',
          workspace: { chatEnabled: true },
        }),
        count: jest.fn().mockResolvedValue(2),
      },
      chatChannel: {
        findUnique: jest.fn().mockResolvedValue({ id: 'dm1', lastSeq: 7n }),
      },
      chatChannelMember: { createMany },
      userBlock: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            blocks.map(([blockerId, blockedId]) => ({ blockerId, blockedId })),
          ),
      },
    };
    const service = new ChatChannelService(
      prisma as unknown as PrismaService,
      { notifyMembership: jest.fn() } as unknown as ChatBus,
    );
    // The summary query is not what this pins.
    jest.spyOn(service, 'summaryOf').mockResolvedValue({} as never);
    return { service, createMany };
  }

  it('restores a missing member at the channel tail', async () => {
    const { service, createMany } = opening();
    await service.openDm(CALLER, 'w1', [TARGET]);

    expect(createMany).toHaveBeenCalledWith({
      data: [
        { channelId: 'dm1', userId: CALLER, lastReadSeq: 7n },
        { channelId: 'dm1', userId: TARGET, lastReadSeq: 7n },
      ],
      skipDuplicates: true,
    });
  });

  it('refuses somebody the caller blocked, and says how to undo it', async () => {
    const { service, createMany } = opening([[CALLER, TARGET]]);
    await expect(service.openDm(CALLER, 'w1', [TARGET])).rejects.toThrow(
      /Unblock them in Settings/,
    );
    expect(createMany).not.toHaveBeenCalled();
  });

  it('refuses somebody who blocked the caller, without saying so', async () => {
    const { service, createMany } = opening([[TARGET, CALLER]]);
    const refused = service.openDm(CALLER, 'w1', [TARGET]);
    await expect(refused).rejects.toBeInstanceOf(ForbiddenException);
    await expect(refused).rejects.toThrow("You can't message this person.");
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe('ChatChannelService.update', () => {
  function updating(opts: Parameters<typeof setup>[0] = {}) {
    const h = setup(opts);
    jest.spyOn(h.service, 'summaryOf').mockResolvedValue({ id: 'c1' } as never);
    return h;
  }

  it.each([
    ['a rename', { name: 'renamed' }],
    ['a topic', { topic: 'new topic' }],
    ['an archive', { archived: true }],
    ['an unarchive', { archived: false }],
  ])('announces %s to every replica after it commits', async (_label, data) => {
    const { service, prisma, bus } = updating();
    await service.update(CALLER, 'c1', data);
    expect(
      (prisma.chatChannel as unknown as { update: jest.Mock }).update,
    ).toHaveBeenCalled();
    expect(bus.notifyChannel).toHaveBeenCalledWith({
      t: 'chn',
      c: 'c1',
      w: 'w1',
    });
  });

  it('announces nothing when the update is refused', async () => {
    const { service, bus } = updating({ createdBy: 99, role: 'member' });
    await expect(
      service.update(CALLER, 'c1', { name: 'renamed' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(bus.notifyChannel).not.toHaveBeenCalled();
  });

  it('still succeeds when the channel notify fails', async () => {
    const { service, bus } = updating();
    bus.notifyChannel.mockRejectedValue(new Error('bus down'));
    await expect(service.update(CALLER, 'c1', { topic: 't' })).resolves.toEqual(
      { id: 'c1' },
    );
  });
});

describe('ChatChannelService.markUnread', () => {
  function withRaw(opts: Parameters<typeof setup>[0] = {}) {
    const ctx = setup(opts);
    const executeRaw = jest.fn().mockResolvedValue(1);
    Object.assign(ctx.prisma, { $executeRaw: executeRaw });
    const summary = { id: 'c1', unreadCount: 3 };
    const summaryOf = jest
      .spyOn(ctx.service, 'summaryOf')
      .mockResolvedValue(summary as never);
    return { ...ctx, executeRaw, summary, summaryOf };
  }

  it('moves the read position to just before the message, backwards too', async () => {
    const { service, executeRaw } = withRaw();
    await service.markUnread(CALLER, 'c1', 7);

    const [strings, ...values] = executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const text = strings.join('?');
    // Not `GREATEST(m."lastReadSeq", …)` as in markRead: this one may go back.
    expect(text).not.toContain('GREATEST(m."lastReadSeq"');
    expect(text).toContain('GREATEST(0, LEAST(');
    expect(values).toEqual([6n, 'c1', CALLER]);
  });

  it('answers with the recounted summary', async () => {
    const { service, summary, summaryOf } = withRaw();
    await expect(service.markUnread(CALLER, 'c1', 7)).resolves.toBe(summary);
    expect(summaryOf).toHaveBeenCalledWith(CALLER, 'c1');
  });

  it('is a 404 for a channel the caller cannot read', async () => {
    const { service, executeRaw } = withRaw({
      kind: 'private',
      callerInChannel: false,
    });
    await expect(service.markUnread(CALLER, 'c1', 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('is a 404 under another workspace', async () => {
    const { service } = withRaw();
    await expect(
      service.markUnread(CALLER, 'c1', 7, 'elsewhere'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
