import { Injectable, Logger } from '@nestjs/common';
import type { OAuthClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { CimdFetchError, fetchClientMetadataDocument } from './cimd-fetch';
import { OAuthError } from './oauth-error';
import { safeEqual, sha256Hex } from './oauth-crypto';
import { isAcceptableRedirectUri } from './redirect-uri';

/** How long a fetched Client ID Metadata Document is trusted. */
export const CIMD_CACHE_TTL_MS = 60 * 60 * 1000;
const CIMD_CACHE_MAX_ENTRIES = 1000;
/** A URL whose document failed is not fetched again for this long. */
export const CIMD_FAILURE_TTL_MS = 60 * 1000;
const CIMD_UNAVAILABLE = 'client metadata document could not be fetched';
const MAX_REDIRECT_URIS = 20;
const MAX_NAME_LENGTH = 200;

/** Why a client could not be resolved; shown on the authorize error page. */
export class InvalidClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidClientError';
  }
}

/** Fetches a CIMD URL; swapped in tests. */
export type CimdFetcher = (url: string) => Promise<unknown>;

/**
 * Whether `clientId` is a Client ID Metadata Document URL
 * (draft-ietf-oauth-client-id-metadata-document § 3): https, a path, no
 * fragment, no credentials, no dot segments.
 */
export function isCimdClientId(clientId: string): boolean {
  if (!clientId.startsWith('https://')) return false;
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return false;
  }
  if (url.hash || clientId.includes('#')) return false;
  if (url.username || url.password) return false;
  if (url.pathname === '/' || url.pathname === '') return false;
  // `new URL` resolves dot segments, so a raw one shows as a difference.
  if (/\/\.{1,2}(\/|$)/.test(clientId.slice(url.origin.length))) return false;
  return true;
}

function optionalHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

function optionalName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_NAME_LENGTH) : null;
}

/** The validated fields of a client metadata document. */
export interface ClientMetadata {
  name: string;
  uri: string | null;
  logoUri: string | null;
  redirectUris: string[];
}

/**
 * Validates a fetched Client ID Metadata Document against the URL it was
 * fetched from. Throws {@link InvalidClientError}.
 */
export function validateClientMetadataDocument(
  url: string,
  doc: unknown,
): ClientMetadata {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new InvalidClientError('client metadata document is not an object');
  }
  const d = doc as Record<string, unknown>;
  if (d.client_id !== url) {
    throw new InvalidClientError(
      'client metadata document client_id does not match its URL',
    );
  }
  if ('client_secret' in d || 'client_secret_expires_at' in d) {
    throw new InvalidClientError(
      'client metadata document must not carry a client secret',
    );
  }
  // Per MCP SEP-3149 the plural field lists every method the client can use
  // and the singular one is only a legacy preference, so a client listing
  // `none` can run the public flow here even if it prefers private_key_jwt
  // (ChatGPT's document does exactly that).
  const supported = d.token_endpoint_auth_methods_supported;
  const publicClient =
    supported !== undefined
      ? Array.isArray(supported) && supported.includes('none')
      : d.token_endpoint_auth_method === undefined ||
        d.token_endpoint_auth_method === 'none';
  if (!publicClient) {
    throw new InvalidClientError(
      'only public clients (token_endpoint_auth_method "none") are supported',
    );
  }
  const redirectUris = d.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    redirectUris.length > MAX_REDIRECT_URIS ||
    !redirectUris.every(isAcceptableRedirectUri)
  ) {
    throw new InvalidClientError(
      'client metadata document has missing or invalid redirect_uris',
    );
  }
  return {
    name: optionalName(d.client_name) ?? new URL(url).hostname,
    uri: optionalHttpsUrl(d.client_uri),
    logoUri: optionalHttpsUrl(d.logo_uri),
    redirectUris: redirectUris,
  };
}

/** The RFC 7591 response body for a registered client. */
export interface RegisteredClientResponse {
  client_id: string;
  client_id_issued_at: number;
  client_name: string;
  client_uri?: string;
  logo_uri?: string;
  redirect_uris: string[];
  token_endpoint_auth_method: 'none';
  grant_types: string[];
  response_types: string[];
}

const ALLOWED_GRANT_TYPES = ['authorization_code', 'refresh_token'];

/** Client credentials as presented to the token or revocation endpoint. */
export interface ClientCredentials {
  /** The raw `Authorization` header, for `client_secret_basic`. */
  authorization?: string;
  clientId?: unknown;
  clientSecret?: unknown;
}

