import { Logger } from '@nestjs/common';
import { fakeAudit } from '../../test/helpers/fake-audit';
import { PrismaService } from '../database/prisma.service';
import { SignUpRestrictedError } from './sign-up-policy';
import {
  AccountSuspendedError,
  BotSignInRefusedError,
  EmailProviderConflictError,
  UserService,
} from './user.service';
import type { WebhookEventService } from '../webhook/webhook-event.service';
import type { SampleSeedService } from '../sample/sample-seed.service';

/** A `WebhookEventService` double; `emitMemberEvent` records each join. */
function fakeEvents(enabled = false) {
  const emitMemberEvent = jest.fn().mockResolvedValue(undefined);
  return {
    events: { enabled, emitMemberEvent } as unknown as WebhookEventService,
    emitMemberEvent,
  };
}

const noEvents = () => fakeEvents().events;

/** A `SampleSeedService` double; `seedWelcome` records each seed. */
function fakeSamples(
  seedWelcome: jest.Mock = jest.fn().mockResolvedValue(undefined),
) {
  return {
    samples: { seedWelcome } as unknown as SampleSeedService,
    seedWelcome,
  };
}

const noSamples = () => fakeSamples().samples;

/**
 * Enough of Prisma to exercise sign-up: unique indexes on `User.email` and
 * `Workspace.slug`, and a `$transaction` that actually rolls back. The
 * rollback is the point of two of the assertions below — a failed workspace
 * insert used to leave the user row behind, and the next sign-in then found
 * that row and returned it without ever retrying the workspace.
 */
function makePrisma() {
  let users: Array<Record<string, unknown>> = [];
  let workspaces: Array<Record<string, unknown>> = [];
  let members: Array<Record<string, unknown>> = [];
  let channels: Array<Record<string, unknown>> = [];
  let nextUserId = 1;
  let nextWorkspaceId = 1;

  const unique = (target: string) =>
    Object.assign(new Error('Unique constraint failed'), {
      code: 'P2002',
      meta: { target: [target] },
    });

  const client = {
    user: {
      findUnique: ({ where }: { where: { email?: string; id?: number } }) =>
        Promise.resolve(
          users.find(
            (u) =>
              (where.email !== undefined && u.email === where.email) ||
              (where.id !== undefined && u.id === where.id),
          ) ?? null,
        ),
      create: ({ data }: { data: Record<string, unknown> }) => {
        if (users.some((u) => u.email === data.email)) {
          return Promise.reject(unique('email'));
        }
        const row = { id: nextUserId++, ...data };
        users.push(row);
        return Promise.resolve(row);
      },
      update: ({
        where,
        data,
      }: {
        where: { id: number };
        data: Record<string, unknown>;
      }) => {
        const row = users.find((u) => u.id === where.id)!;
        Object.assign(row, data);
        return Promise.resolve(row);
      },
    },
    workspace: {
      findUnique: ({ where }: { where: { slug: string } }) =>
        Promise.resolve(workspaces.find((w) => w.slug === where.slug) ?? null),
      create: ({ data }: { data: Record<string, unknown> }) => {
        if (workspaces.some((w) => w.slug === data.slug)) {
          return Promise.reject(unique('slug'));
        }
        const row = { id: `ws-${nextWorkspaceId++}`, ...data };
        workspaces.push(row);
        return Promise.resolve(row);
      },
    },
    workspaceMember: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        members.push(data);
        return Promise.resolve(data);
      },
    },
    chatChannel: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        channels.push(data);
        return Promise.resolve(data);
      },
    },
    // `createDefaultChannel` may post into the new channel (the onboarding
    // welcome message, docs/design/onboarding.md § 1).
    chatMessage: {
      create: ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(data),
    },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
      const snapshot = {
        users: [...users],
        workspaces: [...workspaces],
        members: [...members],
        channels: [...channels],
      };
      try {
        return await cb(client);
      } catch (error) {
        users = snapshot.users;
        workspaces = snapshot.workspaces;
        members = snapshot.members;
        channels = snapshot.channels;
        throw error;
      }
    },
  };

  return {
    client: client as unknown as PrismaService,
    state: {
      users: () => users,
      workspaces: () => workspaces,
      members: () => members,
      channels: () => channels,
    },
  };
}

