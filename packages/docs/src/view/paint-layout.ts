import { drawCropped } from '../model/image-crop.js';
import type { Block, InlineStyle } from '../model/types.js';
import { isEmptyListItem, isMarkerCollapsed, listMarkerText, listMarkerX, markerFontSize } from '../model/list-geometry.js';
import type { ColorResolver, StoredColor } from '../model/color.js';
import { defaultColorResolver, resolveStoredColor, storedColorsEqual } from '../model/color.js';
import type { DocumentLayout, LayoutBlock, LayoutLine, LayoutRun } from './layout.js';
import { computeListCounters } from './layout.js';
import type { LayoutPage } from './pagination.js';
import { Theme as DefaultTheme, type DocTheme, buildFont, ptToPx, lineBaselineY, lineContentBottom } from './theme.js';
import { lineTextX } from './bidi-line.js';
import { tabLeaderText } from './tab-leader.js';
import { bulletPictureBox } from './bullet-picture.js';
import { listMarkerFont, type ListMarkerFont } from './list-marker.js';
import { getOrLoadImage } from './image-cache.js';
import { floatsInRegion, type PlacedFloat } from './floats.js';
import { boxedNumber, drawnPieces, uprightAdvance, uprightPlacement, type VerticalGlyphs } from './drawn-text.js';
import { advanceWidth, setKerning } from './measurer.js';
import { kerningOf, type TextEffects } from '../model/run-extras.js';
import {
  exactUnderline, scriptShift, underlineSpans, underlineStrokes, wavePoints, type UnderlineKind,
} from '../model/underline.js';
import { paintGlyphs, paintUnderGlyphs, type RunPaint } from './text-effects.js';

/**
 * Render-time options passed through `paintLayout`. Slides text-boxes
 * and DocCanvas-extracted helpers both call into the same per-run
 * painter but supply different state — DocCanvas pre-paints the
 * inline backgrounds in its two-pass body pipeline (so the local
 * selection layer stays visible inside coloured spans), while slides'
 * single-pass text-box renderer leaves `skipRunBackgrounds` unset and
 * lets `paintLayout` paint backgrounds inline.
 */
export interface PaintLayoutOpts {
  /**
   * Theme palette consulted for default font / colour fallbacks while
   * painting runs and list markers. Defaults to the docs `Theme` proxy
   * so callers that want the active theme can omit the field.
   */
  theme?: DocTheme;

  /**
   * Optional text caret in layout-local coordinates (i.e. relative to
   * the layout origin passed via `originX/originY`). When provided and
   * `visible` the caret is drawn after the run-content pass so it sits
   * on top of the painted text. `color` overrides
   * `theme.cursorColor` for this caret only — callers use it to track
   * the resolved text color at the cursor position (so a red run shows
   * a red caret, a light run on a dark slide stays visible). `blockId` is the
   * paragraph it is in, whose list marker shows even while it is empty.
   */
  cursor?: { x: number; y: number; height: number; visible: boolean; color?: string; blockId?: string };

  /**
   * Optional selection rectangles in layout-local coordinates. Painted
   * before the run-content pass with the theme's `selectionColor`
   * (active) or `selectionColorInactive` if `selectionFocused === false`.
   */
  selectionRects?: Array<{ x: number; y: number; width: number; height: number }>;

  /** Defaults to true; toggled off to render inactive selections. */
  selectionFocused?: boolean;

  /**
   * When DocCanvas calls `paintLayout` it has already painted inline
   * run backgrounds in its own pre-pass (so peer / search / local
   * selection layers can sit on top of them). Setting this true skips
   * the inline-background pass inside `paintLayout`, leaving DocCanvas's
   * own pass as the only painter of them. Either way `paintLayout`'s
   * runs are drawn with `skipBackground: true` — exactly one pass paints
   * the highlight, as a coalesced band per line.
   */
  skipRunBackgrounds?: boolean;

  /**
   * Re-render trigger forwarded to `getOrLoadImage` so an inline image
   * that finishes loading after the first paint can request a repaint.
   * Optional — slides text-boxes that don't host images can omit it.
   */
  requestRender?: () => void;

  /** Paint only the blocks this accepts. The others still count in lists. */
  paintsBlock?: (index: number) => boolean;

  /**
   * Resolves a `StoredColor` (string or theme-bound object) to a hex
   * string at paint time. Slides supplies a theme-aware resolver so
   * `{ kind: 'role', role: 'accent1' }` paints in the deck's accent1
   * hex; docs and sheets pass plain strings and rely on the default
   * resolver, which returns strings verbatim.
   */
  colorResolver?: ColorResolver;

  /** Loads the pictures of bullets. Defaults to the docs image cache. */
  getImage?: ImageProvider;

  /**
   * What a run color that stands for more than a solid paints with inside
   * `box`, in the coordinates being painted in. Absent, or `undefined` for a
   * color ⇒ the solid.
   */
  textPaint?: TextPaintResolver;

  /** Paints the effects that need text as a picture of its own. Absent ⇒ none. */
  silhouette?: SilhouettePainter;
}

/** An image ready to draw, or `null` while it loads; `onLoad` asks to repaint. */
export type ImageProvider = (
  src: string,
  onLoad: () => void,
) => (CanvasImageSource & { width: number; height: number }) | null | undefined;

export type TextPaintResolver = (
  color: StoredColor,
  box: { x: number; y: number; w: number; h: number },
) => CanvasGradient | CanvasPattern | undefined;

/**
 * Paint `body`, text whose ink lies in or near `box`, with an effect made from
 * its silhouette: shaded by an inner shadow or faded at its edges in place of painting it plainly, or
 * only its reflection, mirrored about the bottom of `box`. `body` can paint on
 * any context set up in the same coordinates. Returns `false`, having painted
 * nothing, when it cannot.
 */