@Injectable()
export class OAuthClientService {
  private readonly logger = new Logger(OAuthClientService.name);
  /** URL → when a failed fetch may be retried. */
  private readonly cimdFailures = new Map<string, number>();
  private readonly cimdCache = new Map<
    string,
    { client: OAuthClient; expiresAt: number }
  >();
  /** Overridable in tests. */
  fetcher: CimdFetcher = fetchClientMetadataDocument;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves the client of an authorization request: fetches (or reuses a
   * cached) metadata document for a URL client id, else reads a registered
   * client. Throws {@link InvalidClientError}.
   */
  async resolveForAuthorization(clientId: unknown): Promise<OAuthClient> {
    if (typeof clientId !== 'string' || !clientId || clientId.length > 2000) {
      throw new InvalidClientError('client_id is missing');
    }
    if (clientId.startsWith('https://') || clientId.startsWith('http://')) {
      if (!isCimdClientId(clientId)) {
        throw new InvalidClientError(
          'client_id is not a valid client metadata document URL',
        );
      }
      return this.resolveCimd(clientId);
    }
    const client = await this.prisma.oAuthClient.findUnique({
      where: { id: clientId },
    });
    if (!client || client.kind === 'cimd') {
      throw new InvalidClientError('unknown client_id');
    }
    return client;
  }

  private async resolveCimd(url: string): Promise<OAuthClient> {
    const now = Date.now();
    const cached = this.cimdCache.get(url);
    if (cached && cached.expiresAt > now) return cached.client;

    // The fetch runs before anyone signs in, so it must not become an
    // oracle: the caller learns only that the document was unusable (the
    // reason — HTTP status, DNS, size — goes to the log), and a failing URL
    // is not fetched again for a minute.
    const retryAt = this.cimdFailures.get(url);
    if (retryAt !== undefined && retryAt > now) {
      throw new InvalidClientError(CIMD_UNAVAILABLE);
    }
    let doc: unknown;
    try {
      doc = await this.fetcher(url);
    } catch (err) {
      const reason = err instanceof CimdFetchError ? err.message : 'failed';
      this.logger.warn(`CIMD fetch failed for ${url}: ${reason}`);
      if (this.cimdFailures.size >= CIMD_CACHE_MAX_ENTRIES) {
        const oldest = this.cimdFailures.keys().next().value;
        if (oldest !== undefined) this.cimdFailures.delete(oldest);
      }
      this.cimdFailures.set(url, now + CIMD_FAILURE_TTL_MS);
      throw new InvalidClientError(CIMD_UNAVAILABLE);
    }
    this.cimdFailures.delete(url);
    const meta = validateClientMetadataDocument(url, doc);
    const client = await this.prisma.oAuthClient.upsert({
      where: { id: url },
      create: {
        id: url,
        kind: 'cimd',
        name: meta.name,
        uri: meta.uri,
        logoUri: meta.logoUri,
        redirectUris: meta.redirectUris,
        tokenEndpointAuthMethod: 'none',
      },
      update: {
        name: meta.name,
        uri: meta.uri,
        logoUri: meta.logoUri,
        redirectUris: meta.redirectUris,
      },
    });
    if (this.cimdCache.size >= CIMD_CACHE_MAX_ENTRIES) {
      // Maps iterate in insertion order: drop the oldest entry.
      for (const oldest of this.cimdCache.keys()) {
        this.cimdCache.delete(oldest);
        break;
      }
    }
    this.cimdCache.set(url, { client, expiresAt: now + CIMD_CACHE_TTL_MS });
    return client;
  }

