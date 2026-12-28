/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- in-memory Prisma fakes are untyped */
import { createHash, randomUUID } from 'node:crypto';
import type { OAuthClient } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { OAuthError } from './oauth-error';
import { sha256Hex } from './oauth-crypto';
import { OAuthTokenService } from './oauth-token.service';
import { hashReviewEntry, reviewExpiryDate } from '../auth/review-login';

type Row = Record<string, any>;

/** Field equality, with `null` matching null/undefined. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) =>
    v === null ? row[k] == null : row[k] === v,
  );
}

/** Just enough of Prisma's surface for `OAuthTokenService`. */
function fakePrisma() {
  const db = {
    codes: [] as Row[],
    grants: [] as Row[],
    tokens: [] as Row[],
    members: [] as Row[],
    users: [] as Row[],
    clients: [] as Row[],
  };
  const withGrant = (t: Row | undefined) => {
    if (!t) return null;
    const grant = db.grants.find((g) => g.id === t.grantId);
    const user = db.users.find((u) => u.id === grant?.userId);
    const client = db.clients.find((c) => c.id === grant?.clientId);
    return {
      ...t,
      grant: grant && {
        ...grant,
        user,
        client: client && { name: client.name },
      },
    };
  };
  const updateMany =
    (rows: Row[]) =>
    ({ where, data }: Row) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return Promise.resolve({ count: hit.length });
    };
  const prisma: Row = {
    oAuthAuthorizationCode: {
      findUnique: ({ where }: Row) =>
        Promise.resolve(
          db.codes.find((c) => c.hashedCode === where.hashedCode) ?? null,
        ),
      updateMany: updateMany(db.codes),
    },
    oAuthToken: {
      findUnique: ({ where }: Row) =>
        Promise.resolve(
          withGrant(db.tokens.find((t) => t.hashedToken === where.hashedToken)),
        ),
      updateMany: updateMany(db.tokens),
      createMany: ({ data }: Row) => {
        for (const d of data) {
          db.tokens.push({
            id: randomUUID(),
            usedAt: null,
            revokedAt: null,
            ...d,
          });
        }
        return Promise.resolve({ count: data.length });
      },
    },
    oAuthGrant: {
      findFirst: ({ where }: Row) =>
        Promise.resolve(db.grants.find((g) => matches(g, where)) ?? null),
      create: ({ data }: Row) => {
        const grant = {
          id: randomUUID(),
          createdAt: new Date(),
          lastUsedAt: null,
          revokedAt: null,
          ...data,
        };
        db.grants.push(grant);
        return Promise.resolve(grant);
      },
      update: ({ where, data }: Row) => {
        const grant = db.grants.find((g) => g.id === where.id)!;
        Object.assign(grant, data);
        return Promise.resolve(grant);
      },
      updateMany: updateMany(db.grants),
    },
    workspaceMember: {
      findUnique: ({ where }: Row) => {
        const { workspaceId, userId } = where.workspaceId_userId;
        const member = db.members.find(
          (m) => m.workspaceId === workspaceId && m.userId === userId,
        );
        const user = db.users.find((u) => u.id === userId);
        return Promise.resolve(member ? { ...member, user } : null);
      },
    },
  };
  prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
  return { db, prisma: prisma as unknown as PrismaService };
}

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const REDIRECT = 'https://client.example/cb';
const RESOURCE = 'http://localhost:3000/mcp';

const client = { id: 'client-1' } as OAuthClient;
const otherClient = { id: 'client-2' } as OAuthClient;