export type SilhouettePainter = (
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; w: number; h: number },
  effect: Pick<TextEffects, 'innerShadow' | 'softEdge'> | Pick<TextEffects, 'reflection'>,
  body: (target: CanvasRenderingContext2D) => void,
) => boolean;

/**
 * Walk a `DocumentLayout` and emit the same per-line / per-run paint
 * calls that `DocCanvas.render` makes for body content, but WITHOUT
 * any page chrome (no page background, no shadow, no page numbers,
 * no headers / footers). The layout origin lands at `(originX, originY)`
 * in CTX coords; every block / line / run is painted at
 * `originX + lb.x + run.x` / `originY + lb.y + line.y`.
 *
 * Slides text-boxes call this directly inside their own shape
 * transform; `DocCanvas.render` keeps its per-page chrome and calls
 * helpers from this module per page line so the body pipeline stays
 * single-sourced.
 *
 * Block-level layering, top-down:
 *   1. Inline run backgrounds (skipped when `skipRunBackgrounds`)
 *   2. Selection rectangles (only when `selectionRects` is supplied)
 *   3. Run content (text via `fillText`, images via `drawImage`)
 *   4. List markers on the first line of each list-item block
 *   5. Cursor caret (only when `cursor.visible`)
 *
 * Table / horizontal-rule / page-break blocks are SKIPPED — those are
 * page-aware in DocCanvas (table rows can split across pages, page
 * breaks only mean anything in the paginated body) and slides
 * text-boxes don't host them today. Adding support is a follow-up.
 */
export function paintLayout(
  ctx: CanvasRenderingContext2D,
  layout: DocumentLayout,
  originX: number,
  originY: number,
  opts: PaintLayoutOpts = {},
): void {
  const theme = opts.theme ?? DefaultTheme;
  const { paintsBlock } = opts;
  const blocks = paintsBlock ? layout.blocks.filter((_, i) => paintsBlock(i)) : layout.blocks;
  const skipRunBackgrounds = opts.skipRunBackgrounds === true;
  const focused = opts.selectionFocused !== false;
  const resolveColor = opts.colorResolver ?? defaultColorResolver;

  // 1. Inline run backgrounds — done first so the optional selection
  //    layer below sits on top of any coloured span. DocCanvas drives
  //    its own background pass via `drawInlineRunBackgroundsForPage`
  //    (page-line shaped) and passes `skipRunBackgrounds: true` to
  //    avoid painting them twice.
  if (!skipRunBackgrounds) {
    drawInlineRunBackgroundsForLayout(ctx, blocks, originX, originY, resolveColor);
  }

  // 2. Selection rectangles. Translated by (originX, originY) so the
  //    caller can pass them in layout-local coords.
  if (opts.selectionRects && opts.selectionRects.length > 0) {
    ctx.fillStyle = focused ? theme.selectionColor : theme.selectionColorInactive;
    for (const rect of opts.selectionRects) {
      ctx.fillRect(originX + rect.x, originY + rect.y, rect.width, rect.height);
    }
  }

  // 3. Per-block content — runs, list markers, list counters.
  // The one being typed in is marked all the same.
  const unmarked = (block: Block) =>
    layout.skipsEmptyItems === true && isEmptyListItem(block) && block.id !== opts.cursor?.blockId;
  const listCounters = computeListCounters(layout.blocks.map((b) => b.block).filter((b) => !unmarked(b)));
  const { silhouette, textPaint } = opts;
  const floats = floatsInRegion(blocks, originX, originY);
  const floatOpts = { requestRender: opts.requestRender };
  paintFloats(ctx, floats, true, 0, 0, floatOpts);
  for (const lb of blocks) {
    paintUnderBlock(ctx, lb, originX, originY, { theme, colorResolver: resolveColor, silhouette }, textPaint);
  }
  for (const lb of blocks) {
    // `renderRun` always skips its own fill here: either the caller
    // painted the backgrounds (skipRunBackgrounds) or step 1 above just
    // did, over exactly the same blocks. Letting it repaint per-run
    // rects on top of a coalesced band would re-band a translucent
    // highlight (words painted twice, inter-word gaps once).
    paintBlock(
      ctx, lb, originX, originY, listCounters, theme, opts.requestRender, resolveColor, textPaint, opts.getImage, silhouette,
      !unmarked(lb.block),
    );
  }

  paintFloats(ctx, floats, false, 0, 0, floatOpts);

  // 4. Cursor caret — drawn last so it sits on top of every run.
  if (opts.cursor?.visible) {
    ctx.fillStyle = opts.cursor.color ?? theme.cursorColor;
    ctx.fillRect(
      originX + opts.cursor.x,
      originY + opts.cursor.y,
      theme.cursorWidth,
      opts.cursor.height,
    );
  }
}

/** Draw the floats behind the text, or those in front of it, of a page at (`x`, `y`). */
export function paintFloats(
  ctx: CanvasRenderingContext2D,
  floats: ReadonlyArray<PlacedFloat>,
  behind: boolean,
  x: number,
  y: number,
  opts: { requestRender?: () => void; skip?: LayoutRun } = {},
): void {
  for (const float of floats) {
    if (float.behind !== behind || float.run === opts.skip) continue;
    const image = float.run.inline.style.image!;
    const img = getOrLoadImage(image.src, () => opts.requestRender?.());
    if (img) drawCropped(ctx, img, image, Math.round(x + float.x), Math.round(y + float.y), float.width, float.height);
  }
}

