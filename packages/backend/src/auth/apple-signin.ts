import { Injectable, Logger } from '@nestjs/common';
import {
  createHash,
  createPublicKey,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto';
import type { CookieOptions } from 'express';
import {
  decryptSecret,
  encryptSecret,
  secretsKeyProblem,
} from '../webhook/webhook-secret';
import { timingSafeEqualStr } from './oauth-state';

/**
 * Sign in with Apple, web flow (OpenID Connect authorization code).
 *
 * Apple is not a passport strategy here, on purpose. Asking for the user's
 * name or email forces `response_mode=form_post`, so Apple returns the
 * browser with a cross-site top-level **POST** — and the two things every
 * other callback leans on are missing from it: `SameSite=Lax` cookies are
 * not sent on a cross-site POST, and the `state` arrives in the body rather
 * than the query. So the flow keeps its own browser binding (see
 * `appleStateCookieName`) and does the OIDC steps itself:
 *
 * 1. `GET /auth/apple` mints a secret into the Apple state cookie and sends
 *    the browser to `authorize` with `state` (the web or `CliAuthStore`
 *    token, exactly as for GitHub) and `nonce` (`appleNonceFor(secret)`).
 * 2. `POST /auth/apple/callback` checks `state` against the cookie, redeems
 *    `code` at Apple's token endpoint with an ES256 client secret
 *    (`clientSecret`), and verifies the returned ID token against Apple's
 *    published keys (`verifyIdToken`): signature, `iss`, `aud`, `exp` and
 *    the `nonce` derived from the same cookie.
 *
 * The identity is Apple's `sub`, which is stable per team. The email is
 * verified by Apple (a private-relay address counts) and is what a *first*
 * Apple sign-in is matched on, like every other provider; afterwards the
 * user is found by `sub` (`User.appleSub`), since Apple need not repeat the
 * email and the person may change which address it relays.
 */

const APPLE_ISSUER = 'https://appleid.apple.com';
const AUTHORIZE_URL = 'https://appleid.apple.com/auth/authorize';
const TOKEN_URL = 'https://appleid.apple.com/auth/token';
const REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const KEYS_URL = 'https://appleid.apple.com/auth/keys';

/** How long Apple's signing keys are trusted before they are refetched. */
const KEYS_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * The shortest gap between two fetches forced by an unknown `kid`, so a
 * stream of tokens naming made-up keys cannot turn this server into a
 * request amplifier against Apple.
 */
const KEYS_REFETCH_MIN_GAP_MS = 60 * 1000;

/** Upper bound on each call to Apple, so a slow answer cannot hang a login. */
const APPLE_TIMEOUT_MS = 10 * 1000;

/** Lifetime of the client secret; it is minted per token request. */
const CLIENT_SECRET_TTL_S = 5 * 60;

/** Leeway on the ID token's `exp` and `iat` for clock drift. */
const CLOCK_SKEW_S = 60;

/**
 * The JWTs here are two fixed shapes — the ES256 client secret this server
 * signs and the RS256 ID token Apple signs — so they are built and checked
 * with `node:crypto` directly rather than through a general JWT library
 * whose algorithm negotiation would only have to be pinned back down.
 */
function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A JWS segment's JSON object, or `undefined` if it is not one. */
function parseJsonPart(part: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(part, 'base64url').toString('utf8'),
    );
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The browser half of an Apple login: the secret whose hash is the web
 * `state` (or, for a native start, the `CliAuthStore` csrf secret), and from
 * which the ID token's `nonce` is derived.
 *
 * `SameSite=None` because Apple's callback is a cross-site POST, on which a
 * `Lax` cookie is withheld — and without this cookie the callback could not
 * tell a login this browser started from one an attacker submitted to it
 * (login CSRF). `None` does not weaken that: the cookie is a secret the
 * attacker's page can neither read nor plant, and a cross-site POST that
 * carries it still has to carry the matching `state` and an ID token whose
 * `nonce` came from it, which only the login this browser started has.
 *
 * `None` requires `Secure`, and the name is therefore always `__Host-`
 * prefixed (no `Domain`, `Path=/`), so a sibling subdomain cannot plant it
 * (see `oauth-state.ts`). That makes Apple sign-in https-only, which Apple
 * requires of its return URLs anyway (`appleAuthConfigured`).
 *
 * A cookie of its own rather than `SameSite=None` on the shared state and
 * CLI cookies, so the GitHub and Google flows keep the cookies they have.
 */
export function appleStateCookieName(): string {
  return '__Host-wafflebase_apple_state';
}

/** Ten minutes, like the web state cookie; a native state expires at five. */
const APPLE_STATE_COOKIE_MAX_AGE_MS = 10 * 60 * 1000;

export function appleStateCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
    maxAge: APPLE_STATE_COOKIE_MAX_AGE_MS,
  };
}