describe('UserService.createUserWithWorkspace', () => {
  // A review account (auth/review-login.ts) is created with an explicit
  // null so it stays outside the population a cross-provider sign-in may
  // merge into; an omitted value means "verified now", as before.
  it('keeps an explicit null emailVerifiedAt, defaults an omitted one to now', async () => {
    const prisma = makePrisma();
    const users = new UserService(
      prisma.client,
      noEvents(),
      noSamples(),
      fakeAudit().audit,
    );

    const review = await users.createUserWithWorkspace({
      authProvider: 'review',
      username: 'reviewer',
      email: 'reviewer@x.com',
      emailVerifiedAt: null,
    });
    const oauth = await users.createUserWithWorkspace({
      authProvider: 'github',
      username: 'ada',
      email: 'ada@x.com',
    });

    expect(review.emailVerifiedAt).toBeNull();
    expect(oauth.emailVerifiedAt).toBeInstanceOf(Date);
  });
});

describe('UserService.findOrCreateUser', () => {
  function service() {
    const prisma = makePrisma();
    return {
      service: new UserService(
        prisma.client,
        noEvents(),
        noSamples(),
        fakeAudit().audit,
      ),
      ...prisma,
    };
  }

  const google = (username: string, email: string) => ({
    authProvider: 'google',
    username,
    email,
  });

  it('creates the user, their workspace and their membership', async () => {
    const { service: users, state } = service();

    const user = await users.findOrCreateUser(
      google('Ada Lovelace', 'a@x.com'),
    );

    expect(user!.email).toBe('a@x.com');
    expect(state.workspaces()[0].slug).toBe('ada-lovelace-s-workspace');
    expect(state.members()).toHaveLength(1);
    expect(state.channels()).toEqual([
      expect.objectContaining({
        name: 'general',
        defaultKey: state.workspaces()[0].id,
      }),
    ]);
    // Created from an address the strategy verified, so it is already in the
    // population a cross-provider sign-in may merge into.
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
  });

  /**
   * Google's `username` is a `displayName`: not unique, and not restricted to
   * ASCII. Two people with the same name derived the same `@unique` slug, so
   * the second sign-up 500'd *after* writing the user row — leaving an
   * account with no workspace that no later attempt would repair.
   */
  it('gives a colliding display name its own workspace slug', async () => {
    const { service: users, state } = service();

    await users.findOrCreateUser(google('Ada Lovelace', 'a@x.com'));
    const second = await users.findOrCreateUser(
      google('Ada Lovelace', 'b@x.com'),
    );

    expect(second).not.toBeNull();
    const slugs = state.workspaces().map((w) => w.slug);
    expect(slugs).toHaveLength(2);
    expect(new Set(slugs).size).toBe(2);
    expect(slugs[1]).toMatch(/^ada-lovelace-s-workspace-[0-9a-f]{6}$/);
    expect(state.members()).toHaveLength(2);
  });

  // A name with no ASCII alphanumerics reduced to the *same* empty base for
  // everyone, which is both unroutable and a guaranteed collision.
  it('falls back to a neutral base for a name that slugs to nothing', async () => {
    const { service: users, state } = service();

    await users.findOrCreateUser(google('김철수', 'a@x.com'));
    await users.findOrCreateUser(google('🌊🧇', 'b@x.com'));

    const slugs = state.workspaces().map((w) => w.slug) as string[];
    expect(slugs[0]).toBe('workspace');
    expect(slugs[1]).toMatch(/^workspace-[0-9a-f]{6}$/);
  });

  it('leaves no user row behind when the workspace cannot be created', async () => {
    const { service: users, client, state } = service();
    const workspace = (
      client as unknown as {
        workspace: { create: (args: unknown) => Promise<unknown> };
      }
    ).workspace;
    workspace.create = () => Promise.reject(new Error('database is down'));

    await expect(
      users.findOrCreateUser(google('Ada Lovelace', 'a@x.com')),
    ).rejects.toThrow('database is down');
    expect(state.users()).toHaveLength(0);
  });

  /**
   * A bot's `.invalid` address can never be verified by a provider, so this
   * is defense in depth: whatever lands on a bot row is refused, even a
   * proven one, and the row is left untouched.
   */
  it.each([null, new Date()])(
    'refuses to sign in as a bot (emailVerifiedAt %s)',
    async (emailVerifiedAt) => {
      const { service: users, state } = service();
      state.users().push({
        id: 1,
        kind: 'bot',
        authProvider: 'bot',
        username: 'deck-bot',
        email: 'bot-1@bots.wafflebase.invalid',
        emailVerifiedAt,
      });

      await expect(
        users.findOrCreateUser({
          authProvider: 'bot',
          username: 'deck-bot',
          email: 'bot-1@bots.wafflebase.invalid',
        }),
      ).rejects.toBeInstanceOf(BotSignInRefusedError);
      expect(state.users()[0].emailVerifiedAt).toBe(emailVerifiedAt);
      expect(state.workspaces()).toHaveLength(0);
    },
  );

  /**
   * The email is the identity both providers are matched on, so a row whose
   * address was never proven — every row created before the strategies read
   * the provider's verification flag — is not one a *different* provider may
   * be merged into. An unverified GitHub primary address could have squatted
   * somebody else's.
   */
  describe('cross-provider merge', () => {
    it('refuses an account this deployment never saw proven', async () => {
      const { service: users, state } = service();
      state.users().push({
        id: 1,
        authProvider: 'github',
        username: 'squatter',
        email: 'ada@example.com',
        emailVerifiedAt: null,
      });

      await expect(
        users.findOrCreateUser(google('Ada Lovelace', 'ada@example.com')),
      ).rejects.toBeInstanceOf(EmailProviderConflictError);
      expect(state.users()).toHaveLength(1);
    });

    // The legitimate owner opens it themselves: signing in again with the
    // provider the row was created under proves the address.
    it('stamps the row when its own provider signs in again', async () => {
      const { service: users, state } = service();
      state.users().push({
        id: 1,
        authProvider: 'github',
        username: 'ada',
        email: 'ada@example.com',
        emailVerifiedAt: null,
      });

      const stamped = await users.findOrCreateUser({
        authProvider: 'github',
        username: 'ada',
        email: 'ada@example.com',
      });
      expect(stamped!.emailVerifiedAt).toBeInstanceOf(Date);

      const merged = await users.findOrCreateUser(
        google('Ada Lovelace', 'ada@example.com'),
      );
      expect(merged!.id).toBe(1);
      // One account, one workspace — the merge is the point of matching on
      // email at all.
      expect(state.workspaces()).toHaveLength(0);
    });

    it('merges into an already proven account', async () => {
      const { service: users, state } = service();
      state.users().push({
        id: 1,
        authProvider: 'github',
        username: 'ada',
        email: 'ada@example.com',
        emailVerifiedAt: new Date(),
      });

      const merged = await users.findOrCreateUser(
        google('Ada Lovelace', 'ada@example.com'),
      );
      expect(merged!.id).toBe(1);
    });
  });
});

