import {
  type Block,
  type BlockCellInfo,
  type BlockStyle,
  type Inline,
  type InlineStyle,
  besideStyle,
} from '../model/types.js';
import {
  blockStyleId,
  effectiveBlockSpacing,
  resolveStyleInline,
  type BlockSpacing,
  type BlockSpacingContext,
  type DocStyles,
  type StyleSurface,
} from '../model/named-styles.js';
import {
  emptyLineCaretX, isEmptyListItem, listIndentStep, listMarkerText, listMarkerX, markerRoom, withListIndentSteps, withTextIndents,
} from '../model/list-geometry.js';
import { listMarkerFont } from './list-marker.js';
import { countsInCell, formatListNumber, isListNumbering, normalizeListStart, toRoman } from '../model/list-numbering.js';
import { normalizeListLevel } from '../model/list-level.js';
import { laidOutLineHeight, normalizeFontSize, normalizeLineHeightPt, normalizeSpaceSqueeze } from '../model/numeric-attrs.js';
import { FOOTNOTE_TEXT, referenceParts } from '../model/footnotes.js';
import { kerningOf } from '../model/run-extras.js';
import { tabRuler, type TabRuler, type TabStop } from '../model/tab-stops.js';
import { Theme, lineContentBottom, ptToPx } from './theme.js';
import type { ResolvedFont, TextMeasurer } from './measurer.js';
import { computeTableLayout, HANGUL_BASELINE_RATIO, hangulBaseline, lineContentHeight, type LayoutTable } from './table-layout.js';
import { hangulPaging } from './header-footer-layout.js';
import { docsSingleLineMetrics, namedDescentShare } from './font-metrics.js';
import type { SingleLineMetricsFn } from '../model/line-metrics.js';
import { decimalLead, hasRtlText, lineLevels, orderLine } from './bidi-line.js';
import { centerLines, columnWidth, flowColumns, type FlowedColumns, type TextColumns } from './flow-lines.js';
import { canBreakBefore, canSplitWord, lastOpening, HANGING, type CjkBreaks } from './line-break.js';
import { boxedSpans, measureDrawnText, type VerticalGlyphs } from './drawn-text.js';
import { authoredSpacing, hangulPieces, isFixedSpace, isMalgun, isSizeUnitEdge, withHangulWidth, withPdfWidth, withWordWidths } from './word-widths.js';

const scriptFaces = ({ eaFontFamily: ea, csFontFamily: cs }: ResolvedFont): string =>
  ea || cs ? `|${ea ?? ''}|${cs ?? ''}` : '';

/**
 * Stable string key for a `ResolvedFont`. Used as the prefix of the
 * `measureCache` key — same shape as the old CSS shorthand so cache
 * keys remain readable when debugging.
 */
function fontKey(font: ResolvedFont): string {
  return `${font.style}|${font.weight}|${font.size}|${font.family}|${font.letterSpacing ?? 0}|${font.wordSpacing ?? 0}|${font.charScale ?? 1}|${font.kerning ?? ''}|${font.caps ?? ''}|${font.vertical ?? ''}${scriptFaces(font)}`;
}

/**
 * Per-measurer width cache. Each `TextMeasurer` instance gets its own
 * `Map<fontKey|text, width>` so two measurers (e.g., Canvas + fontkit
 * in tests or a future SSR path) cannot pollute each other's results.
 *
 * A `WeakMap` keyed by the measurer reference means an unused measurer
 * is garbage-collected without explicit cleanup. `clearMeasureCache`
 * still works globally — we keep a separate registry of every
 * per-measurer Map so we can drain them all at once.
 */
const perMeasurerCache = new WeakMap<TextMeasurer, Map<string, number>>();
const perMeasurerOffsetCache = new WeakMap<TextMeasurer, Map<string, number[]>>();
// Tracks every per-measurer Map we've handed out so `clearMeasureCache` can
// drain them all (a WeakMap is not iterable). Both the width cache and the
// char-offset cache register here.
const knownCaches = new Set<{ clear(): void }>();

const perMeasurerDescentCache = new WeakMap<TextMeasurer, Map<string, number | undefined>>();

/** Memoized `TextMeasurer.descentShare`, keyed by the inline's font. */
function descentShareFor(
  measurer: TextMeasurer,
): BlockSpacingContext['descentShare'] {
  if (!measurer.descentShare) return undefined;
  let cache = perMeasurerDescentCache.get(measurer);
  if (!cache) {
    cache = new Map();
    perMeasurerDescentCache.set(measurer, cache);
    knownCaches.add(cache);
  }
  const known = cache;
  return ({ fontFamily, bold, italic }) => {
    const family = fontFamily ?? Theme.defaultFontFamily;
    const key = `${bold ? 'b' : ''}${italic ? 'i' : ''}|${family}`;
    if (!known.has(key)) {
      known.set(key, measurer.descentShare!({
        family,
        size: 100,
        weight: bold ? 'bold' : 'normal',
        style: italic ? 'italic' : 'normal',
      }));
    }
    return known.get(key);
  };
}

function cacheFor(measurer: TextMeasurer): Map<string, number> {
  let cache = perMeasurerCache.get(measurer);
  if (!cache) {
    cache = new Map<string, number>();
    perMeasurerCache.set(measurer, cache);
    knownCaches.add(cache);
  }
  return cache;
}

function offsetCacheFor(measurer: TextMeasurer): Map<string, number[]> {
  let cache = perMeasurerOffsetCache.get(measurer);
  if (!cache) {
    cache = new Map<string, number[]>();
    perMeasurerOffsetCache.set(measurer, cache);
    knownCaches.add(cache);
  }
  return cache;
}

export function cachedMeasureText(
  measurer: TextMeasurer,
  text: string,
  font: ResolvedFont,
): number {
  const cache = cacheFor(measurer);
  const key = `${fontKey(font)}\t${text}`;
  let width = cache.get(key);
  if (width === undefined) {
    width = measureDrawnText(measurer, text, font);
    cache.set(key, width);
  }
  return width;
}

export function clearMeasureCache(): void {
  // Drain every known per-measurer cache. We can't iterate the WeakMap,
  // so the parallel `knownCaches` set tracks each Map we've handed out.
  for (const cache of knownCaches) {
    cache.clear();
  }
}

/**
 * Release a measurer's caches entirely. `clearMeasureCache` only empties the
 * maps; the `knownCaches` set still strongly references them, so without this
 * a per-editor measurer's cache maps would live for the module's lifetime —
 * one leaked pair per disposed editor. Call from a host's dispose path.
 */
export function disposeMeasureCache(measurer: TextMeasurer): void {
  const width = perMeasurerCache.get(measurer);
  if (width) {
    knownCaches.delete(width);
    perMeasurerCache.delete(measurer);
  }
  const offsets = perMeasurerOffsetCache.get(measurer);
  if (offsets) {
    knownCaches.delete(offsets);
    perMeasurerOffsetCache.delete(measurer);
  }
  const descents = perMeasurerDescentCache.get(measurer);
  if (descents) {
    knownCaches.delete(descents);
    perMeasurerDescentCache.delete(measurer);
  }
}

/**
 * Convert an `InlineStyle` into the `ResolvedFont` measurement structure
 * used by `TextMeasurer`. Centralised here so layout, table-layout, and
 * hit-testing share the same conversion rules — getting these
 * inconsistent quietly miscalculates line widths.
 *
 * Sup/sub runs measure at 60% of the inline's font size. The flag is
 * derived from the style so callers cannot forget to pass it (header
 * and footer hit-test paths used to omit it, silently measuring
 * superscript text at full size). The pt-based fontSize is converted
 * to pixels via `ptToPx`.
 */
export function resolveInlineFont(style: InlineStyle, vertical?: VerticalGlyphs): ResolvedFont {
  const isSuperOrSub = !!(style.superscript || style.subscript);
  const baseSizePt = style.fontSize ?? Theme.defaultFontSize;
  const sizePt = isSuperOrSub ? baseSizePt * 0.6 : baseSizePt;
  // `family` stays the raw face name (not the resolved CSS chain). Each
  // measurer applies its own resolution: CanvasTextMeasurer routes
  // through `resolveFontFamily` at `fontToCss` time so the Korean
  // fallback splice lands in `ctx.font`; FontkitMeasurer (CLI) keys its
  // font cache on the raw family for direct hits against the registered
  // face. Carrying the chain here would break the CLI cache lookup and
  // bloat the measureCache fontKey.
  const resolved: ResolvedFont = {
    family: style.fontFamily ?? Theme.defaultFontFamily,
    size: ptToPx(sizePt),
    weight: style.bold ? 'bold' : 'normal',
    style: style.italic ? 'italic' : 'normal',
  };
  // Letter spacing is stored in points; convert to px for measurement/paint.
  // Sup/sub runs scale their spacing with the 60% font size too.
  if (style.letterSpacing) {
    resolved.letterSpacing = ptToPx(isSuperOrSub ? style.letterSpacing * 0.6 : style.letterSpacing);
  }
  if (style.wordSpacing) {
    resolved.wordSpacing = ptToPx(isSuperOrSub ? style.wordSpacing * 0.6 : style.wordSpacing);
  }
  if (style.charScale) resolved.charScale = style.charScale;
  const kerning = kerningOf(style);
  if (kerning) resolved.kerning = kerning;
  if (style.caps) resolved.caps = style.caps;
  if (style.eaFontFamily) resolved.eaFontFamily = style.eaFontFamily;
  if (style.csFontFamily) resolved.csFontFamily = style.csFontFamily;
  if (vertical) resolved.vertical = vertical;
  return resolved;
}

/**
 * Return a block's inlines with its named-style inline defaults merged in as
 * a base layer; explicit inline styles override them. The style's definition
 * comes from the document `docStyles` registry (falling back to the built-in
 * defaults), so a redefined style reflows every block using it without any
 * stored-inline rewrite.
 *
 * `surface` selects the dark-page variant of the catalog's grayscale colors
 * (see `resolveStyleInline`); it defaults to the light surface, which is what
 * keeps PDF export and every non-editor caller mode-blind. Note that only the
 * *defaults* layer is ever remapped — a run carrying an explicitly authored
 * `#666666` spreads last and keeps it on both surfaces.
 */
export function resolveBlockInlines(
  block: Block,
  docStyles?: DocStyles,
  surface?: StyleSurface,
): Inline[] {
  const defaults = resolveStyleInline(blockStyleId(block), docStyles, surface);
  if (Object.keys(defaults).length === 0) {
    return block.inlines;
  }
  return block.inlines.map((inline) => ({
    text: inline.text,
    style: { ...defaults, ...inline.style },
  }));
}

/**
 * A measured run of text within a line.
 */
export interface LayoutRun {
  inline: Inline;
  text: string;
  x: number;
  width: number;
  inlineIndex: number;
  charStart: number;
  charEnd: number;
  /** Cumulative pixel widths: charOffsets[i] = width of text.slice(0, i+1). Length === text.length. */
  charOffsets: number[];
  /**
   * For image inlines, the pixel height of the (possibly scaled) image.
   * Line height must grow to accommodate this. Undefined for text runs.
   */
  imageHeight?: number;
  /**
   * True for runs produced by the IME composing-text injection
   * (`injectComposingInline`). Painted with a composing underline. View-only —
   * this marker lives on the layout run, never on the persisted
   * `Inline` / `InlineStyle`, so it cannot leak into the model, clipboard,
   * clone, or DOCX/PDF export.
   */
  composing?: boolean;
  /** `LayoutOptions.vertical`: painters stand the upright glyphs up. */
  vertical?: VerticalGlyphs;
  /** A tab laid out to a tab stop (`model/tab-stops.ts`); it has no glyph. */
  tab?: true;
  /** What the stop of a `BlockStyle.wordTabs` tab does. */
  tabStop?: Pick<TabStop, 'align' | 'leader'>;
  /**
   * A picture behind or in front of the text (`ImageData.float`): no room in
   * its line, and drawn by `floats.ts` instead of with the runs.
   */
  floating?: true;
  /** Reads right to left: `charOffsets` count from its right edge. */
  rtl?: true;
  /** Drawn in place of `text`: the number of a footnote. */
  label?: string;
}

/**
 * A wrapped line within a block.
 */
