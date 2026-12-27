import type { Stroke } from '../../model/element';
import { blendedStops, fillPaint, focusInsets, followedGradient, gradientAxis, gradientFocus, outlineLevels, PATTERN_PIXEL, patternBitmap } from '../../model/paint';
import { presetDashPattern, readDashes } from '../../model/stroke-dash';
import { slideTheme, type Slide, type SlidesDocument } from '../../model/presentation';
import {
  representativeColor,
  resolveColor,
  type Fill,
  type GradientFill,
  type GradientStop,
  type PatternFill,
  type Theme,
  type ThemeColor,
} from '../../model/theme';

/** The box a gradient spans, in the coordinates being painted in. */
export type PaintBox = { x?: number; y?: number; w: number; h: number; outline?: Outline };

/**
 * What a `shape` gradient follows, in a box at the origin. `key` names the
 * geometry, for the cache. Left out for a rectangle, which needs none; `other`
 * is a geometry it does not follow ({@link followedGradient}).
 */
export type Outline =
  | { as: 'other' }
  | { as: 'ellipse' | 'polygon'; path: Path2D; rule?: CanvasFillRule; key: () => string };
type FollowedOutline = Extract<Outline, { path: Path2D }>;

/**
 * Resolve a fill, stroke or cell color to a canvas `fillStyle` /
 * `strokeStyle`: a CSS color for a solid, a `CanvasGradient` or a
 * `CanvasPattern` for a {@link Fill} that is or carries one. A gradient is laid
 * out across the `w × h` box at `(x, y)` along its angle, so painters pass the
 * element's local box. Whatever cannot be painted (fewer than two stops, a box
 * without extent, an unreadable `paint`, no canvas for the tile) falls back to
 * the solid color, so nothing paints transparent.
 */
export function resolveFillStyle(
  ctx: CanvasRenderingContext2D,
  fill: Fill | string,
  theme: Theme,
  w: number,
  h: number,
  x = 0,
  y = 0,
  outline?: Outline,
): string | CanvasGradient | CanvasPattern {
  if (typeof fill === 'string') return fill;
  const paint = fillPaint(fill);
  const style =
    paint?.kind === 'gradient'
      ? gradientStyle(ctx, paint, theme, { x, y, w, h, outline })
      : paint && patternStyle(ctx, paint, theme);
  return style ?? resolveColor(representativeColor(fill), theme);
}

function gradientStyle(
  ctx: CanvasRenderingContext2D,
  gradient: GradientFill,
  theme: Theme,
  box: PaintBox,
): CanvasGradient | CanvasPattern | undefined {
  if (gradient.type !== 'linear') return pathGradientStyle(ctx, gradient, theme, box);
  const axis = gradientAxis(gradient.angle, box.w, box.h, box.x, box.y);
  if (!axis) return undefined;
  const grad = ctx.createLinearGradient(axis.x1, axis.y1, axis.x2, axis.y2);
  addStops(grad, blendedStops(gradient, theme), theme);
  return grad;
}

/** `inner` is the share of the axis before the first stop begins. */
function addStops(grad: CanvasGradient, stops: GradientStop[], theme: Theme, inner = 0): void {
  for (const s of stops) {
    const pos = Math.max(0, Math.min(1, s.pos));
    try {
      grad.addColorStop(Math.min(1, inner + pos * (1 - inner)), resolveColor(s.color, theme));
    } catch {
      // Unlike `fillStyle`, this throws for a color it cannot parse.
    }
  }
}

