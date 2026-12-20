/**
 * The identity behind a verified OAuth access token (`wfo_…`).
 *
 * Shared contract between `OAuthModule` (issues and verifies tokens) and the
 * consumers that authenticate with them (`CombinedAuthGuard`, `McpModule`).
 * See docs/design/remote-mcp.md.
 */
export interface OAuthAccessIdentity {
  userId: number;
  workspaceId: string;
  /** `['read']` or `['read', 'write']`, mirroring `ApiKey.scopes`. */
  scopes: string[];
  clientId: string;
  /**
   * The client's display name (`OAuthClient.name`: its registered or CIMD
   * `client_name`, else its redirect host), for attributing writes to the
   * app — "Ada via Claude". Self-asserted by the client: a label, never a
   * trust signal.
   */
  clientName: string;
  grantId: string;
  /** The RFC 8707 resource the token was issued for. */
  resource: string;
}

export const OAUTH_ACCESS_TOKEN_PREFIX = 'wfo_';
export const OAUTH_REFRESH_TOKEN_PREFIX = 'wfr_';

/**
 * The OAuth app a request came through, as `CombinedAuthGuard` puts it on
 * `req.user.oauthClient` for a `wfo_` bearer. Every write path that records
 * who wrote (revision meta, the webhook `content_updated` writers) reads it
 * through {@link actingClientOf} so attribution has one source.
 */
export interface OAuthActingClient {
  id: string;
  name: string;
}

/**
 * The longest client name recorded with a write. Registration is open (DCR,
 * CIMD) and the name is the client's own choice, so it is bounded here — the
 * one reader every attribution path goes through — rather than per sink.
 */
export const MAX_CLIENT_NAME_LENGTH = 100;

/** The OAuth app behind a request's `req.user`, if it carries one. */
export function actingClientOf(user: unknown): OAuthActingClient | undefined {
  const client = (user as { oauthClient?: unknown } | undefined)?.oauthClient;
  if (!client || typeof client !== 'object') return undefined;
  const { id, name } = client as Record<string, unknown>;
  if (typeof id !== 'string' || typeof name !== 'string') return undefined;
  return { id, name: truncateClientName(name) };
}

/**
 * `name` cut to {@link MAX_CLIENT_NAME_LENGTH} code points. Not a UTF-16
 * `slice`, which can split a surrogate pair (an emoji) and leave a lone
 * surrogate — invalid in JSON and Postgres text.
 */
export function truncateClientName(name: string): string {
  if (name.length <= MAX_CLIENT_NAME_LENGTH) return name;
  return Array.from(name).slice(0, MAX_CLIENT_NAME_LENGTH).join('');
}
