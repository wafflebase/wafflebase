/**
 * Fetching one external link's preview (docs/design/chat-link-previews.md
 * § Fetch). Every request goes through `safeGet`, so the SSRF guard, the
 * redirect re-checks, the byte caps and the deadline apply to the page and
 * to its `og:image` alike. Nothing here logs, and no `reason` carries a URL.
 */
import { safeGet, SafeOutboundError } from '../../common/safe-outbound';
import { decodeHtml, parseHtmlMeta } from './html-meta';
import { sniffImage } from './image-sniff';

/** An image fetched for a preview, already sniffed by magic bytes. */
export interface FetchedImage {
  bytes: Buffer;
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
  width: number | null;
  height: number | null;
}

export type LinkPreviewResult =
  | {
      status: 'ok';
      kind: 'link' | 'image';
      title: string | null;
      description: string | null;
      siteName: string | null;
      /** og:image (link) or the link itself (image), when fetchable. */
      image: FetchedImage | null;
    }
  /** Reachable, but nothing worth a card (no title and no image). */
  | { status: 'none' }
  /** Blocked, timed out, non-2xx, wrong type, too large. */
  | { status: 'failed'; reason: string };

export interface FetchLinkPreviewOptions {
  /** `WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP`. */
  allowHttp: boolean;
  /** Operator CIDRs let through although private (tests use loopback). */
  allowedCidrs: string[];
  timeoutMs?: number;
}

/** HTML is parsed from at most this much of the page. */
export const HTML_MAX_BYTES = 512 * 1024;
/** A previewed image (the link itself or its `og:image`) is at most this. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** One deadline over the page and its image together. */
export const DEFAULT_TIMEOUT_MS = 8000;
/** Below this much time left, the `og:image` is not attempted. */
const MIN_IMAGE_BUDGET_MS = 250;

const PAGE_ACCEPT =
  'text/html,application/xhtml+xml;q=0.9,image/*;q=0.8,*/*;q=0.1';

/** Thrown inside this module; its message is a URL-free `reason`. */
class PreviewFailure extends Error {}

function mimeOf(contentType: string | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

function isHtml(mime: string): boolean {
  return mime === 'text/html' || mime === 'application/xhtml+xml';
}

/** Whether a Content-Type is the image branch; the bytes still decide. */
function isImageType(mime: string): boolean {
  return mime.startsWith('image/');
}

function toImage(bytes: Buffer): FetchedImage | null {
  const sniffed = sniffImage(bytes);
  return sniffed ? { bytes, ...sniffed } : null;
}

/** The image response's bytes, or a failure reason. */
function imageFrom(bytes: Buffer, truncated: boolean): FetchedImage {
  if (truncated) throw new PreviewFailure('image too large');
  const image = toImage(bytes);
  if (!image) throw new PreviewFailure('unsupported image');
  return image;
}

/** `og:image` resolved against the page, only when it is http(s). */
function resolveImageUrl(ref: string, base: string): string | null {
  try {
    const url = new URL(ref, base);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The `og:image`, or null on any failure: a card does not need one. */
async function fetchOgImage(
  url: string,
  opts: FetchLinkPreviewOptions,
  timeoutMs: number,
  fallback: { width: number | null; height: number | null },
): Promise<FetchedImage | null> {
  if (timeoutMs < MIN_IMAGE_BUDGET_MS) return null;
  try {
    const res = await safeGet(url, {
      allowHttp: opts.allowHttp,
      allowedCidrs: opts.allowedCidrs,
      timeoutMs,
      maxBytes: IMAGE_MAX_BYTES,
      accept: 'image/png,image/jpeg,image/gif,image/webp,image/*;q=0.8',
    });
    if (res.status < 200 || res.status >= 300 || res.truncated) return null;
    const image = toImage(res.bytes);
    if (!image) return null;
    return {
      ...image,
      width: image.width ?? fallback.width,
      height: image.height ?? fallback.height,
    };
  } catch {
    return null;
  }
}

function reasonOf(err: unknown): string {
  if (err instanceof PreviewFailure) return err.message;
  // SafeOutboundError messages are written without the URL.
  if (err instanceof SafeOutboundError) return `${err.code}: ${err.message}`;
  return 'unexpected error';
}

/**
 * Fetch `url` and build its preview. Never throws: a blocked, slow, broken or
 * unsuitable link is `{status: 'failed', reason}`.
 */
export async function fetchLinkPreview(
  url: string,
  opts: FetchLinkPreviewOptions,
): Promise<LinkPreviewResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  try {
    const page = await safeGet(url, {
      allowHttp: opts.allowHttp,
      allowedCidrs: opts.allowedCidrs,
      timeoutMs,
      // An image link is read whole (to its cap); a page up to 512 KB,
      // which covers its <head> and, for Next.js streaming, the metadata
      // that follows the page content in <body>.
      maxBytes: (contentType) =>
        isImageType(mimeOf(contentType)) ? IMAGE_MAX_BYTES : HTML_MAX_BYTES,
      accept: PAGE_ACCEPT,
    });
    if (page.status < 200 || page.status >= 300) {
      throw new PreviewFailure(`http ${page.status}`);
    }
    const mime = mimeOf(page.contentType);

    if (isImageType(mime)) {
      return {
        status: 'ok',
        kind: 'image',
        title: null,
        description: null,
        siteName: null,
        image: imageFrom(page.bytes, page.truncated),
      };
    }
    if (!isHtml(mime)) {
      throw new PreviewFailure('unsupported content type');
    }

    // A truncated page is fine: metadata almost always sits in the first
    // 512 KB, in <head> or (Next.js streaming) early in <body>.
    const meta = parseHtmlMeta(decodeHtml(page.bytes, page.contentType));
    const imageUrl = meta.image
      ? resolveImageUrl(meta.image, page.finalUrl)
      : null;
    const image = imageUrl
      ? await fetchOgImage(imageUrl, opts, deadline - Date.now(), {
          width: meta.imageWidth,
          height: meta.imageHeight,
        })
      : null;

    if (!meta.title && !image) return { status: 'none' };
    return {
      status: 'ok',
      kind: 'link',
      title: meta.title,
      description: meta.description,
      siteName: meta.siteName,
      image,
    };
  } catch (err) {
    return { status: 'failed', reason: reasonOf(err) };
  }
}