/**
 * The ID token `nonce` for a login whose cookie holds `secret`.
 *
 * Derived rather than stored, so the binding needs no server-side record
 * (and so works across replicas, like the web `state`): the callback
 * recomputes it from the cookie it was sent. Domain-separated from the
 * `state` hash so neither value can stand in for the other.
 */
export function appleNonceFor(secret: string): string {
  return createHash('sha256')
    .update(`wafflebase-apple-nonce:${secret}`)
    .digest('base64url');
}

/** The identity a verified Apple ID token vouches for. */
export interface AppleIdentity {
  /** Apple's stable user id for this team. */
  sub: string;
  /** The (possibly private-relay) address; may be absent. */
  email?: string;
  /** Whether Apple says `email` is verified. */
  emailVerified: boolean;
  /**
   * The refresh token the code bought, kept so that deleting the account
   * can revoke the app's authorization (`AppleSignInService.revoke`).
   */
  refreshToken?: string;
}

/**
 * A refresh token as `User.appleRefreshToken` stores it: encrypted under the
 * server's secrets key (`webhook-secret.ts`). `null` when no key is
 * configured, in which case nothing is stored and a later account deletion
 * cannot revoke the authorization at Apple; the caller logs that.
 */
export function sealAppleRefreshToken(token: string): string | null {
  if (secretsKeyProblem()) return null;
  return encryptSecret(token);
}

/** The refresh token `sealAppleRefreshToken` stored. Throws if unreadable. */
export function openAppleRefreshToken(sealed: string): string {
  return decryptSecret(sealed);
}

/** A failed Apple step; `reason` is for the log, never the browser. */
export class AppleSignInError extends Error {
  constructor(readonly reason: string) {
    super(`Sign in with Apple failed: ${reason}`);
    this.name = 'AppleSignInError';
  }
}

/** Apple's flag, which it has shipped both as a boolean and as a string. */
function isTrue(value: unknown): boolean {
  return value === true || value === 'true';
}

/**
 * The `.p8` key from the environment. An `.env` file holds one line per
 * variable, so a PEM written with literal `\n` escapes is unfolded here.
 */
function privateKeyPem(): string {
  return (process.env.APPLE_SIGNIN_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
}

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}

/** Apple's JSON Web Key Set, as served. */
interface AppleJwks {
  keys?: Array<Record<string, unknown> & { kid?: unknown }>;
}

/**
 * The OIDC half of Sign in with Apple: the authorize URL, the client secret,
 * the code exchange and the ID token check. Holds nothing per login; the
 * only state is the cache of Apple's public keys.
 */
@Injectable()
export class AppleSignInService {
  private readonly logger = new Logger(AppleSignInService.name);

  private keys = new Map<string, KeyObject>();
  private keysFetchedAt = 0;

  /** The HTTP client; a seam for tests. */
  protected fetch: typeof fetch = (input, init) => fetch(input, init);

  /** The client id (Services ID) ID tokens must be addressed to. */
  clientId(): string {
    return env('APPLE_SIGNIN_CLIENT_ID');
  }

  /** Where to send the browser to start an Apple login. */
  authorizationUrl(state: string, nonce: string): string {
    const params = new URLSearchParams({
      response_type: 'code',
      // Required by Apple whenever a scope is requested.
      response_mode: 'form_post',
      client_id: this.clientId(),
      redirect_uri: env('APPLE_SIGNIN_CALLBACK_URL'),
      scope: 'name email',
      state,
      nonce,
    });
    return `${AUTHORIZE_URL}?${params.toString()}`;
  }