export interface LayoutLine {
  runs: LayoutRun[];
  /**
   * How far the whole line, its marker included, sits right of its block, in
   * px. Only text bodies with columns, centred text or right-to-left
   * paragraphs have one; the word processor's lines never do.
   */
  x?: number;
  /** Which of `DocumentLayout.columns` the line is in. */
  column?: number;
  /** Holds right-to-left text: runs are in reading order, not in `x` order. */
  bidi?: true;
  /** Right edge of a right-to-left item's marker, before `x` is added. */
  markerRight?: number;
  /** How far a marker too wide for its indent pushed this first line, in px. */
  markerShift?: number;
  y: number;
  height: number;
  width: number;
  /** Wider than its room until alignment squeezes its spaces (`BlockStyle.shrinkSpaces`). */
  shrunk?: true;
  /** What `distributeLine` added between its characters, in px each. */
  letterSpread?: number;
  /**
   * The tallest run font size on this line, in px (see
   * `getLineMaxFontSizePx`). Painters derive a line-common baseline from
   * this so runs of different font sizes on one line share a baseline
   * rather than each centering on its own size. Unlike `height`, this is
   * NOT expanded by image runs — it stays the text max.
   *
   * Set by `assignLineHeights` for every laid-out text line. Optional
   * because a few non-text lines (table / horizontal-rule / empty
   * placeholders) are constructed inline without it; painters fall back
   * to the run's own size when it is absent.
   */
  maxFontSizePx?: number;
  /**
   * The line top to its shared baseline, in px. Set by `assignLineHeights`
   * only when the host sizes lines from font metrics
   * (`BlockSpacingContext.singleLineMetrics`) or the block has an exact pitch
   * (`BlockStyle.lineHeightPt`); painters then put the baseline
   * here instead of centring the glyphs (`lineBaselineY`).
   */
  baseline?: number;
  /**
   * The line top to the bottom of its text, in px — the box a decoration
   * that underlines the text (spell squiggle, find match, comment rule)
   * hangs from. Set with `baseline`; without it the line box is the text box.
   * It differs from `height` because a line's extra spacing sits below its
   * text.
   */
  textHeight?: number;
  /**
   * Paragraph spacing above and below this line, in px, outside `height`.
   * Set only in table cells, on a block's first and last line; in the body it
   * is part of the block's own position.
   */
  spaceBefore?: number;
  spaceAfter?: number;
  /** Set in a merged cell of a Word or Hangul table: its lines ignore where its rows end. */
  acrossRows?: true;
  nestedTable?: LayoutTable;
}

/**
 * A positioned block in the document layout.
 */
export interface LayoutBlock {
  block: Block;
  x: number;
  y: number;
  width: number;
  height: number;
  lines: LayoutLine[];
  layoutTable?: LayoutTable;

  /**
   * The block's *resolved* vertical spacing — `block.style` layered over its
   * named style, plus the contextual list rule (`effectiveBlockSpacing`).
   * Published here so `paginateLayout` — which has no `DocStyles` in scope and
   * no way to get one without a signature change every one of its ~35 call
   * sites would have to remember —
   * reproduces exactly the `y` accumulation `computeLayout` used. The two
   * duplicate the same walk; letting them read different inputs would let them
   * silently disagree.
   *
   * Optional only because a handful of tests hand-build `LayoutBlock` literals;
   * `computeLayout` always sets it. Consumers must read
   * `lb.spacing?.marginTop ?? lb.block.style.marginTop`.
   */
  spacing?: BlockSpacing;
}

/**
 * Full document layout result.
 */
export interface DocumentLayout {
  blocks: LayoutBlock[];
  totalHeight: number;
  blockParentMap: Map<string, BlockCellInfo>;
  /**
   * Set by `LayoutOptions.reverseLines`. Blocks and lines are still listed in
   * reading order, but their `y` goes down along it, not up.
   */
  reversed?: true;
  /** Set by `LayoutOptions.columns`; `LayoutLine.column` indexes it. */
  columns?: FlowedColumns;
  /**
   * Set by `LayoutOptions.fontBaseline`: a list item without text has neither
   * a marker nor a number, as in PowerPoint.
   */
  skipsEmptyItems?: true;
}

/** Mirror every block, and every line in its block, top to bottom. */
function reverseLayout(layout: DocumentLayout): DocumentLayout {
  const { blocks, totalHeight } = layout;
  return {
    ...layout,
    reversed: true,
    // Copies: the layout cache holds on to the originals.
    blocks: blocks.map((lb) => ({
      ...lb,
      y: totalHeight - lb.y - lb.height,
      lines: lb.lines.map((line) => ({ ...line, y: lb.height - line.y - line.height })),
    })),
  };
}

/**
 * Cache of per-block layout results for incremental recomputation.
 */
export interface LayoutCache {
  blocks: Map<string, LayoutBlock>;
  contentWidth: number | readonly number[];
  /**
   * Fingerprint of the named-style registry the cached lines were resolved
   * against. A named-style redefinition changes the inline defaults baked into
   * cached runs without dirtying any block, so the cache must invalidate when
   * this changes (the editor also calls `invalidateLayout`, but this keeps the
   * function self-consistent for any caller that reuses a cache).
   */
  docStylesKey?: string;
}

/**
 * View-local IME composing text to splice into one block's layout.
 *
 * During IME composition the interim text is *not* written to the
 * document model (so it produces no Yorkie undo unit — see
 * `docs/design/docs/docs-ime-undo-history.md`). Instead it is injected
 * here as a synthetic inline at `offset`, so wrapping / following-text
 * reflow and caret placement stay correct while the model is untouched.
 * It lives only inside the layout pass and is never persisted.
 */
export interface ComposingContext {
  blockId: string;
  /** Character offset within the block where composing text sits. */
  offset: number;
  /** The view-local composing string (empty string = nothing to inject). */
  text: string;
}

/**
 * Splice `text` into `inlines` at character `offset`, inheriting the
 * style at the insertion point (left-biased at an inline boundary, the
 * same rule newly typed text follows). Returns a new array; the inputs
 * are not mutated. Used to render IME composing text view-locally.
 */
export function injectComposingInline(
  inlines: Inline[],
  offset: number,
  text: string,
): { inlines: Inline[]; composingIndex: number } {
  if (text.length === 0) return { inlines, composingIndex: -1 };

  const result: Inline[] = [];
  let pos = 0;
  let composingIndex = -1;

  for (const inline of inlines) {
    const len = inline.text.length;
    if (composingIndex === -1 && offset <= pos + len) {
      const localOffset = offset - pos;
      const before = inline.text.slice(0, localOffset);
      const after = inline.text.slice(localOffset);
      if (before.length > 0) result.push({ ...inline, text: before });
      composingIndex = result.length;
      result.push({ text, style: composingStyleFrom(inline.style) });
      if (after.length > 0) result.push({ ...inline, text: after });
    } else {
      result.push(inline);
    }
    pos += len;
  }

  if (composingIndex === -1) {
    // Offset at/after the end, or an empty block: append, inheriting the
    // trailing inline's style when there is one.
    const style = inlines.length > 0 ? inlines[inlines.length - 1].style : {};
    composingIndex = result.length;
    result.push({ text, style: composingStyleFrom(style) });
  }

  return { inlines: result, composingIndex };
}

/**
 * Inherit only the *visual* (text) style for a composing run. Structural
 * metadata — `image` (Object Replacement placeholder) and `pageNumber` —
 * must be dropped: otherwise composing right after an image inline would
 * make `measureSegments` treat the typed preview as an image rather than
 * text, breaking IME layout at image / page-number boundaries.
 */
function composingStyleFrom(style: InlineStyle): InlineStyle {
  return besideStyle(style);
}

/**
 * A segment of text with uniform style, ready for measurement.
 * Tracks which inline it came from and character offsets.
 */
interface MeasuredSegment {
  text: string;
  /** The inline as this piece of it is painted, see `withHangulWidth`. */
  inline: Inline;
  width: number;
  inlineIndex: number;
  charStart: number;
  charEnd: number;
  font: ResolvedFont;
  /** Width of the whitespace the segment ends with; it may hang past the edge. */
  trailingWidth: number;
  /** See `LayoutRun.label`. */
  label?: string;
  /**
   * Whether a line may break after this segment. False where only the
   * formatting changes, inside a word: segments up to the next `true` move to
   * the next line together.
   */
  breakAfter: boolean;
  /**
   * Intrinsic image dimensions for image inlines. When present, this segment
   * is treated as unbreakable and rendered as an image run. Width is the
   * intrinsic pixel width (pre-scale); rendering may scale down to fit.
   */
  image?: { width: number; height: number };
  /**
   * Soft line break (`\n` in inline text). Word-processor "Shift+Enter":
   * forces a line wrap inside the current block without splitting the
   * paragraph. The segment's `text` is `'\n'`, `width` is `0`, and
   * `layoutBlock` appends a zero-width run for it (so cursor offsets stay
   * valid) and then flushes the line. The PPTX importer translates
   * `<a:br/>` to a `\n` inline; this flag is also a natural fit for a
   * future Shift+Enter editor binding.
   */
  softBreak?: true;
  /** A tab of a block with tab stops; `layoutBlock` gives it its width. */
  tab?: true;
}

/**
 * Per-call layout behaviour that is not derived from the blocks themselves.
 *
 * Separate from `docStyles` because these are host decisions, not document
 * data: the docs editor, the PDF exporter and the CLI paginator must agree on
 * the *metric* ones (they lay out the same document three ways and any
 * disagreement is a page break in the wrong place), while slides/board
 * deliberately do not.
 *
 * `surface` is the deliberate exception — a paint-only decision the three docs
 * hosts must NOT share, since only one of them paints on a dark page. It is
 * therefore absent from `DOCS_LAYOUT_OPTIONS` and set by the editor alone.
 */
export interface LayoutOptions {
  /** See `BlockSpacingContext.noteLabels`. */
  noteLabels?: ReadonlyMap<string, string>;
  /** See `BlockSpacingContext.contextualListSpacing`. Docs-only, opt-in. */
  contextualListSpacing?: boolean;
  /** See `BlockSpacingContext.namedStyleSpacing`. Docs-only, opt-in. */
  namedStyleSpacing?: boolean;
  /**
   * Which surface the named styles' inline color defaults resolve for (see
   * `resolveStyleInline`). Omitted means the light surface, and every export
   * path relies on that: `DOCS_LAYOUT_OPTIONS` carries no `surface` key, so
   * PDF export resolves light even when the editor that triggered it is in
   * dark mode. Affects colors only — never metrics — so pagination and page
   * count are identical on both surfaces.
   */
  surface?: StyleSurface;
  /** See `BlockSpacingContext.singleLineMetrics`. Absent keeps CSS leading. */
  singleLineMetrics?: SingleLineMetricsFn;
  /**
   * Break lines between CJK characters — Hangul syllables included — as
   * PowerPoint does, instead of only at spaces. `BlockStyle.keepWords` takes
   * the Hangul ones out for a paragraph. Slides-only: every slides
   * layout must pass it ({@link SLIDES_LAYOUT_OPTIONS}) or the caret, the
   * autofit scale and the painted text disagree about the lines.
   */
  breakCjkBySyllable?: boolean;
  /**
   * Order right-to-left words inside left-to-right paragraphs as they are
   * read (`view/bidi-line.ts`). Slides-only: without it every word follows the
   * one before it, as Docs has always drawn them.
   */
  bidi?: boolean;
  /**
   * Start the first line of a list item after its marker when the authored
   * indent has no room for it, as PowerPoint does, and grow the built-in
   * indent of a list to its text (`withListIndentSteps`). Slides-only.
   */
  fitMarkers?: boolean;
  /**
   * Place baselines by the font's descent, as PowerPoint does
   * ({@link assignFontBaselines}), instead of centring the glyphs in the line.
   * Lines also break after a hyphen beside a digit, and list items without
   * text are not marked ({@link DocumentLayout.skipsEmptyItems}), as there.
   * Imported slides text bodies only; glyphs standing `vertical` stay centred.
   */
  fontBaseline?: boolean;
  /**
   * `'none'` breaks lines only at soft breaks. Alignment still works against
   * `contentWidth`, so a longer line runs out on the side(s) it is not aligned
   * to. Slides text boxes only (OOXML `<a:bodyPr wrap="none">`).
   */
  wrap?: 'none';
  /**
   * The host paints this layout turned 90° clockwise and wants East-Asian
   * (or all) glyphs standing upright. They then take one em of the line each.
   * Slides text bodies only (OOXML `<a:bodyPr vert="eaVert">` and kin).
   */
  vertical?: VerticalGlyphs;
  /**
   * Stack the lines from the bottom up: turned 90° clockwise they are columns
   * that run left to right. Slides text bodies only (`mongolianVert`,
   * `wordArtVert`). See `DocumentLayout.reversed`.
   */
  reverseLines?: boolean;
  /** Flow the lines into columns. Slides text bodies only (`numCol`). */
  columns?: TextColumns;
  /** Centre the text as one box. Slides text bodies only (`anchorCtr`). */
  centerText?: boolean;
}

/** Line width under `wrap: 'none'`: finite, so indents still subtract from it. */
const NO_WRAP_WIDTH = 1e6;

/**
 * Share of its width a `oneLine` paragraph keeps at least. Hangul takes letter
 * spacing off down to -50 %; a longer one wraps instead of piling up.
 */
const MAX_SQUEEZE = 0.5;

/**
 * The options every *docs* host lays out with. A single frozen constant rather
 * than an object literal at each call site: the editor, the PDF
 * exporter and the CLI paginator paginate the same document independently, so
 * one of them missing a flag would show up as a page break that moves when you
 * export — the hardest kind of discrepancy to notice. Slides/board pass
 * {@link SLIDES_LAYOUT_OPTIONS} instead.
 *
 * **Never add `surface` here.** It is the one option that must differ between
 * the screen and the exporters; the editor spreads this constant and adds its
 * own (`{ ...DOCS_LAYOUT_OPTIONS, surface }`), which is what keeps a PDF
 * exported from a dark-mode editor black-on-white.
 */
export const DOCS_LAYOUT_OPTIONS: LayoutOptions = Object.freeze({
  contextualListSpacing: true,
  namedStyleSpacing: true,
  singleLineMetrics: docsSingleLineMetrics,
});

/**
 * The options every slides / board text body lays out with — painter, text-box
 * editor, autofit, lint and preview alike.
 */
export const SLIDES_LAYOUT_OPTIONS: LayoutOptions = Object.freeze({
  breakCjkBySyllable: true,
  bidi: true,
  fitMarkers: true,
});

