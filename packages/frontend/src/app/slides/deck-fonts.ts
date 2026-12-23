import { buildFont, clearMeasureCache, resolveFontFamily } from "@wafflebase/docs";
import {
  collectFontFamilies,
  collectFontUsage,
  normalizeDeckFonts,
  type Meta,
  type SlidesDocument,
} from "@wafflebase/slides";
import { fontUrl } from "@/api/fonts";
import {
  holdEmbeddedFonts,
  type FontHold,
} from "@/components/text-formatting/embedded-fonts";
import {
  ensureFontLink,
  isCatalogWebFont,
} from "@/components/text-formatting/font-catalog";

/** How long a raster waits for stylesheets, then for faces, before painting
 *  with whatever is loaded. */
const FONT_TIMEOUT_MS = 5_000;
/** Embedded faces reach several MB, so they get longer. */
const EMBEDDED_TIMEOUT_MS = 20_000;

type ResolveFontSrc = (src: string) => string | null;

/**
 * Register the fonts embedded in a deck until the hold is released. Cached
 * text widths are dropped when the faces arrive and when they go, because
 * the same font string measures differently on either side.
 */
export function ensureDeckFonts(
  meta: Pick<Meta, "fonts"> | undefined,
  resolveFontSrc: ResolveFontSrc = fontUrl,
): FontHold {
  // Normalized here too: a revision snapshot does not pass `migrateMeta`.
  const fonts = normalizeDeckFonts(meta?.fonts, (src) => resolveFontSrc(src) !== null);
  const hold = holdEmbeddedFonts(fonts, resolveFontSrc);
  if (fonts.length === 0) return hold;
  return {
    ready: hold.ready.then(() => clearMeasureCache()),
    release() {
      hold.release();
      clearMeasureCache();
    },
  };
}

/**
 * Keep a mounted deck's embedded fonts registered, following `meta.fonts` as
 * it changes. Returns the teardown. Repainting is the surface's job, on
 * `document.fonts`' `loadingdone` (see {@link onFontsLoaded}).
 */
export function trackDeckFonts(store: {
  readMeta(): Meta;
  onChange(cb: () => void): () => void;
}): () => void {
  let current = "";
  let hold: FontHold | null = null;
  const sync = () => {
    const meta = store.readMeta();
    const next = JSON.stringify(meta.fonts ?? []);
    if (next === current) return;
    current = next;
    const previous = hold;
    hold = ensureDeckFonts(meta);
    previous?.release();
  };
  sync();
  const off = store.onChange(sync);
  return () => {
    off();
    hold?.release();
  };
}

/** Run `repaint` with fresh text widths whenever web fonts finish loading. */
export function onFontsLoaded(repaint: () => void): () => void {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts?.addEventListener) return () => {};
  const listener = () => {
    clearMeasureCache();
    repaint();
  };
  fonts.addEventListener("loadingdone", listener);
  return () => fonts.removeEventListener("loadingdone", listener);
}

/**
 * Load every face `doc` paints with, so an offscreen raster (PDF, thumbnail,
 * `slides render`) measures its first and only pass with the real widths.
 * Resolves to a release for the deck's embedded fonts, to call once painted.
 *
 * Three things matter beyond the declared families:
 *  - The resolved fallback stack (`Noto Sans KR` …), which draws whatever the
 *    declared face lacks.
 *  - The deck's own characters: the web fonts are split by `unicode-range`,
 *    and `document.fonts.load` without a sample text fetches only the Latin
 *    part.
 *  - The stylesheet wait. `ensureFontLink` appends a link whose `@font-face`
 *    rules arrive later; asked before that, the Font Loading API answers for
 *    whatever is connected: nothing, or a picker's `&text=` subset.
 *
 * Every wait is bounded and no failing font rejects: the raster then paints
 * in a fallback, as the editor would.
 */
export async function loadDeckFonts(
  doc: SlidesDocument,
  resolveFontSrc?: ResolveFontSrc,
): Promise<() => void> {
  const hold = ensureDeckFonts(doc.meta, resolveFontSrc);
  const usage = collectFontUsage(doc);
  const links = new Set(collectFontFamilies(doc));
  for (const { family } of usage) {
    for (const name of stackFamilies(buildFont(12, family))) {
      if (isCatalogWebFont(name)) links.add(name);
    }
  }
  await Promise.all([
    within(hold.ready, EMBEDDED_TIMEOUT_MS),
    within(Promise.all([...links].map((family) => ensureFontLink(family))), FONT_TIMEOUT_MS),
  ]);
  if (typeof document !== "undefined" && document.fonts) {
    const load = (font: string, text?: string) =>
      document.fonts.load(font, text).catch(() => {
        /* a single font failing to load must not abort the raster */
      });
    await within(
      Promise.all([
        // Theme families without text of their own still draw placeholders.
        ...collectFontFamilies(doc).map((f) => load(`16px ${resolveFontFamily(f)}`)),
        ...usage.map((u) => load(buildFont(12, u.family, u.bold, u.italic), u.text)),
      ]),
      FONT_TIMEOUT_MS,
    );
  }
  clearMeasureCache();
  return () => hold.release();
}

/** The quoted family names in a CSS font string. */
function stackFamilies(font: string): string[] {
  return [...font.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((m) => m[1].replace(/\\(.)/g, "$1"));
}

function within(work: Promise<unknown>, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    work,
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