describe('OAuthTokenService', () => {
  let db: ReturnType<typeof fakePrisma>['db'];
  let service: OAuthTokenService;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv, PUBLIC_API_URL: 'http://localhost:3000' };
    const fake = fakePrisma();
    db = fake.db;
    service = new OAuthTokenService(fake.prisma);
    db.members.push({ id: 'm1', workspaceId: 'ws-1', userId: 7 });
    db.users.push({ id: 7, authProvider: 'github', email: 'u7@example.com' });
    db.clients.push({ id: client.id, name: 'Claude' });
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  function addCode(code = 'the-code', overrides: Row = {}) {
    db.codes.push({
      id: randomUUID(),
      hashedCode: sha256Hex(code),
      clientId: client.id,
      redirectUri: REDIRECT,
      codeChallenge: CHALLENGE,
      resource: RESOURCE,
      scopes: ['read', 'write'],
      userId: 7,
      workspaceId: 'ws-1',
      familyId: null,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      ...overrides,
    });
    return code;
  }

  const exchange = (code: string, extra: Row = {}, as = client) =>
    service.exchangeCode(as, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      ...extra,
    });

  it('refuses a suspended account everything, and works again on restore', async () => {
    const issued = await exchange(addCode());
    const unused = addCode('second-code');
    db.users[0].disabledAt = new Date();

    await expect(
      service.verifyAccessToken(issued.access_token),
    ).resolves.toBeNull();
    await expectGrantError(exchange(unused));
    const refresh = () =>
      service.refresh(client, {
        grant_type: 'refresh_token',
        refresh_token: issued.refresh_token,
      });
    await expectGrantError(refresh());

    // The refusals spent neither the code nor the refresh token.
    db.users[0].disabledAt = null;
    await expect(
      service.verifyAccessToken(issued.access_token),
    ).resolves.toBeTruthy();
    await expect(exchange(unused)).resolves.toBeTruthy();
    await expect(refresh()).resolves.toBeTruthy();
  });

  async function expectGrantError(
    p: Promise<unknown>,
    error = 'invalid_grant',
  ) {
    await expect(p).rejects.toBeInstanceOf(OAuthError);
    await p.catch((e: OAuthError) => expect(e.error).toBe(error));
  }

  describe('authorization_code', () => {
    it('issues an access/refresh pair with the space-separated scope', async () => {
      const res = await exchange(addCode());
      expect(res.token_type).toBe('Bearer');
      expect(res.expires_in).toBe(3600);
      expect(res.scope).toBe('read write');
      expect(res.access_token).toMatch(/^wfo_[A-Za-z0-9_-]{43}$/);
      expect(res.refresh_token).toMatch(/^wfr_[A-Za-z0-9_-]{43}$/);
      // Only hashes are stored.
      expect(db.tokens.map((t) => t.hashedToken)).toEqual([
        sha256Hex(res.access_token),
        sha256Hex(res.refresh_token),
      ]);
      const refresh = db.tokens.find((t) => t.kind === 'refresh')!;
      const days = (refresh.expiresAt.getTime() - Date.now()) / 86_400_000;
      expect(Math.round(days)).toBe(30);
    });

    it('verifies PKCE', async () => {
      await expectGrantError(
        exchange(addCode(), { code_verifier: 'x'.repeat(43) }),
      );
      await expectGrantError(
        exchange(addCode('c2'), { code_verifier: undefined }),
      );
    });

    it('binds the code to its client, redirect URI and resource', async () => {
      await expectGrantError(exchange(addCode(), {}, otherClient));
      await expectGrantError(
        exchange(addCode('c2'), { redirect_uri: 'https://client.example/x' }),
      );
      await expectGrantError(
        exchange(addCode('c3'), { resource: 'https://evil.example/mcp' }),
        'invalid_target',
      );
      // The matching resource (with a trailing slash) is fine.
      await expect(
        exchange(addCode('c4'), { resource: `${RESOURCE}/` }),
      ).resolves.toBeDefined();
    });

    it('refuses an expired code', async () => {
      const code = addCode('old', { expiresAt: new Date(Date.now() - 1) });
      await expectGrantError(exchange(code));
    });

    it('refuses a code for a workspace the user has left', async () => {
      db.members.length = 0;
      await expectGrantError(exchange(addCode()));
    });

    it('revokes what a reused code issued', async () => {
      const code = addCode();
      const first = await exchange(code);
      await expectGrantError(exchange(code));
      expect(db.tokens.every((t) => t.revokedAt)).toBe(true);
      expect(await service.verifyAccessToken(first.access_token)).toBeNull();
    });

    it('reuses the live grant for the same user, workspace and client', async () => {
      await exchange(addCode('a'));
      await exchange(addCode('b', { scopes: ['read'] }));
      expect(db.grants).toHaveLength(1);
      expect(db.grants[0].scopes).toEqual(['read']);
    });
  });

  describe('refresh_token', () => {
    const refresh = (token: string, as = client, extra: Row = {}) =>
      service.refresh(as, {
        grant_type: 'refresh_token',
        refresh_token: token,
        ...extra,
      });

    it('rotates the refresh token within its family', async () => {
      const first = await exchange(addCode());
      const second = await refresh(first.refresh_token);
      expect(second.refresh_token).not.toBe(first.refresh_token);
      expect(second.scope).toBe('read write');
      const families = new Set(db.tokens.map((t) => t.familyId));
      expect(families.size).toBe(1);
      expect(
        await service.verifyAccessToken(second.access_token),
      ).not.toBeNull();
    });

    it('revokes the whole family when a rotated token is replayed', async () => {
      const first = await exchange(addCode());
      const second = await refresh(first.refresh_token);
      await expectGrantError(refresh(first.refresh_token));
      expect(await service.verifyAccessToken(second.access_token)).toBeNull();
      await expectGrantError(refresh(second.refresh_token));
    });

    it('refuses an expired or revoked refresh token', async () => {
      const first = await exchange(addCode());
      const row = db.tokens.find((t) => t.kind === 'refresh')!;
      row.expiresAt = new Date(Date.now() - 1);
      await expectGrantError(refresh(first.refresh_token));

      const other = await exchange(addCode('c2'));
      await service.revoke(client, other.refresh_token);
      await expectGrantError(refresh(other.refresh_token));
    });

    it('refuses another client and unknown tokens', async () => {
      const first = await exchange(addCode());
      await expectGrantError(refresh(first.refresh_token, otherClient));
      await expectGrantError(refresh('wfr_nope'));
      await expectGrantError(refresh(first.access_token));
    });

    it('may narrow the scope but never widen it', async () => {
      const first = await exchange(addCode('a', { scopes: ['read'] }));
      await expectGrantError(
        refresh(first.refresh_token, client, { scope: 'write' }),
        'invalid_scope',
      );
      const wide = await exchange(addCode('b'));
      const narrowed = await refresh(wide.refresh_token, client, {
        scope: 'read',
      });
      expect(narrowed.scope).toBe('read');
    });
  });

  describe('verifyAccessToken', () => {
    it('returns the identity of a live token', async () => {
      const res = await exchange(addCode());
      const identity = await service.verifyAccessToken(res.access_token);
      expect(identity).toEqual({
        userId: 7,
        workspaceId: 'ws-1',
        scopes: ['read', 'write'],
        clientId: client.id,
        // The client's display name rides the same query, so a write can be
        // attributed to the app ("via Claude") without a second lookup.
        clientName: 'Claude',
        grantId: db.grants[0].id,
        resource: RESOURCE,
      });
      expect(db.grants[0].lastUsedAt).toBeInstanceOf(Date);
    });

    it('refuses refresh tokens, expired tokens and unknown tokens', async () => {
      const res = await exchange(addCode());
      expect(await service.verifyAccessToken(res.refresh_token)).toBeNull();
      expect(await service.verifyAccessToken('wfo_unknown')).toBeNull();
      expect(await service.verifyAccessToken('wfb_key')).toBeNull();
      db.tokens.find((t) => t.kind === 'access')!.expiresAt = new Date(0);
      expect(await service.verifyAccessToken(res.access_token)).toBeNull();
    });

    it('refuses once the grant is revoked or the membership is gone', async () => {
      const res = await exchange(addCode());
      db.members.length = 0;
      expect(await service.verifyAccessToken(res.access_token)).toBeNull();
      db.members.push({ id: 'm1', workspaceId: 'ws-1', userId: 7 });
      await service.revokeGrant(7, db.grants[0].id);
      expect(await service.verifyAccessToken(res.access_token)).toBeNull();
    });

    // A review account's connector tokens die with its
    // REVIEW_LOGIN_ACCOUNTS entry, so removing the variable revokes them.
    describe('review accounts', () => {
      let entry: string;

      beforeAll(async () => {
        entry = await hashReviewEntry(
          'u7@example.com',
          'correct-horse-battery',
          reviewExpiryDate(14),
        );
      });

      beforeEach(() => {
        db.users[0].authProvider = 'review';
      });

      it('accepts a token while the entry is live', async () => {
        process.env.REVIEW_LOGIN_ACCOUNTS = entry;
        const res = await exchange(addCode());
        expect(
          await service.verifyAccessToken(res.access_token),
        ).not.toBeNull();
      });

      it('refuses the token once the entry expires or is removed', async () => {
        process.env.REVIEW_LOGIN_ACCOUNTS = entry;
        const res = await exchange(addCode());
        process.env.REVIEW_LOGIN_ACCOUNTS = entry.replace(
          /@\d{4}-\d{2}-\d{2}$/,
          '@2020-01-01',
        );
        expect(await service.verifyAccessToken(res.access_token)).toBeNull();
        delete process.env.REVIEW_LOGIN_ACCOUNTS;
        expect(await service.verifyAccessToken(res.access_token)).toBeNull();
      });

      it('leaves a non-review user unaffected', async () => {
        db.users[0].authProvider = 'google';
        delete process.env.REVIEW_LOGIN_ACCOUNTS;
        const res = await exchange(addCode());
        expect(
          await service.verifyAccessToken(res.access_token),
        ).not.toBeNull();
      });
    });

    it('caps the token scopes at the grant scopes', async () => {
      const res = await exchange(addCode());
      db.grants[0].scopes = ['read'];
      const identity = await service.verifyAccessToken(res.access_token);
      expect(identity?.scopes).toEqual(['read']);
    });
  });

  describe('revocation', () => {
    it('ignores a token of another client', async () => {
      const res = await exchange(addCode());
      await service.revoke(otherClient, res.refresh_token);
      expect(await service.verifyAccessToken(res.access_token)).not.toBeNull();
    });

    it('revokes only the access token when given one', async () => {
      const res = await exchange(addCode());
      await service.revoke(client, res.access_token);
      expect(await service.verifyAccessToken(res.access_token)).toBeNull();
      await expect(
        service.refresh(client, { refresh_token: res.refresh_token }),
      ).resolves.toBeDefined();
    });

    it('revokeGrant answers 404 for a grant that is not the caller’s', async () => {
      await exchange(addCode());
      await expect(service.revokeGrant(8, db.grants[0].id)).rejects.toThrow(
        'Grant not found',
      );
    });
  });
});
