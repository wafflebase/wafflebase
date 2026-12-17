import { createHash } from 'crypto';
import { publicApiUrl } from '../oauth/oauth-config';

/**
 * Share link previews (docs/design/share-link-previews.md): the card a
 * link-preview crawler sees for `GET /s/:token`, and the decision of who is
 * a crawler. Pure functions, so the controller stays a thin shell.
 */

type Env = Record<string, string | undefined>;

export const SITE_NAME = 'Wafflebase';

/** The generic card's description, also the site's own `og:description`. */
export const SITE_DESCRIPTION =
  'Sheets, Docs, Slides, Notes and Boards, edited together in real time, with chat beside every document.';

const MAX_TITLE_LENGTH = 200;

const TYPE_LABELS: Record<string, string> = {
  sheet: 'Spreadsheet',
  doc: 'Document',
  slides: 'Presentation',
  note: 'Note',
  board: 'Board',
  form: 'Form',
  pdf: 'PDF',
  image: 'Image',
  file: 'File',
};

/**
 * Preview fetchers, matched case-insensitively anywhere in the UA. Tokens are
 * chosen so in-app browsers stay browsers: KakaoTalk's in-app browser says
 * `KAKAOTALK` (its scraper says `kakaotalk-scrap`), Facebook's says `FBAN`,
 * LINE's says `Line/`, X's says `Twitter for iPhone`.
 *
 * Exported so the tests can check every token decides on its own, behind a
 * `Mozilla/` prefix — without one, `servesPreviewPage` never reaches the list.
 */
export const CRAWLER_TOKENS: readonly string[] = [
  'facebookexternalhit',
  'facebot',
  'twitterbot',
  'slackbot',
  'slack-imgproxy',
  'kakaotalk-scrap',
  'discordbot',
  'linkedinbot',
  'telegrambot',
  'whatsapp',
  'pinterest',
  'redditbot',
  'embedly',
  'iframely',
  'skypeuripreview',
  'google-pagerenderer',
  'googlebot',
  'bingbot',
  'yeti/',
  'daumoa',
  'line-poker',
  'applebot',
  'mastodon',
  'bluesky',
  'bot/',
  'crawler',
  'spider',
  'preview',
];

const CRAWLER_PATTERN = new RegExp(CRAWLER_TOKENS.join('|'), 'i');

/**
 * Should `GET /s/:token` answer with the preview page rather than a redirect?
 *
 * Yes for a known preview crawler, and for anything that does not claim to be
 * a browser (every browser UA starts with `Mozilla/`), so a new crawler that
 * is honest about itself gets a card without a code change. A browser
 * misread as a crawler still lands on the document via the page's script; a
 * crawler misread as a browser follows the redirect and shows no card.
 */
export function servesPreviewPage(userAgent: string | undefined): boolean {
  const ua = (userAgent ?? '').trim();
  if (!ua.startsWith('Mozilla/')) return true;
  return CRAWLER_PATTERN.test(ua);
}

/** Escape a value for an HTML text node or a double-quoted attribute. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type PreviewCard = {
  title: string;
  description: string;
  /** Absolute URL of the card image. */
  imageUrl: string;
  /** Absolute URL of the preview route itself (`og:url`). */
  url: string;
  /** Absolute URL a person is sent on to (`/shared/:token`). */
  openUrl: string;
};

/** The card for a live link. */
export function documentCard(params: {
  title: string | null | undefined;
  type: string;
  imageUrl: string;
  url: string;
  openUrl: string;
}): PreviewCard {
  const label = TYPE_LABELS[params.type] ?? 'Document';
  const raw = (params.title ?? '').replace(/\s+/g, ' ').trim();
  const title =
    raw.length > MAX_TITLE_LENGTH
      ? `${raw.slice(0, MAX_TITLE_LENGTH - 1)}…`
      : raw || 'Untitled';
  return {
    title,
    description: `${label} shared on ${SITE_NAME}. Open it in your browser, no account needed.`,
    imageUrl: params.imageUrl,
    url: params.url,
    openUrl: params.openUrl,
  };
}

/**
 * The card for a token that is unknown, revoked, expired or whose document is
 * trashed. Same tags as {@link documentCard}; nothing about the document.
 */
export function genericCard(params: {
  imageUrl: string;
  url: string;
  openUrl: string;
}): PreviewCard {
  return {
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    imageUrl: params.imageUrl,
    url: params.url,
    openUrl: params.openUrl,
  };
}

/**
 * The page's only script. Constant, so the CSP can allow exactly its hash
 * instead of `'unsafe-inline'`; it reads the target from the link's `href`.
 * `replace` keeps this hop out of the visitor's history.
 */
const REDIRECT_SCRIPT =
  "location.replace(document.getElementById('open').href);";

const REDIRECT_SCRIPT_HASH = createHash('sha256')
  .update(REDIRECT_SCRIPT)
  .digest('base64');

export const PREVIEW_PAGE_CSP = [
  "default-src 'none'",
  `script-src 'sha256-${REDIRECT_SCRIPT_HASH}'`,
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * The preview page. No `<meta http-equiv="refresh">`: some scrapers follow
 * it, which would land them on the SPA's 404 and lose the card.
 */
export function renderPreviewPage(card: PreviewCard): string {
  const e = escapeHtml;
  const meta = (attr: 'property' | 'name', key: string, value: string) =>
    `<meta ${attr}="${key}" content="${e(value)}">`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${e(card.title)}</title>`,
    meta('name', 'description', card.description),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:title', card.title),
    meta('property', 'og:description', card.description),
    meta('property', 'og:url', card.url),
    meta('property', 'og:image', card.imageUrl),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', card.title),
    meta('name', 'twitter:description', card.description),
    meta('name', 'twitter:image', card.imageUrl),
    '</head>',
    '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">',
    `<p><a id="open" href="${e(card.openUrl)}">Open in ${SITE_NAME}</a></p>`,
    `<script>${REDIRECT_SCRIPT}</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * The backend's public base URL for `og:url` and `og:image`, or null when the
 * operator configured none of `publicApiUrl()`'s sources (it would answer
 * `localhost` on an install that signs in with Google or Apple only).
 *
 * Never the request's `Host` or `X-Forwarded-Proto`: unvalidated, they would
 * let anyone put their own origin into a card a crawler caches.
 */
export function previewApiBase(env: Env = process.env): string | null {
  const configured =
    env.PUBLIC_API_URL?.trim() ||
    env.WAFFLEBASE_API_ORIGIN?.trim() ||
    env.GITHUB_CALLBACK_URL?.trim();
  return configured ? publicApiUrl(env) : null;
}
