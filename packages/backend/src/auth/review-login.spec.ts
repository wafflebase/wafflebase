import { Logger } from '@nestjs/common';
import * as crypto from 'node:crypto';
import {
  activeReviewAccounts,
  hashReviewEntry,
  isActiveReviewAccount,
  parseReviewAccounts,
  reviewAccessAllowed,
  reviewExpiryDate,
  reviewLoginConfigured,
  verifyReviewCredentials,
} from './review-login';

jest.mock('node:crypto', () => {
  const actual =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return {
    ...actual,
    scrypt: jest.fn(actual.scrypt),
    timingSafeEqual: jest.fn(actual.timingSafeEqual),
  };
});

const PASSWORD = 'correct-horse-battery';
/** A fixed clock for the parsing cases. */
const NOW = new Date('2027-03-10T12:00:00Z');
const SALT_KEY = 'scrypt$' + 'A'.repeat(22) + '$' + 'A'.repeat(86);

describe('review login accounts', () => {
  let entry: string;
  let warn: jest.SpyInstance;

  beforeAll(async () => {
    entry = await hashReviewEntry(
      'Reviewer@Example.com',
      PASSWORD,
      '2027-03-20',
    );
  });

  beforeEach(() => {
    jest.clearAllMocks();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  describe('hashReviewEntry', () => {
    it('prints a lower-cased email=scrypt$salt$key@date entry', () => {
      expect(entry).toMatch(
        /^reviewer@example\.com=scrypt\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}@2027-03-20$/,
      );
    });
  });

  describe('reviewExpiryDate', () => {
    it('counts UTC days from today', () => {
      expect(reviewExpiryDate(14, NOW)).toBe('2027-03-24');
      expect(reviewExpiryDate(1, new Date('2027-12-31T23:59:59Z'))).toBe(
        '2028-01-01',
      );
    });
  });

  describe('parseReviewAccounts', () => {
    it('reads nothing from an unset or empty value', () => {
      expect(parseReviewAccounts(undefined, NOW).size).toBe(0);
      expect(parseReviewAccounts('', NOW).size).toBe(0);
      expect(parseReviewAccounts(' ; ', NOW).size).toBe(0);
    });

    it('reads several valid entries and lower-cases the emails', async () => {
      const second = await hashReviewEntry(
        'two@example.com',
        PASSWORD,
        '2027-03-11',
      );
      const accounts = parseReviewAccounts(
        ` ${entry.replace('reviewer@', 'REVIEWER@')} ;${second}; `,
        NOW,
      );
      expect([...accounts.keys()]).toEqual([
        'reviewer@example.com',
        'two@example.com',
      ]);
      expect(warn).not.toHaveBeenCalled();
    });

    it.each([
      ['no separator', 'reviewer@example.com'],
      ['no email', '=scrypt$a$b@2027-03-20'],
      ['not an email', 'reviewer=scrypt$a$b@2027-03-20'],
      ['another scheme', 'a@b.c=bcrypt$a$b@2027-03-20'],
      ['missing parts', 'a@b.c=scrypt$abc@2027-03-20'],
      ['short salt', 'a@b.c=scrypt$AAAA$' + 'A'.repeat(86) + '@2027-03-20'],
      ['short key', 'a@b.c=scrypt$' + 'A'.repeat(22) + '$AAAA@2027-03-20'],
      [
        'non-base64url',
        'a@b.c=scrypt$' + '+'.repeat(22) + '$' + 'A'.repeat(86) + '@2027-03-20',
      ],
      ['no expiry', `a@b.c=${SALT_KEY}`],
      ['an empty expiry', `a@b.c=${SALT_KEY}@`],
      ['an unpadded date', `a@b.c=${SALT_KEY}@2027-3-20`],
      ['an impossible date', `a@b.c=${SALT_KEY}@2027-02-30`],
      ['a timestamp', `a@b.c=${SALT_KEY}@2027-03-20T00:00:00Z`],
      ['an expiry 32 days out', `a@b.c=${SALT_KEY}@2027-04-11`],
      ['an expiry a year out', `a@b.c=${SALT_KEY}@2028-03-10`],
    ])('ignores an entry with %s and warns without echoing it', (_l, bad) => {
      const accounts = parseReviewAccounts(`${bad};${entry}`, NOW);
      expect([...accounts.keys()]).toEqual(['reviewer@example.com']);
      expect(warn).toHaveBeenCalledTimes(1);
      const [[message]] = warn.mock.calls as [[string]];
      expect(message).toContain('#1');
      expect(message).not.toContain(bad);
      expect(message).not.toContain('scrypt$');
    });

    it('accepts an expiry exactly 31 days out', () => {
      const accounts = parseReviewAccounts(`a@b.c=${SALT_KEY}@2027-04-10`, NOW);
      expect(accounts.get('a@b.c')?.expiresAt).toEqual(
        new Date('2027-04-11T00:00:00Z'),
      );
      expect(warn).not.toHaveBeenCalled();
    });

    it('never logs the hash of an over-long expiry', () => {
      parseReviewAccounts(`a@b.c=${SALT_KEY}@2028-01-01`, NOW);
      const [[message]] = warn.mock.calls as [[string]];
      expect(message).toContain('31 days');
      expect(message).not.toContain('AAAA');
      expect(message).not.toContain('a@b.c');
    });
  });

  describe('expiry', () => {
    const at = (iso: string) => new Date(iso);
    let env: { REVIEW_LOGIN_ACCOUNTS: string };

    beforeEach(async () => {
      // Built from the real clock: the 31-day cap is judged when a value is
      // first read, which these helpers do with `new Date()`.
      const date = reviewExpiryDate(3);
      env = {
        REVIEW_LOGIN_ACCOUNTS: await hashReviewEntry(
          'reviewer@example.com',
          PASSWORD,
          date,
        ),
      };
    });

    it('is live through the end of its UTC date and inert after', () => {
      const end = new Date(`${reviewExpiryDate(4)}T00:00:00Z`);
      const before = new Date(end.getTime() - 1);
      expect(reviewLoginConfigured(env, before)).toBe(true);
      expect(isActiveReviewAccount('Reviewer@example.com', env, before)).toBe(
        true,
      );
      expect(activeReviewAccounts(env, before).size).toBe(1);

      expect(reviewLoginConfigured(env, end)).toBe(false);
      expect(isActiveReviewAccount('reviewer@example.com', env, end)).toBe(
        false,
      );
      expect(activeReviewAccounts(env, end).size).toBe(0);
    });

    it('treats a removed variable as every account expired', () => {
      expect(isActiveReviewAccount('reviewer@example.com', {})).toBe(false);
      expect(reviewLoginConfigured({})).toBe(false);
      expect(
        isActiveReviewAccount('reviewer@example.com', {
          REVIEW_LOGIN_ACCOUNTS: 'bad',
        }),
      ).toBe(false);
    });

    it('caches the parse, warning once per raw value', () => {
      const withBad = {
        REVIEW_LOGIN_ACCOUNTS: `bad;${env.REVIEW_LOGIN_ACCOUNTS}`,
      };
      expect(reviewLoginConfigured(withBad)).toBe(true);
      expect(isActiveReviewAccount('reviewer@example.com', withBad)).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('gates only review users in reviewAccessAllowed', () => {
      const review = { authProvider: 'review', email: 'reviewer@example.com' };
      expect(reviewAccessAllowed(review, env)).toBe(true);
      expect(reviewAccessAllowed(review, env, at('2999-01-01T00:00:00Z'))).toBe(
        false,
      );
      expect(reviewAccessAllowed(review, {})).toBe(false);
      expect(
        reviewAccessAllowed({ ...review, email: 'other@example.com' }, env),
      ).toBe(false);
      // A real user with the very same address is untouched by the list.
      expect(
        reviewAccessAllowed(
          { authProvider: 'github', email: review.email },
          {},
        ),
      ).toBe(true);
    });
  });

  describe('verifyReviewCredentials', () => {
    let accounts: ReturnType<typeof parseReviewAccounts>;

    beforeEach(() => {
      accounts = parseReviewAccounts(entry, NOW);
      jest.clearAllMocks();
    });

    it('accepts the right password, matching the email case-insensitively', async () => {
      await expect(
        verifyReviewCredentials(accounts, ' REVIEWER@example.com ', PASSWORD),
      ).resolves.toBe('reviewer@example.com');
      expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(1);
    });

    it('refuses a wrong password through the timing-safe compare', async () => {
      await expect(
        verifyReviewCredentials(accounts, 'reviewer@example.com', 'wrong-one'),
      ).resolves.toBeNull();
      expect(crypto.scrypt).toHaveBeenCalledTimes(1);
      expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(1);
    });

    it('still runs one scrypt for an unknown email', async () => {
      await expect(
        verifyReviewCredentials(accounts, 'stranger@example.com', PASSWORD),
      ).resolves.toBeNull();
      expect(crypto.scrypt).toHaveBeenCalledTimes(1);
      expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a missing email', undefined, PASSWORD],
      ['a missing password', 'reviewer@example.com', undefined],
      ['an empty password', 'reviewer@example.com', ''],
      ['an array', ['reviewer@example.com'], PASSWORD],
      ['an oversized password', 'reviewer@example.com', 'x'.repeat(1025)],
    ])('refuses %s', async (_l, email, password) => {
      await expect(
        verifyReviewCredentials(accounts, email, password),
      ).resolves.toBeNull();
    });
  });
});