function pathGradientStyle(
  ctx: CanvasRenderingContext2D,
  stored: GradientFill,
  theme: Theme,
  { x = 0, y = 0, w, h, outline }: PaintBox,
): CanvasGradient | CanvasPattern | undefined {
  const gradient = followedGradient(stored, outline?.as ?? 'rect');
  const f = gradientFocus(gradient, w, h, x, y);
  if (!f) return undefined;
  if (gradient.type === 'radial') {
    const grad = ctx.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, f.r);
    addStops(grad, gradient.stops, theme, f.inner);
    return grad;
  }
  // Canvas has no such gradients, so they are a picture stretched over the
  // box. The rectangular one is the same whatever the size of the box.
  const { l, t, r, b } = focusInsets(gradient);
  // Without height (a level line) there is no way up or down to take, only
  // along, as `gradientFocus` has it.
  const insets = { l: w > 0 ? l : 0, r: w > 0 ? r : 0, t: h > 0 ? t : 0, b: h > 0 ? b : 0 };
  const margins = [tileMargin(w, h), tileMargin(h, w)] as const;
  const colors = gradient.stops.map((s) => `${s.pos}:${resolveColor(s.color, theme)}`);
  const follow = gradient.type === 'shape' && outline && 'path' in outline ? outline : undefined;
  const kind = follow ? `${w}x${h} ${follow.key()}` : 'rect';
  const tile = cachedTile([kind, ...margins, ...Object.values(insets), ...colors].join('|'), () =>
    follow
      ? outlineGradientTile(follow, gradient, margins, theme, w, h)
      : rectGradientTile(insets, margins, gradient.stops, theme),
  );
  const pattern = tile && ctx.createPattern(tile, 'repeat');
  if (!pattern) return undefined;
  const [sx, sy] = [w, h].map((side, i) => (Math.max(side, 1) * (1 + 2 * margins[i])) / RECT_TILE);
  pattern.setTransform({
    a: sx, b: 0, c: 0, d: sy,
    e: x - Math.max(w, 1) * margins[0],
    f: y - Math.max(h, 1) * margins[1],
  });
  return pattern;
}

const RECT_TILE = 256;
/**
 * Room around the box, in shares of `side`, for the outline reaching outside
 * it: past the tile the pattern would start over. A quarter of the side is
 * plenty until the box is thin beside its `other` side; from there it doubles,
 * in steps so that resizing a box does not make a tile per frame.
 */
function tileMargin(side: number, other: number): number {
  const thinness = Math.max(other, 1) / Math.max(side, 1) / 4;
  return 0.25 * Math.max(1, 2 ** Math.ceil(Math.log2(thinness)));
}

function rectGradientTile(
  { l, t, r, b }: { l: number; t: number; r: number; b: number },
  [mx, my]: readonly [number, number],
  stops: GradientStop[],
  theme: Theme,
): HTMLCanvasElement | undefined {
  const [tile, ctx] = tileCanvas(RECT_TILE);
  if (!ctx) return undefined;
  const colors = rampColors(ctx, stops, theme);
  const image = ctx.createImageData(RECT_TILE, RECT_TILE);
  const pixels = new Uint32Array(image.data.buffer);
  /**
   * How far `v` is from the focus towards the side it lies on, 0..1. A side
   * the focus touches has no distance, inside the box or beyond it.
   */
  const along = (v: number, before: number, after: number) =>
    before > 0 && v < before ? (before - v) / before
    : after > 0 && v > 1 - after ? (v - 1 + after) / after
    : 0;
  const at = (i: number, margin: number) => ((i + 0.5) / RECT_TILE) * (1 + 2 * margin) - margin;
  for (let j = 0; j < RECT_TILE; j++) {
    const dy = along(at(j, my), t, b);
    for (let i = 0; i < RECT_TILE; i++) {
      const d = Math.min(1, Math.max(dy, along(at(i, mx), l, r)));
      pixels[j * RECT_TILE + i] = colors[Math.round(d * (RECT_TILE - 1))];
    }
  }
  ctx.putImageData(image, 0, 0);
  return tile;
}

/** The gradient's colors from its first stop to its last, one per tile px. */
function rampColors(ctx: CanvasRenderingContext2D, stops: GradientStop[], theme: Theme): Uint32Array {
  // Let the canvas blend the stops, along the top row.
  const ramp = ctx.createLinearGradient(0, 0, RECT_TILE, 0);
  addStops(ramp, stops, theme);
  ctx.fillStyle = ramp;
  ctx.fillRect(0, 0, RECT_TILE, 1);
  const colors = new Uint32Array(ctx.getImageData(0, 0, RECT_TILE, 1).data.buffer);
  ctx.clearRect(0, 0, RECT_TILE, 1);
  return colors;
}

