/**
 * Base URLs and lifetimes of the OAuth 2.1 authorization server
 * (docs/design/remote-mcp.md).
 *
 * The issuer and the MCP resource are both derived from the backend's own
 * public URL. Clients compare them byte for byte (RFC 8414 § 3.3, RFC 9728
 * § 3.3, RFC 9207), so they are computed in one place and never carry a
 * trailing slash.
 */

export const OAUTH_SCOPES = ['read', 'write'] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export const AUTHORIZATION_REQUEST_TTL_MS = 10 * 60 * 1000;
export const AUTHORIZATION_CODE_TTL_MS = 60 * 1000;
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

type Env = Record<string, string | undefined>;

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function originOf(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/**
 * The backend's public base URL: `PUBLIC_API_URL` (may carry a path prefix),
 * else `WAFFLEBASE_API_ORIGIN`, else the origin of `GITHUB_CALLBACK_URL`
 * (the same fallback chain the webhook and document-copy code uses), else
 * `http://localhost:<PORT>` for local development.
 */
export function publicApiUrl(env: Env = process.env): string {
  const explicit = env.PUBLIC_API_URL?.trim();
  if (explicit) {
    try {
      const url = new URL(explicit);
      return stripTrailingSlash(`${url.origin}${url.pathname}`);
    } catch {
      // Fall through to the next source rather than issuing a broken issuer.
    }
  }
  return (
    originOf(env.WAFFLEBASE_API_ORIGIN) ??
    originOf(env.GITHUB_CALLBACK_URL) ??
    `http://localhost:${env.PORT ?? '3000'}`
  );
}

/**
 * {@link publicApiUrl} when an operator configured one of its sources, else
 * null — never the `localhost` fallback. For URLs stored in documents or
 * served to third parties, where a guessed origin would be wrong for every
 * other viewer; on a same-origin install the caller keeps a relative path.
 */
export function configuredPublicApiUrl(env: Env = process.env): string | null {
  const configured =
    env.PUBLIC_API_URL?.trim() ||
    env.WAFFLEBASE_API_ORIGIN?.trim() ||
    env.GITHUB_CALLBACK_URL?.trim();
  return configured ? publicApiUrl(env) : null;
}

/** The authorization server's issuer identifier (RFC 8414). */
export function oauthIssuer(env: Env = process.env): string {
  return publicApiUrl(env);
}

/** The RFC 8707 / RFC 9728 resource identifier of the MCP server. */
export function mcpResourceUrl(env: Env = process.env): string {
  return `${publicApiUrl(env)}/mcp`;
}

/** The RFC 9728 metadata URL a `401` from `/mcp` points at. */
export function protectedResourceMetadataUrl(env: Env = process.env): string {
  const api = new URL(publicApiUrl(env));
  const path = api.pathname === '/' ? '' : api.pathname;
  return `${api.origin}/.well-known/oauth-protected-resource${path}/mcp`;
}

/** The SPA's base URL, where the consent page lives. */
export function frontendUrl(env: Env = process.env): string {
  return stripTrailingSlash(env.FRONTEND_URL ?? 'http://localhost:5173');
}

/** The SPA's origin, which the consent decision's `Origin` must equal. */
export function frontendOrigin(env: Env = process.env): string | null {
  return originOf(frontendUrl(env));
}
