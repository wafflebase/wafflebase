import { documentRoutePath } from '../webhook/webhook-config';

/**
 * The editor link for a document (`https://app…/d/<id>`), so an authoring
 * tool can hand the user something to open. Built from `FRONTEND_URL`, read
 * at call time, keeping its path so a sub-path deployment
 * (`https://host/app`) links under its base. Undefined when `FRONTEND_URL`
 * is unset or not http(s), or the type has no editor route.
 */
export function webUrl(doc: { id: string; type?: string }): string | undefined {
  if (!doc.type) return undefined;
  const base = frontendBase(process.env.FRONTEND_URL);
  const path = documentRoutePath({ id: doc.id, type: doc.type });
  if (!base || !path) return undefined;
  return `${base}/${path}`;
}

/** `doc` plus its `url` when one can be built. */
export function withUrl<T extends { id: string; type?: string }>(
  doc: T,
): T & { url?: string } {
  const url = webUrl(doc);
  return url ? { ...doc, url } : doc;
}

/** Origin plus path of an http(s) URL, without trailing slash, query or hash. */
function frontendBase(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}
