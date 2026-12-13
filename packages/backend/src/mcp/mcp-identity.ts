import type { Request } from 'express';
import type { AuthInfo } from '@modelcontextprotocol/server';

/**
 * Who is calling `/mcp`, resolved by `McpAuthGuard` from the bearer token.
 *
 * An OAuth access token (`wfo_`) and an API key (`wfb_`) both bind the caller
 * to exactly one workspace, so tools never take a workspace argument: every
 * `/api/v1` call goes to `identity.workspaceId` with the caller's own token.
 */
export interface McpIdentity {
  kind: 'oauth' | 'api-key';
  /** The raw bearer token, forwarded on loopback `/api/v1` calls. */
  token: string;
  userId: number;
  workspaceId: string;
  /** `['read']` or `['read', 'write']`. */
  scopes: string[];
  /** OAuth client id, or `api-key:<id>` for an API key. */
  clientId: string;
}

export type McpRequest = Request & { mcpIdentity?: McpIdentity };

/** The `WorkspaceScopeGuard`-equivalent facts the tool layer reads back. */
export interface McpAuthExtra extends Record<string, unknown> {
  kind: McpIdentity['kind'];
  userId: number;
  workspaceId: string;
}

/**
 * The SDK's `AuthInfo` for an identity. `resourceMetadataUrl` lets the SDK's
 * per-tool scope challenge answer `403 insufficient_scope` with the same
 * `resource_metadata` the 401 challenge advertises.
 */
export function toAuthInfo(
  identity: McpIdentity,
  resourceMetadataUrl: string,
): AuthInfo {
  const extra: McpAuthExtra = {
    kind: identity.kind,
    userId: identity.userId,
    workspaceId: identity.workspaceId,
  };
  return {
    token: identity.token,
    clientId: identity.clientId,
    scopes: [...identity.scopes],
    resourceMetadataUrl,
    extra,
  };
}

export function hasWriteScope(scopes: readonly string[]): boolean {
  return scopes.includes('write');
}
