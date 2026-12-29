/** Where the pixels of a canvas lie: user `v` is at `v * scale + x` (or `+ y`). */
export interface DevicePixels { scale: number; x: number; y: number }

/** Undefined when the canvas is turned or stretched, or has no matrix (tests). */
export function devicePixels(ctx: CanvasRenderingContext2D): DevicePixels | undefined {
  const m = ctx.getTransform?.();
  if (!m || m.b !== 0 || m.c !== 0 || !(m.a > 0) || m.a !== m.d) return undefined;
  return { scale: m.a, x: m.e, y: m.f };
}

type Line = [x1: number, y1: number, x2: number, y2: number];
type Box = [x: number, y: number, width: number, height: number];

/**
 * The strokes of an edge as whole device pixels, never fewer than one each, as
 * PDF viewers draw them. Hangul's 0.12 mm line is half a pixel wide: antialiased
 * over a pixel boundary, a black one reads as a pale gray. `gap` parts the two
 * lines of a double edge and is never lost. A slanted line only gets the least
 * width and gap.
 */
export function pixelStrokes(
  px: DevicePixels, width: number, gap: number | undefined, [x1, y1, x2, y2]: Line,
): { width: number; lines: Line[] } {
  const flat = y1 === y2;
  if (!flat && x1 !== x2) {
    const own = Math.max(width, 1 / px.scale);
    const half = gap === undefined ? 0 : (own + Math.max(gap, 1 / px.scale)) / 2;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const [dx, dy] = [(-(y2 - y1) / len) * half, ((x2 - x1) / len) * half];
    const line = (side: number): Line => [x1 + dx * side, y1 + dy * side, x2 + dx * side, y2 + dy * side];
    return { width: own, lines: half ? [line(-1), line(1)] : [[x1, y1, x2, y2]] };
  }
  const pixels = (v: number) => Math.max(1, Math.round(v * px.scale));
  const thick = pixels(width);
  const step = gap === undefined ? 0 : thick + pixels(gap);
  const [across, along] = flat ? [px.y, px.x] : [px.x, px.y];
  const first = Math.round((flat ? y1 : x1) * px.scale + across - (step + thick) / 2);
  const middles = (step ? [first, first + step] : [first]).map((v) => (v + thick / 2 - across) / px.scale);
  // From the pixel a hairline at one end takes to the one at the other, so
  // that corners close.
  const start = (v: number) => (Math.round(v * px.scale + along - 0.5) - along) / px.scale;
  const end = (v: number) => start(v) + 1 / px.scale;
  return {
    width: thick / px.scale,
    lines: middles.map((m) => (flat ? [start(x1), m, end(x2), m] : [m, start(y1), m, end(y2)])),
  };
}

/** A box with its sides on the nearest pixel boundaries: neighbours still meet. */
export function snapBox(px: DevicePixels, x: number, y: number, width: number, height: number): Box {
  const snap = (v: number, origin: number) => (Math.round(v * px.scale + origin) - origin) / px.scale;
  const [left, top] = [snap(x, px.x), snap(y, px.y)];
  return [left, top, snap(x + width, px.x) - left, snap(y + height, px.y) - top];
}

/** The rows of whole pixels a box touches, with the one a hairline on its lower edge takes. */
export function coverPixels(px: DevicePixels, x: number, y: number, width: number, height: number): Box {
  const top = Math.floor(y * px.scale + px.y);
  const bottom = Math.floor((y + height) * px.scale + px.y) + 1;
  return [x, (top - px.y) / px.scale, width, (bottom - top) / px.scale];
}
