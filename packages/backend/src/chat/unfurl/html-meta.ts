/**
 * Preview metadata from a page (docs/design/chat-link-previews.md
 * § Fetch): `og:*`, then `twitter:*`, then `<title>` and
 * `<meta name=description>`. Pure functions over the page text, so the
 * precedence rules are testable without a server.
 */
import { Parser } from 'htmlparser2';

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 300;
export const SITE_NAME_MAX = 100;

export interface HtmlMeta {
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** The image reference as written (relative or absolute), unresolved. */
  image: string | null;
  /** `og:image:width` / `height`, only when the image came from `og:image`. */
  imageWidth: number | null;
  imageHeight: number | null;
}

/** Collapse whitespace and clamp to `max` code points (ellipsis included). */
export function cleanText(
  value: string | null | undefined,
  max: number,
): string | null {
  if (!value) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars
    .slice(0, max - 1)
    .join('')
    .trimEnd()}…`;
}

function dimension(value: string | undefined): number | null {
  if (!value || !/^\s*\d+\s*$/.test(value)) return null;
  const n = Number(value);
  return n > 0 && n <= 100_000 ? n : null;
}

/**
 * Parse the whole text given (the fetcher already caps it), not just
 * `<head>`: Next.js App Router streams `<title>` and `og:*` into `<body>`
 * for user agents outside its bot allowlist, and other unfurlers (Mastodon,
 * Synapse, metascraper) read the whole document too. The first value of a
 * key wins, so a `<head>` value beats a later `<body>` one, and the body
 * only fills keys the head lacks. A `<title>` inside `<svg>` names an icon,
 * and `<template>` content is inert; neither is the page's. Entities are
 * decoded by the parser.
 */
export function parseHtmlMeta(html: string): HtmlMeta {
  // First value wins per key: a page often repeats `og:image`.
  const meta = new Map<string, string>();
  let title: string | null = null;
  let inTitle = false;
  let titleText = '';
  let svgDepth = 0;
  let templateDepth = 0;

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === 'svg') svgDepth++;
        if (name === 'template') templateDepth++;
        if (templateDepth > 0) return;
        if (name === 'title' && svgDepth === 0 && title === null) {
          inTitle = true;
          titleText = '';
        }
        if (name === 'meta') {
          const key = (attribs.property ?? attribs.name ?? '')
            .trim()
            .toLowerCase();
          const content = attribs.content;
          if (key && content !== undefined && !meta.has(key)) {
            meta.set(key, content);
          }
        }
      },
      ontext(text) {
        if (inTitle) titleText += text;
      },
      onclosetag(name) {
        if (name === 'svg' && svgDepth > 0) svgDepth--;
        if (name === 'template' && templateDepth > 0) templateDepth--;
        if (name === 'title' && inTitle) {
          inTitle = false;
          title = titleText;
        }
      },
    },
    {
      decodeEntities: true,
      lowerCaseTags: true,
      lowerCaseAttributeNames: true,
    },
  );
  parser.write(html);
  if (inTitle) title = titleText;

  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = meta.get(key)?.trim();
      if (value) return value;
    }
    return null;
  };

  const ogImage = pick('og:image', 'og:image:url', 'og:image:secure_url');
  const image = ogImage ?? pick('twitter:image', 'twitter:image:src');

  return {
    title: cleanText(pick('og:title', 'twitter:title') ?? title, TITLE_MAX),
    description: cleanText(
      pick('og:description', 'twitter:description', 'description'),
      DESCRIPTION_MAX,
    ),
    siteName: cleanText(pick('og:site_name'), SITE_NAME_MAX),
    image,
    imageWidth: ogImage ? dimension(meta.get('og:image:width')) : null,
    imageHeight: ogImage ? dimension(meta.get('og:image:height')) : null,
  };
}

/** The charset label from a Content-Type header or a `<meta>` in the bytes. */
function charsetOf(bytes: Buffer, contentType: string | null): string | null {
  const header = /charset\s*=\s*"?([\w.:-]+)/i.exec(contentType ?? '');
  if (header) return header[1];
  // The HTML spec prescans the first 1024 bytes for the declaration.
  const head = bytes.toString('latin1', 0, Math.min(bytes.length, 1024));
  const declared =
    /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head) ?? null;
  return declared ? declared[1] : null;
}

/** Decode page bytes by the declared charset, falling back to UTF-8. */
export function decodeHtml(bytes: Buffer, contentType: string | null): string {
  const label = charsetOf(bytes, contentType);
  if (label) {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // Unknown label: fall through to UTF-8.
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}
