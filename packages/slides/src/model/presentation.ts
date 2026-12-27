import type { CustomShow } from './links';
import type { Block } from '@wafflebase/docs';
import type { AnimDirection, Element, ElementInit, ObjectAnimation, PlaceholderType } from './element';
import type { Picture } from './picture';
import type { Fill, Theme } from './theme';
import type { Master } from './master';
import type { DeckFont } from './deck-fonts';
import type { Section } from './sections';

/**
 * Image fill behind a slide. Painted inside the logical 1920×1080
 * region after `fill`; transparent regions of the image reveal the
 * solid color underneath. Stretched over the region unless it has a `tile`.
 */
export type BackgroundImage = Pick<Picture, 'src' | 'opacity' | 'crop' | 'recolor' | 'colorChange' | 'filters' | 'tile'>;

export type Background = {
  /**
   * Background fill. Optional: an absent fill means "inherit" — the
   * renderer resolves it through {@link resolveBackgroundFill}
   * (slide → layout → master → `background` role). A present fill is an
   * explicit override at that level. Slides authored before background
   * inheritance landed carry an explicit fill and keep their look.
   */
  fill?: Fill;
  image?: BackgroundImage;
};

export type SlideTransition = {
  type: 'none' | 'fade' | 'dissolve' | 'slide' | 'flip' | 'cube' | 'wipe' | 'push';
  /** The side the slide comes from, for the types that have one. */
  direction?: AnimDirection;
  durationMs: number;
  /** The exact effect behind the coarser `type`. Read it through `transitionEffect`. */
  effect?: string;
  /**
   * The slideshow leaves the slide by itself this long after it is shown, once
   * its animations have played ↔ `advTm`. Read it through `autoAdvanceMs`.
   * Absent ⇒ it waits.
   */
  advanceAfterMs?: number;
  /** A click does not leave the slide; keys still do ↔ `advClick="0"`. */
  advanceOnClick?: false;
  /** Plays as the slide comes ↔ `<p:sndAc>`. Read through `readSound`. */
  sound?: string;
  /** It starts over until the next sound. */
  soundLoop?: true;
};

export type SlideAnimation = ObjectAnimation & { elementId: string };

/** What plays when `elementId` is clicked; several of its animations may wait for a click each. */
export type SlideTrigger = { elementId: string; animations: SlideAnimation[] };

/** Most trigger sequences kept per slide. */
export const MAX_TRIGGERS = 256;

/** The stored triggers that are one: peers may write anything. */
export function slideTriggers(slide: Pick<Slide, 'triggers'>): SlideTrigger[] {
  const raw: unknown = slide.triggers;
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_TRIGGERS).filter(
    (t): t is SlideTrigger =>
      typeof t?.elementId === 'string' &&
      Array.isArray(t.animations) &&
      t.animations.every((a: unknown) => !!a && typeof (a as SlideAnimation).elementId === 'string'),
  );
}

export type Slide = {
  id: string;
  layoutId: string;
  background: Background;
  elements: Element[];
  notes: Block[];
  /** Absent ⇒ hard cut (current behavior). */
  transition?: SlideTransition;
  /** Playback order = array order. Absent ⇒ no object animations. */
  animations?: SlideAnimation[];
  /**
   * Sequences that play when an element is clicked, any number of times and
   * apart from `animations` ↔ `nodeType="interactiveSeq"`. Read them through
   * {@link slideTriggers}. A field of its own, so that older clients skip them.
   */
  triggers?: SlideTrigger[];
  /** Left out of the slideshow ↔ `<p:sld show="0">`. Absent ⇒ shown. */
  hidden?: true;
  /**
   * The slide's master when it is not the deck's own (`meta.masterId`), in a
   * deck imported with several. Read it through {@link slideMaster}.
   */
  masterId?: string;
  /** Hides layout and master decoration ↔ `<p:sld showMasterSp="0">`. */
  hideMasterShapes?: true;
  /**
   * The section the slide was put in, an id in `SlidesDocument.sections`. It can
   * disagree with the slide order: read it through `sectionSpans`.
   */
  sectionId?: string;
};

export type PlaceholderSpec = ElementInit & {
  placeholder: { type: PlaceholderType };
};

export type Layout = {
  id: string;
  masterId: string;
  name: string;
  background?: Background;
  placeholders: PlaceholderSpec[];
  /**
   * Decoration (logos, bars, panels) painted behind the content of every
   * slide on this layout, over its master's. Not slide content: it is never
   * hit-tested or selected. Empty on built-in layouts; the PPTX importer
   * fills it from the source layout.
   */
  staticElements: Element[];
  /** Hides the master's decoration ↔ `<p:sldLayout showMasterSp="0">`. */
  hideMasterShapes?: true;
};

