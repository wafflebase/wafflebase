import type { DocumentLayout, LayoutLine, LayoutRun, TextPaintResolver } from '@wafflebase/docs';
import { runInk } from '@wafflebase/docs';
import type { Affine } from '../../model/effects';
import type { TextWarp } from '../../model/element';
import { blankCanvas } from './paint-layer';
import type { FrameSize, Point } from './shapes/builder';
import { warpText, type WarpTriangle, type WarpedText } from './shapes/text-warp';

/**
 * WordArt on a canvas. A canvas gives no glyph outlines to bend, so text that
 * goes between two paths is painted flat, finer than it will show, and its
 * bitmap laid over a mesh of triangles. That is cached: it costs milliseconds,
 * and a slide is repainted for every pointer move. Glyphs on a path are not bent,
 * only turned, so those are drawn as text.
 */

/** Fine enough: a column of a slide-wide text is 20 px. */
const MESH = { columns: 96, rows: 4 };
const MAX_SIDE = 4096;
/** Bitmaps kept, and the pixels they may have in all: about 130 MB. */
const MAX_CACHED = 64;
const MAX_CACHED_PIXELS = 32e6;

type Warped = { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number };
const cache = new Map<string, Warped>();

let watching = false;
/** A face that arrives late changes the text without changing its key. */
function watchFonts(): boolean {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  if (!fonts) return true;
  if (!watching) {
    watching = true;
    fonts.addEventListener?.('loadingdone', () => cache.clear());
  }
  return fonts.status !== 'loading';
}

export interface WarpSource {
  layout: DocumentLayout;
  /** Where the layout's origin is in the text box. */
  origin: { x: number; y: number };
  /** Paint the flat text in the coordinates of the text box. */
  paint: (target: CanvasRenderingContext2D) => void;
  /** Paint a layout of one glyph at the origin, its line running from `line.x`. */
  paintGlyph: (target: CanvasRenderingContext2D, glyph: DocumentLayout, line: { x: number; width: number }) => void;
  /** What the picture depends on; absent when it must not be kept. */
  key?: string;
}

/**
 * How to paint `source` bent into the `size` box at the origin, as a body that
 * can go on any context. `undefined` when it cannot be bent: no canvas to work
 * on, or no ink.
 */
export function warpedText(
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
  warp: TextWarp,
  source: WarpSource,
): ((target: CanvasRenderingContext2D) => void) | undefined {
  const m = ctx.getTransform?.();
  const scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 0;
  if (!(scale > 0)) return undefined;
  const key = watchFonts() && source.key ? `${scale.toFixed(4)}|${source.key}` : undefined;
  let done = key === undefined ? undefined : cache.get(key);
  if (!done) {
    const measuring = blankCanvas(1, 1)?.ctx;
    if (!measuring) return undefined;
    const inkOf = (run: LayoutRun, line: LayoutLine) => runInk(measuring, run, line, 0);
    const text = warpText(warp, size, source.layout, source.origin, inkOf, MESH);
    if (!text) return undefined;
    if (text.kind === 'glyphs') return (target) => paintGlyphs(target, text.glyphs, source);
    done = bend(text, size, scale, source);
    if (!done) return undefined;
  }
  if (key !== undefined) keep(key, done);
  const { canvas, x, y, w, h } = done;
  return (target) => target.drawImage(canvas, x, y, w, h);
}

/** Most recently used last. */
function keep(key: string, value: Warped): void {
  cache.delete(key);
  cache.set(key, value);
  let pixels = 0;
  for (const { canvas } of cache.values()) pixels += canvas.width * canvas.height;
  for (const [old, { canvas }] of cache) {
    if (old === key || (cache.size <= MAX_CACHED && pixels <= MAX_CACHED_PIXELS)) break;
    pixels -= canvas.width * canvas.height;
    cache.delete(old);
  }
}

function paintGlyphs(
  target: CanvasRenderingContext2D,
  glyphs: Extract<WarpedText, { kind: 'glyphs' }>['glyphs'],
  { paintGlyph }: WarpSource,
): void {
  for (const { layout, m, line } of glyphs) {
    target.save();
    target.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    paintGlyph(target, layout, line);
    target.restore();
  }
}

function bend(
  { triangles, source, fold }: Extract<WarpedText, { kind: 'mesh' }>,
  size: FrameSize,
  scale: number,
  { paint }: WarpSource,
): Warped | undefined {
  // The flat text is painted as wide and as high as it will be, bar the bends:
  // a bitmap made narrower than it is high, or the other way, blurs at the ends.
  const fx = Math.min((scale * size.w) / source.w, MAX_SIDE / source.w);
  const fy = Math.min((scale * size.h) / source.h, MAX_SIDE / source.h);
  const flat = blankCanvas(source.w * fx, source.h * fy);
  // The margins of the mesh reach outside the box.
  const corners = triangles.flatMap(({ from, m }) =>
    from.map((p) => apply(m, p)),
  );
  const pad = Math.max(size.w, size.h);
  const x = Math.max(-pad, Math.min(...corners.map((p) => p.x)));
  const y = Math.max(-pad, Math.min(...corners.map((p) => p.y)));
  const w = Math.min(size.w + pad, Math.max(...corners.map((p) => p.x))) - x;
  const h = Math.min(size.h + pad, Math.max(...corners.map((p) => p.y))) - y;
  const k = Math.min(scale, MAX_SIDE / w, MAX_SIDE / h);
  if (!flat || !(w > 0 && h > 0)) return undefined;
  flat.ctx.setTransform(fx, 0, 0, fy, -source.x * fx, -source.y * fy);
  paint(flat.ctx);

  const lay = (part: WarpTriangle[]) => {
    const layer = blankCanvas(w * k, h * k);
    if (!layer) return undefined;
    const { ctx } = layer;
    ctx.imageSmoothingQuality = 'high';
    // Edges that meet share a pixel by coverage; added up, they leave no seam.
    ctx.globalCompositeOperation = 'lighter';
    for (const { from: [a, b, c], m } of part) {
      ctx.save();
      ctx.setTransform(k * m.a, k * m.b, k * m.c, k * m.d, k * (m.e - x), k * (m.f - y));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(flat.canvas, source.x, source.y, flat.canvas.width / fx, flat.canvas.height / fy);
      ctx.restore();
    }
    return layer;
  };
  const out = lay(triangles.slice(0, fold));
  if (!out) return undefined;
  if (fold !== undefined) {
    // Added up, colors would change where the mesh lies on itself.
    const over = lay(triangles.slice(fold));
    out.ctx.globalCompositeOperation = 'source-over';
    if (over) out.ctx.drawImage(over.canvas, 0, 0);
  }
  return { canvas: out.canvas, x, y, w: out.canvas.width / k, h: out.canvas.height / k };
}

const apply = (m: Affine, { x, y }: Point): Point => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });

/** `resolve` for a glyph on its own, whose paint is to span its whole line. */
export function paintAcrossLine(resolve: TextPaintResolver, line: { x: number; width: number }): TextPaintResolver {
  return (color, box) => resolve(color, { ...box, x: line.x, w: line.width });
}