/**
 * Prisma's `where` semantics for the scalar equality filters these fakes see.
 * Driven by the `where` the *service* passes rather than hard-coded, so a
 * dropped clause (`claimedAt: null`, `authorID: null`) widens the fake's
 * match the same way it would widen the real query — which is what makes the
 * guard and the authorship assertions below able to fail at all.
 */
function matchesWhere(
  row: Record<string, unknown>,
  where: Record<string, unknown>,
): boolean {
  return Object.entries(where).every(
    ([field, expected]) => (row[field] ?? null) === (expected ?? null),
  );
}

/**
 * Enough of Prisma for claiming: claim rows guarded by `claimedAt`, members
 * keyed on (workspace, user), and documents with an optional author. The
 * `$transaction` hands the same client back, which is all the guard needs —
 * what is under test is that a claim already taken is not taken again.
 */
function makeClaimPrisma(
  claims: Array<{
    id: string;
    workspaceId: string;
    githubId: string;
    claimedAt?: Date | null;
    claimedBy?: number | null;
  }>,
  documents: Array<{
    id: string;
    workspaceId: string;
    authorID: number | null;
  }>,
) {
  const joins: Array<{ channelId: string; userId: number }> = [];
  const members: Array<{
    workspaceId: string;
    userId: number;
    role: string;
    position?: number;
  }> = [];
  const client = {
    workspaceClaim: {
      findMany: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(claims.filter((c) => matchesWhere(c, where))),
      updateMany: ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: { claimedAt: Date; claimedBy: number };
      }) => {
        const rows = claims.filter((c) => matchesWhere(c, where));
        rows.forEach((c) => Object.assign(c, data));
        return Promise.resolve({ count: rows.length });
      },
    },
    workspaceMember: {
      findUnique: ({
        where,
      }: {
        where: { workspaceId_userId: { workspaceId: string; userId: number } };
      }) => {
        const key = where.workspaceId_userId;
        return Promise.resolve(
          members.find(
            (m) => m.workspaceId === key.workspaceId && m.userId === key.userId,
          ) ?? null,
        );
      },
      aggregate: ({ where }: { where: { userId: number } }) => {
        const positions = members
          .filter((m) => m.userId === where.userId)
          .map((m) => m.position ?? 0);
        return Promise.resolve({
          _max: { position: positions.length ? Math.max(...positions) : null },
        });
      },
      upsert: ({
        where,
        create,
        update,
      }: {
        where: { workspaceId_userId: { workspaceId: string; userId: number } };
        create: {
          workspaceId: string;
          userId: number;
          role: string;
          position: number;
        };
        update: { role: string };
      }) => {
        const key = where.workspaceId_userId;
        const row = members.find(
          (m) => m.workspaceId === key.workspaceId && m.userId === key.userId,
        );
        if (row) Object.assign(row, update);
        else members.push({ ...create });
        return Promise.resolve(row ?? create);
      },
    },
    document: {
      updateMany: ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: { authorID: number };
      }) => {
        const rows = documents.filter((d) => matchesWhere(d, where));
        rows.forEach((d) => Object.assign(d, data));
        return Promise.resolve({ count: rows.length });
      },
    },
    chatChannel: {
      findUnique: ({ where }: { where: { defaultKey: string } }) =>
        Promise.resolve({ id: `general-${where.defaultKey}`, lastSeq: 0n }),
    },
    chatChannelMember: {
      createMany: ({
        data,
      }: {
        data: { channelId: string; userId: number }[];
      }) => {
        joins.push(
          ...data.map((d) => ({ channelId: d.channelId, userId: d.userId })),
        );
        return Promise.resolve({ count: data.length });
      },
    },
    $executeRaw: () => Promise.resolve(1),
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => cb(client),
  };
  return { client: client as unknown as PrismaService, members, joins };
}