/** The reflections, shadows and glows of a block's text, which lie under all of it. */
function paintUnderBlock(
  ctx: CanvasRenderingContext2D,
  lb: LayoutBlock,
  originX: number,
  originY: number,
  common: Pick<RenderRunOpts, 'theme' | 'colorResolver' | 'silhouette'>,
  textPaint: TextPaintResolver | undefined,
): void {
  for (const line of lb.lines) {
    if (!line.runs.some((run) => run.inline.style.textEffects)) continue;
    const x = originX + lb.x + (line.x ?? 0);
    const y = originY + lb.y + line.y;
    const opts: RenderRunOpts = { ...common, baseline: line.baseline, textHeight: line.textHeight, skipBackground: true };
    const render = (target: CanvasRenderingContext2D, run: LayoutRun, extra: RenderRunOpts) =>
      renderRun(target, run, x, y, line.height, line.maxFontSizePx, { ...opts, ...extra });
    if (common.silhouette) {
      const paints = linePaints(line.runs, x, y, line.height, textPaint);
      paintReflections(ctx, line, x, y, common.silhouette, (target, run) => {
        render(target, run, { paints: paints?.get(run) });
      });
    }
    for (const run of line.runs) {
      const effects = run.inline.style.textEffects;
      if (effects?.shadow || effects?.glow) render(ctx, run, { underGlyphs: true });
    }
  }
}

/**
 * The reflections of a line, those of neighbouring runs in one, mirrored about
 * the lowest ink among them.
 */
function paintReflections(
  ctx: CanvasRenderingContext2D,
  line: LayoutLine,
  x: number,
  y: number,
  silhouette: SilhouettePainter,
  render: (target: CanvasRenderingContext2D, run: LayoutRun) => void,
): void {
  const { runs } = line;
  const mirror = (run: LayoutRun | undefined) => run?.inline.style.textEffects?.reflection;
  for (let i = 0; i < runs.length; i++) {
    const reflection = mirror(runs[i]);
    if (!reflection) continue;
    const first = i;
    while (JSON.stringify(mirror(runs[i + 1])) === JSON.stringify(reflection)) i++;
    const span = runs.slice(first, i + 1);
    const left = Math.min(...span.map((run) => run.x));
    const right = Math.max(...span.map((run) => run.x + run.width));
    const inks = span.map((run) => runInk(ctx, run, line, y)).filter((ink) => ink !== undefined);
    if (inks.length === 0) continue;
    const top = Math.min(...inks.map((ink) => ink.top));
    const bottom = Math.max(...inks.map((ink) => ink.bottom));
    silhouette(ctx, { x: x + left, y: top, w: right - left, h: bottom - top }, { reflection }, (target) => {
      for (const run of span) render(target, run);
    });
  }
}

/** What the glyphs of a run, their outline and its underline are painted with. */
export interface RunPaints {
  fill?: RunPaint;
  outline?: RunPaint;
  underline?: RunPaint;
}

/** Where each of {@link RunPaints} has its color. */
const PAINTED: Record<keyof RunPaints, (style: InlineStyle) => StoredColor | undefined> = {
  fill: (style) => style.color,
  outline: (style) => style.textEffects?.outline?.color,
  underline: (style) => (style.underline ? style.underlineColor : undefined),
};

/**
 * The paints of each run of a line whose colors carry one. Neighbours of the
 * same color share it, so a gradient runs through the words rather than
 * starting over in each.
 */
function linePaints(
  runs: readonly LayoutRun[],
  x: number,
  y: number,
  h: number,
  textPaint: TextPaintResolver | undefined,
): Map<LayoutRun, RunPaints> | undefined {
  if (!textPaint) return undefined;
  const out = new Map<LayoutRun, RunPaints>();
  for (const part of Object.keys(PAINTED) as Array<keyof RunPaints>) {
    const painted = (run: LayoutRun | undefined): StoredColor | undefined => {
      const color = run && PAINTED[part](run.inline.style);
      return typeof color === 'object' && color && 'paint' in color ? color : undefined;
    };
    for (let i = 0; i < runs.length; i++) {
      const color = painted(runs[i]);
      if (!color) continue;
      const first = i;
      while (storedColorsEqual(painted(runs[i + 1]), color)) i++;
      // Runs of a right-to-left line do not ascend.
      const span = runs.slice(first, i + 1);
      const left = Math.min(...span.map((run) => run.x));
      const right = Math.max(...span.map((run) => run.x + run.width));
      const paint = textPaint(color, { x: x + left, y, w: right - left, h });
      // A turned or stretched glyph is drawn in coordinates of its own.
      if (paint) {
        for (const run of span) {
          if (!run.vertical && (run.inline.style.charScale ?? 1) === 1) out.set(run, { ...out.get(run), [part]: paint });
        }
      }
    }
  }
  return out;
}

/**
 * Paint every run on every line of a single LayoutBlock, plus its
 * list marker (when applicable). Skipped block types: `table`,
 * `horizontal-rule`, `page-break` — see `paintLayout` doc.
 */
