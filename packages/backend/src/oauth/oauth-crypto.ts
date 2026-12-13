import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAUTH_SCOPES, type OAuthScope } from './oauth-config';

/** A fresh opaque secret: `prefix` + base64url of 32 random bytes. */
export function randomToken(prefix = ''): string {
  return prefix + randomBytes(32).toString('base64url');
}

/** sha256, hex — how every OAuth secret is stored. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Constant-time string comparison (length leaks, content does not). */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** RFC 7636 § 4.1: 43–128 unreserved characters. */
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
/** An S256 challenge is base64url(sha256) — exactly 43 characters. */
const CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidCodeChallenge(challenge: unknown): challenge is string {
  return typeof challenge === 'string' && CHALLENGE_RE.test(challenge);
}

/** `BASE64URL(SHA256(verifier))` compared to the stored S256 challenge. */
export function verifyPkceS256(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) {
    return false;
  }
  const computed = createHash('sha256').update(verifier).digest('base64url');
  return safeEqual(computed, challenge);
}

/**
 * Parses a space-separated `scope` into the canonical `['read']` or
 * `['read', 'write']` (write implies read). An absent or empty scope means
 * read-only. Returns null when it names anything else.
 */
export function parseScope(raw: unknown): OAuthScope[] | null {
  if (raw === undefined || raw === null || raw === '') return ['read'];
  if (typeof raw !== 'string') return null;
  const parts = raw.split(' ').filter((p) => p !== '');
  if (parts.length === 0) return ['read'];
  if (!parts.every((p) => (OAUTH_SCOPES as readonly string[]).includes(p))) {
    return null;
  }
  return normalizeScopes(parts as OAuthScope[]);
}

/** Canonical order, write implies read. */
export function normalizeScopes(scopes: readonly string[]): OAuthScope[] {
  return scopes.includes('write') ? ['read', 'write'] : ['read'];
}

/** True when every scope in `requested` is within `allowed`. */
export function isScopeSubset(
  requested: readonly string[],
  allowed: readonly string[],
): boolean {
  return requested.every((s) => allowed.includes(s));
}