describe('UserService.claimGithubWorkspaces', () => {
  it('makes the GitHub account the owner of every workspace waiting for it', async () => {
    const claims = [
      { id: 'c1', workspaceId: 'w1', githubId: '7' },
      { id: 'c2', workspaceId: 'w2', githubId: '7' },
      { id: 'c3', workspaceId: 'w3', githubId: '8' },
    ];
    const documents = [
      { id: 'd1', workspaceId: 'w1', authorID: null },
      { id: 'd2', workspaceId: 'w1', authorID: 99 },
      { id: 'd3', workspaceId: 'w3', authorID: null },
    ];
    const { client, members } = makeClaimPrisma(claims, documents);

    const claimed = await new UserService(
      client,
      noEvents(),
      noSamples(),
      fakeAudit().audit,
    ).claimGithubWorkspaces(5, '7');

    expect(claimed).toBe(2);
    expect(members).toEqual([
      { workspaceId: 'w1', userId: 5, role: 'owner', position: 0 },
      { workspaceId: 'w2', userId: 5, role: 'owner', position: 1 },
    ]);
    // Only unattributed documents in the claimed workspaces change hands.
    expect(documents.map((d) => d.authorID)).toEqual([5, 99, null]);
    expect(claims[0]).toMatchObject({ claimedBy: 5 });
    expect(claims[2]).not.toHaveProperty('claimedBy');
  });

  it("joins the claimer to each claimed workspace's #general", async () => {
    const claims = [{ id: 'c1', workspaceId: 'w1', githubId: '7' }];
    const { client, joins } = makeClaimPrisma(claims, []);

    await new UserService(
      client,
      noEvents(),
      noSamples(),
      fakeAudit().audit,
    ).claimGithubWorkspaces(5, '7');

    expect(joins).toEqual([{ channelId: 'general-w1', userId: 5 }]);
  });

  it('does not claim a workspace twice', async () => {
    const claims = [{ id: 'c1', workspaceId: 'w1', githubId: '7' }];
    const { client, members } = makeClaimPrisma(claims, []);
    const service = new UserService(
      client,
      noEvents(),
      noSamples(),
      fakeAudit().audit,
    );

    expect(await service.claimGithubWorkspaces(5, '7')).toBe(1);
    expect(await service.claimGithubWorkspaces(5, '7')).toBe(0);
    expect(members).toHaveLength(1);
  });

  /**
   * The `claimedAt: null` on the *update* is the guard that matters once two
   * sign-ins race: both read the claim as unclaimed, so only the conditional
   * update stops the second from handing the workspace a second owner and
   * re-attributing documents the winner already took.
   */
  it('loses the race for a claim another sign-in already took', async () => {
    const claims = [{ id: 'c1', workspaceId: 'w1', githubId: '7' }];
    const documents = [{ id: 'd1', workspaceId: 'w1', authorID: null }];
    const { client, members } = makeClaimPrisma(claims, documents);
    const workspaceClaim = (
      client as unknown as {
        workspaceClaim: { findMany: (args: unknown) => Promise<unknown> };
      }
    ).workspaceClaim;
    const read = workspaceClaim.findMany;
    // The other sign-in commits between our read and our update.
    workspaceClaim.findMany = async (args: unknown) => {
      const rows = await read(args);
      Object.assign(claims[0], { claimedAt: new Date(), claimedBy: 9 });
      return rows;
    };

    expect(
      await new UserService(
        client,
        noEvents(),
        noSamples(),
        fakeAudit().audit,
      ).claimGithubWorkspaces(5, '7'),
    ).toBe(0);
    expect(members).toEqual([]);
    expect(claims[0]).toMatchObject({ claimedBy: 9 });
    expect(documents[0].authorID).toBeNull();
  });

  it('upgrades an existing membership to owner', async () => {
    const claims = [{ id: 'c1', workspaceId: 'w1', githubId: '7' }];
    const { client, members } = makeClaimPrisma(claims, []);
    members.push({ workspaceId: 'w1', userId: 5, role: 'member' });

    await new UserService(
      client,
      noEvents(),
      noSamples(),
      fakeAudit().audit,
    ).claimGithubWorkspaces(5, '7');

    expect(members).toEqual([{ workspaceId: 'w1', userId: 5, role: 'owner' }]);
  });

  it("appends each claimed workspace after the claimer's last one", async () => {
    const claims = [{ id: 'c1', workspaceId: 'w1', githubId: '7' }];
    const { client, members } = makeClaimPrisma(claims, []);
    members.push({ workspaceId: 'own', userId: 5, role: 'owner', position: 3 });
    // Someone else's order does not move the claimer's.
    members.push({ workspaceId: 'x', userId: 6, role: 'owner', position: 9 });

    await new UserService(
      client,
      noEvents(),
      noSamples(),
      fakeAudit().audit,
    ).claimGithubWorkspaces(5, '7');

    expect(members).toContainEqual({
      workspaceId: 'w1',
      userId: 5,
      role: 'owner',
      position: 4,
    });
  });
});

