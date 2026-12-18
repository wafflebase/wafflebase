/**
 * The form theme's type pairings, as bundled webfonts (OFL-1.1, served from
 * the app origin: no runtime CDN, so a respondent page works air-gapped).
 *
 * - Modern (`sans`): Pretendard throughout.
 * - Editorial (`serif-title`, and the legacy `serif`): titles in Newsreader
 *   for Latin, then Gowun Batang for Hangul; labels, body and inputs stay in
 *   Pretendard.
 * - Friendly (`rounded`): Nunito for Latin, then Gowun Dodum for Hangul,
 *   throughout.
 *
 * Every stack puts the Latin face before the Korean one, then a system
 * fallback. The stylesheets load lazily (`loadFormFonts`), only on the
 * respondent page and in the builder's preview and theme panel, never in
 * the app entry. Their faces use `font-display: swap`, so text paints in
 * the fallback at once and never waits invisible.
 */
import type { FormFontPairing } from "@wafflebase/core/forms";

const SYSTEM_SANS =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const SYSTEM_SERIF =
  'ui-serif, Georgia, "Times New Roman", "Noto Serif KR", AppleMyungjo, serif';

/** Pretendard carries Latin and Hangul in one family. */
const MODERN = `"Pretendard Variable", Pretendard, ${SYSTEM_SANS}`;
const EDITORIAL_TITLE = `"Newsreader Variable", "Gowun Batang", ${SYSTEM_SERIF}`;
/** Pretendard after the rounded pair covers what Gowun Dodum lacks. */
const FRIENDLY = `"Nunito Variable", "Gowun Dodum", "Pretendard Variable", ${SYSTEM_SANS}`;

export type FormFontStacks = { title: string; body: string };

/** The pairings the form offers; the legacy `serif` reads as Editorial. */
type Pairing = Exclude<FormFontPairing, "serif">;

function normalize(pairing: FormFontPairing): Pairing {
  return pairing === "serif" ? "serif-title" : pairing;
}

/** The title and body `font-family` stacks a pairing uses. */
export function formFontStacks(pairing: FormFontPairing): FormFontStacks {
  switch (normalize(pairing)) {
    case "serif-title":
      return { title: EDITORIAL_TITLE, body: MODERN };
    case "rounded":
      return { title: FRIENDLY, body: FRIENDLY };
    default:
      return { title: MODERN, body: MODERN };
  }
}

/**
 * Whether a pairing's body face is Pretendard, whose headings and labels
 * read better tracked in slightly (about -0.01em).
 */
export function pretendardBody(pairing: FormFontPairing): boolean {
  return normalize(pairing) !== "rounded";
}

/**
 * One lazy import per stylesheet, each its own chunk; memoized, so a
 * pairing switched back and forth imports once. Pretendard is the official
 * variable dynamic subset: Hangul in unicode-range slices, so a page fetches
 * only the slices its text uses.
 */
const STYLESHEETS = {
  pretendard: () => import("pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css"),
  editorial: () => import("./editorial.css"),
  friendly: () => import("./friendly.css"),
} as const;

const imported = new Map<keyof typeof STYLESHEETS, Promise<unknown>>();

function stylesheet(name: keyof typeof STYLESHEETS): Promise<unknown> {
  let pending = imported.get(name);
  if (!pending) {
    pending = STYLESHEETS[name]();
    // A failed chunk fetch may succeed on the next call.
    pending.catch(() => imported.delete(name));
    imported.set(name, pending);
  }
  return pending;
}

/**
 * Loads `pairing`'s faces: Pretendard always (Editorial's body is set in
 * it, and it backs Friendly), plus the pairing's own faces, then waits until
 * the faces `text` needs have arrived. Hangul faces are sliced or ranged by
 * unicode-range, so `text` decides which files download: the default loads
 * the Latin faces only, and a caller drawing to a canvas (the thumbnail)
 * passes the text it draws. Rejects when a stylesheet or face fails to load.
 */
export async function loadFormFonts(pairing: FormFontPairing, text = "Aa"): Promise<void> {
  const p = normalize(pairing);
  const sheets = [stylesheet("pretendard")];
  if (p === "serif-title") sheets.push(stylesheet("editorial"));
  if (p === "rounded") sheets.push(stylesheet("friendly"));
  await Promise.all(sheets);

  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts?.load) return;
  const { title, body } = formFontStacks(p);
  // Titles render at 600-700, which Gowun Batang serves from its 700 face;
  // the variable faces cover every weight in one file.
  await Promise.all([fonts.load(`700 32px ${title}`, text), fonts.load(`400 16px ${body}`, text)]);
}
