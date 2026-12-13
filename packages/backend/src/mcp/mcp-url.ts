import type { Request } from 'express';

/**
 * The backend's public origin, which names the MCP resource
 * (`${base}/mcp`) and its RFC 9728 metadata document.
 *
 * `PUBLIC_API_URL` is the configured value (OAuthModule reads the same
 * variable for `resource` in its metadata). Without it — local dev — the
 * origin the request arrived on is used, which is what a client that reached
 * us can reach again. Behind a proxy that only holds with `BACKEND_TRUST_PROXY`
 * set, since `req.protocol` / `req.host` then come from the forwarded headers.
 */
export function publicApiBaseUrl(
  req?: Pick<Request, 'protocol' | 'get'>,
): string {
  const configured = process.env.PUBLIC_API_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const host = req?.get('host');
  if (req && host) return `${req.protocol}://${host}`;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

/** `true` when `PUBLIC_API_URL` pins the resource identifier exactly. */
export function isPublicApiUrlConfigured(): boolean {
  return Boolean(process.env.PUBLIC_API_URL?.trim());
}

export function mcpResourceUrl(base: string): string {
  return `${base}/mcp`;
}

/** RFC 9728 path-suffixed metadata URL for the `/mcp` resource. */
export function mcpResourceMetadataUrl(base: string): string {
  return `${base}/.well-known/oauth-protected-resource/mcp`;
}

/**
 * Where tools reach `/api/v1`: the same process over loopback, so every
 * guard, DTO and webhook attribution on that surface applies unchanged.
 * `main.ts` listens on `PORT` (default 3000) on all interfaces.
 * `MCP_V1_BASE_URL` overrides it for unusual deployments and tests.
 */
export function defaultV1BaseUrl(): string {
  const override = process.env.MCP_V1_BASE_URL?.trim();
  if (override) return override.replace(/\/+$/, '');
  return `http://127.0.0.1:${process.env.PORT ?? 3000}`;
}