/** One per tile px between the edge and a focus in the middle, or fewer. */
const OUTLINE_STEPS = 128;
/** Tile px a copy is widened by where all of them share an edge. */
const OUTLINE_BLEED = 2;

/**
 * The outline's copies ({@link outlineLevels}) painted in the grey of their
 * level, then every grey replaced by its color. Painting the colors themselves
 * would pile up the opacity of translucent stops.
 */
function outlineGradientTile(
  { path, rule }: FollowedOutline,
  gradient: GradientFill,
  margins: readonly [number, number],
  theme: Theme,
  w: number,
  h: number,
): HTMLCanvasElement | undefined {
  const [tile, ctx] = tileCanvas(RECT_TILE);
  if (!ctx) return undefined;
  const colors = rampColors(ctx, gradient.stops, theme);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, RECT_TILE, RECT_TILE);
  const [sx, sy] = [w, h].map((side, i) => RECT_TILE / (Math.max(side, 1) * (1 + 2 * margins[i])));
  const [mx, my] = margins.map((m) => (RECT_TILE * m) / (1 + 2 * m));
  // On a side the focus touches the copies all end in the same place, where
  // smoothing would mix in what lies outside: let the inner ones cover it.
  const bleed = Object.values(focusInsets(gradient)).some((v) => v < 1e-6);
  ctx.lineWidth = 2 * OUTLINE_BLEED;
  ctx.lineJoin = 'round';
  for (const { level, a, d, e, f } of outlineLevels(gradient, w, h, OUTLINE_STEPS)) {
    const copy = new Path2D();
    copy.addPath(path, { a: a * sx, b: 0, c: 0, d: d * sy, e: e * sx + mx, f: f * sy + my });
    const v = Math.round(level * 255);
    ctx.fillStyle = ctx.strokeStyle = `rgb(${v}, ${v}, ${v})`;
    ctx.fill(copy, rule ?? 'nonzero');
    if (bleed) ctx.stroke(copy);
  }
  const image = ctx.getImageData(0, 0, RECT_TILE, RECT_TILE);
  const pixels = new Uint32Array(image.data.buffer);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = colors[Math.round((image.data[4 * i] / 255) * (RECT_TILE - 1))];
  }
  ctx.putImageData(image, 0, 0);
  return tile;
}

/** Bitmap px per pattern pixel: enough to stay crisp when zoomed in. */
const TILE_SCALE = 8;
/**
 * Device px per pattern pixel below which a pattern would only shimmer (a
 * thumbnail in the slide strip), so its average color is painted instead.
 */
const MIN_PATTERN_PIXEL = 0.5;
/** Enough for the outline gradients of one busy slide; at most 64 MB. */
const MAX_TILES = 256;
const tiles = new Map<string, HTMLCanvasElement>();

function cachedTile(key: string, make: () => HTMLCanvasElement | undefined): HTMLCanvasElement | undefined {
  let tile = tiles.get(key);
  if (!tile) {
    tile = make();
    if (!tile) return undefined;
    if (tiles.size >= MAX_TILES) tiles.clear();
    tiles.set(key, tile);
  }
  return tile;
}

function tileCanvas(side: number): [HTMLCanvasElement, CanvasRenderingContext2D] | [undefined, undefined] {
  if (typeof document === 'undefined') return [undefined, undefined];
  const tile = document.createElement('canvas');
  tile.width = tile.height = side;
  const ctx = tile.getContext('2d');
  return ctx ? [tile, ctx] : [undefined, undefined];
}