export type Meta = {
  title: string;
  themeId: string;
  masterId: string;
  /**
   * Display unit for the Format options panel and the editor rulers.
   * Renderer never reads this field; it only switches what the
   * panel's numeric inputs and the ruler labels show. Absent ⇒ 'in'.
   */
  unit?: 'in' | 'cm';
  /**
   * Canvas pixels per typographic point for this deck. Slides text
   * painters multiply font sizes (and vertical margins) by
   * `pxPerPt / DOCS_PX_PER_PT` before handing them to the shared docs
   * renderer so 52 pt visually occupies the proportion PowerPoint
   * / Google Slides expect for the deck's physical size.
   *
   * Set by the PPTX importer from `<p:sldSz>`: a 10-inch-wide deck
   * mapped to our 1920-px canvas runs at `1920 / (10 × 72) = 2.667`
   * px/pt; a 13.333-inch widescreen runs at `2`. Absent ⇒ falls back
   * to `DOCS_PX_PER_PT` (the docs canvas's implicit 96 DPI). Absent
   * is what every in-app authored deck records today; keeping the
   * fallback means none of them visually shift after this lands.
   */
  pxPerPt?: number;
  /**
   * Logical slide height in px for this deck. The logical width is always
   * {@link SLIDE_WIDTH} (1920); only the height varies with the source
   * deck's aspect ratio. Absent ⇒ {@link SLIDE_HEIGHT} (1080, 16:9), which
   * is what every in-app-authored deck records — so none of them shift.
   *
   * Set by the PPTX importer from `<p:sldSz>`: a 4:3 (10"×7.5") deck maps
   * to `round(1920 × 7.5/10) = 1440`; a 16:9 deck stays 1080 (left absent).
   * Read everywhere via {@link deckSlideHeight}.
   */
  slideHeight?: number;
  /** Number shown on the first slide ↔ `<p:presentation firstSlideNum>`. Absent ⇒ 1. */
  firstSlideNumber?: number;
  /** Custom shows that links start ↔ `<p:custShowLst>`. Read through `normalizeCustomShows`. */
  customShows?: CustomShow[];
  /**
   * Recently used custom/standard colors as srgb hex strings, most
   * recent first, capped at {@link MAX_RECENT_COLORS}. Persisted per
   * document so collaborators share the same recents. Role colors are
   * intentionally excluded — they are theme-relative, so pinning one as
   * a "recent color" would lose its meaning when the theme changes.
   */
  recentColors?: string[];
  /** Font files embedded in the imported deck. Absent ⇒ none. */
  fonts?: DeckFont[];
};

/** Maximum number of {@link Meta.recentColors} entries kept. */
export const MAX_RECENT_COLORS = 8;

/**
 * Return `list` with `hex` moved to the front as the most-recently-used
 * color: case-insensitive de-dupe, then cap at {@link MAX_RECENT_COLORS}.
 * Pure — callers assign the result onto `meta.recentColors`.
 */
export function pushRecent(list: readonly string[], hex: string): string[] {
  const norm = hex.toLowerCase();
  return [norm, ...list.filter((c) => c.toLowerCase() !== norm)].slice(
    0,
    MAX_RECENT_COLORS,
  );
}

/**
 * docs `paintLayout` uses `pt × 96/72` to convert points to px. Slides
 * pre-scales blocks against this baseline so the docs API stays put
 * while the deck rendering picks up the right physical-pt feel.
 */
export const DOCS_PX_PER_PT = 96 / 72;

/**
 * Largest {@link deckFontScale} any reader will honour.
 *
 * `pxPerPt` is a real typographic setting, but it has exactly one producer —
 * the PPTX importer's `SLIDE_WIDTH / (slideWidthInches × 72)` — and OOXML
 * bounds its input: `ST_SlideSizeCoordinate` bottoms out at 914400 EMU, a
 * 1-inch-wide slide. That narrowest importable deck is `1920 / 72 ≈ 26.67`
 * px/pt, which is this scale once divided by the docs baseline. So the ceiling
 * sits exactly at the largest value a producer we accept can author — no
 * legitimate deck is scaled down by it, the rule the docs bands state for
 * `MAX_FONT_SIZE` and `MAX_LINE_HEIGHT`.
 *
 * Spelled as the literal `20` rather than `SLIDE_WIDTH / 72 / DOCS_PX_PER_PT`
 * because {@link SLIDE_WIDTH} is declared further down this module, so the
 * computed form would read it inside its own temporal dead zone.
 */
export const MAX_DECK_FONT_SCALE = 20;