const leadingKeys = new WeakMap<SingleLineMetricsFn, number>();
let nextLeadingKey = 0;

/** A stable cache-key token per metrics function; `css` for none. */
function leadingCacheKey(fn: SingleLineMetricsFn | undefined): string {
  if (!fn) return 'css';
  let key = leadingKeys.get(fn);
  if (key === undefined) {
    key = nextLeadingKey++;
    leadingKeys.set(fn, key);
  }
  return `font:${key}`;
}

/**
 * Compute the full document layout.
 *
 * When `dirtyBlockIds` and `cache` are provided, only blocks whose IDs
 * appear in the dirty set are re-laid-out; cached line/run data is reused
 * for the rest. Y offsets are always recalculated for every block.
 *
 * `contentWidth` is one for all blocks, or one for each (`contentWidths`).
 */
export function computeLayout(
  blocks: Block[],
  measurer: TextMeasurer,
  contentWidth: number | readonly number[],
  dirtyBlockIds?: Set<string>,
  cache?: LayoutCache,
  composingContext?: ComposingContext,
  docStyles?: DocStyles,
  opts?: LayoutOptions,
): { layout: DocumentLayout; cache: LayoutCache } {
  if (opts?.fitMarkers) blocks = withListIndentSteps(blocks);
  const columns = opts?.columns && opts.columns.count > 1 && !opts.reverseLines ? opts.columns : undefined;
  const widths = typeof contentWidth === 'number' ? undefined : contentWidth;
  const boxWidth = typeof contentWidth === 'number' ? contentWidth : contentWidth[0] ?? 0;
  if (columns) contentWidth = columnWidth(columns, boxWidth);
  let availableWidth = columns ? columnWidth(columns, boxWidth) : boxWidth;
  const surface = opts?.surface;
  // The surface joins the cache key because a cached `LayoutRun.inline` holds
  // the *merged* style — style defaults already folded into each run — so
  // reusing lines across a theme toggle would repaint the previous surface's
  // grey. (`EditorAPI.setTheme` also drops the cache outright; this is the
  // belt that protects any other caller keeping a cache across a toggle.)
  // Which leading model sized the lines joins it too: cached line heights
  // from one are wrong under another. Keyed on the function's identity, not
  // its presence, because a slides host may swap one metrics function for
  // another on the same cache (a deck converted mid-session).
  const leadingKey = leadingCacheKey(opts?.singleLineMetrics);
  const breakKey = opts?.breakCjkBySyllable ? 'cjk' : 'word';
  const docStylesKey = `${surface ?? 'light'}|${leadingKey}|${breakKey}|${opts?.wrap ?? ''}|${opts?.vertical ?? ''}|${opts?.bidi ? 'bidi' : ''}|${opts?.fitMarkers ? 'fit' : ''}|${opts?.fontBaseline ? 'base' : ''}|${JSON.stringify(docStyles ?? {})}`;
  const canUseCache = cache != null
    && dirtyBlockIds != null
    // With a width for each block a cached one is checked by itself.
    && (widths ? typeof cache.contentWidth !== 'number' : cache.contentWidth === contentWidth)
    && cache.docStylesKey === docStylesKey;

  const descentShare = descentShareFor(measurer);
  const newCacheBlocks = new Map<string, LayoutBlock>();
  const layoutBlocks: LayoutBlock[] = [];
  const blockParentMap = new Map<string, BlockCellInfo>();
  let y = 0;
  const counted = opts?.fontBaseline ? blocks.filter((b) => !isEmptyListItem(b)) : blocks;
  const labels = opts?.fitMarkers ? computeListCounters(counted) : undefined;

  // Indexed rather than `for…of` because the contextual list rule needs each
  // block's neighbours — see `BlockSpacingContext`.
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (widths && !columns) availableWidth = widths[i] ?? boxWidth;
    // Spacing is resolved against the named-style registry once per block and
    // published on the `LayoutBlock` below, so pagination reads the same
    // numbers this loop accumulated. Safe with the incremental cache: a fresh
    // `lb` is built on every pass even for a cache hit (only `lines` is
    // reused), and `docStylesKey` already invalidates on a registry change.
    //
    // Resolving here rather than inside the cache-hit branch also keeps the
    // *neighbour*-dependent half correct: turning the paragraph after a list
    // into a bullet does not dirty the bullet above it, but it does change
    // that bullet's space-after. Margins are recomputed every pass regardless
    // of the cache, so that can never go stale. (The cached half — `lines`,
    // whose heights depend on `lineHeight` — is neighbour-independent.)
    const ctx: BlockSpacingContext = {
      prev: blocks[i - 1],
      next: blocks[i + 1],
      contextualListSpacing: opts?.contextualListSpacing,
      namedStyleSpacing: opts?.namedStyleSpacing,
      singleLineMetrics: opts?.singleLineMetrics,
      breakCjkBySyllable: opts?.breakCjkBySyllable,
      descentShare,
      fontBaseline: opts?.fontBaseline && !opts.vertical,
    };
    const spacing = effectiveBlockSpacing(block, docStyles, ctx);
    y += spacing.marginTop;

    // Apply list indent for list items
    const effectiveBlock = withTextIndents(block);
    // Its number, and so its width, can change without the block.
    const pushed = labels ? markerShift(block, labels.get(block.id), measurer) : 0;
    if (pushed > 0) {
      effectiveBlock.style = { ...effectiveBlock.style, textIndent: effectiveBlock.style.textIndent + pushed };
    }

    let lines: LayoutLine[];

    if (block.type === 'table' && block.tableData) {
      const tableLayout = computeTableLayout(
        block.tableData, block.id, measurer, availableWidth, composingContext, docStyles, surface,
        {
          contextualListSpacing: opts?.contextualListSpacing,
          namedStyleSpacing: opts?.namedStyleSpacing,
          singleLineMetrics: opts?.singleLineMetrics,
          breakCjkBySyllable: opts?.breakCjkBySyllable,
          noteLabels: opts?.noteLabels,
          descentShare,
        },
        0,
        block.style.marginLeft,
      );
      // Merge per-table blockParentMap into document-level map
      for (const [k, v] of tableLayout.blockParentMap) {
        blockParentMap.set(k, v);
      }
      lines = [{ runs: [], y: 0, height: tableLayout.totalHeight, width: availableWidth }];
      const lb: LayoutBlock = {
        block,
        x: 0,
        y,
        width: availableWidth,
        height: tableLayout.totalHeight,
        lines,
        layoutTable: tableLayout,
        spacing,
      };
      layoutBlocks.push(lb);
      newCacheBlocks.set(block.id, lb);
      y += tableLayout.totalHeight + spacing.marginBottom;
      continue;
    }

    if (block.type === 'horizontal-rule' || block.type === 'page-break') {
      const HR_HEIGHT = 20;
      lines = [{ runs: [], y: 0, height: HR_HEIGHT, width: availableWidth }];
    } else if (canUseCache && !dirtyBlockIds!.has(block.id) && cache!.blocks.get(block.id)?.width === availableWidth
      && (cache!.blocks.get(block.id)!.lines[0]?.markerShift ?? 0) === pushed
      // The step is that of the whole list.
      && listIndentStep(cache!.blocks.get(block.id)!.block) === listIndentStep(block)
      && labelsHold(block, cache!.blocks.get(block.id)!.lines, opts?.noteLabels)) {
      lines = cache!.blocks.get(block.id)!.lines;
    } else {
      const wrapWidth = opts?.wrap === 'none' ? NO_WRAP_WIDTH : availableWidth;
      lines = layoutBlock(
        effectiveBlock, measurer, wrapWidth, composingContext, docStyles, surface,
        opts?.breakCjkBySyllable, opts?.vertical, opts?.fontBaseline, undefined, opts?.noteLabels,
      );
      // Hand over the already-resolved spacing so the leading is not resolved
      // a second time (and cannot drift from the one this loop accumulated).
      assignLineHeights(lines, effectiveBlock, docStyles, spacing, ctx);
      if (pushed > 0) lines[0].markerShift = pushed;

      const { rtl } = effectiveBlock.style;
      const levels = rtl || opts?.bidi ? lineLevels(lines, rtl === true) : undefined;
      const ruler = levels && tabRuler(effectiveBlock);
      const alignment = rtl ? MIRRORED_ALIGN[effectiveBlock.style.alignment] : effectiveBlock.style.alignment;
      for (let li = 0; li < lines.length; li++) {
        const width = lineAlignWidth(availableWidth, effectiveBlock.style, li);
        // Hangul spreads only the lines that wrap by themselves.
        const isLast = (effectiveBlock.style.hangulWidths ? endsText(lines, li) : li === lines.length - 1)
          && !fillsLastLine(lines[li], effectiveBlock.style);
        // Stops were laid out in reading order; a point sits where it is drawn.
        if (ruler && lines[li].runs.some((run) => run.tab)) {
          lines[li].width = settleTabs(lines[li].runs, lines[li].runs[0].x, width, ruler,
            (tab) => decimalLead(lines[li].runs, tab, levels![li], rtl === true));
        }
        const hang = effectiveBlock.style.hangulWidths ? lastLetterSpacing(lines[li], alignment === 'justify' ? effectiveBlock.inlines : undefined) : 0;
        if (spreadsLetters(lines[li], effectiveBlock.style, isLast)) {
          distributeLine(lines[li], width + hang);
        } else {
          // Hangul spreads only the lines that wrap by themselves.
          applyAlignment(lines[li], width + hang, alignment, isLast);
        }
      }
      if (rtl) mirrorEdges(block, lines, availableWidth);
      if (levels) lines.forEach((line, li) => orderLine(line, levels[li], rtl === true, availableWidth));
    }

    const blockHeight = lines.reduce((sum, l) => sum + l.height, 0);
    const lb: LayoutBlock = {
      block,
      x: 0,
      y,
      width: availableWidth,
      height: blockHeight,
      lines,
      spacing,
    };

    layoutBlocks.push(lb);
    newCacheBlocks.set(block.id, lb);
    y += blockHeight + spacing.marginBottom;
  }

  if (opts?.fontBaseline && !opts.reverseLines) {
    // PowerPoint leaves the wide spacing under the last line out of the text's height.
    const last = layoutBlocks[layoutBlocks.length - 1]?.lines.at(-1);
    if (last) y -= last.height - lineContentBottom(last);
  }
  let layout: DocumentLayout = {
    blocks: layoutBlocks, totalHeight: y, blockParentMap,
    ...(opts?.fontBaseline && { skipsEmptyItems: true }),
  };
  if (columns) layout = flowColumns(layout, columns, boxWidth);
  else if (opts?.centerText) layout = centerLines(layout, boxWidth);
  return {
    layout: opts?.reverseLines ? reverseLayout(layout) : layout,
    cache: { blocks: newCacheBlocks, contentWidth, docStylesKey },
  };
}

/**
 * Compute cumulative character pixel offsets for a run.
 * charOffsets[i] = width of text.slice(0, i + 1).
 *
 * Measured as growing prefixes (not a sum of per-char widths) so kerning and
 * ligatures stay correct. The whole array is memoised per (measurer, font,
 * text): re-laying-out unchanged content — every structural edit, remote
 * change, undo/redo, and resize triggers a full recompute — then costs no
 * canvas measurements. The offsets depend only on font + text, not on layout
 * width, so the cache survives width changes too.
 *
 * The returned array is shared with the cache; callers store it in
 * `LayoutRun.charOffsets` and must treat it as read-only.
 */
export function computeCharOffsets(
  measurer: TextMeasurer,
  text: string,
  font: ResolvedFont,
): number[] {
  if (text.length === 0) return [];
  const cache = offsetCacheFor(measurer);
  const key = `${fontKey(font)}\t${text}`;
  let offsets = cache.get(key);
  if (offsets === undefined) {
    offsets = new Array<number>(text.length);
    for (let i = 0; i < text.length; i++) {
      offsets[i] = measureDrawnText(measurer, text.slice(0, i + 1), font);
    }
    // A boxed number is one thing: every place inside it is its end.
    for (const [from, to] of boxedSpans(text)) offsets.fill(offsets[to - 1], from, to - 1);
    cache.set(key, offsets);
  }
  return offsets;
}

/**
 * Pixel x of a caret `localOffset` characters into a run, from the run's left
 * edge. Reuses the run's precomputed cumulative `charOffsets`
 * (charOffsets[i] = width of the first i+1 chars) instead of re-measuring
 * `run.text.slice(0, localOffset)` — the same value with no canvas call, so
 * caret and selection painting stays measurement-free every frame.
 *
 * `measurer` is only consulted on the fallback path — a run that somehow
 * lacks a matching offset entry — so callers keep exactly the correctness
 * they had before this optimization. Image runs are resolved by callers
 * (they map the offset to the display width); pass only text runs here.
 */
export function caretOffsetX(
  run: LayoutRun,
  localOffset: number,
  measurer: TextMeasurer,
): number {
  if (run.rtl) return run.width - (localOffset <= 0 ? 0 : run.charOffsets[localOffset - 1] ?? run.width);
  if (localOffset <= 0) return 0;
  const offsets = run.charOffsets;
  if (offsets.length >= localOffset) {
    return offsets[localOffset - 1];
  }
  return measureDrawnText(
    measurer,
    run.text.slice(0, localOffset),
    resolveInlineFont(run.inline.style, run.vertical),
  );
}