  /**
   * The client secret Apple's token endpoint takes: a short-lived ES256 JWT
   * issued by the team, about the Services ID, signed with the Sign in with
   * Apple key. Minted per request; nothing long-lived is kept.
   */
  clientSecret(nowMs = Date.now()): string {
    const iat = Math.floor(nowMs / 1000);
    const signingInput = [
      base64urlJson({ alg: 'ES256', kid: env('APPLE_SIGNIN_KEY_ID') }),
      base64urlJson({
        iss: env('APPLE_SIGNIN_TEAM_ID'),
        iat,
        exp: iat + CLIENT_SECRET_TTL_S,
        aud: APPLE_ISSUER,
        sub: this.clientId(),
      }),
    ].join('.');
    // JWS wants the raw `r || s` pair, not node's default DER encoding.
    const signature = sign('sha256', Buffer.from(signingInput), {
      key: privateKeyPem(),
      dsaEncoding: 'ieee-p1363',
    });
    return `${signingInput}.${signature.toString('base64url')}`;
  }

  /**
   * Redeem the callback's `code` and verify the ID token it buys. The code
   * is single-use at Apple, so a replayed callback fails here even if it got
   * past the state check.
   */
  async identify(code: string, expectedNonce: string): Promise<AppleIdentity> {
    const { idToken, refreshToken } = await this.exchangeCode(code);
    const identity = await this.verifyIdToken(idToken, expectedNonce);
    return refreshToken ? { ...identity, refreshToken } : identity;
  }

