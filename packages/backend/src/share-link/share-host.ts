import type { NextFunction, Request, Response } from 'express';
import { frontendUrl, publicApiUrl } from '../oauth/oauth-config';

/**
 * A host of its own for share links (docs/design/share-link-previews.md):
 * with `PUBLIC_SHARE_URL=https://share.example.com`, the Share dialog hands
 * out `https://share.example.com/<token>` and this backend answers it as
 * `/s/<token>`. The host points at this same backend (a DNS name and a
 * certificate, no other service).
 */

type Env = Record<string, string | undefined>;

/**
 * The share host's origin, or null when `PUBLIC_SHARE_URL` is unset, not an
 * http(s) origin, or the API's or the frontend's own host. Only the origin:
 * the token goes right after it. A share host that is also the API host would
 * turn every API route into a 404 (`shareHostMiddleware`), so that
 * misconfiguration falls back to `/s/` links instead.
 */
export function shareLinkBase(env: Env = process.env): string | null {
  const raw = env.PUBLIC_SHARE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const taken = [publicApiUrl(env), frontendUrl(env)].map(hostOf);
    return taken.includes(url.host) ? null : url.origin;
  } catch {
    return null;
  }
}

function hostOf(raw: string): string | null {
  try {
    return new URL(raw).host;
  } catch {
    return null;
  }
}

/**
 * `/<token>` or `/<token>/image`. Only a UUID, the token's shape
 * (`@default(uuid())`), so `/favicon.ico` or `/health` is a 404 here rather
 * than a preview lookup — the same shape the log redaction blanks. `i`, as
 * Express routes `/s/:token/IMAGE` too.
 */
const SHARE_PATH =
  /^\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/image)?\/?$/i;

/**
 * Where a request on the share host goes: the `/s/` route it stands for, the
 * frontend for the bare host, or nowhere. Only the preview routes are
 * reachable there, so the host never serves the rest of the API.
 */
export function shareHostTarget(
  path: string,
): { rewrite: string } | { redirect: true } | null {
  if (path === '/' || path === '') return { redirect: true };
  const match = SHARE_PATH.exec(path);
  return match ? { rewrite: `/s/${match[1]}${match[2] ?? ''}` } : null;
}

/**
 * Express middleware, mounted before the router in `main.ts`. A no-op unless
 * `PUBLIC_SHARE_URL` is set and the request's `Host` is that host, port
 * included.
 *
 * The raw `Host` header, never `req.hostname`: with `trust proxy` on
 * (`BACKEND_TRUST_PROXY`), that reads the client-supplied `X-Forwarded-Host`,
 * which would let a header steer API requests into this gate or out of it.
 */
export function shareHostMiddleware(env: Env = process.env) {
  const base = shareLinkBase(env);
  const share = base ? new URL(base) : null;
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!share || requestHost(req.headers.host, share.protocol) !== share.host) {
      next();
      return;
    }
    const query = req.url.indexOf('?');
    const path = query === -1 ? req.url : req.url.slice(0, query);
    const target = shareHostTarget(path);
    if (!target) {
      res.status(404).end();
      return;
    }
    if ('redirect' in target) {
      res.redirect(302, frontendUrl(env));
      return;
    }
    req.url = target.rewrite + (query === -1 ? '' : req.url.slice(query));
    next();
  };
}

/**
 * A `Host` header normalized the way `URL#host` is: lowercased, with the
 * protocol's default port dropped, so `Share.Example.com:443` matches
 * `https://share.example.com`.
 */
function requestHost(
  header: string | undefined,
  protocol: string,
): string | null {
  if (!header) return null;
  try {
    return new URL(`${protocol}//${header}`).host;
  } catch {
    return null;
  }
}
