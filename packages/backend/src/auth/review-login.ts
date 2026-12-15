import { ForbiddenException, Logger } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Reviewer-only email + password sign-in (`docs/design/remote-mcp.md`
 * § Reviewer sign-in).
 *
 * A connector directory (Muse) reviews the app with pre-provisioned
 * username/password test users that have no second factor. Wafflebase
 * otherwise signs people in only through GitHub, Google and Apple, whose
 * new-device challenges a reviewer cannot pass. So a deployment may list a
 * handful of review accounts in `REVIEW_LOGIN_ACCOUNTS`; with it unset the
 * route answers 404 and the login page offers nothing.
 *
 * The variable holds no plaintext: each entry is
 * `email=scrypt$<salt b64url>$<key b64url>@<YYYY-MM-DD>`, produced by
 * `pnpm --filter @wafflebase/backend review-login:hash <email>`.
 *
 * These are temporary test credentials, so every entry must expire: it is
 * live until the end of its UTC date, and a date more than
 * `REVIEW_MAX_DAYS` days out is refused when the variable is read. Expiry
 * revokes as well as refuses: `reviewAccessAllowed` is checked wherever a
 * review user's session or connector token is accepted, so an expired or
 * removed entry cuts that user off at once.
 */

/** The `authProvider` a review account is created under, and only it. */
export const REVIEW_AUTH_PROVIDER = 'review';

/** How far ahead (in UTC days from today) an entry may expire. */
export const REVIEW_MAX_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;

/** scrypt cost. 128 * N * r = 16 MiB, under Node's default 32 MiB `maxmem`. */
export const REVIEW_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
export const REVIEW_SALT_BYTES = 16;
export const REVIEW_KEY_BYTES = 64;

/** Longer passwords are refused before hashing, so one cannot cost more. */
export const REVIEW_MAX_PASSWORD_LENGTH = 1024;

export interface ReviewAccount {
  /** Lower-cased. */
  email: string;
  salt: Buffer;
  key: Buffer;
  /** Exclusive: midnight UTC after the entry's date. */
  expiresAt: Date;
}

const logger = new Logger('ReviewLogin');