function patternStyle(
  ctx: CanvasRenderingContext2D,
  { preset, fg, bg }: PatternFill,
  theme: Theme,
): CanvasPattern | undefined {
  const m = ctx.getTransform?.();
  const devicePixel = m ? Math.hypot(m.a, m.b) * PATTERN_PIXEL : TILE_SCALE;
  if (devicePixel < MIN_PATTERN_PIXEL) return undefined;
  const colors = [resolveColor(bg, theme), resolveColor(fg, theme)];
  const key = [preset, ...colors].join('|');
  let tile = cachedTile(key, () => patternTile(patternBitmap(preset)!, colors));
  // Sampling the full tile at close to one device px per cell would turn the
  // pattern into a coarser, false one, so blend it down to that size first.
  const full = tile;
  if (full && devicePixel < 2) {
    const side = Math.max(1, Math.round(8 * devicePixel));
    tile = cachedTile(`${key}|${side}`, () => {
      const [small, sctx] = tileCanvas(side);
      if (!sctx) return undefined;
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(full, 0, 0, side, side);
      return small;
    });
  }
  if (!tile) return undefined;
  const pattern = ctx.createPattern(tile, 'repeat');
  const scale = (8 * PATTERN_PIXEL) / tile.width;
  pattern?.setTransform({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 });
  return pattern ?? undefined;
}

function patternTile(rows: readonly number[], colors: string[]): HTMLCanvasElement | undefined {
  const [tile, ctx] = tileCanvas(8 * TILE_SCALE);
  if (!ctx) return undefined;
  rows.forEach((row, y) => {
    for (let x = 0; x < 8; x++) {
      ctx.fillStyle = colors[(row >> (7 - x)) & 1];
      ctx.fillRect(x * TILE_SCALE, y * TILE_SCALE, TILE_SCALE, TILE_SCALE);
    }
  });
  return tile;
}

/**
 * Resolve a stroke color that may be either a legacy ThemeColor discriminated
 * union (stored in older Yorkie documents) or a plain CSS/hex string (produced
 * by the toolbar redesign and all new editing paths). Always a solid: for a
 * color carrying a gradient or pattern use {@link resolveFillStyle}.
 */
export function resolveStrokeColor(color: Stroke['color'], theme: Theme): string {
  if (typeof color === 'string') return color;
  return resolveColor(color as ThemeColor, theme);
}

/**
 * Map a stroke dash style to a canvas line-dash array. Absent /
 * `'solid'` ⇒ a continuous line.
 *
 * The single source of the patterns: every content painter that strokes
 * a user-controlled `Stroke` goes through it (shapes, action buttons,
 * connectors, text boxes, tables), so the same style looks identical on
 * every surface. It is also exported from the package for the toolbar's
 * border previews, which draw the pattern they are offering rather than
 * naming it — a picker fed by anything else would drift from what the
 * canvas paints.
 *
 * **The pattern scales with the stroke width**, because OOXML's preset
 * dashes — the vocabulary `export/pptx/shape.ts` maps into, and
 * `import/pptx/shape.ts` maps back out of — are defined as multiples of
 * the line width, not in absolute units. A fixed `[2, 2]` stroked at
 * 16px is 2px of gap every 2px on a 16px-wide line, i.e. a solid bar;
 * PowerPoint draws the same border as square dots the size of the line.
 * `DASH_PREVIEW_MAX_WEIGHT` in the toolbar used to clamp the preview
 * weight to hide exactly this, and deleted itself when the model was
 * fixed.
 *
 * The base ratios of the toolbar's own styles stay `[6, 4]` / `[2, 2]`
 * rather than OOXML's literal `dash` 4:3 and `sysDot` 1:1, so that
 * `width: 1` — every stroke the app has shipped, and the toolbar's
 * default — renders byte-identically to before. Strokes read from a PPTX
 * carry the OOXML preset name instead and get its literal pattern.
 *
 * `cap` matters to the presets only: PowerPoint fits a round or square cap
 * *inside* the dash, while canvas adds it on the outside.
 *
 * Not divided by the canvas transform: `slide-renderer` sets the ctm to
 * `hostWidth / 1920`, so a dash shrinks with the zoom and turns
 * sub-pixel in a slide-strip thumbnail. PowerPoint scales dashes with
 * the zoom too, so that is fidelity rather than a defect, and undoing it
 * is a separate decision from this one.
 */
