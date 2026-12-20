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

/** Metadata gathered from one part of the page: `<head>` or `<body>`. */
interface Section {
  meta: Map<string, string>;
  title: string | null;
}

/** Elements whose content is not the page's own metadata. */
const FOREIGN = new Set(['svg', 'math', 'template']);

/**
 * `<head>` metadata, or `<body>` metadata when the head carries none.
 *
 * Next.js App Router streams `<title>` and `og:*` into `<body>` for user
 * agents outside its bot allowlist, so a head-only parser misses them. But a
 * body may hold content the site's users wrote, so:
 * - the body is a fallback for a head with no title and no `og:*` /
 *   `twitter:*` at all, never a per-key fill-in: a site that sets its own
 *   card keeps exactly that card, and an `og:image` never pairs with
 *   dimensions from elsewhere;
 * - from the body, only `<meta>` and `<title>` that are children of
 *   `<body>` itself, or of a `<div hidden>` child of it, count. React emits
 *   streamed metadata there; content a page renders, user-written or not,
 *   sits inside the app's layout elements, so it cannot outrank the site's
 *   streamed card. A site that renders users' raw HTML unsanitized (stray
 *   `</div></main>`, live `<meta>`) can still be steered; that is already
 *   an injection hole on that site, and the card shows the real host.
 * `<meta>` and `<title>` inside `<svg>`, `<math>` or `<template>` are
 * skipped (an icon's title, inert content). The fetcher caps the text;
 * entities are decoded by the parser.
 */
export function parseHtmlMeta(html: string): HtmlMeta {
  const head: Section = { meta: new Map(), title: null };
  const body: Section = { meta: new Map(), title: null };
  let section = head;
  let inTitle = false;
  let titleText = '';
  let foreignDepth = 0;
  // Open elements below <body>: whether each is a `<div hidden>`.
  const bodyStack: boolean[] = [];
  const atBodyTop = () =>
    bodyStack.length === 0 || (bodyStack.length === 1 && bodyStack[0]);

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === 'body') {
          section = body;
          return;
        }
        const counts = section === head || atBodyTop();
        if (section === body) {
          bodyStack.push(name === 'div' && attribs.hidden !== undefined);
        }
        if (FOREIGN.has(name)) foreignDepth++;
        if (foreignDepth > 0 || !counts) return;
        if (name === 'title' && section.title === null && !inTitle) {
          inTitle = true;
          titleText = '';
        }
        if (name === 'meta') {
          const key = (attribs.property ?? attribs.name ?? '')
            .trim()
            .toLowerCase();
          const content = attribs.content;
          // First value wins per key: a page often repeats `og:image`.
          if (key && content !== undefined && !section.meta.has(key)) {
            section.meta.set(key, content);
          }
        }
      },
      ontext(text) {
        if (inTitle) titleText += text;
      },
      onclosetag(name) {
        if (FOREIGN.has(name) && foreignDepth > 0) foreignDepth--;
        if (name === 'title' && inTitle) {
          inTitle = false;
          section.title = titleText;
        }
        if (name === 'head') section = body;
        else if (section === body && name !== 'body') bodyStack.pop();
      },
    },
    {
      decodeEntities: true,
      lowerCaseTags: true,
      lowerCaseAttributeNames: true,
    },
  );
  parser.write(html);
  if (inTitle) section.title = titleText;

  const { meta, title } = hasCard(head) ? head : body;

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

/** Whether a section names the page: a title, or any card key. */
function hasCard({ meta, title }: Section): boolean {
  if (title?.trim()) return true;
  for (const [key, value] of meta) {
    if (/^(og|twitter):/.test(key) && value.trim()) return true;
  }
  return false;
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
