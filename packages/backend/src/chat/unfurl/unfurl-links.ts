import { createHash } from 'crypto';
import { chatLinks } from '@wafflebase/core/chat-markdown';
import { MAX_UNFURLS_PER_MESSAGE } from './unfurl-config';

/** One external link of a message body that may carry a preview. */
export interface UnfurlLink {
  /** The link as written in the body; the card belongs to it. */
  url: string;
  /** The cache key's input: see `normalizeUnfurlUrl`. */
  normalized: string;
  /** sha256 (hex) of `normalized`: the `LinkPreview` key. */
  urlHash: string;
  /** Body order among the picked links, from 0. */
  position: number;
}

/**
 * The URL a preview is cached under, or null when it is not one we preview:
 * not absolute `http(s)`, or carrying credentials (`user:pass@host` is never
 * sent anywhere on a reader's behalf). The WHATWG parser already lowercases
 * the scheme and host and drops a default port; the fragment is dropped too,
 * since it never reaches the server.
 */
export function normalizeUnfurlUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  url.hash = '';
  return url.href;
}

export function unfurlUrlHash(normalized: string): string {
  return createHash('sha256').update(normalized).digest('hex');
}

/**
 * The links in `body` to preview, in body order, at most
 * `MAX_UNFURLS_PER_MESSAGE` (docs/design/chat-link-previews.md § Which
 * links). The candidates are the links the markdown renderer draws
 * (`chatLinks`), so a card never appears for text that renders unlinked.
 * Links on `origin` (this deployment's frontend) are skipped: they become
 * document cards or in-app links. A second link that normalizes the same as
 * an earlier one is skipped.
 */
export function pickUnfurlLinks(
  body: string,
  origin: string | undefined,
): UnfurlLink[] {
  const out: UnfurlLink[] = [];
  const seen = new Set<string>();
  for (const { url } of chatLinks(body)) {
    const normalized = normalizeUnfurlUrl(url);
    if (normalized === null) continue;
    if (origin && new URL(normalized).origin === origin) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({
      url,
      normalized,
      urlHash: unfurlUrlHash(normalized),
      position: out.length,
    });
    if (out.length === MAX_UNFURLS_PER_MESSAGE) break;
  }
  return out;
}