/**
 * Every path that creates a `WorkspaceMember` emits `member.joined`
 * (docs/design/webhooks.md § Event catalog): sign-up and claims here,
 * `WorkspaceService.create` / `acceptInvite` in its own spec.
 */
describe('UserService member.joined webhook events', () => {
  it('emits for the owner membership sign-up creates', async () => {
    const prisma = makePrisma();
    const { events, emitMemberEvent } = fakeEvents(true);
    const user = await new UserService(
      prisma.client,
      events,
      noSamples(),
      fakeAudit().audit,
    ).findOrCreateUser({
      authProvider: 'google',
      username: 'ada',
      email: 'ada@example.com',
    });
    expect(emitMemberEvent).toHaveBeenCalledTimes(1);
    expect(emitMemberEvent).toHaveBeenCalledWith(expect.anything(), {
      type: 'member.joined',
      workspaceId: prisma.state.workspaces()[0].id,
      actor: user!.id,
      userId: user!.id,
      role: 'owner',
    });
  });

  it('emits for a membership a claim creates, not for one it promotes', async () => {
    const claims = [
      { id: 'c1', workspaceId: 'w1', githubId: '7' },
      { id: 'c2', workspaceId: 'w2', githubId: '7' },
    ];
    const { client, members } = makeClaimPrisma(claims, []);
    members.push({ workspaceId: 'w2', userId: 5, role: 'member' });
    const { events, emitMemberEvent } = fakeEvents(true);

    await new UserService(
      client,
      events,
      noSamples(),
      fakeAudit().audit,
    ).claimGithubWorkspaces(5, '7');

    expect(emitMemberEvent).toHaveBeenCalledTimes(1);
    expect(emitMemberEvent).toHaveBeenCalledWith(expect.anything(), {
      type: 'member.joined',
      workspaceId: 'w1',
      actor: 5,
      userId: 5,
      role: 'owner',
    });
  });
});

