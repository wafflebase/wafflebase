import type {
  CorsOptions,
  CorsOptionsDelegate,
} from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';

/**
 * Routes an agent reaches with a bearer token from any origin: the MCP
 * endpoint, the OAuth token / registration / revocation endpoints and the
 * discovery documents (docs/design/remote-mcp.md). Browser-based MCP clients
 * (inspectors, web agents) call these cross-origin.
 */
const PUBLIC_BEARER_PATHS = [
  /^\/mcp(?:\/|$|\?)/,
  /^\/oauth\/(?:token|register|revoke)(?:$|\?)/,
  /^\/\.well-known\/oauth-/,
];

const ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  // `sentry-trace` and `baggage` link a browser trace to this server's. The
  // frontend SDK attaches both to every call bound for this origin, and a
  // preflight that refuses them fails the request. Harmless without Sentry.
  'sentry-trace',
  'baggage',
];

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'];

export function isPublicBearerPath(url: string | undefined): boolean {
  return PUBLIC_BEARER_PATHS.some((re) => re.test(url ?? ''));
}

/**
 * CORS per request. The app's own SPA gets the credentialed allow-list; the
 * public bearer routes answer any origin **without** credentials, so a
 * cookie never rides along and only an explicit `Authorization` header can
 * authenticate there. `WWW-Authenticate` is exposed so a browser client can
 * read the RFC 9728 challenge on a 401.
 */
export function corsOptionsDelegate(
  frontendUrl: string | undefined,
): CorsOptionsDelegate<Request> {
  const app: CorsOptions = {
    origin: [frontendUrl ?? ''].filter(Boolean),
    credentials: true,
    methods: METHODS,
    allowedHeaders: ALLOWED_HEADERS,
  };
  const bearer: CorsOptions = {
    origin: '*',
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: [
      ...ALLOWED_HEADERS,
      'Mcp-Protocol-Version',
      'Mcp-Method',
      'Mcp-Name',
      'Mcp-Session-Id',
      'Last-Event-ID',
    ],
    exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
  };
  return (req, callback) => {
    callback(null, isPublicBearerPath(req.url) ? bearer : app);
  };
}