/** Whether the footnotes a block refers to still have the numbers its `lines` were laid out with. */
function labelsHold({ inlines }: Block, lines: LayoutLine[], labels: LayoutOptions['noteLabels']): boolean {
  return !inlines.some(({ style }) => style.footnote) || lines.every(({ runs }) =>
    runs.every(({ inline: { style }, label }) => !style.footnote || label === labels?.get(style.footnote)));
}

/** The CJK breaks of a block, for `canBreakBefore`. */
function cjkBreaks({ style }: Block, bySyllable: boolean): CjkBreaks {
  if (bySyllable) return style.keepWords ? 'hanja' : true;
  if (!style.breakCjk) return false;
  if (!style.hangulWidths) return 'word';
  return style.keepWords ? 'hangul-numbers' : 'hangul';
}

/**
 * Share of a line by which a word may pass it before it is broken inside, in a
 * paragraph with `hangulWidths`: punctuation of the substitute face can be a
 * little wider than the author's, and a cell sized to its one word would lose
 * the last character to a second line.
 */
const FACE_SLACK = 0.02;

/**
 * What rounding may add to a line of such a paragraph, in px: some 4 HWP units.
 * Hangul itself wraps a word that is 0.08 px too wide.
 * In 맑은 고딕 it keeps text that is up to 19 units too wide and wraps from 31.
 */
const ROUNDING_SLACK = 0.05;
const MALGUN_SLACK = 0.26;
/** Text that a tab ends at the edge adds up to the line's width, give or take the error of the sum. */
const SUM_SLACK = 0.01;

/**
 * Layout a single block into wrapped lines.
 */
export function layoutBlock(
  block: Block,
  measurer: TextMeasurer,
  maxWidth: number,
  composingContext?: ComposingContext,
  docStyles?: DocStyles,
  surface?: StyleSurface,
  breakCjkBySyllable = false,
  vertical?: VerticalGlyphs,
  hyphenDigits = false,
  /** The fewest characters of a word too long for its line that go on one, fitting or not. */
  minSlice = 2,
  noteLabels?: ReadonlyMap<string, string>,
): LayoutLine[] {
  // Resolve named-style inline defaults into inlines before measurement
  const advance = (text: string, { letterSpacing: _l, wordSpacing: _w, charScale: _c, ...style }: InlineStyle) => {
    const font = resolveInlineFont(style);
    return cachedMeasureText(measurer, text, font) / font.size;
  };
  const resolved = withWordWidths(resolveBlockInlines(block, docStyles, surface), block.style, advance);
  const fit = block.style.hangulWidths
    ? (inline: Inline, text: string) => withHangulWidth(inline, text, advance)
    : undefined;
  // `false`, not absent: as wide as in the PDF, and in nothing else Hangul's way.
  const shape = fit ?? (block.style.hangulWidths === false
    ? (inline: Inline, text: string) => withPdfWidth(inline, text, advance)
    : undefined);
  // Splice in view-local IME composing text for this block, if any, so it
  // reflows like real text without being written to the document model.
  // `composingIndex` is the index of the injected inline within `inlines`;
  // runs derived from it are tagged `composing` below (-1 when none).
  let inlines = resolved;
  let composingIndex = -1;
  if (composingContext && composingContext.blockId === block.id) {
    const injected = injectComposingInline(
      resolved, composingContext.offset, composingContext.text,
    );
    inlines = injected.inlines;
    composingIndex = injected.composingIndex;
  }
  // Measure all segments (word-level)
  const ruler = tabRuler(block);
  const breakLatin = block.style.breakLatin && !block.style.keepWords;
  const segments = measureSegments(
    inlines, measurer, cjkBreaks(block, breakCjkBySyllable), vertical, ruler !== undefined, hyphenDigits, shape, fit !== undefined,
    breakLatin, noteLabels,
  );

  if (segments.length === 0) {
    // Empty block — one empty line
    return [{ runs: [], y: 0, height: 0, width: 0 }];
  }

  const marginLeft = block.style.marginLeft ?? 0;
  const textIndent = block.style.textIndent ?? 0;
  const oneLine = block.style.oneLine === true;
  const textEnd = (oneLine ? NO_WRAP_WIDTH : maxWidth) - (block.style.marginRight ?? 0);

  // Word-wrap into lines
  const lines: LayoutLine[] = [];
  let currentRuns: LayoutRun[] = [];
  let lineWidth = 0;
  let lineStartX = marginLeft + textIndent;
  let effectiveWidth = textEnd - marginLeft - textIndent;

  // Width of the spaces on the line, and whether it takes some of it away.
  let spaceWidth = 0;
  let shrunk = false;
  const canShrink = block.style.shrinkSpaces && block.style.alignment === 'justify';
  /** Whether squeezing the spaces for a word is less of a change than spreading them without it. */
  const fitsShrunk = (visibleWidth: number) => {
    if (!canShrink || currentRuns.some((run) => run.tab)) return false;
    const over = lineWidth + visibleWidth - effectiveWidth;
    const last = currentRuns[currentRuns.length - 1];
    const gap = effectiveWidth - (lineWidth - (last ? trailingSpaceWidth({ runs: [last] }) : 0));
    return over <= gap && over <= spaceWidth * MAX_SPACE_SHRINK;
  };

  // Hangul squeezes the spaces of a line by up to this share for text that
  // nearly fits. It counts from their width before letter spacing.
  const squeeze = (normalizeSpaceSqueeze(block.style.spaceSqueeze) ?? 0) / 100;
  let squeezable = 0;
  /** How much of that the line needs, by the fit that let its last word in. */
  let squeezed = 0;
  /** Whether the line holds text of `visibleWidth` with its spaces squeezed. */
  const fitsSqueezed = (visibleWidth: number) => {
    const over = lineWidth + visibleWidth - effectiveWidth;
    if (over > squeezable) return false;
    // A line that is full by itself, or squeezed already, takes no new word.
    const gap = trailingSpaceWidth({ runs: currentRuns });
    return gap === 0 || lineWidth - gap < effectiveWidth;
  };

  const hangs = breakCjkBySyllable && block.style.hangPunct === true;
  const hangingWidth = ({ text, font }: MeasuredSegment): number => {
    const ink = text.slice(0, trimmedLength(text));
    return HANGING.test(ink)
      ? cachedMeasureText(measurer, ink, font) - cachedMeasureText(measurer, ink.slice(0, -1), font)
      : 0;
  };

  // Hangul leaves the letter spacing after a line's last character out. That
  // takes room when the spacing is negative, except where the paragraph ends.
  // The author's spacing only: what `withHangulWidth` adds is the width of the
  // character itself, which the painted face lacks.
  const tracking = ({ inlineIndex, text }: MeasuredSegment, ends: boolean) => {
    const { style } = inlines[inlineIndex];
    const width = ptToPx(authoredSpacing(style, text[trimmedLength(text) - 1])) * (style.superscript || style.subscript ? 0.6 : 1);
    return ends ? Math.max(0, width) : width;
  };

  const pushLine = () => {
    let width = joinSplitWords(currentRuns, lineStartX, measurer, shape && ((run) => shape(inlines[run.inlineIndex], run.text)), fit !== undefined) ?? lineWidth;
    if (squeezed > 0) width = squeezeRuns(currentRuns, inlines, width, effectiveWidth, lineStartX, squeezed);
    if (ruler) width = settleTabs(currentRuns, lineStartX, effectiveWidth, ruler);
    lines.push({ runs: currentRuns, y: 0, height: 0, width, ...(shrunk && { shrunk: true as const }) });
  };

  const flushLine = () => {
    pushLine();
    currentRuns = [];
    spaceWidth = 0;
    shrunk = false;
    squeezable = 0;
    squeezed = 0;
    lineWidth = 0;
    lineStartX = marginLeft;
    effectiveWidth = textEnd - marginLeft;
  };

  // A floating picture is on the line but leaves it empty.
  const lineHasContent = () => currentRuns.some((run) => !run.floating);
  const lineHasInk = () => currentRuns.some((run) => !run.floating && trimmedLength(run.text) > 0);

  /** How far the end of a word may pass the line. */
  const slack = () => (fit ? effectiveWidth * FACE_SLACK : 0);

  const pushSlice = (seg: MeasuredSegment, from: number, to: number, width: number) => {
    const text = seg.text.slice(from, to);
    currentRuns.push({
      inline: seg.inline,
      text,
      x: lineStartX + lineWidth,
      width,
      inlineIndex: seg.inlineIndex,
      charStart: seg.charStart + from,
      charEnd: seg.charStart + to,
      charOffsets: seg.label === undefined ? computeCharOffsets(measurer, text, seg.font) : new Array<number>(text.length).fill(width),
      ...(vertical && { vertical }),
      ...(seg.label !== undefined && { label: seg.label }),
    });
    lineWidth += width;
  };

  const pushText = (seg: MeasuredSegment, breakAnywhere: boolean) => {
    const length = seg.text.length;
    if (!breakAnywhere || seg.label !== undefined || (length === 1 && !lineHasContent())) {
      pushSlice(seg, 0, length, seg.width);
      return;
    }

    // `seg.font` was resolved with the same sup/sub adjustment as the
    // word-level measurement, so re-using it here keeps character widths
    // consistent with the segment's nominal width.
    const measure = (from: number, to: number) =>
      to > from ? measureDrawnText(measurer, seg.text.slice(from, to), seg.font) : 0;
    // Trailing whitespace hangs: it neither ends a slice nor starts a line.
    const inkEnd = trimmedLength(seg.text);
    const room = (to: number) => effectiveWidth + (to === inkEnd ? slack() : 0);
    let charIdx = 0;
    while (charIdx < length) {
      let endIdx = charIdx + 1;
      let inkWidth = charIdx < inkEnd ? measure(charIdx, endIdx) : 0;
      while (endIdx < inkEnd) {
        const nextWidth = measure(charIdx, endIdx + 1);
        // Never between the two halves of a surrogate pair.
        if (lineWidth + nextWidth > room(endIdx + 1) && endIdx >= charIdx + minSlice
          && !/[\udc00-\udfff]/.test(seg.text[endIdx])) break;
        inkWidth = nextWidth;
        endIdx++;
      }
      // If even a single char exceeds effectiveWidth and line is not empty, flush first
      if (inkWidth > 0 && lineWidth + inkWidth > room(endIdx) && lineHasContent()) {
        flushLine();
        continue; // Re-measure from charIdx on fresh line
      }
      if (endIdx >= inkEnd) endIdx = length;
      pushSlice(seg, charIdx, endIdx, endIdx > inkEnd ? measure(charIdx, endIdx) : inkWidth);
      charIdx = endIdx;
      if (lineWidth >= effectiveWidth && charIdx < length) flushLine();
    }
  };

  /**
   * Hangul's way to break a word (`segments[from..to]`) that is wider than a
   * line: it goes on where the line is, a closing mark takes a character along
   * to the next line, and where Latin text breaks anywhere it is cut before an
   * opening bracket rather than fill the line.
   */
  const pushLongWord = (from: number, to: number) => {
    const parts = segments.slice(from, to + 1);
    const text = parts.map((seg) => seg.text).join('');
    const inkEnd = trimmedLength(text);
    const ends = parts.flatMap((seg) => (seg.label === undefined
      ? computeCharOffsets(measurer, seg.text, seg.font) : new Array<number>(seg.text.length).fill(seg.width)));
    const starts: number[] = [];
    let width = 0;
    let at = 0;
    for (const { text: { length } } of parts) {
      starts.push(at);
      for (let i = at; i < at + length; i++) ends[i] += width;
      at += length;
      width = ends[at - 1] ?? width;
    }
    const widthOf = (a: number, b: number) => (b > 0 ? ends[b - 1] : 0) - (a > 0 ? ends[a - 1] : 0);
    const push = (a: number, b: number) => parts.forEach((seg, p) => {
      const [first, last] = [Math.max(a, starts[p]) - starts[p], Math.min(b, starts[p] + seg.text.length) - starts[p]];
      if (first < last) pushSlice(seg, first, last, widthOf(starts[p] + first, starts[p] + last));
    });
    for (let start = 0; start < text.length;) {
      const fits = (end: number) => lineWidth + widthOf(start, end) <= effectiveWidth + (end === inkEnd ? slack() : 0);
      let end = start;
      while (end < inkEnd && fits(end + 1)) end++;
      if (end >= inkEnd) {
        push(start, text.length);
        return;
      }
      const cut = breakLatin ? lastOpening(text, start + 1, end) : -1;
      if (cut > 0) end = cut;
      else while (end > start && !canSplitWord(text, end)) end--;
      if (end === start) {
        if (lineHasContent()) {
          flushLine();
          continue;
        }
        end = Math.min(start + minSlice, text.length);
        while (end < inkEnd && (fits(end + 1) || /[\udc00-\udfff]/.test(text[end]))) end++;
      }
      push(start, end);
      flushLine();
      start = end;
    }
  };

  /**
   * Of the blanks at the end of the line, two hang past it in Hangul and each
   * further one only if it starts inside the line. The rest go on lines of their
   * own by the same rule, the last of which stays open.
   */
  const wrapBlanks = () => {
    if (lineWidth <= effectiveWidth) return;
    const inkEnd = ({ text }: LayoutRun) => text.replace(/ +$/, '').length;
    /** What a blank of `run` counts for in `squeezable`. */
    const share = (run: LayoutRun, i: number) =>
      squeeze * untrackedSpaces(' ', run.charOffsets[i] - (run.charOffsets[i - 1] ?? 0), inlines[run.inlineIndex].style);
    let first = currentRuns.length;
    /** What the blanks not placed yet count for there. Those a line starts with count for nothing. */
    let later = 0;
    while (first > 0 && currentRuns[first - 1].imageHeight === undefined && !currentRuns[first - 1].floating) {
      const run = currentRuns[--first];
      const blanks = run.text.length - inkEnd(run);
      if (blanks > 0 && squeezable > 0) later += blanks * share(run, run.text.length - 1);
      if (blanks < run.text.length) break;
    }
    const runs = currentRuns.splice(first);
    if (runs.length === 0) return;
    lineWidth = runs[0].x - lineStartX;
    let onLine = 0;
    let wrapped = false;
    for (const run of runs) {
      const { charOffsets, charStart, text } = run;
      let from = 0;
      let left = 0;
      const put = (to: number) => {
        if (to <= from) return;
        const width = (charOffsets[to - 1] ?? 0) - left;
        currentRuns.push(from === 0 && to === text.length ? { ...run, x: lineStartX + lineWidth } : {
          ...run, text: text.slice(from, to), x: lineStartX + lineWidth, width, charStart: charStart + from, charEnd: charStart + to,
          charOffsets: charOffsets.slice(from, to).map((offset) => offset - left),
        });
        lineWidth += width;
        from = to;
        left += width;
      };
      for (let i = inkEnd(run); i < text.length; i++) {
        const start = lineWidth + (charOffsets[i - 1] ?? 0) - left;
        if (onLine >= 2 && effectiveWidth > 0 && start > effectiveWidth + ROUNDING_SLACK + squeezable - later) {
          put(i);
          flushLine();
          onLine = 0;
          later = 0;
          wrapped = true;
        }
        onLine++;
        if (later > 0) later -= share(run, i);
      }
      put(text.length);
    }
    if (wrapped) spaceWidth += lineWidth;
  };

  // Tracks whether the most recent segment was a soft line break. A
  // trailing `\n` should produce an empty visual line after the
  // content so the cursor can sit on it (PowerPoint's Shift+Enter
  // behavior). Without this, a block of just `"abc\n"` would render
  // as one line and lose the empty trailing line.
  let lastWasSoftBreak = false;

  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];
    // Soft line break (`\n`): append a zero-width run for the `\n` so
    // cursor / selection offsets remain valid (a click at end-of-line
    // hits the `\n` run instead of falling off the end), then flush the
    // line. Two consecutive `\n`s therefore produce one fully empty
    // visual line between content lines — exactly PowerPoint's
    // `<a:br/><a:br/>` rendering. `flushLine` already resets
    // `lineStartX`/`effectiveWidth` to drop `textIndent`, which is
    // first-line only.
    if (seg.softBreak) {
      currentRuns.push({
        inline: inlines[seg.inlineIndex],
        text: '\n',
        x: lineStartX + lineWidth,
        width: 0,
        inlineIndex: seg.inlineIndex,
        charStart: seg.charStart,
        charEnd: seg.charEnd,
        charOffsets: [0],
      });
      flushLine();
      lastWasSoftBreak = true;
      continue;
    }
    lastWasSoftBreak = false;
    if (seg.tab) {
      // What the spaces before a tab give up, the tab takes: they do it first.
      if (squeezed > 0) lineWidth = squeezeRuns(currentRuns, inlines, lineWidth, effectiveWidth, lineStartX, squeezed);
      squeezable = 0;
      squeezed = 0;
      if (ruler!.word) {
        // Where text ends at a stop, the right indent does not hold it, and
        // one past the edge puts it against the edge.
        const farEdge = Math.max(textEnd, maxWidth);
        let x = lineStartX + lineWidth;
        let { pos, align } = ruler!.next(x);
        const fits = align === 'left' ? pos <= textEnd + 0.01 : x < farEdge;
        if (!fits && currentRuns.length > 0) {
          flushLine();
          x = lineStartX;
          ({ pos, align } = ruler!.next(x));
        }
        if (align !== 'left' && pos > textEnd) effectiveWidth = farEdge - lineStartX;
      }
      const width = tabWidth(
        ruler!, lineStartX + lineWidth, lineStartX + effectiveWidth, segments, si,
        (piece, end) => measureDrawnText(measurer, piece.text.slice(0, end), piece.font),
      );
      currentRuns.push({
        inline: inlines[seg.inlineIndex],
        text: '\t',
        x: lineStartX + lineWidth,
        width,
        inlineIndex: seg.inlineIndex,
        charStart: seg.charStart,
        charEnd: seg.charEnd,
        charOffsets: [width],
        tab: true,
        ...(ruler!.word && { tabStop: stopOf(ruler!, lineStartX + lineWidth) }),
      });
      lineWidth += width;
      continue;
    }
    if (seg.image && inlines[seg.inlineIndex].style.image?.float) {
      currentRuns.push({
        inline: inlines[seg.inlineIndex],
        text: seg.text,
        x: lineStartX + lineWidth,
        width: 0,
        inlineIndex: seg.inlineIndex,
        charStart: seg.charStart,
        charEnd: seg.charEnd,
        charOffsets: Array(seg.text.length).fill(0),
        floating: true,
      });
      continue;
    }
    // Image segments are unbreakable. Scale down to fit the effective line
    // width if necessary, then emit a single run carrying the image height.
    if (seg.image) {
      let displayWidth = seg.image.width;
      let displayHeight = seg.image.height;
      if (effectiveWidth > 0 && displayWidth > effectiveWidth) {
        const scale = effectiveWidth / displayWidth;
        displayWidth = effectiveWidth;
        displayHeight = seg.image.height * scale;
      }
      // Wrap to next line if the scaled image won't fit next to existing runs.
      if (lineWidth + displayWidth > effectiveWidth + SUM_SLACK && lineHasContent()) {
        flushLine();
      }
      currentRuns.push({
        inline: inlines[seg.inlineIndex],
        text: seg.text,
        x: lineStartX + lineWidth,
        width: displayWidth,
        inlineIndex: seg.inlineIndex,
        charStart: seg.charStart,
        charEnd: seg.charEnd,
        // Single-character placeholder: charOffsets has one entry equal to width.
        charOffsets: seg.text.length > 0 ? [displayWidth] : [],
        imageHeight: displayHeight,
      });
      lineWidth += displayWidth;
      continue;
    }

    // Segments with no break between them — one word whose formatting changes
    // half way — wrap as a unit. The whitespace it ends with never counts: it
    // hangs past the edge instead of pushing the word down.
    let end = si;
    let unitWidth = seg.width;
    while (!segments[end].breakAfter && isTextSegment(segments[end + 1])) {
      end++;
      unitWidth += segments[end].width;
    }
    // Hangul lets its spaces hang also where their formatting changes.
    // A fixed-width one does only where the paragraph ends, or a line break does.
    const lastOfText = end === segments.length - 1 || !!segments[end + 1].softBreak;
    const fixedEnd = fit && lastOfText && isFixedSpace(segments[end].text);
    let hanging = fixedEnd ? segments[end].width : segments[end].trailingWidth;
    let inked = end;
    while (fit && inked > si && trimmedLength(segments[inked].text) === 0) hanging += segments[--inked].trailingWidth;
    const visibleWidth = unitWidth - hanging;
    const heldWidth = visibleWidth - (hangs ? hangingWidth(segments[end]) : 0)
      - (fit ? tracking(segments[inked], end === segments.length - 1) : 0);
    const edge = effectiveWidth + (!fit ? SUM_SLACK : isMalgun(segments[inked].inline.style.fontFamily) ? MALGUN_SLACK : ROUNDING_SLACK);
    // A unit wider than a whole line falls back to breaking anywhere.
    const breakAnywhere = heldWidth > effectiveWidth + slack();
    if (lineWidth + heldWidth > edge && lineHasContent() && !(fit && breakAnywhere && breakLatin)) {
      if (fitsShrunk(heldWidth)) shrunk = true;
      else if (squeezable > 0 && fitsSqueezed(heldWidth)) squeezed = lineWidth + heldWidth - effectiveWidth;
      else flushLine();
    }
    for (let i = si; i <= end; i++) spaceWidth += segments[i].trailingWidth;
    // The spaces a line starts with keep their width.
    if (squeeze > 0 && (visibleWidth > 0 || lineHasInk())) {
      for (const { text, trailingWidth, inlineIndex } of segments.slice(si, end + 1)) {
        squeezable += squeeze * untrackedSpaces(text, trailingWidth, inlines[inlineIndex].style);
      }
    }
    if (fit && breakAnywhere) {
      const before = lines.length;
      pushLongWord(si, end);
      // Of a word that was cut, the spaces of the line it ends on.
      if (squeeze > 0 && lines.length > before) {
        squeezable = squeeze * squeezableSpaces(currentRuns, inlines).reduce((sum, space) => sum + space, 0);
      }
      wrapBlanks();
      si = end;
      continue;
    }
    for (let i = si; i <= end; i++) pushText(segments[i], breakAnywhere);
    if (fit) wrapBlanks();
    si = end;
  }

  // Flush remaining runs, OR an empty trailing line when the block
  // ended on a soft break (`\n`). The trailing empty line carries the
  // cursor / selection position users expect after pressing
  // Shift+Enter at the end of a block.
  if (currentRuns.length > 0) {
    pushLine();
  } else if (lastWasSoftBreak) {
    lines.push({ runs: [], y: 0, height: 0, width: 0 });
  }

  if (oneLine) {
    const room = (i: number) => lineAlignWidth(maxWidth, block.style, i);
    if (lines.some((line, i) => (line.width - trailingSpaceWidth(line)) * MAX_SQUEEZE > Math.max(0, room(i)))) {
      return layoutBlock(
        { ...block, style: { ...block.style, oneLine: undefined } }, measurer, maxWidth, composingContext, docStyles, surface,
        breakCjkBySyllable, vertical, hyphenDigits, minSlice, noteLabels,
      );
    }
    lines.forEach((line, i) => distributeLine(line, room(i), true));
  }

  // Tag every run derived from the injected composing inline (view-local).
  // A composing string that wraps produces several runs, all sharing the
  // same `inlineIndex`, so each piece stays tagged and painted with the
  // composing underline.
  if (composingIndex >= 0) {
    for (const line of lines) {
      for (const run of line.runs) {
        if (run.inlineIndex === composingIndex) run.composing = true;
      }
    }
  }

  return lines;
}