/**
 * Multiplier slides text painters apply to font sizes / margins before
 * calling into docs. Equals `1` when `pxPerPt` is absent so existing
 * decks render exactly as they used to.
 *
 * Bounded, because `meta` lives on the Yorkie root with no codec and no band
 * of its own: `migrateMeta` keeps any finite positive `pxPerPt`, and this
 * multiplier is then applied to every font size, shape text, table and chart
 * the renderer hands docs. A peer's `pxPerPt: 1e9` would turn an
 * already-banded `MAX_FONT_SIZE` run into a ~3e12 px line — the same blank or
 * huge-allocation render the block bands exist to prevent, reached through the
 * multiplier rather than the value. Bounding it here rather than at each read
 * boundary is what makes every consumer inherit it.
 *
 * The two branches are the bands' own split: a non-finite or non-positive
 * value has no usable reading and falls back to the neutral `1`, while a
 * merely-too-large one is clamped so a deck renders large rather than wrong.
 */
export function deckFontScale(meta: Pick<Meta, 'pxPerPt'>): number {
  if (meta.pxPerPt == null || !Number.isFinite(meta.pxPerPt) || meta.pxPerPt <= 0) {
    return 1;
  }
  return Math.min(MAX_DECK_FONT_SCALE, meta.pxPerPt / DOCS_PX_PER_PT);
}

export type GuideAxis = 'x' | 'y';

/**
 * Presentation-wide alignment guide. A guide is an infinite line at a
 * fixed slide-x (axis: 'x' → vertical guide) or slide-y (axis: 'y' →
 * horizontal guide) value, shared across every slide in the deck.
 * Phase 3 adds the data model + passive render; user-driven create /
 * move / delete arrives in Phase 4.
 *
 * See docs/design/slides/slides-ruler.md.
 */
export type Guide = {
  id: string;
  axis: GuideAxis;
  /** Slide logical px, clamped by callers into the slide's extent. */
  position: number;
};

export type SlidesDocument = {
  meta: Meta;
  themes: Theme[];
  masters: Master[];
  layouts: Layout[];
  slides: Slide[];
  /** Presentation-wide alignment guides. See {@link Guide}. */
  guides: Guide[];
  /** Named groups of the slide list, in order. Absent ⇒ none. */
  sections?: Section[];
};

export const DEFAULT_BACKGROUND: Background = {
  fill: { kind: 'role', role: 'background' },
};

/**
 * A bare `background` role fill (no lum/tint/shade/alpha modifiers) is the
 * system default every slide used to be seeded with before background
 * inheritance landed. It is indistinguishable from "no background chosen",
 * so it is treated as inherit — this lets a master/layout background edit
 * reach slides authored before inheritance (which all carry this exact
 * fill), not just freshly-created ones. A genuine custom override (an
 * srgb color, or the background role with a tint/shade) still wins.
 */
export function isInheritableFill(fill: Fill): boolean {
  if (fill.kind === 'gradient') return false;
  return (
    fill.kind === 'role' &&
    fill.role === 'background' &&
    fill.paint === undefined &&
    fill.lumMod === undefined &&
    fill.lumOff === undefined &&
    fill.tint === undefined &&
    fill.shade === undefined &&
    fill.mods === undefined &&
    fill.alpha === undefined
  );
}

/**
 * The master `slide` is on: its own when it names one the deck has, else the
 * deck's. `undefined` only when the deck lacks that too.
 */
export function slideMaster(
  slide: Pick<Slide, 'masterId'>,
  doc: Pick<SlidesDocument, 'meta' | 'masters'>,
): Master | undefined {
  const find = (id: string | undefined): Master | undefined =>
    id === undefined ? undefined : doc.masters?.find((m) => m?.id === id);
  return find(slide.masterId) ?? find(doc.meta?.masterId);
}

/**
 * The theme `slide` is painted with. A slide on the deck's own master follows
 * `meta.themeId`; one on another master follows that master's theme, unless
 * the stored theme is unusable. `undefined` when the deck has no active theme.
 */
export function slideTheme(
  slide: Pick<Slide, 'masterId'>,
  doc: Pick<SlidesDocument, 'meta' | 'masters' | 'themes'>,
): Theme | undefined {
  const master = slideMaster(slide, doc);
  if (master && master.id !== doc.meta?.masterId) {
    const own = doc.themes?.find((t) => t?.id === master.themeId);
    if (own?.colors && own.fonts) return own;
  }
  return doc.themes?.find((t) => t?.id === doc.meta?.themeId);
}

/**
 * The `masterId` a slide stores once it takes `layout`. A layout imported with
 * one of the deck's masters brings that master along; any other (the built-in
 * ones) leaves the slide on `current`, as PowerPoint does.
 */
export function masterIdForLayout(
  layout: Pick<Layout, 'masterId'>,
  current: string | undefined,
  doc: Pick<SlidesDocument, 'meta' | 'masters'>,
): string | undefined {
  const known = (id: string | undefined): boolean => doc.masters?.some((m) => m?.id === id);
  const id = known(layout.masterId) ? layout.masterId : current;
  return id !== doc.meta.masterId && known(id) ? id : undefined;
}