function paintBlock(
  ctx: CanvasRenderingContext2D,
  lb: LayoutBlock,
  originX: number,
  originY: number,
  listCounters: Map<string, string>,
  theme: DocTheme,
  requestRender: (() => void) | undefined,
  resolveColor: ColorResolver,
  textPaint: TextPaintResolver | undefined,
  getImage: ImageProvider = getOrLoadImage,
  silhouette?: SilhouettePainter,
  marked = true,
): void {
  const block = lb.block;
  if (
    block.type === 'table' ||
    block.type === 'horizontal-rule' ||
    block.type === 'page-break'
  ) {
    return;
  }

  const blockX = originX + lb.x;
  const blockY = originY + lb.y;

  for (let li = 0; li < lb.lines.length; li++) {
    const line = lb.lines[li];
    const lineX = blockX + (line.x ?? 0);
    const lineY = blockY + line.y;
    const paints = linePaints(line.runs, lineX, lineY, line.height, textPaint);
    for (const run of line.runs) {
      renderRun(ctx, run, lineX, lineY, line.height, line.maxFontSizePx, {
        baseline: line.baseline,
        textHeight: line.textHeight,
        theme,
        skipBackground: true,
        requestRender,
        colorResolver: resolveColor,
        paints: paints?.get(run),
        silhouette,
      });
    }

    // List markers paint on the first line of each list-item block,
    // mirroring DocCanvas's body loop.
    if (li === 0 && marked && block.type === 'list-item' && !isMarkerCollapsed(block)) {
      const right = line.markerRight;
      const markerX = right !== undefined
        ? lineX + right
        : lineX + listMarkerX(block, lineTextX(line), line.markerShift);
      const marker = listMarkerText(block, listCounters.get(block.id));
      const src = block.listKind === 'unordered' ? block.marker?.image?.src : undefined;
      renderListMarker(ctx, block, lineY, line.height, line.maxFontSizePx, markerX, marker, theme, resolveColor, line.baseline, {
        fromRight: right !== undefined,
        font: listMarkerFont(block, theme.defaultFontSize),
        ...(typeof src === 'string' && src !== '' && {
          image: getImage(src, () => requestRender?.()) ?? null,
        }),
      });
    }
  }
}

/**
 * Paint the inline `style.backgroundColor` of one line's runs as
 * coalesced bands — the single source of inline-highlight geometry for
 * every call site (docs body pages, slides / board text boxes, table
 * cells).
 *
 * Consecutive runs resolving to the same colour are merged into ONE
 * rect spanning `round(first.x)` → `round(last.x + last.width)`. That
 * closes both ways a highlight used to break apart at word boundaries
 * (issue #1036), because layout splits every inline into one run per
 * word:
 *
 * - **Sub-pixel seam.** Rounding only the left edge and passing the raw
 *   float `run.width` left rect `i` ending at `round(X) + w` while rect
 *   `i+1` started at `round(X + w)` — a gap of up to ~0.5 logical px on
 *   roughly half of all boundaries, amplified by dpr and zoom. Rounding
 *   BOTH edges makes them provably contiguous: run `i+1`'s left
 *   expression is run `i`'s right expression.
 * - **Justify.** `applyAlignment('justify')` shifts `run.x` without
 *   growing `run.width`, so per-run rects left real multi-pixel gaps.
 *   A band bridges them, matching the selection rect over the same text.
 *
 * A run with no background, an unresolvable colour, a different colour,
 * or an image (an opaque picture, never given a fill) ends the current
 * band. Zero-width `'\n'` runs — emitted by `layoutBlock` to keep cursor
 * offsets continuous across a forced wrap — are skipped entirely so they
 * neither extend nor split a band, mirroring `renderRun`'s early return.
 */
export function drawInlineRunBackgroundsForLine(
  ctx: CanvasRenderingContext2D,
  runs: ReadonlyArray<LayoutRun>,
  lineX: number,
  lineY: number,
  lineHeight: number,
  resolveColor: ColorResolver = defaultColorResolver,
): void {
  let color: string | undefined;
  let left = 0;
  let right = 0;

  const flush = () => {
    if (color === undefined) return;
    const x0 = Math.round(left);
    const x1 = Math.round(right);
    if (x1 > x0) {
      ctx.fillStyle = color;
      ctx.fillRect(x0, lineY, x1 - x0, lineHeight);
    }
    color = undefined;
  };

  // Bands grow to the right; only lines with right-to-left text list runs otherwise.
  const ordered = runs.some((run) => run.rtl) ? [...runs].sort((a, b) => a.x - b.x) : runs;
  for (const run of ordered) {
    if (run.text === '\n') continue;
    const style = run.inline.style;
    const bg = style.image || !style.backgroundColor
      ? undefined
      : (resolveColor(style.backgroundColor) || undefined);
    if (!bg) {
      flush();
      continue;
    }
    if (bg !== color) {
      flush();
      color = bg;
      left = lineX + run.x;
    }
    right = lineX + run.x + run.width;
  }
  flush();
}

/**
 * Paint inline `style.backgroundColor` for every body run of a
 * `DocumentLayout`'s blocks. Used by the slides single-pass path. DocCanvas
 * has its own page-shaped twin (`drawInlineRunBackgroundsForPage`)
 * because pagination has already sliced the layout into per-page
 * lines and walking blocks would re-paint cross-page runs.
 */
function drawInlineRunBackgroundsForLayout(
  ctx: CanvasRenderingContext2D,
  blocks: readonly LayoutBlock[],
  originX: number,
  originY: number,
  resolveColor: ColorResolver,
): void {
  for (const lb of blocks) {
    const block = lb.block;
    if (
      block.type === 'table' ||
      block.type === 'horizontal-rule' ||
      block.type === 'page-break'
    ) {
      continue;
    }
    const blockX = originX + lb.x;
    const blockY = originY + lb.y;
    for (const line of lb.lines) {
      drawInlineRunBackgroundsForLine(
        ctx, line.runs, blockX + (line.x ?? 0), blockY + line.y, line.height, resolveColor,
      );
    }
  }
}

/**
 * Page-shaped sibling of `drawInlineRunBackgroundsForLayout`. Walks
 * the lines on a single `LayoutPage` (so cross-page runs aren't
 * double-painted) and fills each run's inline `style.backgroundColor`.
 *
 * Called by `DocCanvas.render` BEFORE the highlight layers (search,
 * peer selection, local selection) so the translucent fills end up
 * on top of any coloured span. Body callers must pair this with
 * `renderRun(..., { skipBackground: true })` afterwards so the bg
 * isn't painted twice.
 *
 * Skips block types that handle their own background pipeline:
 * - `table`: see `renderTableBackgrounds`
 * - `horizontal-rule` / `page-break`: no inline runs
 */
