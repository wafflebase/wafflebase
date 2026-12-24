import {
  DEFAULT_INLINE_STYLE,
  buildFont,
  clearMeasureCache,
  resolveFontFamily,
} from "@wafflebase/docs";
import {
  aliasFontFamily,
  collectFontFamilies,
  collectFontUsage,
  deckFontAliases,
  normalizeDeckFonts,
  type DeckFont,
  type FontAliases,
  type FontUsage,
  type Meta,
  type Slide,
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

/** Hold the usable entries of `meta.fonts`, none of them connected yet. */
function holdDeckFonts(
  meta: Pick<Meta, "fonts"> | undefined,
  resolveFontSrc: ResolveFontSrc,
): FontHold {
  // Named by the list the renderer reads, so both use the same names.
  const aliases = deckFontAliases(meta?.fonts);
  // Normalized here too: a revision snapshot does not pass `migrateMeta`.
  const fonts = normalizeDeckFonts(meta?.fonts, (src) => resolveFontSrc(src) !== null);
  return holdEmbeddedFonts(
    fonts.flatMap(({ family, src, weight, style }) => {
      const name = aliases.get(family.toLowerCase());
      const url = resolveFontSrc(src);
      return name && url ? [{ name, url, weight, style }] : [];
    }),
  );
}

/**
 * Make the fonts embedded in a deck available until the hold is released.
 * Each one downloads when text painted with it first appears, and repaints
 * the surface when it arrives (see {@link onFontsLoaded}).
 */
export function ensureDeckFonts(
  meta: Pick<Meta, "fonts"> | undefined,
  resolveFontSrc: ResolveFontSrc = fontUrl,
): FontHold {
  const hold = holdDeckFonts(meta, resolveFontSrc);
  hold.connect();
  return hold;
}

/** The editor's `holdFonts` option: fonts pasted into an open text box. */
export function holdPastedFonts(fonts: readonly DeckFont[]): () => void {
  return ensureDeckFonts({ fonts: [...fonts] }).release;
}

/** The slide a surface shows, for {@link trackDeckFonts}. */
export interface SlideCursor {
  getCurrentSlideId(): string | undefined;
  onCurrentSlideChange(cb: () => void): () => void;
}

/**
 * Keep a mounted deck's (or board's) embedded fonts available, following
 * `meta.fonts` as it changes. Returns the teardown.
 *
 * A deck may embed 64 files of 10 MB, so they load in order: the current
 * slide and its neighbours, then slide by slide outwards. Until the first are
 * in, the rest are not connected, or the thumbnail strip would request them
 * all at once. Afterwards text that needs a face sooner fetches it by being
 * painted. Faces nothing uses are never fetched. Repainting is the surface's
 * job, on `document.fonts`' `loadingdone` (see {@link onFontsLoaded}).
 */
export function trackDeckFonts(
  store: {
    read(): SlidesDocument;
    readMeta(): Meta;
    onChange(cb: () => void): () => void;
  },
  cursor?: SlideCursor,
): () => void {
  let current = "[]";
  let loader: DeckFontLoader | null = null;
  const sync = () => {
    const { fonts } = store.readMeta();
    const next = JSON.stringify(fonts ?? []);
    if (next === current) return;
    current = next;
    const previous = loader;
    loader = loadInOrder(store, cursor, { fonts });
    previous?.stop();
  };
  sync();
  const offs = [
    store.onChange(sync),
    cursor?.onCurrentSlideChange(() => void loader?.loadNear()),
  ];
  return () => {
    offs.forEach((off) => off?.());
    loader?.stop();
    loader = null;
  };
}

interface DeckFontLoader {
  loadNear(): Promise<unknown>;
  stop(): void;
}

function loadInOrder(
  store: { read(): SlidesDocument },
  cursor: SlideCursor | undefined,
  meta: Pick<Meta, "fonts">,
): DeckFontLoader {
  const aliases = deckFontAliases(meta.fonts);
  const hold = holdDeckFonts(meta, fontUrl);
  let stopped = false;
  const load = (doc: SlidesDocument, slides: readonly Slide[]) => {
    const usage = embeddedUsage(collectFontUsage(doc, slides), aliases);
    hold.connect(new Set(usage.map((u) => aliases.get(familyOf(u))!)));
    return within(Promise.all(usage.map((u) => loadUsage(u, aliases))), EMBEDDED_TIMEOUT_MS);
  };
  const indexIn = (doc: SlidesDocument) => {
    const id = cursor?.getCurrentSlideId();
    return Math.max(0, doc.slides.findIndex((s) => s.id === id));
  };
  const loadNear = () => {
    const doc = store.read();
    const at = indexIn(doc);
    return load(doc, doc.slides.slice(Math.max(0, at - 1), at + 2));
  };
  void (async () => {
    await loadNear();
    if (stopped) return;
    hold.connect();
    const doc = store.read();
    const at = indexIn(doc);
    const outwards = doc.slides
      .map((slide, i) => ({ slide, distance: Math.abs(i - at) }))
      .sort((a, b) => a.distance - b.distance);
    for (const { slide } of outwards) {
      if (stopped) return;
      await load(doc, [slide]);
    }
  })();
  return {
    loadNear,
    stop() {
      stopped = true;
      hold.release();
    },
  };
}

/** The family `usage` paints in, folded the way {@link FontAliases} are. */
function familyOf({ family }: FontUsage): string {
  return (family ?? DEFAULT_INLINE_STYLE.fontFamily ?? "").toLowerCase();
}

function embeddedUsage(usage: FontUsage[], aliases: FontAliases): FontUsage[] {
  return usage.filter((u) => aliases.has(familyOf(u)));
}

/** Load the faces `usage` paints with. Never rejects. */
function loadUsage(usage: FontUsage, aliases: FontAliases): Promise<unknown> {
  const family = aliasFontFamily(usage.family ?? familyOf(usage), aliases);
  return loadFont(buildFont(12, family, usage.bold, usage.italic), usage.text);
}

function loadFont(font: string, text?: string): Promise<unknown> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  // A single font failing to load must not abort the raster.
  return document.fonts.load(font, text).catch(() => {});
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
 * Embedded faces nothing paints with are not fetched. Three things matter
 * beyond the declared families:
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
  const aliases = deckFontAliases(doc.meta?.fonts);
  const usage = collectFontUsage(doc);
  // Embedded families need neither a stylesheet nor a face by their own name.
  const families = collectFontFamilies(doc).filter((f) => !aliases.has(f.toLowerCase()));
  const links = new Set(families);
  for (const { family } of usage) {
    for (const name of stackFamilies(buildFont(12, family))) {
      if (isCatalogWebFont(name) && !aliases.has(name.toLowerCase())) links.add(name);
    }
  }
  await Promise.all([
    within(
      Promise.all(embeddedUsage(usage, aliases).map((u) => loadUsage(u, aliases))),
      EMBEDDED_TIMEOUT_MS,
    ),
    within(Promise.all([...links].map((family) => ensureFontLink(family))), FONT_TIMEOUT_MS),
  ]);
  await within(
    Promise.all([
      // Theme families without text of their own still draw placeholders.
      ...families.map((f) => loadFont(`16px ${resolveFontFamily(f)}`)),
      ...usage.map((u) => loadUsage(u, aliases)),
    ]),
    FONT_TIMEOUT_MS,
  );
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