/**
 * Set `line.y` and `line.height` for each line based on the block's
 * lineHeight multiplier, the tallest run font size, and image runs.
 *
 * Body paragraphs and cell paragraphs both use this so wrapped-line
 * heights are computed identically.
 *
 * Pass `spacing` when the caller has already resolved it (`computeLayout`
 * has); otherwise the leading is resolved here, which is what gives a heading
 * inside a table cell the same tighter leading as one in the body
 * (`table-layout.ts` is the caller that omits it).
 */
export function assignLineHeights(
  lines: LayoutLine[],
  block: Block,
  docStyles?: DocStyles,
  spacing?: BlockSpacing,
  spacingCtx?: BlockSpacingContext,
): void {
  // The multiplier is *style-owned*: a block still carrying the sentinel 1.5
  // takes its leading from its named style, so a 26 pt Title and 11 pt body share Google's 1.15 rather
  // than the body's 1.5. Reading `block.style.lineHeight` raw here was the
  // second half of the "no vertical rhythm" defect — every block ever written
  // carries 1.5, so display type and body text were leaded identically.
  //
  // `laidOutLineHeight` floors it at 1.0: a sub-1.0 multiplier collapses the
  // line below the font's own pixel height, so characters from adjacent lines
  // overlap. Paragraphs that mean that say so (`BlockStyle.tightLines`).
  const exactPt = block.style.lineHeightPt;
  if (exactPt !== undefined && Number.isFinite(exactPt) && exactPt > 0) {
    assignExactLineHeights(lines, block, docStyles, ptToPx(exactPt), spacingCtx?.descentShare);
    return;
  }
  const resolved = spacing ?? effectiveBlockSpacing(block, docStyles, spacingCtx);
  const metricsFor = spacingCtx?.singleLineMetrics;
  if (metricsFor) {
    const minPt = normalizeLineHeightPt(block.style.minLineHeightPt);
    assignFontRelativeLineHeights(
      lines, block, docStyles, minPt === undefined ? resolved.lineHeight : 1, metricsFor,
      minPt === undefined ? 0 : ptToPx(minPt),
    );
    return;
  }
  const lineHeightMultiplier = laidOutLineHeight(resolved.lineHeight, block.style.tightLines);
  if (spacingCtx?.fontBaseline) {
    assignFontBaselines(lines, block, docStyles, lineHeightMultiplier, spacingCtx.descentShare);
    return;
  }
  let blockY = 0;
  for (const line of lines) {
    const maxFontSize = getLineMaxFontSizePx(line, block, docStyles);
    let lineHeight = lineHeightMultiplier * maxFontSize;
    for (const run of line.runs) {
      if (run.imageHeight !== undefined && run.imageHeight > lineHeight) {
        lineHeight = run.imageHeight;
      }
    }
    line.y = blockY;
    line.height = lineHeight;
    line.maxFontSizePx = maxFontSize;
    blockY += lineHeight;
  }
}

/**
 * How much of its spaces a line gives up for one more word. LibreOffice found
 * this limit for Word 2013 and later (tdf#119908, tdf#158776).
 */
const MAX_SPACE_SHRINK = 0.2;