/**
 * The sample welcome note (docs/design/onboarding.md § 2) is seeded after the
 * sign-up transaction commits — Yorkie cannot join a Prisma transaction — and
 * nothing it does can fail the sign-in.
 */
describe('UserService sample seeding', () => {
  const login = {
    authProvider: 'google',
    username: 'ada',
    email: 'ada@example.com',
  };

  it('seeds the new workspace after the transaction commits', async () => {
    const prisma = makePrisma();
    let inTransaction = false;
    const client = prisma.client as unknown as {
      $transaction: (cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    };
    const transaction = client.$transaction;
    client.$transaction = async (cb) => {
      inTransaction = true;
      try {
        return await transaction(cb);
      } finally {
        inTransaction = false;
      }
    };
    let seededInTransaction: boolean | undefined;
    const { samples, seedWelcome } = fakeSamples(
      jest.fn().mockImplementation(() => {
        seededInTransaction = inTransaction;
        return Promise.resolve();
      }),
    );

    await new UserService(
      prisma.client,
      noEvents(),
      samples,
      fakeAudit().audit,
    ).findOrCreateUser(login);

    expect(seedWelcome).toHaveBeenCalledTimes(1);
    expect(seedWelcome).toHaveBeenCalledWith(prisma.state.workspaces()[0].id);
    expect(seededInTransaction).toBe(false);
  });

  it('does not seed when the sign-in finds an existing user', async () => {
    const prisma = makePrisma();
    const { samples, seedWelcome } = fakeSamples();
    const users = new UserService(
      prisma.client,
      noEvents(),
      samples,
      fakeAudit().audit,
    );

    await users.findOrCreateUser(login);
    await users.findOrCreateUser(login);

    expect(seedWelcome).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('yorkie is down'))],
    [
      'throws',
      () => {
        throw new Error('yorkie is down');
      },
    ],
  ])('still signs in when the seeder %s', async (_label, impl) => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const prisma = makePrisma();
    const { samples } = fakeSamples(jest.fn().mockImplementation(impl));

    const user = await new UserService(
      prisma.client,
      noEvents(),
      samples,
      fakeAudit().audit,
    ).findOrCreateUser(login);

    expect(user!.email).toBe('ada@example.com');
    expect(prisma.state.workspaces()).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('yorkie is down'),
    );
    warn.mockRestore();
  });
});

