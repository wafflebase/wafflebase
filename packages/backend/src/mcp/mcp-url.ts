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