/** Where the baseline sits in a line of exact pitch, as a fraction of it. */
const EXACT_BASELINE_RATIO = 0.75;

/**
 * How far PowerPoint lifts that baseline for a font whose descent takes more
 * than a quarter of its height, in em of the 1.2 em single line. Measured in
 * PowerPoint over 50 embedded fonts: ordinary ones do not move, a
 * deep-descent display face (46 % descent) rises a quarter em.
 */
function deepDescentLift(share: number | undefined): number {
  return share === undefined ? 0 : 1.2 * Math.max(0, share - (1 - EXACT_BASELINE_RATIO));
}

/** PowerPoint's single line, in em, whatever the font. */
const POWERPOINT_SINGLE = 1.2;

/** Descent of an ordinary font as a share of its height, where the measurer cannot tell. */
const ORDINARY_DESCENT = 0.2;

/**
 * How much lower, in slide px, every baseline is than the font says: PowerPoint
 * rounds to whole px of its own page. The same in all 28 decks measured, for
 * any size, spacing and anchor.
 */
const ROUNDED_DOWN_THE_PAGE = 0.9;

/**
 * Percentage line spacing as PowerPoint draws it, measured over 28 decks.
 * Lines are as tall as ever; what differs is where the text stands in them:
 *
 * - Up to single spacing the font's share of descent in the 1.2 em line stays
 *   under the baseline. What a tighter line lacks is all taken from above it,
 *   on the first line too.
 * - A wider line has its baseline 3/4 of the way down, as an exact pitch does.
 *   Its `textHeight` ends at the descent.
 */
function assignFontBaselines(
  lines: LayoutLine[],
  block: Block,
  docStyles: DocStyles | undefined,
  multiplier: number,
  descentShare: BlockSpacingContext['descentShare'],
): void {
  let blockY = 0;
  const mark = normalizeFontSize(block.style.markFontSize);
  for (const line of lines) {
    // Only the paragraph mark is on an empty line after a line break.
    const markOnly = line.runs.length === 0 && lines.length > 1 && mark !== undefined;
    const em = markOnly ? ptToPx(mark) : getLineMaxFontSizePx(line, block, docStyles);
    let height = multiplier * em;
    let below = 0;
    let lift = 0;
    let imageHeight = 0;
    const addFont = (style: InlineStyle, size: number) => {
      const share = namedDescentShare(style.fontFamily) ?? descentShare?.(style) ?? ORDINARY_DESCENT;
      below = Math.max(below, size * POWERPOINT_SINGLE * share);
      lift = Math.max(lift, size * deepDescentLift(share));
    };
    for (const run of line.runs) {
      if (run.imageHeight !== undefined) imageHeight = Math.max(imageHeight, run.imageHeight);
      else if (!run.floating) addFont(run.inline.style, ptToPx(run.inline.style.fontSize ?? Theme.defaultFontSize));
    }
    if (below === 0) addFont(block.inlines[0]?.style ?? {}, em);
    const wide = multiplier > POWERPOINT_SINGLE;
    let baseline = height - below;
    if (wide) {
      baseline = Math.max(POWERPOINT_SINGLE * em - below, height * EXACT_BASELINE_RATIO - lift);
    }
    // An image stands on the text's bottom and pushes the baseline down.
    const push = Math.max(0, imageHeight - (wide ? baseline + below : height));
    height += push;
    baseline += push;
    line.y = blockY;
    line.height = height;
    line.maxFontSizePx = em;
    line.baseline = baseline + ROUNDED_DOWN_THE_PAGE;
    if (wide) line.textHeight = Math.min(height, baseline + below);
    blockY += height;
  }
}

/**
 * Exact line spacing (`BlockStyle.lineHeightPt`) as PowerPoint draws it: every
 * line is `pitch` tall and its baseline is 3/4 of the way down, whatever the
 * size (see {@link deepDescentLift} for the fonts that differ) — so a pitch smaller than the text overlaps lines on purpose.
 * Only an inline image taller than the pitch grows its line; it stands on the
 * line's bottom and the baseline moves down with it.
 *
 * Hangul's baseline is 85 % down the text however close the next line is (in
 * every one of 1,914 such lines recorded), so it may lie below the line.
 */
function assignExactLineHeights(
  lines: LayoutLine[],
  block: Block,
  docStyles: DocStyles | undefined,
  pitch: number,
  descentShare: BlockSpacingContext['descentShare'],
): void {
  let blockY = 0;
  for (const line of lines) {
    let height = pitch;
    let lift = 0;
    const fontSize = getLineMaxFontSizePx(line, block, docStyles);
    for (const run of line.runs) {
      if (descentShare && run.imageHeight === undefined && !run.floating) {
        const size = ptToPx(run.inline.style.fontSize ?? Theme.defaultFontSize);
        lift = Math.max(lift, size * deepDescentLift(descentShare(run.inline.style)));
      }
      if (run.imageHeight !== undefined && run.imageHeight > height) height = run.imageHeight;
    }
    // In Hangul a pitch below the size also pulls up what follows a picture.
    if (block.style.hangulWidths && height > fontSize) height += Math.min(0, pitch - fontSize);
    line.y = blockY;
    line.height = height;
    line.maxFontSizePx = fontSize;
    const close = block.style.hangulWidths && pitch < fontSize && lineContentHeight(line) <= fontSize;
    line.baseline = close ? hangulBaseline(line, fontSize) : height - pitch * (1 - EXACT_BASELINE_RATIO) - lift;
    blockY += height;
  }
}

/**
 * The style of a paragraph's tallest text, the first of several. Hangul's line
 * pitch goes by the size of the text and not by its face, so the importer gives
 * the multiplier for this one's single line, and every line is measured by it.
 */
function tallestStyle(block: Block): InlineStyle | undefined {
  const size = (style: InlineStyle) => style.fontSize ?? Theme.defaultFontSize;
  let tallest: InlineStyle | undefined;
  for (const { text, style } of block.inlines) {
    if (text && !style.image && (!tallest || size(style) > size(tallest))) tallest = style;
  }
  return tallest;
}

/**
 * Line spacing as Word and Google Docs read it: a multiple of the font's
 * single line, not of its size. Measured in Google Docs (2026-11-21): a
 * line's single height is the tallest `above` plus the tallest `below` among
 * its runs, the spacing multiplies that, and every extra pixel goes *below*
 * the text — the first baseline does not move between Single and Double.
 *
 * The floor is on the product, not the multiplier: Google Slides ships 0.8 in
 * its own default theme, and what must not happen is a line shorter than the
 * glyphs of its tallest font (characters of adjacent lines would overlap).
 *
 * In a Hangul document the baseline is where Hangul has it, whatever the font:
 * 85 % down the text or the picture on the line.
 *
 * `minHeight` (px) is `BlockStyle.minLineHeightPt`: what a line lacks of it is
 * spacing like any other and goes below the content.
 */
function assignFontRelativeLineHeights(
  lines: LayoutLine[],
  block: Block,
  docStyles: DocStyles | undefined,
  multiplier: number,
  metricsFor: SingleLineMetricsFn,
  minHeight: number,
): void {
  let blockY = 0;
  const mark = normalizeFontSize(block.style.markFontSize);
  const hangul = block.style.hangulWidths ? tallestStyle(block) : undefined;
  for (const [index, line] of lines.entries()) {
    let above = 0;
    let below = 0;
    let maxFontSize = 0;
    for (const run of line.runs) {
      if (run.imageHeight !== undefined || run.floating) continue;
      const size = ptToPx(run.inline.style.fontSize ?? Theme.defaultFontSize);
      const { fontFamily } = hangul ?? run.inline.style;
      const m = metricsFor(fontFamily ?? Theme.defaultFontFamily, block.style.namedFontLines);
      above = Math.max(above, m.above * size);
      below = Math.max(below, m.below * size);
      maxFontSize = Math.max(maxFontSize, size);
    }
    if (maxFontSize === 0) {
      // An empty (or image-only) line takes the block's own font: its first
      // inline, else its named style, else the theme default. Only the
      // paragraph mark is on one after a line break.
      const markOnly = line.runs.length === 0 && lines.length > 1 && mark !== undefined;
      maxFontSize = markOnly ? ptToPx(mark) : getLineMaxFontSizePx(line, block, docStyles);
      const family = block.inlines[0]?.style.fontFamily
        ?? resolveStyleInline(blockStyleId(block), docStyles).fontFamily
        ?? Theme.defaultFontFamily;
      const m = metricsFor(family, block.style.namedFontLines);
      above = m.above * maxFontSize;
      below = m.below * maxFontSize;
    }
    if (block.style.hangulWidths && mark !== undefined && index === lines.length - 1 && ptToPx(mark) > maxFontSize) {
      // In Hangul the mark is a character of the last line.
      maxFontSize = ptToPx(mark);
      const { fontFamily } = hangul ?? block.inlines[0]?.style ?? {};
      const m = metricsFor(fontFamily ?? Theme.defaultFontFamily, block.style.namedFontLines);
      above = m.above * maxFontSize;
      below = m.below * maxFontSize;
    }
    // A host function returning a degenerate line (it cannot here, but the
    // seam is public) falls back to the font's own height rather than
    // dividing by zero below.
    const single = above + below > 0 ? above + below : maxFontSize;
    const spaced = Math.max(single * multiplier, maxFontSize);
    // Spacing under 1.0 shrinks the glyph box itself, so the baseline moves
    // up with it rather than staying `above` down a box now shorter than
    // that (a CJK font's `above` alone exceeds its size).
    const squeeze = Math.min(1, spaced / single);
    const glyphBox = single * squeeze;
    // Content is the glyph box or the tallest inline image, whichever is
    // taller; images sit on its bottom (`lineContentBottom`) and the text's
    // baseline moves down with it. The spacing goes below the content, so an
    // image line at Double keeps the same gap under it a text line does.
    let content = glyphBox;
    let tallest = 0;
    for (const run of line.runs) {
      if (run.imageHeight === undefined) continue;
      tallest = Math.max(tallest, run.imageHeight);
      if (run.imageHeight > content) content = run.imageHeight;
    }
    // Hangul's gap is the pitch less the size of the text, below a picture too.
    const lineHeight = block.style.hangulWidths
      ? Math.max(content, Math.max(tallest, maxFontSize) + (spaced - maxFontSize), minHeight)
      : Math.max(content + (spaced - glyphBox), minHeight);
    line.y = blockY;
    line.height = lineHeight;
    line.maxFontSizePx = maxFontSize;
    line.baseline = hangulPaging(block)
      ? Math.max(tallest, maxFontSize) * HANGUL_BASELINE_RATIO
      : above * squeeze + (content - glyphBox);
    // A picture stands on this: in Hangul on the bottom of the text, not of the font's line.
    line.textHeight = hangulPaging(block) ? Math.max(tallest, maxFontSize) : content;
    blockY += lineHeight;
  }
}

/**
 * Break inlines into word-level segments and measure each.
 */
function measureSegments(
  inlines: Inline[],
  measurer: TextMeasurer,
  breakCjk: CjkBreaks,
  vertical: VerticalGlyphs | undefined,
  tabs: boolean,
  hyphenDigits: boolean,
  fit?: (inline: Inline, text: string) => Inline,
  /** Whether `fit` takes words in `hangulPieces`. */
  inPieces?: boolean,
  breakLatin?: boolean,
  noteLabels?: ReadonlyMap<string, string>,
): MeasuredSegment[] {
  const segments: MeasuredSegment[] = [];
  // Breaks are found in the block's whole text, so a run boundary inside a
  // word is not one. An image stands alone, as `\n` does, and the number of a
  // note stays with the word before it.
  const text = inlines
    .map((i) => (i.style.image ? '\n' : i.style.footnote && i.text === FOOTNOTE_TEXT ? ')' : '').repeat(i.text.length) || i.text)
    .join('');
  let inlineStart = 0;

  // Text in the run of a reference (`referenceParts`) is drawn as text. The
  // caret counts by the run, so the parts keep its index.
  const parts = inlines.flatMap((inline, i) => (inline.style.footnote && noteLabels
    ? referenceParts(inline).map((part) => ({ ...part, i })) : [{ inline, start: 0, i }]));

  for (const { inline, start, i } of parts) {
    // Superscript/subscript runs use 60% of the original font size for
    // measurement; resolveInlineFont derives that flag from the style.
    const font = resolveInlineFont(inline.style, vertical);

    // Image inlines are a single unbreakable segment spanning the entire
    // inline text (the Object Replacement Character placeholder). Width
    // comes from the image metadata rather than text measurement; any
    // scale-to-fit is applied later in layoutBlock.
    if (inline.style.image) {
      const image = inline.style.image;
      segments.push({
        text: inline.text,
        inline,
        width: image.width,
        inlineIndex: i,
        charStart: 0,
        charEnd: inline.text.length,
        font,
        trailingWidth: 0,
        breakAfter: true,
        image: { width: image.width, height: image.height },
      });
      inlineStart += inline.text.length;
      continue;
    }

    const label = inline.style.footnote && noteLabels?.get(inline.style.footnote);
    if (label) {
      const end = inlineStart + inline.text.length;
      segments.push({
        text: inline.text,
        inline,
        width: cachedMeasureText(measurer, label, font),
        inlineIndex: i,
        charStart: start,
        charEnd: start + inline.text.length,
        font,
        trailingWidth: 0,
        breakAfter: canBreakBefore(text, end, breakCjk, hyphenDigits, breakLatin) || (tabs && text[end] === '\t'),
        label,
      });
      inlineStart = end;
      continue;
    }

    // Split where the text may break (spaces stay attached to the preceding
    // word) and around `\n` (each newline becomes its own zero-width word).
    let words = splitWords(text, inlineStart, inlineStart + inline.text.length, breakCjk, hyphenDigits, breakLatin);
    if (tabs) words = words.flatMap((word) => word.split(/(\t)/).filter((part) => part !== ''));
    if (inPieces) words = words.flatMap(hangulPieces);
    let charPos = start;

    for (const word of words) {
      if (word === '\n') {
        // Soft line break — see `MeasuredSegment.softBreak`. Width is 0
        // so the line metrics ignore it; `layoutBlock` recognises the
        // flag and flushes the current line after appending a 0-width
        // run carrying the `\n` for cursor / offset continuity.
        segments.push({
          text: '\n',
          inline,
          width: 0,
          inlineIndex: i,
          charStart: charPos,
          charEnd: charPos + 1,
          font,
          trailingWidth: 0,
          breakAfter: true,
          softBreak: true,
        });
      } else if (tabs && word === '\t') {
        segments.push({
          text: word,
          inline,
          width: 0,
          inlineIndex: i,
          charStart: charPos,
          charEnd: charPos + 1,
          font,
          trailingWidth: 0,
          breakAfter: true,
          tab: true,
        });
      } else {
        const fitted = fit ? fit(inline, word) : inline;
        const own = fitted === inline ? font : resolveInlineFont(fitted.style, vertical);
        const width = cachedMeasureText(measurer, word, own);
        segments.push({
          text: word,
          inline: fitted,
          width,
          inlineIndex: i,
          charStart: charPos,
          charEnd: charPos + word.length,
          font: own,
          trailingWidth: width - cachedMeasureText(measurer, word.slice(0, trimmedLength(word)), own),
          breakAfter: canBreakBefore(text, inlineStart + charPos - start + word.length, breakCjk, hyphenDigits, breakLatin)
            || (tabs && text[inlineStart + charPos - start + word.length] === '\t'),
        });
      }
      charPos += word.length;
    }
    inlineStart += inline.text.length;
  }

  return segments;
}