  /** RFC 7591 dynamic registration of a public client. */
  async register(body: unknown): Promise<RegisteredClientResponse> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new OAuthError(
        'invalid_client_metadata',
        'request body must be a JSON object',
      );
    }
    const b = body as Record<string, unknown>;
    const redirectUris = b.redirect_uris;
    if (
      !Array.isArray(redirectUris) ||
      redirectUris.length === 0 ||
      redirectUris.length > MAX_REDIRECT_URIS ||
      !redirectUris.every(isAcceptableRedirectUri)
    ) {
      throw new OAuthError(
        'invalid_redirect_uri',
        'redirect_uris must be https or http loopback URLs without fragments',
      );
    }
    if (
      b.token_endpoint_auth_method !== undefined &&
      b.token_endpoint_auth_method !== 'none'
    ) {
      throw new OAuthError(
        'invalid_client_metadata',
        'only public clients (token_endpoint_auth_method "none") may register',
      );
    }
    const grantTypes = b.grant_types ?? ['authorization_code', 'refresh_token'];
    if (
      !Array.isArray(grantTypes) ||
      !grantTypes.every((g) => ALLOWED_GRANT_TYPES.includes(g as string))
    ) {
      throw new OAuthError(
        'invalid_client_metadata',
        'grant_types may only contain authorization_code and refresh_token',
      );
    }
    const responseTypes = b.response_types ?? ['code'];
    if (
      !Array.isArray(responseTypes) ||
      !responseTypes.every((r) => r === 'code')
    ) {
      throw new OAuthError(
        'invalid_client_metadata',
        'response_types may only contain code',
      );
    }
    for (const field of ['client_uri', 'logo_uri'] as const) {
      if (b[field] !== undefined && !optionalHttpsUrl(b[field])) {
        throw new OAuthError(
          'invalid_client_metadata',
          `${field} must be an https URL`,
        );
      }
    }
    const name =
      optionalName(b.client_name) ?? new URL(redirectUris[0]).hostname;
    const client = await this.prisma.oAuthClient.create({
      data: {
        id: randomUUID(),
        kind: 'dcr',
        name,
        uri: optionalHttpsUrl(b.client_uri),
        logoUri: optionalHttpsUrl(b.logo_uri),
        redirectUris: redirectUris,
        tokenEndpointAuthMethod: 'none',
      },
    });
    return {
      client_id: client.id,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.name,
      ...(client.uri ? { client_uri: client.uri } : {}),
      ...(client.logoUri ? { logo_uri: client.logoUri } : {}),
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: grantTypes as string[],
      response_types: ['code'],
    };
  }

  /**
   * Authenticates the client at the token or revocation endpoint: public
   * clients by `client_id` alone, confidential ones by `client_secret_basic`
   * or `client_secret_post` (constant-time hash comparison). Throws
   * `invalid_client` (401).
   */
  async authenticate(creds: ClientCredentials): Promise<OAuthClient> {
    let basicId: string | undefined;
    let basicSecret: string | undefined;
    const [scheme, value] = creds.authorization?.trim().split(/\s+/, 2) ?? [];
    const usedBasic = scheme?.toLowerCase() === 'basic' && !!value;
    if (usedBasic) {
      const decoded = Buffer.from(value, 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      if (sep < 0) throw this.invalidClient(true);
      try {
        basicId = decodeURIComponent(decoded.slice(0, sep).replace(/\+/g, ' '));
        basicSecret = decodeURIComponent(
          decoded.slice(sep + 1).replace(/\+/g, ' '),
        );
      } catch {
        throw this.invalidClient(true);
      }
    }
    const bodyId =
      typeof creds.clientId === 'string' ? creds.clientId : undefined;
    const bodySecret =
      typeof creds.clientSecret === 'string' ? creds.clientSecret : undefined;
    if (usedBasic && bodySecret !== undefined) {
      throw new OAuthError(
        'invalid_request',
        'use only one client authentication method',
      );
    }
    if (basicId !== undefined && bodyId !== undefined && basicId !== bodyId) {
      throw new OAuthError('invalid_request', 'client_id mismatch');
    }
    const clientId = basicId ?? bodyId;
    if (!clientId) throw this.invalidClient(usedBasic);

    const client = await this.prisma.oAuthClient.findUnique({
      where: { id: clientId },
    });
    if (!client) throw this.invalidClient(usedBasic);

    if (client.hashedSecret) {
      const secret = basicSecret ?? bodySecret;
      if (!secret || !safeEqual(sha256Hex(secret), client.hashedSecret)) {
        throw this.invalidClient(usedBasic);
      }
    }

    this.prisma.oAuthClient
      .update({ where: { id: client.id }, data: { lastUsedAt: new Date() } })
      .catch((err: unknown) =>
        this.logger.debug(`client lastUsedAt update failed: ${String(err)}`),
      );
    return client;
  }

  private invalidClient(basic: boolean): OAuthError {
    return new OAuthError(
      'invalid_client',
      'client authentication failed',
      401,
      basic ? { 'WWW-Authenticate': 'Basic realm="wafflebase"' } : {},
    );
  }
}
