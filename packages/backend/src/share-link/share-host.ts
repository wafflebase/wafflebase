import type { NextFunction, Request, Response } from 'express';
import { frontendUrl } from '../oauth/oauth-config';

/**
 * A host of its own for share links (docs/design/share-link-previews.md):
 * with `PUBLIC_SHARE_URL=https://share.example.com`, the Share dialog hands
 * out `https://share.example.com/<token>` and this backend answers it as
 * `/s/<token>`. The host points at this same backend (a DNS name and a
 * certificate, no other service).
 */

type Env = Record<string, string | undefined>;

/**
 * The share host's origin, or null when `PUBLIC_SHARE_URL` is unset or not
 * an http(s) origin. Only the origin: the token goes right after it.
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
 * Where a request on the share host goes: the `/s/` route it stands for, the
 * frontend for the bare host, or nowhere. Only the preview routes are
 * reachable there, so the host never serves the rest of the API.
 */
export function shareHostTarget(
  path: string,
): { rewrite: string } | { redirect: true } | null {
  if (path === '/' || path === '') return { redirect: true };
  const match = /^\/([^/]+)(\/image)?\/?$/.exec(path);
  return match ? { rewrite: `/s/${match[1]}${match[2] ?? ''}` } : null;
}

/**
 * Express middleware, mounted before the router in `main.ts`. A no-op unless
 * `PUBLIC_SHARE_URL` is set and the request's `Host` is that host.
 */
export function shareHostMiddleware(env: Env = process.env) {
  const base = shareLinkBase(env);
  const host = base ? new URL(base).hostname : null;
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!host || req.hostname?.toLowerCase() !== host) {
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
