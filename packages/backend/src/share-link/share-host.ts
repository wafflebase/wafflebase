import type { NextFunction, Request, Response } from 'express';
import { SHARE_TOKEN_PATTERN } from './share-token';

/**
 * A host of its own for share links (docs/design/share-link-previews.md):
 * with `PUBLIC_SHARE_URL=https://share.example.com`, the Share dialog hands
 * out `https://share.example.com/<token>` and this backend answers it as
 * `/s/<token>`. The host points at this same backend (a DNS name and a
 * certificate, no other service).
 *
 * It is an alias, not a boundary: only the token paths are rewritten and
 * every other request goes on to the router as it would on the API host. The
 * `Host` header is the client's to choose, so a gate keyed on it could not
 * keep the API off this host anyway, and passing through means a
 * `PUBLIC_SHARE_URL` that names the API's own host breaks nothing.
 */

type Env = Record<string, string | undefined>;

/**
 * The share host's origin, or null when `PUBLIC_SHARE_URL` is unset or not
 * an http(s) URL. Only the origin: the token goes right after it.
 */
export function shareLinkBase(env: Env = process.env): string | null {
  const raw = env.PUBLIC_SHARE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * `/<token>` or `/<token>/image`. Only the token's shape (`share-token.ts`),
 * so `/favicon.ico` or `/health` is left to the router rather than turned
 * into a preview lookup. `i`, as Express routes `/s/:token/IMAGE` too.
 */
const SHARE_PATH = new RegExp(`^/(${SHARE_TOKEN_PATTERN})(/image)?/?$`, 'i');

/** The `/s/` route a share-host path stands for, or null for any other path. */
export function shareHostRewrite(path: string): string | null {
  const match = SHARE_PATH.exec(path);
  return match ? `/s/${match[1]}${match[2] ?? ''}` : null;
}

/**
 * Express middleware, mounted before the router in `main.ts`. Rewrites a token
 * path when `PUBLIC_SHARE_URL` is set and the request's `Host` is that host;
 * passes everything else through untouched.
 *
 * The raw `Host` header, not `req.hostname`: with `trust proxy` on
 * (`BACKEND_TRUST_PROXY`), that also reads `X-Forwarded-Host`.
 */
export function shareHostMiddleware(env: Env = process.env) {
  const base = shareLinkBase(env);
  const share = base ? new URL(base) : null;
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (share && isHost(req.headers.host, share)) {
      const query = req.url.indexOf('?');
      const path = query === -1 ? req.url : req.url.slice(0, query);
      const rewrite = shareHostRewrite(path);
      if (rewrite) {
        req.url = rewrite + (query === -1 ? '' : req.url.slice(query));
      }
    }
    next();
  };
}

/**
 * Whether a `Host` header names the share host: case-insensitive, a trailing
 * dot ignored, and either default port (80 or 443, since a proxy hop may be
 * http) standing for no port — unless `PUBLIC_SHARE_URL` names a port, which
 * must then match.
 */
function isHost(header: string | undefined, share: URL): boolean {
  if (!header) return false;
  let url: URL;
  try {
    url = new URL(`http://${header}`);
  } catch {
    return false;
  }
  const port = url.port === '443' ? '' : url.port;
  return (
    url.hostname.replace(/\.$/, '') === share.hostname && port === share.port
  );
}
