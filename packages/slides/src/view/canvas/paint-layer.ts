import { invert, multiply, type Affine } from '../../model/effects';

/**
 * A transparent canvas in the pixels of another one, for paint that has to be
 * combined before it reaches the slide: an effect made from the silhouette of
 * an element, a line with gaps.
 */
export type PaintLayer = {
  canvas: HTMLCanvasElement;
  /** Set up to draw in the coordinates the target had when the layer was made. */
  ctx: CanvasRenderingContext2D;
  /** Those coordinates → the target's pixels, and the target's pixels → the layer's. */
  toDevice: Affine;
  fromDevice: Affine;
};

/** Enough for a 4K screen. Bigger elements get a coarser layer. */
const MAX_LAYER_PIXELS = 4096 * 4096;
const MAX_LAYER_SIDE = 8192;

/** `undefined` where there is no DOM, as in Node, or in jsdom without `canvas`. */
export function blankCanvas(
  w: number,
  h: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w));
  canvas.height = Math.max(1, Math.ceil(h));
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : undefined;
}

const layerContexts = new WeakSet<CanvasRenderingContext2D>();

/** Whether `ctx` belongs to a layer: what it holds is painted once more anyway. */
export function isLayerContext(ctx: CanvasRenderingContext2D): boolean {
  return layerContexts.has(ctx);
}

/**
 * A layer that holds the `w × h` box, at the origin of `ctx` unless it says
 * where, and `pad` around it. `undefined` when it cannot be made or there is nothing to see.
 */
export function createLayer(
  ctx: CanvasRenderingContext2D,
  { x: left = 0, y: top = 0, w, h }: { x?: number; y?: number; w: number; h: number },
  pad: number,
  /** Layer pixels per pixel of the target, where there is room for them. */
  density = 1,
): PaintLayer | undefined {
  const toDevice = ctx.getTransform?.();
  if (!toDevice || !invert(toDevice)) return undefined;
  const { a, b, c, d, e, f } = toDevice;
  const corners = [[-pad, -pad], [w + pad, -pad], [-pad, h + pad], [w + pad, h + pad]]
    .map(([x, y]) => [left + x, top + y])
    .map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
  // Whole pixels, so that a layer put back in place is not resampled.
  const [x0, y0] = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys))];
  const [dw, dh] = [Math.ceil(Math.max(...xs)) - x0, Math.ceil(Math.max(...ys)) - y0];
  if (!(dw > 0) || !(dh > 0) || !Number.isFinite(dw * dh)) return undefined;
  const scale = Math.min(density, MAX_LAYER_SIDE / dw, MAX_LAYER_SIDE / dh, Math.sqrt(MAX_LAYER_PIXELS / (dw * dh)));
  const blank = blankCanvas(dw * scale, dh * scale);
  if (!blank?.ctx.setTransform) return undefined;
  const fromDevice = { a: scale, b: 0, c: 0, d: scale, e: -x0 * scale, f: -y0 * scale };
  const m = multiply(fromDevice, { a, b, c, d, e, f });
  blank.ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  layerContexts.add(blank.ctx);
  return { ...blank, toDevice: { a, b, c, d, e, f }, fromDevice };
}

/**
 * Put a layer back where it was made: onto the same target, or onto another
 * one that is set up to draw in the same coordinates.
 */
export function drawLayer(ctx: CanvasRenderingContext2D, layer: PaintLayer): void {
  const now = ctx.getTransform();
  const back = invert(layer.toDevice)!;
  const moved = multiply(now, back);
  const same = (['a', 'b', 'c', 'd', 'e', 'f'] as const).every((k) => now[k] === layer.toDevice[k]);
  const place = invert(layer.fromDevice)!;
  const m = same ? place : multiply(moved, place);
  ctx.save();
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  ctx.drawImage(layer.canvas, 0, 0);
  ctx.restore();
}
