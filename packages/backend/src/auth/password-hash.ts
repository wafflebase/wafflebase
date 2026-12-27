import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Salted scrypt password hashes, stored as `scrypt$<salt>$<key>` (base64url).
 * Used by local accounts (`local-login.service.ts`) and by the temporary
 * reviewer accounts (`review-login.ts`).
 */

/** scrypt cost. 128 * N * r = 16 MiB, under Node's default 32 MiB `maxmem`. */
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
export const PASSWORD_SALT_BYTES = 16;
export const PASSWORD_KEY_BYTES = 64;

/** Longer passwords are refused before hashing, so one cannot cost more. */
export const MAX_PASSWORD_LENGTH = 1024;

const B64URL = /^[A-Za-z0-9_-]+$/;

export interface PasswordHash {
  salt: Buffer;
  key: Buffer;
}

/** Hashed against when there is nothing to check, so timing does not tell. */
const DUMMY_HASH: PasswordHash = {
  salt: randomBytes(PASSWORD_SALT_BYTES),
  key: randomBytes(PASSWORD_KEY_BYTES),
};

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, PASSWORD_KEY_BYTES, SCRYPT_PARAMS, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(PASSWORD_SALT_BYTES);
  const key = await deriveKey(password, salt);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

/** The parts of a stored hash, or `null` for anything not one. */
export function parsePasswordHash(stored: string): PasswordHash | null {
  const [scheme, saltText, keyText, ...rest] = stored.split('$');
  if (scheme !== 'scrypt' || rest.length > 0) return null;
  if (!B64URL.test(saltText ?? '') || !B64URL.test(keyText ?? '')) return null;
  const salt = Buffer.from(saltText, 'base64url');
  const key = Buffer.from(keyText, 'base64url');
  if (
    salt.length !== PASSWORD_SALT_BYTES ||
    key.length !== PASSWORD_KEY_BYTES
  ) {
    return null;
  }
  return { salt, key };
}

/**
 * Whether `password` matches. With no hash to match it still costs one
 * scrypt, against a dummy, so the response time does not reveal which
 * accounts exist.
 */
export async function matchesPasswordHash(
  password: string,
  hash: PasswordHash | null,
): Promise<boolean> {
  const target = hash ?? DUMMY_HASH;
  const key = await deriveKey(password, target.salt);
  return timingSafeEqual(key, target.key) && hash !== null;
}

/** {@link matchesPasswordHash} for a hash as stored. */
export function verifyPassword(
  password: string,
  stored: string | null,
): Promise<boolean> {
  return matchesPasswordHash(
    password,
    stored === null ? null : parsePasswordHash(stored),
  );
}
