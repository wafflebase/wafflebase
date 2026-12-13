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
  grantId: string;
  /** The RFC 8707 resource the token was issued for. */
  resource: string;
}

export const OAUTH_ACCESS_TOKEN_PREFIX = 'wfo_';
export const OAUTH_REFRESH_TOKEN_PREFIX = 'wfr_';