  /** `POST /auth/token` with `grant_type=authorization_code`. */
  async exchangeCode(
    code: string,
  ): Promise<{ idToken: string; refreshToken?: string }> {
    let secret: string;
    try {
      secret = this.clientSecret();
    } catch (error) {
      throw new AppleSignInError(
        `could not sign the client secret (APPLE_SIGNIN_PRIVATE_KEY): ${String(error)}`,
      );
    }
    let response: Response;
    try {
      response = await this.fetch(TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          client_id: this.clientId(),
          client_secret: secret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: env('APPLE_SIGNIN_CALLBACK_URL'),
        }).toString(),
        signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
      });
    } catch (error) {
      throw new AppleSignInError(`token request failed: ${String(error)}`);
    }
    const body = (await response.json().catch(() => ({}))) as {
      id_token?: unknown;
      refresh_token?: unknown;
      error?: unknown;
    };
    if (!response.ok) {
      // Apple's `error` is a fixed vocabulary (`invalid_grant`,
      // `invalid_client`, ...); it goes to the log only.
      const code = typeof body.error === 'string' ? body.error : 'unknown';
      throw new AppleSignInError(
        `token endpoint answered ${response.status} (${code.slice(0, 40)})`,
      );
    }
    if (typeof body.id_token !== 'string' || !body.id_token) {
      throw new AppleSignInError('token response carried no id_token');
    }
    const refreshToken =
      typeof body.refresh_token === 'string' && body.refresh_token
        ? body.refresh_token
        : undefined;
    return { idToken: body.id_token, refreshToken };
  }

  /**
   * `POST /auth/revoke`: withdraw the app's Sign in with Apple authorization
   * for the person a refresh token belongs to. Apple requires this when an
   * account that signed in with Apple is deleted (App Store Guideline
   * 5.1.1(v)); afterwards the app no longer appears under the person's Apple
   * ID, and its private-relay address stops forwarding.
   */
  async revoke(refreshToken: string): Promise<void> {
    let secret: string;
    try {
      secret = this.clientSecret();
    } catch (error) {
      throw new AppleSignInError(
        `could not sign the client secret (APPLE_SIGNIN_PRIVATE_KEY): ${String(error)}`,
      );
    }
    let response: Response;
    try {
      response = await this.fetch(REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.clientId(),
          client_secret: secret,
          token: refreshToken,
          token_type_hint: 'refresh_token',
        }).toString(),
        signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
      });
    } catch (error) {
      throw new AppleSignInError(`revoke request failed: ${String(error)}`);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: unknown;
      };
      const code = typeof body.error === 'string' ? body.error : 'unknown';
      throw new AppleSignInError(
        `revoke endpoint answered ${response.status} (${code.slice(0, 40)})`,
      );
    }
  }

  /**
   * Verify an ID token: RS256 signature by one of Apple's published keys,
   * `iss` Apple, `aud` this client id, not expired, and `nonce` equal to the
   * one this browser's login was started with.
   */
  async verifyIdToken(
    idToken: string,
    expectedNonce: string,
  ): Promise<AppleIdentity> {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new AppleSignInError('id_token is not a JWS');
    }
    const [headerPart, payloadPart, signaturePart] = parts;
    const header = parseJsonPart(headerPart);
    const claims = parseJsonPart(payloadPart);
    if (!header || !claims) {
      throw new AppleSignInError('id_token is not a JWS');
    }
    // Pinned before any key is looked up: an `alg` of `none` or `HS256`
    // must never reach the verifier.
    if (header.alg !== 'RS256') {
      throw new AppleSignInError(`id_token alg ${String(header.alg)}`);
    }
    const kid = header.kid;
    if (typeof kid !== 'string' || !kid) {
      throw new AppleSignInError('id_token has no kid');
    }
    const key = await this.publicKey(kid);
    let signed = false;
    try {
      signed = verify(
        'sha256',
        Buffer.from(`${headerPart}.${payloadPart}`),
        key,
        Buffer.from(signaturePart, 'base64url'),
      );
    } catch {
      // A malformed signature is a signature that does not verify.
    }
    if (!signed) {
      throw new AppleSignInError('id_token signature does not verify');
    }

    if (claims.iss !== APPLE_ISSUER) {
      throw new AppleSignInError('id_token iss is not Apple');
    }
    const aud = claims.aud;
    const audiences = Array.isArray(aud) ? aud : [aud];
    if (!this.clientId() || !audiences.includes(this.clientId())) {
      throw new AppleSignInError('id_token aud is not this client');
    }
    const nowS = Date.now() / 1000;
    if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < nowS) {
      throw new AppleSignInError('id_token expired');
    }
    if (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_S > nowS) {
      throw new AppleSignInError('id_token issued in the future');
    }

    const nonce: unknown = claims.nonce;
    if (
      typeof nonce !== 'string' ||
      !timingSafeEqualStr(nonce, expectedNonce)
    ) {
      throw new AppleSignInError('id_token nonce does not match this login');
    }
    if (typeof claims.sub !== 'string' || !claims.sub) {
      throw new AppleSignInError('id_token has no sub');
    }

    const email: unknown = claims.email;
    return {
      sub: claims.sub,
      email: typeof email === 'string' && email ? email : undefined,
      emailVerified: isTrue(claims.email_verified),
    };
  }

  /**
   * Apple's key with this `kid`, from the cached key set. Apple rotates its
   * keys, so an unknown `kid` refetches the set — at most once a minute.
   */
  private async publicKey(kid: string): Promise<KeyObject> {
    const now = Date.now();
    const stale = now - this.keysFetchedAt > KEYS_MAX_AGE_MS;
    const unknownKid =
      !this.keys.has(kid) && now - this.keysFetchedAt > KEYS_REFETCH_MIN_GAP_MS;
    if (stale || unknownKid) {
      await this.refreshKeys();
    }
    const key = this.keys.get(kid);
    if (!key) {
      throw new AppleSignInError(`no Apple key with kid ${kid.slice(0, 40)}`);
    }
    return key;
  }

  private async refreshKeys(): Promise<void> {
    let body: AppleJwks;
    try {
      const response = await this.fetch(KEYS_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`answered ${response.status}`);
      }
      body = (await response.json()) as AppleJwks;
    } catch (error) {
      // Keep whatever keys were cached: a failed refetch must not turn a
      // working login into a broken one.
      this.logger.warn(
        `Fetching Apple's signing keys failed: ${String(error)}`,
      );
      return;
    }
    const keys = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      if (typeof jwk.kid !== 'string' || jwk.kty !== 'RSA') continue;
      try {
        keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
      } catch {
        // One unreadable key does not cost the others.
      }
    }
    this.keys = keys;
    this.keysFetchedAt = Date.now();
  }
}

/**
 * The display name for a new account: the name Apple posts beside the code
 * on the very first authorization (`user={"name":{...}}`, unsigned, and
 * never again), else the email's local part.
 *
 * Unsigned is acceptable for a display name — the callback carrying it has
 * already passed the state check — but it is still request input, so only
 * strings are read and the result is trimmed and bounded.
 */
export function appleDisplayName(rawUser: unknown, email: string): string {
  let first = '';
  let last = '';
  if (typeof rawUser === 'string' && rawUser.length <= 4096) {
    try {
      const parsed = JSON.parse(rawUser) as {
        name?: { firstName?: unknown; lastName?: unknown };
      };
      const name = parsed?.name;
      if (typeof name?.firstName === 'string') first = name.firstName;
      if (typeof name?.lastName === 'string') last = name.lastName;
    } catch {
      // Not JSON: no name, which the fallback covers.
    }
  }
  const full = `${first} ${last}`.trim().slice(0, 100);
  return full || email.split('@')[0];
}