const B64URL = /^[A-Za-z0-9_-]+$/;
const EMAIL = /^[^\s@=;]+@[^\s@=;]+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Midnight UTC starting `now`'s UTC day. */
function startOfUtcDay(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/** `YYYY-MM-DD` of the UTC day `days` after `now`'s. */
export function reviewExpiryDate(days: number, now = new Date()): string {
  return new Date(startOfUtcDay(now) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** The end of `YYYY-MM-DD` (UTC), or `null` for anything not a real date. */
function parseExpiry(text: string): Date | null {
  const match = DATE.exec(text);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const start = Date.UTC(y, m - 1, d);
  const date = new Date(start);
  // Rejects 2026-02-30 and friends, which Date.UTC would roll over.
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return new Date(start + DAY_MS);
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      REVIEW_KEY_BYTES,
      REVIEW_SCRYPT_PARAMS,
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/**
 * One `REVIEW_LOGIN_ACCOUNTS` entry for `email` and `password`, live through
 * the UTC date `expires` (`YYYY-MM-DD`, see `reviewExpiryDate`).
 */
export async function hashReviewEntry(
  email: string,
  password: string,
  expires: string,
): Promise<string> {
  const salt = randomBytes(REVIEW_SALT_BYTES);
  const key = await scryptAsync(password, salt);
  return `${email.trim().toLowerCase()}=scrypt$${salt.toString('base64url')}$${key.toString('base64url')}@${expires}`;
}

/**
 * Parse `REVIEW_LOGIN_ACCOUNTS`. A malformed entry — including one with no
 * expiry, an unreadable date, or a date more than `REVIEW_MAX_DAYS` UTC days
 * after `now`'s — is skipped with a warning that names its position only:
 * never the hash, and never the email, so the log cannot help anyone guess
 * at the list. An entry already expired is kept here and filtered out by
 * `activeReviewAccounts`, which is what each request asks.
 */
export function parseReviewAccounts(
  raw: string | undefined,
  now = new Date(),
): Map<string, ReviewAccount> {
  const accounts = new Map<string, ReviewAccount>();
  if (!raw) return accounts;
  const latest = startOfUtcDay(now) + (REVIEW_MAX_DAYS + 1) * DAY_MS;
  const entries = raw.split(';');
  entries.forEach((entry, index) => {
    const trimmed = entry.trim();
    if (!trimmed) return;
    const account = parseEntry(trimmed);
    if (!account) {
      logger.warn(
        `REVIEW_LOGIN_ACCOUNTS entry #${index + 1} is malformed or has no ` +
          'valid @YYYY-MM-DD expiry, and is ignored',
      );
      return;
    }
    if (account.expiresAt.getTime() > latest) {
      logger.warn(
        `REVIEW_LOGIN_ACCOUNTS entry #${index + 1} expires more than ` +
          `${REVIEW_MAX_DAYS} days from now, and is ignored`,
      );
      return;
    }
    accounts.set(account.email, account);
  });
  return accounts;
}

function parseEntry(entry: string): ReviewAccount | null {
  const eq = entry.indexOf('=');
  if (eq <= 0) return null;
  const email = entry.slice(0, eq).trim().toLowerCase();
  if (!EMAIL.test(email)) return null;
  const value = entry.slice(eq + 1).trim();
  // base64url has no `@`, so the last one starts the expiry.
  const at = value.lastIndexOf('@');
  if (at < 0) return null;
  const expiresAt = parseExpiry(value.slice(at + 1));
  if (!expiresAt) return null;
  const parts = value.slice(0, at).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return null;
  const [, saltText, keyText] = parts;
  if (!B64URL.test(saltText) || !B64URL.test(keyText)) return null;
  const salt = Buffer.from(saltText, 'base64url');
  const key = Buffer.from(keyText, 'base64url');
  if (salt.length !== REVIEW_SALT_BYTES || key.length !== REVIEW_KEY_BYTES) {
    return null;
  }
  return { email, salt, key, expiresAt };
}

let cached: { raw: string; accounts: Map<string, ReviewAccount> } | null = null;

type Env = Record<string, string | undefined>;

/**
 * The configured accounts, parsed once per distinct value of the variable
 * (so a malformed entry warns once, not on every request). The 31-day cap
 * is judged when a value is first read; expiry on every call.
 */
function parsedReviewAccounts(env: Env): Map<string, ReviewAccount> {
  const raw = env.REVIEW_LOGIN_ACCOUNTS ?? '';
  if (cached?.raw !== raw) {
    cached = { raw, accounts: parseReviewAccounts(raw) };
  }
  return cached.accounts;
}

/** The configured accounts that have not expired at `now`. */
export function activeReviewAccounts(
  env: Env = process.env,
  now = new Date(),
): Map<string, ReviewAccount> {
  const active = new Map<string, ReviewAccount>();
  for (const [email, account] of parsedReviewAccounts(env)) {
    if (account.expiresAt > now) active.set(email, account);
  }
  return active;
}

/** Whether at least one unexpired review account is configured. */
export function reviewLoginConfigured(
  env: Env = process.env,
  now = new Date(),
): boolean {
  return activeReviewAccounts(env, now).size > 0;
}

/** Whether `email` is a configured, unexpired review account. */
export function isActiveReviewAccount(
  email: string,
  env: Env = process.env,
  now = new Date(),
): boolean {
  const account = parsedReviewAccounts(env).get(email.trim().toLowerCase());
  return !!account && account.expiresAt > now;
}

/**
 * Whether this user may still be let in: always, unless it is a review
 * account whose entry has expired or been removed. A string compare for
 * everyone else, so non-review users pay nothing.
 */
export function reviewAccessAllowed(
  user: { authProvider: string; email: string },
  env: Env = process.env,
  now = new Date(),
): boolean {
  return (
    user.authProvider !== REVIEW_AUTH_PROVIDER ||
    isActiveReviewAccount(user.email, env, now)
  );
}

/** Hashed against when the email is unknown, so timing does not tell. */
const DUMMY_ACCOUNT: Pick<ReviewAccount, 'salt' | 'key'> = {
  salt: randomBytes(REVIEW_SALT_BYTES),
  key: randomBytes(REVIEW_KEY_BYTES),
};

/**
 * The configured (lower-cased) email this pair signs in as, or `null`.
 *
 * An unknown email still costs one scrypt, against a dummy, so the response
 * time does not reveal which addresses are configured; the comparison is
 * `timingSafeEqual` either way.
 */
export async function verifyReviewCredentials(
  accounts: Map<string, ReviewAccount>,
  email: unknown,
  password: unknown,
): Promise<string | null> {
  if (typeof email !== 'string' || typeof password !== 'string') return null;
  if (!password || password.length > REVIEW_MAX_PASSWORD_LENGTH) return null;
  const account = accounts.get(email.trim().toLowerCase());
  const target = account ?? DUMMY_ACCOUNT;
  const key = await scryptAsync(password, target.salt);
  const matches = timingSafeEqual(key, target.key);
  return account && matches ? account.email : null;
}

/**
 * Refuse a review account a credential that would outlive it. A review
 * account lives only as long as its entry, but an API key it mints is
 * checked against its creator, and a bot's key is minted under the bot's
 * own id, so expiry could not reach either; share links and `wfs_` share
 * tokens likewise outlive a sign-in. Review accounts need none of them.
 */
export function assertNotReviewAccount(
  user: { authProvider?: string } | undefined,
  what: string,
): void {
  if (user?.authProvider === REVIEW_AUTH_PROVIDER) {
    throw new ForbiddenException(`Review accounts cannot create ${what}`);
  }
}