export function drawInlineRunBackgroundsForPage(
  ctx: CanvasRenderingContext2D,
  page: LayoutPage,
  layout: DocumentLayout | undefined,
  pageX: number,
  pageY: number,
  resolveColor: ColorResolver = defaultColorResolver,
): void {
  for (let plIndex = 0; plIndex < page.lines.length; plIndex++) {
    const pl = page.lines[plIndex];
    if (layout) {
      const block = layout.blocks[pl.blockIndex]?.block;
      if (
        block &&
        (block.type === 'table' ||
          block.type === 'horizontal-rule' ||
          block.type === 'page-break')
      ) {
        continue;
      }
    }
    drawInlineRunBackgroundsForLine(
      ctx, pl.line.runs, pageX + pl.x, pageY + pl.y, pl.line.height, resolveColor,
    );
  }
}

/**
 * Per-run renderRun options. `skipBackground` lets the body two-pass
 * pipeline (DocCanvas's page-line loop, paintLayout with
 * `skipRunBackgrounds`) opt out of painting the translucent run
 * background, because the bg pass already drew it before the
 * selection layer. Header/footer paths leave it unset — they don't
 * share the body's two-pass pipeline yet.
 */
export interface RenderRunOpts {
  /** `LayoutLine.baseline`, when the line was sized from font metrics. */
  baseline?: number;
  /** `LayoutLine.textHeight`, likewise: the content bottom images sit on. */
  textHeight?: number;
  theme?: DocTheme;
  skipBackground?: boolean;
  /**
   * Re-render trigger forwarded to `getOrLoadImage` so inline images
   * can request a repaint when they finish loading.
   */
  requestRender?: () => void;
  /**
   * Resolves `inline.style.color` / `backgroundColor` to a hex string.
   * Defaults to `defaultColorResolver` (string passthrough; role colors
   * fall back to the theme's `defaultColor`).
   */
  colorResolver?: ColorResolver;
  /** Color of a run without one (`automaticColor`). Defaults to the theme's. */
  automaticColor?: string;
  /** Take the place of the run's colors. */
  paints?: RunPaints;
  /** Paint only what lies under the glyphs: their shadow and glow. */
  underGlyphs?: boolean;
  /** Paints an inner shadow. */
  silhouette?: SilhouettePainter;
}

/**
 * The box a run's glyphs fill, in the coordinates `lineY` is in and `x` from
 * the line's start; `undefined` for a run without ink. Sets the font of `ctx`.
 */
export function runInk(
  ctx: CanvasRenderingContext2D,
  run: LayoutRun,
  line: Pick<LayoutLine, 'height' | 'maxFontSizePx' | 'baseline'>,
  lineY: number,
): { left: number; right: number; top: number; bottom: number } | undefined {
  const { style } = run.inline;
  if (run.tab || style.image || !run.text.trim()) return undefined;
  const { fontPx, baselineY } = placeRun(ctx, run, lineY, line.height, line.maxFontSizePx, line.baseline);
  const own = run.label ?? run.text;
  const text = style.caps ? own.toUpperCase() : own;
  const m = ctx.measureText(text);
  // Bearings are a side's only difference from the laid-out width.
  const scale = style.charScale ?? 1;
  const {
    actualBoundingBoxLeft: left = 0,
    actualBoundingBoxRight: right = m.width,
    // Where the context does not say, about what a Latin face has.
    actualBoundingBoxAscent: ascent = 0.72 * fontPx,
    actualBoundingBoxDescent: descent = 0.21 * fontPx,
  } = m;
  return {
    left: run.x - left * scale,
    right: run.x + run.width - (m.width - right) * scale,
    top: baselineY - ascent,
    bottom: baselineY + descent,
  };
}

/** Set the font of `ctx` to a run's, and tell its size as drawn and its baseline. */
function placeRun(
  ctx: CanvasRenderingContext2D,
  run: LayoutRun,
  lineY: number,
  lineHeight: number,
  lineMaxFontSizePx: number | undefined,
  baseline: number | undefined,
  theme: DocTheme = DefaultTheme,
): { fontPx: number; baselineY: number } {
  const { style } = run.inline;
  const originalFontSizePx = ptToPx(style.fontSize ?? theme.defaultFontSize);
  // Superscript/subscript: reduce font size to 60% and shift baseline
  const script = style.superscript === true || style.subscript === true;
  const fontSize = script ? (style.fontSize ?? theme.defaultFontSize) * 0.6 : style.fontSize;
  ctx.font = buildFont(fontSize, style.fontFamily, style.bold, style.italic);
  // Base baseline is derived from the line's tallest run so every run on
  // the line shares one baseline (matching Google Docs). Falling back to
  // the run's own size preserves prior behaviour for non-text lines that
  // never passed through `assignLineHeights`. The super/subscript shifts
  // below intentionally stay keyed to the run's OWN size — they move a run
  // relative to itself.
  const lineBaseline = Math.round(
    lineBaselineY(lineY, lineHeight, lineMaxFontSizePx ?? originalFontSizePx, baseline),
  );
  const shift = originalFontSizePx * scriptShift(style);
  return {
    fontPx: ptToPx(fontSize ?? theme.defaultFontSize),
    baselineY: lineBaseline - Math.sign(shift) * Math.round(Math.abs(shift)),
  };
}

/**
 * Render a single text run.
 *
 * Extracted verbatim from `DocCanvas.renderRun` so the slides
 * text-box renderer and DocCanvas's body loop call the same painter.
 * Image inlines are drawn via `drawImage`; text runs honour
 * sub/superscript baseline shift, hyperlink default styling,
 * underline, strikethrough, and per-run background fill (when
 * `skipBackground` is unset).
 */