describe('UserService sign-in rules', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  const ada = {
    authProvider: 'google',
    username: 'Ada',
    email: 'ada@x.com',
  };

  function setup() {
    const prisma = makePrisma();
    const findInvite = jest.fn().mockResolvedValue(null);
    const audit = fakeAudit();
    Object.assign(prisma.client, {
      workspaceInvite: { findUnique: findInvite },
    });
    return {
      users: new UserService(
        prisma.client,
        noEvents(),
        noSamples(),
        audit.audit,
      ),
      audit,
      state: prisma.state,
      findInvite,
    };
  }

  it('limits creation only: an existing account still signs in', async () => {
    const { users, state } = setup();
    await users.findOrCreateUser(ada);
    process.env.SIGNUP_MODE = 'invite';

    await expect(users.findOrCreateUser(ada)).resolves.toMatchObject({
      email: 'ada@x.com',
    });
    await expect(
      users.findOrCreateUser({ ...ada, email: 'new@x.com' }),
    ).rejects.toBeInstanceOf(SignUpRestrictedError);
    // A caller that says nothing about admission is refused, not waved on.
    await expect(
      users.createUserWithWorkspace({ ...ada, email: 'new@x.com' }),
    ).rejects.toBeInstanceOf(SignUpRestrictedError);
    expect(state.users()).toHaveLength(1);
    expect(state.workspaces()).toHaveLength(1);
  });

  it('records who was created, and only the domain of who was refused', async () => {
    const { users, audit } = setup();
    await users.findOrCreateUser(ada);
    process.env.SIGNUP_MODE = 'invite';
    await expect(
      users.findOrCreateUser({ ...ada, email: 'new@y.com' }),
    ).rejects.toBeInstanceOf(SignUpRestrictedError);

    const rows = audit.entries.filter((e) => e.workspaceId === null);
    expect(rows).toMatchObject([
      { action: 'account.created', targetName: 'Ada' },
      {
        action: 'signup.refused',
        actorUserId: null,
        targetId: null,
        metadata: { authProvider: 'google', domain: 'y.com' },
      },
    ]);
    expect(JSON.stringify(rows[1])).not.toContain('new@');
  });

  it('admits a new account that holds a live invite', async () => {
    const { users, findInvite } = setup();
    process.env.SIGNUP_MODE = 'invite';
    findInvite.mockResolvedValue({
      expiresAt: null,
      creator: { disabledAt: null },
    });
    await expect(
      users.findOrCreateUser(ada, { inviteToken: 'tok' }),
    ).resolves.toMatchObject({ email: 'ada@x.com' });
  });

  it('refuses a suspended account, writing nothing', async () => {
    const { users, state } = setup();
    await users.findOrCreateUser(ada);
    Object.assign(state.users()[0], {
      disabledAt: new Date(),
      emailVerifiedAt: null,
    });
    await expect(users.findOrCreateUser(ada)).rejects.toBeInstanceOf(
      AccountSuspendedError,
    );
    expect(state.users()[0].emailVerifiedAt).toBeNull();
  });

  it('gives both of two racing first sign-ins the one account', async () => {
    const { users, state } = setup();
    const [a, b] = await Promise.all([
      users.findOrCreateUser(ada),
      users.findOrCreateUser(ada),
    ]);
    expect(a.id).toBe(b.id);
    expect(state.users()).toHaveLength(1);
  });
});