/** Length of `text` without the spaces and tabs it ends with. */
function trimmedLength(text: string): number {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--;
  return end;
}

/**
 * Split `text[from, to)` into the pieces a line may break between
 * (`canBreakBefore`). Trailing spaces stay with their word, and each `\n` is
 * its own piece so `measureSegments` can tag it as a soft line break.
 */
function splitWords(
  text: string, from: number, to: number, breakCjk: CjkBreaks, hyphenDigits: boolean, breakLatin?: boolean,
): string[] {
  const words: string[] = [];
  let start = from;
  for (let i = from + 1; i <= to; i++) {
    if (i === to || canBreakBefore(text, i, breakCjk, hyphenDigits, breakLatin)) {
      if (i > start) words.push(text.slice(start, i));
      start = i;
    }
  }
  return words;
}

/**
 * The width line `lineIndex` of a block is aligned within: what `layoutBlock`
 * wrapped it against. The first line starts at `marginLeft + textIndent`,
 * later ones at `marginLeft` (a soft break drops the indent too), so a
 * hanging indent widens the first line and a first-line indent narrows it.
 * Aligning every line in `maxWidth - marginLeft` left a justified hanging
 * first line short of the right margin and pushed an indented justified,
 * centred or right-aligned first line past it by the indent.
 */
export function lineAlignWidth(
  maxWidth: number,
  style: { marginLeft?: number; marginRight?: number; textIndent?: number },
  lineIndex: number,
): number {
  const indent = lineIndex === 0 ? (style.textIndent ?? 0) : 0;
  return maxWidth - (style.marginLeft ?? 0) - (style.marginRight ?? 0) - indent;
}

/**
 * Rejoin the pieces of one word that landed on the same line — `top-` and
 * `performing`, or each syllable of a Hangul word — so a word stays one run
 * wherever it did not actually break: one `fillText`, one rounding, one kerning
 * context. Edits `runs` in place and returns the line's new width, or
 * `undefined` when nothing was joined.
 */
function joinSplitWords(
  runs: LayoutRun[],
  startX: number,
  measurer: TextMeasurer,
  refit?: (run: LayoutRun) => Inline,
  inPieces?: boolean,
): number | undefined {
  const isText = (run: LayoutRun) => run.imageHeight === undefined && !run.floating && run.label === undefined && run.text !== '\n' && !run.tab;
  const joined: LayoutRun[] = [];
  const grown = new Set<LayoutRun>();
  for (const run of runs) {
    const prev = joined[joined.length - 1];
    if (
      prev
      && prev.inlineIndex === run.inlineIndex
      && prev.charEnd === run.charStart
      && isText(prev)
      && isText(run)
      && trimmedLength(prev.text) === prev.text.length
      && prev.inline.style.eaFontFamily === run.inline.style.eaFontFamily
      && !(inPieces && (isFixedSpace(prev.text) || isFixedSpace(run.text)
        || isSizeUnitEdge(run.inline.text, run.charStart)))
    ) {
      prev.text += run.text;
      prev.charEnd = run.charEnd;
      grown.add(prev);
    } else {
      joined.push(run);
    }
  }
  if (grown.size === 0) return undefined;
  let x = startX;
  for (const run of joined) {
    if (grown.has(run)) {
      if (refit) run.inline = refit(run);
      const font = resolveInlineFont(run.inline.style, run.vertical);
      run.width = cachedMeasureText(measurer, run.text, font);
      run.charOffsets = computeCharOffsets(measurer, run.text, font);
    }
    run.x = x;
    x += run.width;
  }
  runs.splice(0, runs.length, ...joined);
  return x - startX;
}

/** A segment that can continue a word: not past the end, an image or a break. */
function isTextSegment(seg: { image?: unknown; softBreak?: boolean; tab?: boolean } | undefined): boolean {
  return seg !== undefined && !seg.image && !seg.softBreak && !seg.tab;
}

/** What the stop a tab at `x` goes to does with it. */
function stopOf(ruler: TabRuler, x: number): Pick<TabStop, 'align' | 'leader'> {
  const { align, leader } = ruler.next(x);
  return leader ? { align, leader } : { align };
}

/**
 * Width of the tab `pieces[at]` that starts at `x`: up to its stop, less the
 * part of the text after it that a centred, right or decimal stop puts before
 * itself. A stop past the line's end leaves the tab hanging at `edge`.
 * `measure` gives the width of a piece's first `end` characters, `leadOf` the
 * width a decimal point has before it when that is not all text up to it.
 */
function tabWidth<P extends { text: string; width: number; tab?: boolean }>(
  ruler: TabRuler,
  x: number,
  edge: number,
  pieces: readonly P[],
  at: number,
  measure: (piece: P, end: number) => number,
  leadOf?: (tab: number) => number | undefined,
): number {
  const { pos, align } = ruler.next(x);
  let before = 0;
  const lead = align === 'decimal' ? leadOf?.(at) : undefined;
  if (lead !== undefined) {
    before = lead;
  } else if (align !== 'left') {
    let trailing = 0;
    for (let i = at + 1; i < pieces.length && !pieces[i].tab && pieces[i].text !== '\n'; i++) {
      const { text, width } = pieces[i];
      const point = align === 'decimal' ? text.indexOf('.') : -1;
      if (point >= 0) {
        before += measure(pieces[i], point);
        trailing = 0;
        break;
      }
      const ink = trimmedLength(text);
      before += width;
      trailing = ink === 0 ? trailing + width : ink < text.length ? width - measure(pieces[i], ink) : 0;
    }
    before -= trailing;
    if (align === 'center') before /= 2;
  }
  return Math.max(0, Math.min(pos, edge) - before - x);
}

/**
 * Lay the tabs of a finished line out again, against the text that really
 * stayed on it. Edits `runs` in place and returns the line's width.
 */
function settleTabs(
  runs: LayoutRun[],
  startX: number,
  lineWidth: number,
  ruler: TabRuler,
  leadOf?: (tab: number) => number | undefined,
): number {
  let x = startX;
  runs.forEach((run, i) => {
    run.x = x;
    if (run.tab) {
      run.width = tabWidth(
        ruler, x, startX + lineWidth, runs, i,
        (piece, end) => (end > 0 ? piece.charOffsets[end - 1] ?? piece.width : 0),
        leadOf,
      );
      run.charOffsets = [run.width];
      if (ruler.word) run.tabStop = stopOf(ruler, x);
    }
    x += run.width;
  });
  return x - startX;
}

/** An alignment as the unmirrored line of a right-to-left paragraph sees it. */
export const MIRRORED_ALIGN = {
  left: 'right', right: 'left', center: 'center', justify: 'justify',
} as const satisfies Record<Block['style']['alignment'], Block['style']['alignment']>;

/** How much wider the marker of a list item is than the room its indent leaves. */
function markerShift(block: Block, label: string | undefined, measurer: TextMeasurer): number {
  const room = markerRoom(block);
  if (room === undefined || isEmptyListItem(block)) return 0;
  if (block.listKind === 'unordered' && block.marker?.image?.src) return 0;
  const { family, sizePt, widthPt, bold, italic } = listMarkerFont(block);
  const width = widthPt !== undefined ? ptToPx(widthPt) : cachedMeasureText(measurer, listMarkerText(block, label), {
    family: family ?? Theme.defaultFontFamily, size: ptToPx(sizePt),
    weight: bold ? 'bold' : 'normal', style: italic ? 'italic' : 'normal',
  });
  return Math.max(0, width - room);
}

/** Mirror the marker and the empty lines of a right-to-left block. */
function mirrorEdges(block: Block, lines: LayoutLine[], width: number): void {
  lines.forEach((line, i) => {
    // An empty line has no run to move; its caret starts at the indent.
    if (line.runs.length === 0) line.x = width - 2 * emptyLineCaretX(block);
    if (i === 0 && block.type === 'list-item') {
      line.markerRight = width - listMarkerX(block, line.runs[0]?.x, line.markerShift) - (line.x ?? 0);
    }
  });
}

/**
 * The letter spacing after a line's last character, in px. Hangul aligns the
 * characters without it; a wide 자간 otherwise puts a centred label visibly
 * left of its cell's middle, and a close one of a filled line past its margin.
 * For a filled line pass the block's `inlines`: only the author's spacing counts
 * there, not what stands in for a narrower glyph (`withHangulWidth`).
 */
export function lastLetterSpacing(line: LayoutLine, inlines?: readonly Inline[]): number {
  for (let i = line.runs.length - 1; i >= 0; i--) {
    const { text, inline, inlineIndex, imageHeight, floating } = line.runs[i];
    if (imageHeight !== undefined) return 0;
    if (floating || text.trim() === '') continue;
    const style = inlines?.[inlineIndex]?.style ?? inline.style;
    const spacing = inlines ? authoredSpacing(style, text[trimmedLength(text) - 1]) : style.letterSpacing ?? 0;
    // `distributeLine` adds none after the last character.
    return ptToPx(spacing) * (style.superscript || style.subscript ? 0.6 : 1) - (line.letterSpread ?? 0);
  }
  return 0;
}

/** Whether the text of a paragraph, or a manual break, ends on line `index`: at most blanks follow it. */
export function endsText(lines: LayoutLine[], index: number): boolean {
  for (let i = index; i < lines.length; i++) {
    const { runs } = lines[i];
    if (i > index && runs.some(({ text, floating }) => !floating && /[^ \n]/.test(text))) return false;
    if (runs[runs.length - 1]?.text === '\n') return true;
  }
  return true;
}

/**
 * Whether the last `line` of a paragraph is filled between its words all the
 * same (Hangul's 나눔). Blanks at its end take the room themselves.
 */
export function fillsLastLine({ runs }: LayoutLine, style: BlockStyle): boolean {
  if (style.alignment !== 'justify' || style.justifyKind !== 'divide') return false;
  return /\S[^\S\u2007\n]+\S+\n?$/.test(runs.map((run) => run.text).join(''));
}

/**
 * Whether a justified `line` is spread between its letters: by the paragraph's
 * `justifyKind`, or because Hangul wrapped it with one word on it, so there is
 * no space to widen.
 */
export function spreadsLetters({ runs }: LayoutLine, style: BlockStyle, isLast: boolean): boolean {
  if (style.alignment !== 'justify') return false;
  if (style.justifyKind === 'distribute' || (style.justifyKind === 'thai' && !isLast)) return true;
  if (!style.hangulWidths || isLast) return false;
  return !/[^\S\u2007]/.test(runs.map((run) => run.text).join('').trim());
}

/**
 * Spread a line's characters over `maxWidth` (`BlockStyle.justifyKind`). The
 * added space is letter spacing, so every painter and measurer agrees on it.
 * Joined scripts and tabbed lines stretch between words instead. With `narrow`
 * a line longer than that is narrowed to it, and no other changes.
 */
