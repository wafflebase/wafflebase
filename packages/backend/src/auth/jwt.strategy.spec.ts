import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserService } from '../user/user.service';
import { JwtStrategy } from './jwt.strategy';
import { hashReviewEntry, reviewExpiryDate } from './review-login';

function makeStrategy(
  account: {
    kind: string;
    authProvider?: string;
    email?: string;
    locale?: string | null;
    disabledAt?: Date | null;
  } | null = {
    kind: 'person',
  },
) {
  const users = {
    user: jest.fn().mockResolvedValue(account),
  } as unknown as UserService;
  const config = {
    get: jest.fn((k: string) => (k === 'JWT_SECRET' ? 'secret' : undefined)),
  } as unknown as ConfigService;
  return new JwtStrategy(config, users);
}

describe('JwtStrategy.validate', () => {
  const base = {
    sub: 1,
    username: 'alice',
    email: 'alice@example.com',
    photo: null,
  };

  it('accepts an access token', async () => {
    const user = await makeStrategy().validate({
      ...base,
      tokenType: 'access',
    });
    expect(user).toEqual({
      id: 1,
      username: 'alice',
      email: 'alice@example.com',
      photo: null,
      authProvider: undefined,
      locale: null,
    });
  });

  it("carries the account's saved UI language for GET /auth/me", async () => {
    const user = await makeStrategy({ kind: 'person', locale: 'ko' }).validate({
      ...base,
      tokenType: 'access',
    });
    expect(user.locale).toBe('ko');
  });

  it('drops a stored language this build does not support', async () => {
    const user = await makeStrategy({ kind: 'person', locale: 'xx' }).validate({
      ...base,
      tokenType: 'access',
    });
    expect(user.locale).toBeNull();
  });

  it('refuses a suspended account, whose token is still in date', async () => {
    await expect(
      makeStrategy({ kind: 'person', disabledAt: new Date() }).validate({
        ...base,
        tokenType: 'access',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a refresh token replayed as a Bearer session', async () => {
    await expect(
      makeStrategy().validate({ ...base, tokenType: 'refresh' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a client-readable Yorkie token replayed as a session', async () => {
    await expect(
      makeStrategy().validate({ typ: 'yorkie', sub: 1 }),
    ).rejects.toThrow(UnauthorizedException);
  });

  // `DELETE /users/me` revokes sessions through this check: the JWT itself
  // stays valid until it expires.
  it('rejects an access token whose account was deleted', async () => {
    await expect(
      makeStrategy(null).validate({ ...base, tokenType: 'access' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an access token naming a bot', async () => {
    await expect(
      makeStrategy({ kind: 'bot' }).validate({ ...base, tokenType: 'access' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token with no token type', async () => {
    await expect(makeStrategy().validate(base)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  // A review account lives only as long as its REVIEW_LOGIN_ACCOUNTS entry:
  // expiring or removing it ends sessions already issued.
  describe('review accounts', () => {
    const saved = process.env.REVIEW_LOGIN_ACCOUNTS;
    const review = {
      kind: 'person',
      authProvider: 'review',
      email: 'reviewer@example.com',
    };
    let entry: string;

    beforeAll(async () => {
      entry = await hashReviewEntry(
        'reviewer@example.com',
        'correct-horse-battery',
        reviewExpiryDate(14),
      );
    });

    afterEach(() => {
      if (saved === undefined) delete process.env.REVIEW_LOGIN_ACCOUNTS;
      else process.env.REVIEW_LOGIN_ACCOUNTS = saved;
    });

    it('accepts a review user while the entry is live', async () => {
      process.env.REVIEW_LOGIN_ACCOUNTS = entry;
      await expect(
        makeStrategy(review).validate({ ...base, tokenType: 'access' }),
      ).resolves.toMatchObject({ id: 1 });
    });

    it.each([
      ['removed', undefined],
      ['expired', 'EXPIRED'],
    ])('rejects a review user once the entry is %s', async (_l, value) => {
      if (value === undefined) delete process.env.REVIEW_LOGIN_ACCOUNTS;
      else
        process.env.REVIEW_LOGIN_ACCOUNTS = entry.replace(
          /@\d{4}-\d{2}-\d{2}$/,
          '@2020-01-01',
        );
      await expect(
        makeStrategy(review).validate({ ...base, tokenType: 'access' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('leaves a non-review user with the same address alone', async () => {
      delete process.env.REVIEW_LOGIN_ACCOUNTS;
      await expect(
        makeStrategy({ ...review, authProvider: 'google' }).validate({
          ...base,
          tokenType: 'access',
        }),
      ).resolves.toMatchObject({ id: 1 });
    });
  });
});