export function dashArray(
  dash: Stroke['dash'],
  width = 1,
  cap?: Stroke['cap'],
  dashes?: Stroke['dashes'],
): number[] {
  // Floor at 1 rather than `Math.max`, which answers `NaN` for `NaN`:
  // `width` reaches here from persisted JSON the content API lets a
  // caller set to anything. A `[0, 0]` or `[NaN, NaN]` pattern is "no
  // dash" to every browser, so a degenerate width would silently read as
  // solid instead of as a hairline dash.
  const w = width > 1 ? width : 1;
  if (dash === 'dashed') return [6 * w, 4 * w];
  if (dash === 'dotted') return [2 * w, 2 * w];
  const capped = cap === 'round' || cap === 'square' ? 1 : 0;
  const pattern = dash === 'custom' ? readDashes(dashes) : presetDashPattern(dash);
  return (pattern ?? []).map((n, i) => (i % 2 ? n + capped : Math.max(0, n - capped)) * w);
}

/** The color of a line around `box`. A `shape` gradient is a circle around the line, whatever it outlines. */
export function strokePaint(
  ctx: CanvasRenderingContext2D,
  { color, width }: Pick<Stroke, 'color' | 'width'>,
  theme: Theme,
  { x = 0, y = 0, w, h, outline }: PaintBox,
): string | CanvasGradient | CanvasPattern {
  const paint = typeof color === 'string' ? undefined : fillPaint(color);
  if (paint?.kind !== 'gradient' || paint.type !== 'shape') return resolveFillStyle(ctx, color, theme, w, h, x, y, outline);
  return resolveFillStyle(ctx, color, theme, w + width, h + width, x - width / 2, y - width / 2, { as: 'other' });
}

/**
 * Point `ctx` at a stroke: color, width, cap, join and dash. `box` is what
 * a gradient outline spans: the outlined shape's own box. `join` is the
 * painter's corner style for a stroke that names none. Pair with
 * {@link resetStroke}, or the pattern reaches whatever is stroked next under
 * the same `save()`.
 */
export function applyStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  theme: Theme,
  box: PaintBox,
  join: CanvasLineJoin = 'miter',
): void {
  ctx.strokeStyle = strokePaint(ctx, stroke, theme, box);
  ctx.lineWidth = stroke.width;
  ctx.lineJoin = stroke.join ?? join;
  ctx.lineCap = stroke.cap ?? 'butt';
  ctx.setLineDash(dashArray(stroke.dash, stroke.width, stroke.cap, stroke.dashes));
}

/** Back to a continuous, butt-capped, mitered line. */
export function resetStroke(ctx: CanvasRenderingContext2D): void {
  ctx.setLineDash([]);
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
}

/**
 * Render-time context bundle threaded through every canvas painter so
 * each `ctx.fillStyle` / `ctx.strokeStyle` site can resolve a
 * `ThemeColor` against the deck's active theme. Currently a thin pair;
 * Task 4 widens this to also carry a `colorResolver` for the docs
 * text path.
 */
export type RenderContext = {
  doc: SlidesDocument;
  theme: Theme;
};

/**
 * Resolve the deck's active theme by `meta.themeId`. Throws when the
 * id doesn't match any entry in `doc.themes` — a misconfigured
 * SlidesDocument is a programmer error, not a runtime fallback.
 */
export function getActiveTheme(doc: SlidesDocument): Theme {
  const t = doc.themes.find((x) => x.id === doc.meta.themeId);
  if (!t) {
    throw new Error(
      `[slides] active theme '${doc.meta.themeId}' not found in document; ` +
        `themes: ${doc.themes.map((x) => x.id).join(', ') || '(none)'}`,
    );
  }
  return t;
}

/** The theme `slide` is painted with: its master's, else the active one. */
export function getSlideTheme(doc: SlidesDocument, slide: Pick<Slide, 'masterId'>): Theme {
  return slideTheme(slide, doc) ?? getActiveTheme(doc);
}
