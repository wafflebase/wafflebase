import {
  LIST_INDENT_PX,
  type Block,
  type BlockCellInfo,
  type Inline,
  type InlineStyle,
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
import { normalizeListLevel } from '../model/list-level.js';
import { Theme, ptToPx } from './theme.js';
import type { ResolvedFont, TextMeasurer } from './measurer.js';
import { computeTableLayout, type LayoutTable } from './table-layout.js';
import { docsSingleLineMetrics } from './font-metrics.js';
import type { SingleLineMetricsFn } from '../model/line-metrics.js';

/**
 * Stable string key for a `ResolvedFont`. Used as the prefix of the
 * `measureCache` key — same shape as the old CSS shorthand so cache
 * keys remain readable when debugging.
 */
function fontKey(font: ResolvedFont): string {
  return `${font.style}|${font.weight}|${font.size}|${font.family}|${font.letterSpacing ?? 0}|${font.wordSpacing ?? 0}|${font.charScale ?? 1}`;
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
    width = measurer.measureWidth(text, font);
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
export function resolveInlineFont(style: InlineStyle): ResolvedFont {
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
}

/**
 * A wrapped line within a block.
 */
export interface LayoutLine {
  runs: LayoutRun[];
  y: number;
  height: number;
  width: number;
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
   * (`BlockSpacingContext.singleLineMetrics`); painters then put the baseline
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
}

/**
 * Cache of per-block layout results for incremental recomputation.
 */
export interface LayoutCache {
  blocks: Map<string, LayoutBlock>;
  contentWidth: number;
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
  const { image: _image, pageNumber: _pageNumber, ...textStyle } = style;
  return textStyle;
}

/**
 * A segment of text with uniform style, ready for measurement.
 * Tracks which inline it came from and character offsets.
 */
interface MeasuredSegment {
  text: string;
  style: InlineStyle;
  width: number;
  inlineIndex: number;
  charStart: number;
  charEnd: number;
  font: ResolvedFont;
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
}

/**
 * The options every *docs* host lays out with. A single frozen constant rather
 * than an object literal at each call site: the editor, the PDF
 * exporter and the CLI paginator paginate the same document independently, so
 * one of them missing a flag would show up as a page break that moves when you
 * export — the hardest kind of discrepancy to notice. Slides/board pass
 * nothing and keep today's behaviour exactly.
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
 */
export function computeLayout(
  blocks: Block[],
  measurer: TextMeasurer,
  contentWidth: number,
  dirtyBlockIds?: Set<string>,
  cache?: LayoutCache,
  composingContext?: ComposingContext,
  docStyles?: DocStyles,
  opts?: LayoutOptions,
): { layout: DocumentLayout; cache: LayoutCache } {
  const availableWidth = contentWidth;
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
  const docStylesKey = `${surface ?? 'light'}|${leadingKey}|${JSON.stringify(docStyles ?? {})}`;
  const canUseCache = cache != null
    && dirtyBlockIds != null
    && cache.contentWidth === contentWidth
    && cache.docStylesKey === docStylesKey;

  const newCacheBlocks = new Map<string, LayoutBlock>();
  const layoutBlocks: LayoutBlock[] = [];
  const blockParentMap = new Map<string, BlockCellInfo>();
  let y = 0;

  // Indexed rather than `for…of` because the contextual list rule needs each
  // block's neighbours — see `BlockSpacingContext`.
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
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
    };
    const spacing = effectiveBlockSpacing(block, docStyles, ctx);
    y += spacing.marginTop;

    // Apply list indent for list items
    let effectiveBlock = block;
    if (block.type === 'list-item') {
      // Normalized rather than read raw: a poisoned level multiplied into
      // the indent is a NaN/Infinity `marginLeft` that blanks the block.
      const listIndent = LIST_INDENT_PX * (normalizeListLevel(block.listLevel) + 1);
      effectiveBlock = {
        ...block,
        style: {
          ...block.style,
          marginLeft: (block.style.marginLeft ?? 0) + listIndent,
        },
      };
    }

    let lines: LayoutLine[];

    if (block.type === 'table' && block.tableData) {
      const tableLayout = computeTableLayout(
        block.tableData, block.id, measurer, availableWidth, composingContext, docStyles, surface,
        { namedStyleSpacing: opts?.namedStyleSpacing, singleLineMetrics: opts?.singleLineMetrics },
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
    } else if (canUseCache && !dirtyBlockIds!.has(block.id) && cache!.blocks.has(block.id)) {
      lines = cache!.blocks.get(block.id)!.lines;
    } else {
      lines = layoutBlock(effectiveBlock, measurer, availableWidth, composingContext, docStyles, surface);
      // Hand over the already-resolved spacing so the leading is not resolved
      // a second time (and cannot drift from the one this loop accumulated).
      assignLineHeights(lines, effectiveBlock, docStyles, spacing, ctx);

      for (let li = 0; li < lines.length; li++) {
        applyAlignment(
          lines[li],
          lineAlignWidth(availableWidth, effectiveBlock.style, li),
          effectiveBlock.style.alignment,
          li === lines.length - 1,
        );
      }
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

  return {
    layout: { blocks: layoutBlocks, totalHeight: y, blockParentMap },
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
      offsets[i] = measurer.measureWidth(text.slice(0, i + 1), font);
    }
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
  if (localOffset <= 0) return 0;
  const offsets = run.charOffsets;
  if (offsets.length >= localOffset) {
    return offsets[localOffset - 1];
  }
  return measurer.measureWidth(
    run.text.slice(0, localOffset),
    resolveInlineFont(run.inline.style),
  );
}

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
): LayoutLine[] {
  // Resolve named-style inline defaults into inlines before measurement
  const resolved = resolveBlockInlines(block, docStyles, surface);
  // Splice in view-local IME composing text for this block, if any, so it
  // reflows like real text without being written to the document model.
  // `composingIndex` is the index of the injected inline within `inlines`;
  // runs derived from it are tagged `composing` below (-1 when none).
  let inlines = resolved;
  let composingIndex = -1;
  if (composingContext?.blockId === block.id) {
    const injected = injectComposingInline(
      resolved, composingContext.offset, composingContext.text,
    );
    inlines = injected.inlines;
    composingIndex = injected.composingIndex;
  }
  // Measure all segments (word-level)
  const segments = measureSegments(inlines, measurer);

  if (segments.length === 0) {
    // Empty block — one empty line
    return [{ runs: [], y: 0, height: 0, width: 0 }];
  }

  const marginLeft = block.style.marginLeft ?? 0;
  const textIndent = block.style.textIndent ?? 0;

  // Word-wrap into lines
  const lines: LayoutLine[] = [];
  let currentRuns: LayoutRun[] = [];
  let lineWidth = 0;
  let lineStartX = marginLeft + textIndent;
  let effectiveWidth = maxWidth - marginLeft - textIndent;

  const flushLine = () => {
    lines.push({
      runs: currentRuns,
      y: 0,
      height: 0,
      width: lineWidth,
    });
    currentRuns = [];
    lineWidth = 0;
    lineStartX = marginLeft;
    effectiveWidth = maxWidth - marginLeft;
  };

  // Tracks whether the most recent segment was a soft line break. A
  // trailing `\n` should produce an empty visual line after the
  // content so the cursor can sit on it (PowerPoint's Shift+Enter
  // behavior). Without this, a block of just `"abc\n"` would render
  // as one line and lose the empty trailing line.
  let lastWasSoftBreak = false;

  for (const seg of segments) {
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
      if (lineWidth + displayWidth > effectiveWidth && currentRuns.length > 0) {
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

    // If adding this segment exceeds effective width and line is not empty,
    // wrap to next line
    if (lineWidth + seg.width > effectiveWidth && currentRuns.length > 0) {
      flushLine();
    }

    // Character-level fallback for segments wider than effectiveWidth
    if (seg.width > effectiveWidth && seg.text.length > 1) {
      // `seg.font` was resolved with the same sup/sub adjustment as the
      // word-level measurement, so re-using it here keeps character
      // widths consistent with the segment's nominal width.
      const charFont = seg.font;
      let charIdx = 0;
      while (charIdx < seg.text.length) {
        let endIdx = charIdx + 1;
        let runWidth = measurer.measureWidth(seg.text.slice(charIdx, endIdx), charFont);
        while (endIdx < seg.text.length) {
          const nextWidth = measurer.measureWidth(seg.text.slice(charIdx, endIdx + 1), charFont);
          if (lineWidth + nextWidth > effectiveWidth && endIdx > charIdx + 1) break;
          runWidth = nextWidth;
          endIdx++;
        }
        // If even a single char exceeds effectiveWidth and line is not empty, flush first
        if (lineWidth + runWidth > effectiveWidth && currentRuns.length > 0) {
          flushLine();
          continue; // Re-measure from charIdx on fresh line
        }
        const sliceText = seg.text.slice(charIdx, endIdx);
        currentRuns.push({
          inline: inlines[seg.inlineIndex],
          text: sliceText,
          x: lineStartX + lineWidth,
          width: runWidth,
          inlineIndex: seg.inlineIndex,
          charStart: seg.charStart + charIdx,
          charEnd: seg.charStart + endIdx,
          charOffsets: computeCharOffsets(measurer, sliceText, charFont),
        });
        lineWidth += runWidth;
        charIdx = endIdx;
        if (lineWidth >= effectiveWidth && charIdx < seg.text.length) {
          flushLine();
        }
      }
      continue;
    }

    currentRuns.push({
      inline: inlines[seg.inlineIndex],
      text: seg.text,
      x: lineStartX + lineWidth,
      width: seg.width,
      inlineIndex: seg.inlineIndex,
      charStart: seg.charStart,
      charEnd: seg.charEnd,
      charOffsets: computeCharOffsets(measurer, seg.text, seg.font),
    });
    lineWidth += seg.width;
  }

  // Flush remaining runs, OR an empty trailing line when the block
  // ended on a soft break (`\n`). The trailing empty line carries the
  // cursor / selection position users expect after pressing
  // Shift+Enter at the end of a block.
  if (currentRuns.length > 0) {
    lines.push({
      runs: currentRuns,
      y: 0,
      height: 0,
      width: lineWidth,
    });
  } else if (lastWasSoftBreak) {
    lines.push({ runs: [], y: 0, height: 0, width: 0 });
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
  // Floor at 1.0: a sub-1.0 multiplier collapses the line below the font's
  // own pixel height, so characters from adjacent lines overlap. The DOCX
  // import path can plant such values when <w:spacing w:line="N"
  // w:lineRule="exact|atLeast"/> is read as a 240ths-of-a-line multiplier.
  const resolved = spacing ?? effectiveBlockSpacing(block, docStyles, spacingCtx);
  const metricsFor = spacingCtx?.singleLineMetrics;
  if (metricsFor) {
    assignFontRelativeLineHeights(lines, block, docStyles, resolved.lineHeight, metricsFor);
    return;
  }
  const lineHeightMultiplier = Math.max(1, resolved.lineHeight);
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
 * Line spacing as Word and Google Docs read it: a multiple of the font's
 * single line, not of its size. Measured in Google Docs (2026-11-21): a
 * line's single height is the tallest `above` plus the tallest `below` among
 * its runs, the spacing multiplies that, and every extra pixel goes *below*
 * the text — the first baseline does not move between Single and Double.
 *
 * The floor is on the product, not the multiplier: Google Slides ships 0.8 in
 * its own default theme, and what must not happen is a line shorter than the
 * glyphs of its tallest font (characters of adjacent lines would overlap).
 */
function assignFontRelativeLineHeights(
  lines: LayoutLine[],
  block: Block,
  docStyles: DocStyles | undefined,
  multiplier: number,
  metricsFor: SingleLineMetricsFn,
): void {
  let blockY = 0;
  for (const line of lines) {
    let above = 0;
    let below = 0;
    let maxFontSize = 0;
    for (const run of line.runs) {
      if (run.imageHeight !== undefined) continue;
      const size = ptToPx(run.inline.style.fontSize ?? Theme.defaultFontSize);
      const m = metricsFor(run.inline.style.fontFamily ?? Theme.defaultFontFamily);
      above = Math.max(above, m.above * size);
      below = Math.max(below, m.below * size);
      maxFontSize = Math.max(maxFontSize, size);
    }
    if (maxFontSize === 0) {
      // An empty (or image-only) line takes the block's own font: its first
      // inline, else its named style, else the theme default.
      maxFontSize = getLineMaxFontSizePx(line, block, docStyles);
      const family = block.inlines[0]?.style.fontFamily
        ?? resolveStyleInline(blockStyleId(block), docStyles).fontFamily
        ?? Theme.defaultFontFamily;
      const m = metricsFor(family);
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
    for (const run of line.runs) {
      if (run.imageHeight !== undefined && run.imageHeight > content) content = run.imageHeight;
    }
    const lineHeight = content + (spaced - glyphBox);
    line.y = blockY;
    line.height = lineHeight;
    line.maxFontSizePx = maxFontSize;
    line.baseline = above * squeeze + (content - glyphBox);
    line.textHeight = content;
    blockY += lineHeight;
  }
}

/**
 * Break inlines into word-level segments and measure each.
 */
function measureSegments(
  inlines: Inline[],
  measurer: TextMeasurer,
): MeasuredSegment[] {
  const segments: MeasuredSegment[] = [];

  for (let i = 0; i < inlines.length; i++) {
    const inline = inlines[i];
    // Superscript/subscript runs use 60% of the original font size for
    // measurement; resolveInlineFont derives that flag from the style.
    const font = resolveInlineFont(inline.style);

    // Image inlines are a single unbreakable segment spanning the entire
    // inline text (the Object Replacement Character placeholder). Width
    // comes from the image metadata rather than text measurement; any
    // scale-to-fit is applied later in layoutBlock.
    if (inline.style.image) {
      const image = inline.style.image;
      segments.push({
        text: inline.text,
        style: inline.style,
        width: image.width,
        inlineIndex: i,
        charStart: 0,
        charEnd: inline.text.length,
        font,
        image: { width: image.width, height: image.height },
      });
      continue;
    }

    // Split on word boundaries (keep spaces attached to preceding word)
    // and on `\n` (each newline becomes its own zero-width word).
    const words = splitWords(inline.text);
    let charPos = 0;

    for (const word of words) {
      if (word === '\n') {
        // Soft line break — see `MeasuredSegment.softBreak`. Width is 0
        // so the line metrics ignore it; `layoutBlock` recognises the
        // flag and flushes the current line after appending a 0-width
        // run carrying the `\n` for cursor / offset continuity.
        segments.push({
          text: '\n',
          style: inline.style,
          width: 0,
          inlineIndex: i,
          charStart: charPos,
          charEnd: charPos + 1,
          font,
          softBreak: true,
        });
      } else {
        const width = cachedMeasureText(measurer, word, font);
        segments.push({
          text: word,
          style: inline.style,
          width,
          inlineIndex: i,
          charStart: charPos,
          charEnd: charPos + word.length,
          font,
        });
      }
      charPos += word.length;
    }
  }

  return segments;
}

/**
 * Split text into words, keeping trailing spaces with the word.
 *
 * `\n` is also a split boundary AND is emitted as its own one-character
 * "word" so `measureSegments` can tag it as a soft line break. Anything
 * accumulated before the `\n` flushes first; anything after starts a new
 * word. Multiple consecutive `\n` therefore produce one `\n` word each,
 * which `layoutBlock` translates into one flushed line per break.
 */
function splitWords(text: string): string[] {
  if (text.length === 0) return [];

  const words: string[] = [];
  let current = '';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') {
      // Flush whatever we accumulated before the break, then emit the
      // `\n` as its own word. Doing this first ensures a leading or
      // mid-line `\n` is always a distinct word even when the prior
      // characters didn't trigger the space-split rule below.
      if (current.length > 0) {
        words.push(current);
        current = '';
      }
      words.push('\n');
      continue;
    }
    current += ch;
    // Break after space if the next char is neither space nor newline.
    // (Treating `\n` here would attach the trailing space to the prior
    // word AND a `\n` word — we want the space to stick to the word and
    // the `\n` to remain a standalone segment.)
    if (
      ch === ' '
      && i + 1 < text.length
      && text[i + 1] !== ' '
      && text[i + 1] !== '\n'
    ) {
      words.push(current);
      current = '';
    }
  }

  if (current.length > 0) {
    words.push(current);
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
  style: { marginLeft?: number; textIndent?: number },
  lineIndex: number,
): number {
  const indent = lineIndex === 0 ? (style.textIndent ?? 0) : 0;
  return maxWidth - (style.marginLeft ?? 0) - indent;
}

/**
 * Apply horizontal alignment to a line's runs.
 */
export function applyAlignment(
  line: LayoutLine,
  maxWidth: number,
  alignment: string,
  isLastLine: boolean,
): void {
  if (alignment === 'left' || line.runs.length === 0) return;

  if (alignment === 'justify') {
    // Don't justify the last line of a block
    if (isLastLine || line.runs.length <= 1) return;
    const extraSpace = maxWidth - line.width;
    if (extraSpace <= 0) return;
    // Stretch only at word boundaries (whitespace on either side). Runs
    // also split where the style changes mid-word — e.g. "달러" + "로" —
    // and padding those boundaries tears words apart. Fall back to every
    // run boundary when the line has no word gap at all.
    const runs = line.runs;
    const isWordGap = (i: number) => /\s$/.test(runs[i - 1].text) || /^\s/.test(runs[i].text);
    let gaps = 0;
    for (let i = 1; i < runs.length; i++) if (isWordGap(i)) gaps++;
    const everyGap = gaps === 0;
    if (everyGap) gaps = runs.length - 1;
    const perGap = extraSpace / gaps;
    let shift = 0;
    for (let i = 1; i < runs.length; i++) {
      if (everyGap || isWordGap(i)) shift += perGap;
      runs[i].x += shift;
    }
    line.width = maxWidth;
    return;
  }

  const offset =
    alignment === 'center'
      ? (maxWidth - line.width) / 2
      : maxWidth - line.width; // right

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

  for (const block of blocks) {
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

function formatOrderedMarker(num: number, level: number): string {
  const format = level % 3;
  if (format === 0) return `${num}.`;
  if (format === 1) return `${String.fromCharCode(96 + ((num - 1) % 26) + 1)}.`;
  // lower-roman for level 2, 5, 8...
  return `${toRoman(num)}.`;
}

function toRoman(num: number): string {
  const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  const syms = ['m', 'cm', 'd', 'cd', 'c', 'xc', 'l', 'xl', 'x', 'ix', 'v', 'iv', 'i'];
  let result = '';
  for (let i = 0; i < vals.length; i++) {
    while (num >= vals[i]) {
      result += syms[i];
      num -= vals[i];
    }
  }
  return result;
}