/**
 * `fillText` with the run's horizontal scale and its letter and word
 * spacing — the same additive px
 * the measurer folded into run.width (`spacingWidth`, super/sub-scaled).
 * Set on the ctx around fillText only, then reset so it never leaks to the
 * next run (underline/strike are strokes and already span run.width).
 * Capitals and glyphs standing upright in a turned body (`drawnPieces`) are
 * drawn piece by piece.
 */
export function fillSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: Block['inlines'][number]['style'],
  vertical?: VerticalGlyphs,
  mode: 'fill' | 'stroke' = 'fill',
): void {
  const scale = style.superscript || style.subscript ? 0.6 : 1;
  const letterPx = style.letterSpacing ? ptToPx(style.letterSpacing * scale) : 0;
  const wordPx = style.wordSpacing ? ptToPx(style.wordSpacing * scale) : 0;
  const charScale = style.charScale ?? 1;
  const kerning = kerningOf(style);
  const pieces = drawnPieces(text, style, vertical);
  if (!pieces) {
    fillTextSpaced(ctx, text, x, y, letterPx, wordPx, charScale, mode, kerning);
    return;
  }
  const fontPt = (style.fontSize ?? DefaultTheme.defaultFontSize) * scale;
  const setFont = (share: number, family = style.fontFamily) => {
    ctx.font = buildFont(fontPt * share, family, style.bold, style.italic);
  };
  const spacing = { letterSpacing: letterPx, wordSpacing: wordPx, charScale };
  let penX = x;
  // The stored order runs from the right in a right-to-left run.
  if (ctx.direction === 'rtl') pieces.reverse();
  pieces.forEach((piece, i) => {
    const ownFont = piece.scale !== 1 || piece.family !== undefined;
    if (ownFont) setFont(piece.scale, piece.family);
    const sizePx = ptToPx(fontPt * piece.scale);
    if (piece.upright) {
      fillUpright(ctx, piece.text, penX, y, sizePx, charScale, mode);
      penX += uprightAdvance(sizePx, spacing);
    } else if (piece.boxed) {
      const box = boxedNumber(piece.boxed, piece.circled);
      const emX = sizePx * charScale;
      ctx.save();
      if (mode === 'fill') ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = sizePx * box.line;
      const [left, top, width, height] = [penX + emX * box.left, y - sizePx * (box.bottom + box.side), emX * box.side, sizePx * box.side];
      if (piece.circled) {
        ctx.beginPath();
        ctx.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else ctx.strokeRect(left, top, width, height);
      ctx.restore();
      ctx.save();
      setFont(box.scale);
      const digits = ctx.measureText(piece.boxed).width;
      fillTextSpaced(ctx, piece.boxed, penX + (emX - digits * charScale) / 2, y - sizePx * box.rise, 0, 0, charScale, mode, kerning);
      ctx.restore();
      penX += uprightAdvance(sizePx, spacing);
    } else {
      // Measured before drawing: the spacings are not on the context here.
      const last = i === pieces.length - 1;
      if (kerning) setKerning(ctx, kerning);
      const advance = last ? 0 : advanceWidth(ctx.measureText(piece.text).width, piece.text, spacing);
      fillTextSpaced(ctx, piece.text, penX, y, letterPx, wordPx, charScale, mode, kerning);
      penX += advance;
    }
    if (ownFont) setFont(1);
  });
}

/** One glyph turned back upright, centred in its cell of a turned line. */
function fillUpright(
  ctx: CanvasRenderingContext2D,
  glyph: string,
  x: number,
  baselineY: number,
  sizePx: number,
  charScale: number,
  mode: 'fill' | 'stroke',
): void {
  const { cx, cy, dx, dy } = uprightPlacement(glyph, x, baselineY, sizePx, charScale);
  const width = ctx.measureText(glyph).width;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 2);
  ctx[`${mode}Text`](glyph, dx - width / 2, dy);
  ctx.restore();
}

/** `fillText` with the spacings (px) and glyph scale of a run. */
function fillTextSpaced(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterPx: number,
  wordPx: number,
  charScale: number,
  mode: 'fill' | 'stroke',
  kerning: ReturnType<typeof kerningOf>,
): void {
  if (kerning) setKerning(ctx, kerning);
  const spaced = ctx as CanvasRenderingContext2D & { letterSpacing: string; wordSpacing: string };
  // The transform scales the spacings too; they are absolute, so undo it.
  if (letterPx) spaced.letterSpacing = `${letterPx / charScale}px`;
  if (wordPx) spaced.wordSpacing = `${wordPx / charScale}px`;
  if (charScale === 1) {
    ctx[`${mode}Text`](text, x, y);
  } else {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(charScale, 1);
    ctx[`${mode}Text`](text, 0, 0);
    ctx.restore();
  }
  if (kerning) setKerning(ctx, undefined);
  else if (letterPx) spaced.letterSpacing = '0px';
  if (wordPx) spaced.wordSpacing = '0px';
}