/**
 * Resolve the effective background fill for a slide, walking the
 * inheritance chain slide → layout → master → `background` role. The
 * first level with an explicit (non-inheritable) `fill` wins; an absent
 * or bare-default fill means "inherit from the next". Used by every
 * renderer (canvas, PDF) so master/layout background edits cascade to
 * inheriting slides at paint time without per-slide writes.
 */
export function resolveBackgroundFill(
  slide: Slide,
  doc: SlidesDocument,
): Fill {
  if (slide.background.fill && !isInheritableFill(slide.background.fill)) {
    return slide.background.fill;
  }
  const layout = doc.layouts.find((l) => l.id === slide.layoutId);
  if (layout?.background?.fill) return layout.background.fill;
  const master = slideMaster(slide, doc);
  if (master?.background?.fill) return master.background.fill;
  return { kind: 'role', role: 'background' };
}

/**
 * Resolve the effective background image for a slide: slide → layout →
 * master. A level with a fill of its own hides the images below it. Returns
 * `undefined` when no level sets one.
 */
export function resolveBackgroundImage(
  slide: Slide,
  doc: SlidesDocument,
): BackgroundImage | undefined {
  const layout = doc.layouts.find((l) => l.id === slide.layoutId);
  for (const bg of [slide.background, layout?.background]) {
    if (bg?.image) return bg.image;
    if (bg?.fill && !isInheritableFill(bg.fill)) return undefined;
  }
  return slideMaster(slide, doc)?.background?.image;
}

/**
 * The decoration `slide` shows, painted behind its elements: its master's,
 * then its layout's.
 */
export function slideStaticElements(
  slide: Pick<Slide, 'layoutId' | 'masterId' | 'hideMasterShapes'>,
  doc: Pick<SlidesDocument, 'meta' | 'masters' | 'layouts'>,
): readonly Element[] {
  if (slide.hideMasterShapes) return [];
  const layout = doc.layouts?.find((l) => l.id === slide.layoutId);
  const own = layout?.staticElements ?? [];
  const master = layout?.hideMasterShapes ? undefined : slideMaster(slide, doc);
  return master?.staticElements?.length ? [...master.staticElements, ...own] : own;
}

/** Canonical logical slide width in px. Fixed across all decks. */
export const SLIDE_WIDTH = 1920;
/**
 * Default logical slide height in px (16:9). A deck's actual height can
 * differ — read it via {@link deckSlideHeight}, which falls back here.
 */
export const SLIDE_HEIGHT = 1080;

/**
 * Canvas px per point on the physical page. The 1920-px canvas is a
 * 13.333-inch widescreen slide (144 px/in), so this is 2 — the scale PPTX
 * import reads a 16:9 deck at, PPTX export writes the page at, and slide
 * lint measures the size a viewer sees in.
 */
export const SLIDE_PX_PER_PT = SLIDE_WIDTH / (40 / 3) / 72;

/**
 * Largest {@link deckSlideHeight} any reader will honour.
 *
 * Same reasoning as {@link MAX_DECK_FONT_SCALE}: `meta` lives on the Yorkie
 * root with no codec, `migrateMeta` keeps any finite positive
 * `slideHeight`, and every renderer sizes canvases and DOM boxes from it — a
 * peer's (or a `PUT .../content` caller's) `slideHeight: 1e12` would make
 * every viewer allocate a thumbnail canvas of that height. The one producer
 * is the PPTX importer's `round(SLIDE_WIDTH × cy/cx)`, and OOXML bounds both
 * sides of `ST_SlideSizeCoordinate` to 914400‥51206400 EMU (1″‥56″), so the
 * tallest importable deck is `SLIDE_WIDTH × 56`. The ceiling sits exactly
 * there: no legitimate deck is clamped by it.
 */
export const MAX_DECK_SLIDE_HEIGHT = SLIDE_WIDTH * 56;

/**
 * Logical slide height in px for `meta`'s deck. Absent / invalid
 * `slideHeight` ⇒ {@link SLIDE_HEIGHT}. Mirrors {@link deckFontScale}'s
 * "absent ⇒ default" convention so authored decks stay 16:9, and its split:
 * a merely-too-large value is clamped to {@link MAX_DECK_SLIDE_HEIGHT}
 * rather than discarded, so the deck renders tall rather than wrong.
 */
export function deckSlideHeight(meta: Pick<Meta, 'slideHeight'>): number {
  const h = meta.slideHeight;
  if (h == null || !Number.isFinite(h) || h <= 0) return SLIDE_HEIGHT;
  return Math.min(MAX_DECK_SLIDE_HEIGHT, h);
}