export function distributeLine(line: LayoutLine, maxWidth: number, narrow = false): void {
  const { runs } = line;
  const text = runs.map((run) => run.text).join('');
  if (hasRtlText(text) || runs.some((run) => run.tab || run.floating || run.imageHeight !== undefined)) {
    if (narrow) return;
    applyAlignment(line, maxWidth, 'justify', false);
    return;
  }
  // By the run, as they are drawn: a number and the box around it in another run are two.
  const count = runs.reduce((sum, run) => sum + spacedLength(run.text), 0) - (text.length - text.trimEnd().length);
  const extra = maxWidth - (line.width - trailingSpaceWidth(line));
  if (count < 2 || (narrow ? extra >= 0 : extra <= 0)) return;
  const add = extra / (count - 1);
  let seen = 0;
  for (const run of runs) {
    const { style } = run.inline;
    const scale = style.superscript || style.subscript ? 0.6 : 1;
    // The space after the last character would only push the caret out.
    const from = Math.min(seen, count - 1);
    run.x += from * add;
    // The measurer caches the array and hands it out again.
    run.charOffsets = [...run.charOffsets];
    let shift = 0;
    let at = 0;
    for (const unit of spacedUnits(run.text)) {
      seen += spacedLength(unit);
      shift = (Math.min(seen, count - 1) - from) * add;
      for (const end = at + unit.length; at < end; at++) run.charOffsets[at] += shift;
    }
    if (run.text !== '\n') run.width += shift;
    run.inline = {
      ...run.inline,
      style: { ...style, letterSpacing: (style.letterSpacing ?? 0) + add / scale / ptToPx(1) },
    };
  }
  line.width = maxWidth;
  line.letterSpread = add;
}

/** The characters of `text`, with a boxed number as one. */
function spacedUnits(text: string): string[] {
  const units: string[] = [];
  let at = 0;
  for (const [from, to] of boxedSpans(text)) {
    // Not spread into the call: a text may be longer than one takes arguments.
    for (const char of text.slice(at, from)) units.push(char);
    units.push(text.slice(from, to));
    at = to;
  }
  for (const char of text.slice(at)) units.push(char);
  return units;
}

/** How often `text` takes the letter spacing: marks share their letter's. */
function spacedLength(text: string): number {
  return spacedUnits(text).filter((unit) => !/^\p{M}/u.test(unit)).length;
}

/** Width of the whitespace a line ends with, which alignment ignores. */
function trailingSpaceWidth(line: Pick<LayoutLine, 'runs'>): number {
  let width = 0;
  for (let i = line.runs.length - 1; i >= 0; i--) {
    const run = line.runs[i];
    if (run.imageHeight !== undefined) break;
    if (run.text === '\n' || run.floating) continue;
    const ink = trimmedLength(run.text);
    width += run.width - (ink > 0 ? run.charOffsets[ink - 1] ?? run.width : 0);
    if (ink > 0) break;
  }
  return width;
}

/** Take `over` out of the spaces between a line's words, from each by its width. */
function squeezeSpaces(line: LayoutLine, over: number): void {
  const spaces = line.runs.map((run) => trailingSpaceWidth({ runs: [run] }));
  const lastInk = line.runs.reduce((last, run, i) => (trimmedLength(run.text) > 0 ? i : last), -1);
  const total = spaces.reduce((sum, width, i) => (i < lastInk ? sum + width : sum), 0);
  if (over <= 0 || total <= 0) return;
  let shift = 0;
  line.runs.forEach((run, i) => {
    run.x -= shift;
    if (i < lastInk) shift += (over * spaces[i]) / total;
  });
  line.width -= over;
}

/**
 * The part of `width` that the spaces at the end of `text` take, without the
 * letter spacing of `style`, which Hangul squeezes them by. None beside a tab.
 */
function untrackedSpaces(text: string, width: number, style: InlineStyle): number {
  if (text.endsWith('\t') || text[trimmedLength(text)] !== ' ') return 0;
  const em = (style.fontSize ?? Theme.defaultFontSize) * (style.charScale ?? 1);
  return width / Math.max(0.5, 1 + (style.letterSpacing ?? 0) / em);
}

/** Whether spaces before `run` are inside the line: not before a line break or a floating picture. */
const hasInk = (run: LayoutRun) => !run.tab && !run.floating && run.text !== '\n' && trimmedLength(run.text) > 0;

/**
 * What the spaces behind each of `runs` count for in `BlockStyle.spaceSqueeze`,
 * up to run `end`: none before the first text of the line or before a tab.
 */
function squeezableSpaces(runs: readonly LayoutRun[], inlines: readonly Inline[], end = runs.length): number[] {
  const firstInk = runs.findIndex(hasInk);
  const first = Math.max(firstInk < 0 ? end : firstInk, runs.reduce((last, run, i) => (run.tab ? i + 1 : last), 0));
  return runs.map((run, i) => (i >= first && i < end
    ? untrackedSpaces(run.text, trailingSpaceWidth({ runs: [run] }), inlines[run.inlineIndex].style)
    : 0));
}

/**
 * Narrow the spaces of a line of `width` until its text ends at `room`
 * (`BlockStyle.spaceSqueeze`), by `most` in all, each by its own width. The change is word
 * spacing, so every painter, the caret and the PDF agree on it. Edits `runs`
 * in place and returns the line's width.
 */
function squeezeRuns(
  runs: LayoutRun[], inlines: readonly Inline[], width: number, room: number, startX: number, most: number,
): number {
  const lastInk = runs.reduce((last, run, i) => (hasInk(run) ? i : last), -1);
  const spaces = squeezableSpaces(runs, inlines, lastInk);
  const total = spaces.reduce((sum, space) => sum + space, 0);
  const over = Math.min(most, width - trailingSpaceWidth({ runs }) - room);
  if (over <= 0 || total <= 0) return width;
  let x = startX;
  runs.forEach((run, i) => {
    run.x = x;
    if (spaces[i] > 0) {
      const { style } = run.inline;
      const ink = trimmedLength(run.text);
      const each = (over * spaces[i]) / total / (run.text.length - ink);
      const scale = style.superscript || style.subscript ? 0.6 : 1;
      // The measurer caches the array and hands it out again.
      run.charOffsets = run.charOffsets.map((at, c) => at - Math.max(0, c + 1 - ink) * each);
      run.width -= each * (run.text.length - ink);
      run.inline = { ...run.inline, style: { ...style, wordSpacing: (style.wordSpacing ?? 0) - each / scale / ptToPx(1) } };
    }
    x += run.width;
  });
  return x - startX;
}

/**
 * Apply horizontal alignment to a line's runs. Whitespace at the end of the
 * line hangs outside the aligned text.
 */
export function applyAlignment(
  line: LayoutLine,
  maxWidth: number,
  alignment: string,
  isLastLine: boolean,
): void {
  if (alignment === 'left' || line.runs.length === 0) return;

  const textWidth = line.width - trailingSpaceWidth(line);
  if (alignment === 'justify') {
    if (line.shrunk) {
      squeezeSpaces(line, textWidth - maxWidth);
      return;
    }
    // Don't justify the last line of a block
    if (isLastLine || line.runs.length <= 1) return;
    const extraSpace = maxWidth - textWidth;
    if (extraSpace <= 0) return;
    // Stretch only at word boundaries (whitespace on either side). Runs
    // also split where the style changes mid-word — e.g. "달러" + "로" —
    // and padding those boundaries tears words apart. Fall back to every
    // run boundary when the line has no word gap at all. A figure space (U+2007)
    // has a fixed width.
    const runs = line.runs;
    // A space that is a run of its own widens once, at its end.
    const isWordGap = (i: number) => /[^\S\u2007]$/.test(runs[i - 1].text)
      ? !/^[^\S\u2007]+$/.test(runs[i].text)
      : /^[^\S\u2007]+\S/.test(runs[i].text);
    // Text up to a tab stop stays where the stop put it.
    const first = runs.reduce((from, run, i) => (run.tab ? i + 2 : from), 1);
    // The spaces that hang past the end take no share of the room.
    const isInk = (run: LayoutRun) => run.imageHeight !== undefined || trimmedLength(run.text) > 0;
    const end = runs.reduce((last, run, i) => (isInk(run) ? i + 1 : last), 0);
    if (first >= end) return;
    let gaps = 0;
    for (let i = first; i < end; i++) if (isWordGap(i)) gaps++;
    const everyGap = gaps === 0;
    if (everyGap) gaps = end - first;
    const perGap = extraSpace / gaps;
    let shift = 0;
    for (let i = first; i < runs.length; i++) {
      if (i < end && (everyGap || isWordGap(i))) shift += perGap;
      runs[i].x += shift;
    }
    line.width = maxWidth;
    return;
  }

  const offset =
    alignment === 'center'
      ? (maxWidth - textWidth) / 2
      : maxWidth - textWidth; // right

  for (const run of line.runs) {
    run.x += offset;
  }
}

/**
 * Get the maximum font size across all runs in a line.
 * Falls back to the block's first inline or the theme default.
 */
function getLineMaxFontSizePx(line: LayoutLine, block: Block, docStyles?: DocStyles): number {
  let max = 0;
  for (const run of line.runs) {
    if (run.floating) continue;
    const size = ptToPx(run.inline.style.fontSize ?? Theme.defaultFontSize);
    if (size > max) max = size;
  }
  if (max > 0) return max;

  // For empty lines, resolve font size from the block's named-style default,
  // overridden by an explicit size on the (empty) first inline.
  //
  // Deliberately surface-blind (no `surface` argument): this is a *metric*,
  // and metrics must be identical on both surfaces or the screen and the PDF
  // would paginate differently. `NamedStyleDef.inlineDark` is typed to color
  // keys only precisely so this call can stay unaware of the surface.
  let fallbackSize = resolveStyleInline(blockStyleId(block), docStyles).fontSize;
  if (block.inlines.length > 0 && block.inlines[0].style.fontSize) {
    fallbackSize = block.inlines[0].style.fontSize;
  }
  return ptToPx(fallbackSize ?? Theme.defaultFontSize);
}

/**
 * Compute display numbers for ordered list items.
 * Returns a map of blockId → display number string.
 * Consecutive ordered list-items at the same level share a counter.
 */
export function computeListCounters(blocks: Block[]): Map<string, string> {
  const counters = new Map<string, string>();
  const levelCounters: number[] = [];
  // Lists with a scheme of their own (`BlockMarker.numbering`), per level.
  // They count as PowerPoint does: only a paragraph at the same or a
  // shallower level ends one, so a sub-bullet does not restart it.
  const schemes: Array<{ scheme: string; startAt: number; n: number } | undefined> = [];

  for (const block of blocks) {
    const depth = normalizeListLevel(block.listLevel);
    schemes.length = Math.min(schemes.length, depth + 1);
    const scheme = block.marker?.numbering;
    if (block.type === 'list-item' && block.listKind === 'ordered' && isListNumbering(scheme)) {
      const startAt = normalizeListStart(block.marker?.startAt);
      const running = schemes[depth];
      const n = running?.scheme === scheme && running.startAt === startAt ? running.n + 1 : startAt;
      schemes[depth] = { scheme, startAt, n };
      counters.set(block.id, formatListNumber(scheme, n));
      levelCounters.length = 0;
      continue;
    }
    schemes[depth] = undefined;
    if (block.type !== 'list-item' || block.listKind !== 'ordered') {
      levelCounters.length = 0; // Reset on non-list block
      continue;
    }
    // Normalized rather than read raw: `levelCounters.length = NaN` is a
    // `RangeError: Invalid array length` that takes the whole layout down,
    // and a large finite level allocates an array that size. The value can
    // arrive poisoned from a peer, and this pass runs on first render —
    // before any gesture could repair it.
    const level = normalizeListLevel(block.listLevel);
    // Trim counters above this level
    levelCounters.length = Math.max(levelCounters.length, level + 1);
    if (levelCounters[level] === undefined) levelCounters[level] = 0;
    levelCounters[level]++;
    // Reset deeper levels
    for (let i = level + 1; i < levelCounters.length; i++) {
      levelCounters[i] = 0;
    }
    counters.set(block.id, formatOrderedMarker(levelCounters[level], level));
  }
  return counters;
}

/**
 * The numbers of the ordered items of a table cell, by block id: `1.` at every
 * level, counted from the start of the cell. A bullet ends only its own level
 * and the deeper ones. Items with a start of their own (`countsInCell`) count
 * as in `computeListCounters`.
 */
export function cellListLabels(blocks: Block[]): Map<string, string> {
  // An item with a scheme and no start of its own is none of theirs.
  const own = blocks.some((block) => countsInCell(block.marker))
    ? computeListCounters(blocks.map((block) => (block.marker && !countsInCell(block.marker) ? { ...block, marker: undefined } : block)))
    : undefined;
  const labels = new Map<string, string>();
  const counts: number[] = [];
  for (const block of blocks) {
    if (block.type !== 'list-item') {
      counts.length = 0;
      continue;
    }
    // A poisoned level is as bad for an array here as in `computeListCounters`.
    const level = normalizeListLevel(block.listLevel);
    counts.length = Math.min(counts.length, block.listKind === 'ordered' ? level + 1 : level);
    if (block.listKind !== 'ordered') continue;
    const label = countsInCell(block.marker) ? own?.get(block.id) : undefined;
    if (label !== undefined) {
      counts.length = 0;
      labels.set(block.id, label);
      continue;
    }
    counts[level] = (counts[level] ?? 0) + 1;
    labels.set(block.id, `${counts[level]}.`);
  }
  return labels;
}

function formatOrderedMarker(num: number, level: number): string {
  const format = level % 3;
  if (format === 0) return `${num}.`;
  if (format === 1) return `${String.fromCharCode(96 + ((num - 1) % 26) + 1)}.`;
  // lower-roman for level 2, 5, 8...
  return `${toRoman(num)}.`;
}