export function renderRun(
  ctx: CanvasRenderingContext2D,
  run: LayoutRun,
  lineX: number,
  lineY: number,
  lineHeight: number,
  lineMaxFontSizePx: number | undefined,
  opts: RenderRunOpts = {},
): void {
  // Soft line break (`\n`) runs are emitted by `layoutBlock` to keep
  // cursor / selection offsets continuous across a forced wrap, but
  // they have no glyphs to draw — skipping here avoids the fallback
  // tofu box that `fillText('\n')` produces on some fonts. Background
  // / underline / strike all sit on a zero-width run, so there's
  // nothing visible to paint either.
  if (run.text === '\n' || run.floating) return;
  const theme = opts.theme ?? DefaultTheme;
  const skipBackground = opts.skipBackground === true;
  const resolveColor = opts.colorResolver ?? defaultColorResolver;
  const style = run.inline.style;

  // Image inlines are rendered via drawImage, not fillText. The run's
  // width/imageHeight were set by layoutBlock (scaled to fit if needed);
  // we align the image to the line's baseline area.
  if (style.image) {
    const x = Math.round(lineX + run.x);
    const drawHeight = run.imageHeight ?? lineHeight;
    // Bottom-align the image so it sits on the text baseline row.
    const contentBottom = lineContentBottom({ height: lineHeight, textHeight: opts.textHeight });
    const y = Math.round(lineY + contentBottom - drawHeight);
    const img = getOrLoadImage(style.image.src, () => {
      // Trigger a re-render when the image finishes loading.
      opts.requestRender?.();
    });
    if (img) {
      drawCropped(ctx, img, style.image, x, y, run.width, drawHeight);
    }
    return;
  }

  // Link defaults: blue text + underline (user-set values take precedence).
  //
  // On an `href` run the *absence* of `underline` therefore means "underlined"
  // and only an explicit `underline: false` turns it off — this run style is
  // the second implicit default layer (the first being named styles), so
  // `Doc.styleOffAsClear` keeps that `false` instead of clearing the key.
  // Clearing it here would make underline-off on a link a permanent no-op.
  //
  // `resolveStoredColor` (not a bare `resolveColor`) because a cleared color
  // can reach here as an empty string — see issue #728 and the helper's
  // comment for why the normalization has to straddle the resolver.
  const resolvedColor = resolveStoredColor(resolveColor, style.color);
  let textColor = resolvedColor ?? opts.automaticColor ?? theme.defaultColor;
  let showUnderline = style.underline ?? false;
  if (style.href) {
    if (!resolvedColor) textColor = '#1155cc';
    if (style.underline === undefined) showUnderline = true;
  }

  const { fontPx, baselineY } = placeRun(ctx, run, lineY, lineHeight, lineMaxFontSizePx, opts.baseline, theme);
  ctx.fillStyle = textColor;
  ctx.textBaseline = 'alphabetic';
  const x = Math.round(lineX + run.x);

  const glyphsOn = (target: CanvasRenderingContext2D) => (mode: 'fill' | 'stroke') => {
    // A tab has a width but no glyph; only its leader and decorations are drawn.
    if (run.tab) {
      const leader = tabLeaderText(run, (char) => target.measureText(char).width);
      if (leader) target[`${mode}Text`](leader.text, lineX + leader.x, baselineY);
      return;
    }
    if (run.rtl) target.direction = 'rtl';
    if (run.rtl) target.textAlign = 'left';
    fillSpacedText(target, run.label ?? run.text, x, baselineY, style, run.vertical, mode);
    if (run.rtl) target.direction = 'ltr';
  };
  const drawGlyphs = glyphsOn(ctx);
  if (opts.underGlyphs) {
    if (style.textEffects) paintUnderGlyphs(ctx, style.textEffects, resolveColor, drawGlyphs);
    return;
  }

  if (style.backgroundColor && !skipBackground) {
    const bg = resolveColor(style.backgroundColor);
    if (bg) {
      // Both edges rounded, so this run's right edge is exactly the
      // expression the next run's left edge rounds — no sub-pixel seam
      // between words (issue #1036). Callers that walk a whole line
      // (`drawInlineRunBackgroundsForLine`) get bands instead; this
      // per-run path is what the header/footer painter still uses.
      const bgRight = Math.round(lineX + run.x + run.width);
      ctx.save();
      ctx.fillStyle = bg;
      ctx.fillRect(x, lineY, bgRight - x, lineHeight);
      ctx.restore();
      ctx.fillStyle = textColor;
    }
  }

  const { paints } = opts;
  if (paints?.fill) ctx.fillStyle = paints.fill;
  const { font, fillStyle } = ctx;
  const { innerShadow, softEdge } = (!run.tab && style.textEffects) || {};
  const shaded = (innerShadow || softEdge) && opts.silhouette?.(
    ctx, { x, y: baselineY - fontPx, w: run.width, h: 1.3 * fontPx }, { innerShadow, softEdge },
    (target) => {
      Object.assign(target, { font, fillStyle, textBaseline: 'alphabetic' });
      paintGlyphs(target, style.textEffects, resolveColor, glyphsOn(target), paints?.outline);
    },
  );
  if (!shaded) paintGlyphs(ctx, style.textEffects, resolveColor, drawGlyphs, paints?.outline);

  const kind = showUnderline ? exactUnderline(style) : undefined;
  // Asked only for a color there is: a resolver may have one for none at all.
  const underlineColor = style.underlineColor
    ? resolveStoredColor(resolveColor, style.underlineColor) ?? textColor
    : textColor;
  if (kind) {
    ctx.save();
    ctx.strokeStyle = paints?.underline ?? underlineColor;
    strokeUnderline(ctx, run, kind, x, baselineY, fontPx);
    ctx.restore();
  } else if (showUnderline) {
    const underlineY = baselineY + 2;
    const uStyle = style.underlineStyle;
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = paints?.underline ?? underlineColor;
    ctx.lineWidth = uStyle === 'heavy' ? 2 : 1;
    if (uStyle === 'dotted') ctx.setLineDash([1, 2]);
    else if (uStyle === 'dashed') ctx.setLineDash([3, 2]);
    if (uStyle === 'double') {
      ctx.moveTo(x, underlineY);
      ctx.lineTo(x + run.width, underlineY);
      ctx.moveTo(x, underlineY + 2);
      ctx.lineTo(x + run.width, underlineY + 2);
    } else if (uStyle === 'wavy') {
      // Approximate a wavy underline with a low-amplitude sine path.
      const amp = 1.2;
      const period = 4;
      ctx.moveTo(x, underlineY);
      for (let px = 1; px <= run.width; px++) {
        ctx.lineTo(x + px, underlineY + Math.sin((px / period) * Math.PI * 2) * amp);
      }
    } else {
      ctx.moveTo(x, underlineY);
      ctx.lineTo(x + run.width, underlineY);
    }
    ctx.stroke();
    ctx.restore();
  }

  // IME composing underline: a thin solid line under uncommitted (composing)
  // text, signalling it is not yet committed (matching native fields and
  // Google Docs). `run.composing` is a view-local marker set by the layout
  // pass; it disappears — along with this underline — when the composition
  // commits or aborts and the synthetic run is no longer laid out.
  if (run.composing) {
    const underlineY = baselineY + 2;
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = textColor;
    ctx.lineWidth = 2;
    ctx.moveTo(x, underlineY);
    ctx.lineTo(x + run.width, underlineY);
    ctx.stroke();
    ctx.restore();
  }

  if (style.strikethrough) {
    const strikeY = Math.round(baselineY - fontPx * 0.3);
    ctx.beginPath();
    ctx.strokeStyle = textColor;
    ctx.lineWidth = 1;
    if (style.strikeStyle === 'double') {
      // Double strike: two hairlines straddling the single-line position.
      ctx.moveTo(x, strikeY - 1);
      ctx.lineTo(x + run.width, strikeY - 1);
      ctx.moveTo(x, strikeY + 1);
      ctx.lineTo(x + run.width, strikeY + 1);
    } else {
      ctx.moveTo(x, strikeY);
      ctx.lineTo(x + run.width, strikeY);
    }
    ctx.stroke();
  }
}

