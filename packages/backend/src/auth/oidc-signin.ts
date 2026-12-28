import { Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import type { User } from '@prisma/client';
// Types only: the package is ESM, and is loaded on the first OIDC sign-in so
// that a server without a provider never touches it.
import type * as OidcClient from 'openid-client';
import { PrismaService } from '../database/prisma.service';
import type { SignUpAdmission } from '../user/sign-up-policy';
import { EmailProviderConflictError, UserService } from '../user/user.service';
import { oidcIssuerUrl } from './oauth-providers';
import { hostPrefixedCookieName, type WebOAuthState } from './oauth-state';

/** The `authProvider` of an account an OIDC sign-in created. */
export const OIDC_AUTH_PROVIDER = 'oidc';

const DEFAULT_SCOPES = 'openid email profile';
/** One request to the provider. A person is waiting on the redirect. */
const REQUEST_TIMEOUT_SECONDS = 10;
const CLOCK_TOLERANCE_SECONDS = 30;
/** Discovered metadata is re-read this often. */
const METADATA_TTL_MS = 60 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const MAX_NAME_LENGTH = 100;

/** Who the provider says is signing in, after every token check has passed. */
export interface OidcIdentity {
  issuer: string;
  subject: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  photo?: string;
}

/**
 * The address belongs to an account that is already linked to another subject
 * at this provider: most likely a directory gave a leaver's address to
 * somebody new. Neither person may open the other's account.
 */
export class OidcIdentityConflictError extends Error {
  constructor() {
    super('This address belongs to an account linked to another identity.');
    this.name = 'OidcIdentityConflictError';
  }
}

/** The provider vouched for no usable address, and none is linked yet. */
export class OidcEmailError extends Error {
  constructor(readonly code: 'no_email' | 'unverified_email') {
    super(code);
    this.name = 'OidcEmailError';
  }
}

/** Its own cookie, so a login begun at another provider cannot end here. */
export function oidcStateCookieName(): string {
  return hostPrefixedCookieName('wafflebase_oidc_state');
}

/**
 * The nonce and the PKCE verifier, derived from the secret in this browser's
 * state cookie. That binds the ID token and the code to the browser that
 * started the login, and leaves nothing to store, so any replica can finish
 * it. Neither can be worked out from `state`, which is a plain hash.
 */
function derive(secret: string, purpose: 'nonce' | 'pkce'): string {
  return createHmac('sha256', secret)
    .update(`oidc-${purpose}`)
    .digest('base64url');
}

function scopes(): string {
  const configured = (process.env.OIDC_SCOPES ?? '')
    .split(/[\s,]+/)
    .filter(Boolean);
  if (configured.length === 0) return DEFAULT_SCOPES;
  // Without `openid` there is no ID token, so no login could succeed.
  return [...new Set(['openid', ...configured])].join(' ');
}

/** `OIDC_TRUST_EMAIL=true`: the directory owns the addresses it reports. */
function trustEmail(): boolean {
  return (process.env.OIDC_TRUST_EMAIL ?? '').trim().toLowerCase() === 'true';
}

/**
 * Whether the claim vouches for the address. The setting speaks only for a
 * provider that says nothing: one that says "not verified" is believed.
 */
function isEmailVerified(claim: unknown): boolean {
  if (claim === undefined || claim === null) return trustEmail();
  return claim === true || claim === 'true';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * An error as it may be logged: its name and code. Messages and causes from
 * the library can carry the provider's response, which holds tokens.
 */
export function describeOidcError(error: unknown): string {
  const {
    name,
    code,
    error: oauthError,
  } = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    error?: unknown;
  };
  return [name, code, oauthError]
    .filter(
      (part): part is string =>
        typeof part === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(part),
    )
    .join(' ');
}

/**
 * Sign-in through the one OpenID Connect provider this server is configured
 * with (`docs/design/oidc-login.md`): authorization code with PKCE, `state`
 * and `nonce`. `openid-client` does the protocol and the token validation.
 */
@Injectable()
export class OidcSignInService {
  private readonly logger = new Logger(OidcSignInService.name);
  private metadata: { config: OidcClient.Configuration; at: number } | null =
    null;
  private discovering: Promise<OidcClient.Configuration> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly userService: UserService,
  ) {}

  /** Where to send the browser. Throws while the provider is unreachable. */
  async authorizationUrl({ secret, state }: WebOAuthState): Promise<string> {
    const [client, config] = await Promise.all([
      import('openid-client'),
      this.configuration(),
    ]);
    return client.buildAuthorizationUrl(config, {
      redirect_uri: process.env.OIDC_CALLBACK_URL!.trim(),
      scope: scopes(),
      state,
      nonce: derive(secret, 'nonce'),
      code_challenge: createHash('sha256')
        .update(derive(secret, 'pkce'))
        .digest('base64url'),
      code_challenge_method: 'S256',
    }).href;
  }

  /**
   * Redeem the callback's code and validate what comes back: `state`, and the
   * ID token's signature, issuer, audience, expiry and nonce. The caller has
   * checked `state` against the browser's cookie, whose value is `secret`.
   */
  async identify(
    search: string,
    state: string,
    secret: string,
  ): Promise<OidcIdentity> {
    const client = await import('openid-client');
    const config = await this.configuration();
    // The configured URL, not the request's: behind a proxy the two differ,
    // and the provider compares this one with the login's `redirect_uri`.
    const url = new URL(process.env.OIDC_CALLBACK_URL!.trim());
    url.search = search;
    const tokens = await client.authorizationCodeGrant(config, url, {
      expectedState: state,
      expectedNonce: derive(secret, 'nonce'),
      pkceCodeVerifier: derive(secret, 'pkce'),
      idTokenExpected: true,
    });
    const claims = tokens.claims()!;

    // `email` and `email_verified` are always taken from one source, so a
    // flag never vouches for an address it did not come with.
    let source: Record<string, unknown> = claims;
    if (
      (!text(claims.email) || claims.email_verified === undefined) &&
      config.serverMetadata().userinfo_endpoint
    ) {
      try {
        const info = await client.fetchUserInfo(
          config,
          tokens.access_token,
          claims.sub,
        );
        if (text(info.email)) source = info;
      } catch (error) {
        this.logger.warn(`OIDC userinfo failed: ${describeOidcError(error)}`);
      }
    }

    const photo = text(claims.picture) ?? text(source.picture);
    return {
      issuer: claims.iss,
      subject: claims.sub,
      email: text(source.email),
      emailVerified: isEmailVerified(source.email_verified),
      name: text(claims.name) ?? text(source.name),
      photo:
        photo?.startsWith('https://') && photo.length <= 2048
          ? photo
          : undefined,
    };
  }

  /**
   * The user this identity signs in as.
   *
   * By (issuer, subject) first: once linked, the person is found whatever
   * address the directory gives them now. A first sign-in is matched on the
   * verified address under `findOrCreateUser`'s rule, and then linked. Throws
   * the refusal otherwise (`UserService`'s errors, or this file's).
   */
  async resolveUser(
    identity: OidcIdentity,
    admission: SignUpAdmission,
  ): Promise<User> {
    const linked = await this.linkedUser(identity);
    if (linked) {
      this.userService.assertMaySignIn(linked);
      return linked;
    }

    const { email } = identity;
    if (!email || email.length > 254 || !EMAIL.test(email)) {
      throw new OidcEmailError('no_email');
    }
    if (!identity.emailVerified) throw new OidcEmailError('unverified_email');

    const address = await this.storedAddress(email);
    const user = await this.userService.findOrCreateUser(
      {
        authProvider: OIDC_AUTH_PROVIDER,
        username: (
          identity.name ?? address.slice(0, address.lastIndexOf('@'))
        ).slice(0, MAX_NAME_LENGTH),
        email: address,
        photo: identity.photo,
      },
      admission,
    );
    await this.link(identity, user.id);
    return user;
  }

  private async linkedUser({
    issuer,
    subject,
  }: OidcIdentity): Promise<User | null> {
    const row = await this.prisma.userIdentity.findUnique({
      where: { issuer_subject: { issuer, subject } },
      include: { user: true },
    });
    return row?.user ?? null;
  }

  /**
   * The spelling an account already stores this address under, else the
   * address in lower case. Directories change the case of addresses freely,
   * and `Ada@x` must not become a second account beside `ada@x`.
   *
   * Raw SQL because Prisma's case-insensitive `equals` is an `ILIKE`, in
   * which the `_` and `%` an address may hold match other addresses.
   */
  private async storedAddress(email: string): Promise<string> {
    const rows = await this.prisma.$queryRaw<{ email: string }[]>`
      SELECT "email" FROM "User" WHERE lower("email") = lower(${email}) LIMIT 3`;
    if (rows.some((row) => row.email === email)) return email;
    // Two accounts differ only in case: which one is meant is a guess.
    if (rows.length > 1) throw new EmailProviderConflictError('another way');
    return rows[0]?.email ?? email.toLowerCase();
  }

  private async link(
    { issuer, subject }: OidcIdentity,
    userId: number,
  ): Promise<void> {
    try {
      await this.prisma.userIdentity.create({
        data: { issuer, subject, userId },
      });
    } catch (error) {
      if ((error as { code?: unknown })?.code !== 'P2002') throw error;
      // Either this same first sign-in ran twice at once, which is fine, or
      // the account already belongs to another subject.
      const row = await this.prisma.userIdentity.findUnique({
        where: { issuer_subject: { issuer, subject } },
        select: { userId: true },
      });
      if (row?.userId !== userId) throw new OidcIdentityConflictError();
    }
  }

  /**
   * The provider's metadata, discovered on first use. A failure is not
   * remembered, so the next click tries again; once discovered, a refresh
   * that fails keeps the copy we have.
   */
  private async configuration(): Promise<OidcClient.Configuration> {
    const known = this.metadata;
    if (known && Date.now() - known.at < METADATA_TTL_MS) return known.config;
    this.discovering ??= this.discover().finally(() => {
      this.discovering = null;
    });
    try {
      return await this.discovering;
    } catch (error) {
      if (!known) throw error;
      this.logger.warn(
        `OIDC discovery refresh failed: ${describeOidcError(error)}`,
      );
      return known.config;
    }
  }

  private async discover(): Promise<OidcClient.Configuration> {
    const client = await import('openid-client');
    const issuer = oidcIssuerUrl();
    if (!issuer) throw new Error('OIDC_ISSUER is not a usable URL');
    const secret = process.env.OIDC_CLIENT_SECRET!.trim();
    const post = client.ClientSecretPost(secret);
    const basic = client.ClientSecretBasic(secret);
    const config = await client.discovery(
      issuer,
      process.env.OIDC_CLIENT_ID!.trim(),
      {
        client_secret: secret,
        [client.clockTolerance]: CLOCK_TOLERANCE_SECONDS,
      },
      // Basic is what the specification assumes of a provider that does not
      // say; the form body is easier on the ones that take both.
      (as, ...rest) =>
        as.token_endpoint_auth_methods_supported?.includes('client_secret_post')
          ? post(as, ...rest)
          : basic(as, ...rest),
      {
        timeout: REQUEST_TIMEOUT_SECONDS,
        execute: [
          // Verify the ID token's signature even though it arrives over TLS.
          client.enableNonRepudiationChecks,
          // `oidcIssuerUrl` allows http for a provider on this machine only.
          ...(issuer.protocol === 'http:'
            ? [client.allowInsecureRequests]
            : []),
        ],
      },
    );
    // The library lets Microsoft's multi-tenant endpoints through, whose
    // tokens may come from any tenant. One provider means one issuer.
    if (new URL(config.serverMetadata().issuer).href !== issuer.href) {
      throw Object.assign(new Error('issuer mismatch'), {
        code: 'OIDC_ISSUER_MISMATCH',
      });
    }
    this.metadata = { config, at: Date.now() };
    return config;
  }
}