/** Every kind of underline DrawingML has, in the stroke style set on `ctx`. */
function strokeUnderline(
  ctx: CanvasRenderingContext2D,
  run: LayoutRun,
  kind: UnderlineKind,
  x: number,
  baselineY: number,
  fontPx: number,
): void {
  const { underlineWidth } = run.inline.style;
  // The offsets of a right-to-left run count from its other edge.
  const spans = underlineSpans(kind, run.label ?? run.text, run.width, run.rtl || run.label !== undefined ? undefined : run.charOffsets);
  for (const line of underlineStrokes(kind, fontPx, underlineWidth && ptToPx(underlineWidth))) {
    const y = baselineY + line.y;
    ctx.lineWidth = line.width;
    ctx.setLineDash(line.dash ?? []);
    ctx.beginPath();
    for (const [from, to] of spans) {
      if (line.wave) {
        wavePoints(x + from, x + to, y, line.wave).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        continue;
      }
      // Words are runs of their own: dashes keep step from one to the next.
      ctx.lineDashOffset = x + from;
      ctx.moveTo(x + from, y);
      ctx.lineTo(x + to, y);
    }
    ctx.stroke();
  }
}

/**
 * Render a list marker (bullet or number) for a list-item block.
 * Extracted verbatim from `DocCanvas.renderListMarker` so DocCanvas
 * and slides' text-box renderer share the same marker glyphs and
 * baseline math.
 */
export function renderListMarker(
  ctx: CanvasRenderingContext2D,
  block: Block,
  lineY: number,
  lineHeight: number,
  lineMaxFontSizePx: number | undefined,
  markerX: number,
  markerText: string,
  theme: DocTheme = DefaultTheme,
  resolveColor: ColorResolver = defaultColorResolver,
  lineBaseline?: number,
  opts: {
    /** `markerX` is the marker's right edge: a right-to-left paragraph. */
    fromRight?: boolean;
    /** The bullet picture, `null` while it loads. */
    image?: ReturnType<ImageProvider>;
    /** Drawn in instead of the marker's own font. */
    font?: ListMarkerFont;
  } = {},
): void {
  // `block.marker` carries authored marker style (PPTX `<a:buFont>` /
  // `<a:buSzPts>` / `<a:buClr>`) when available. Otherwise fall back to
  // the first inline's style — keeps existing DocCanvas behaviour for
  // docs and DOCX-imported decks that don't set `marker`.
  const m = block.marker;
  const firstInline = block.inlines[0]?.style;
  const fontSize = markerFontSize(block, theme.defaultFontSize);
  const fontFamily = m?.fontFamily ?? firstInline?.fontFamily;
  // `??` picks the marker's own color over the inline's, matching the axes
  // above; a cleared color still reaches here as '' (issue #728), which
  // `resolveStoredColor` below treats as unset.
  const colorSource = m?.color ?? firstInline?.color;
  const fontSizePx = ptToPx(fontSize);
  // Marker font stays the marker's own size, but the baseline uses the
  // line-common max so the marker aligns with a taller first line.
  const baselineY = Math.round(
    lineBaselineY(lineY, lineHeight, lineMaxFontSizePx ?? fontSizePx, lineBaseline),
  );
  if (opts.image !== undefined) {
    if (!opts.image?.width || !opts.image.height) return;
    const box = bulletPictureBox(opts.image, fontSizePx);
    const left = opts.fromRight ? markerX - box.width : markerX;
    ctx.drawImage(opts.image, left, baselineY - box.height, box.width, box.height);
    return;
  }
  ctx.font = buildFont(opts.font?.sizePt ?? fontSize, opts.font?.family ?? fontFamily, opts.font?.bold, opts.font?.italic);
  ctx.fillStyle = resolveStoredColor(resolveColor, colorSource) ?? theme.defaultColor;
  if (!opts.fromRight) {
    ctx.fillText(markerText, markerX, baselineY);
    return;
  }
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillText(markerText, markerX, baselineY);
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
}
