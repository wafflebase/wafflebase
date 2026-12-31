/**
 * A simple metafile as SVG, for hosts without a canvas: Node draws it with an
 * SVG rasterizer. Meant for the drawing objects of a Hangul file, which arrive
 * as EMF (`../shape-emf.ts`): lines, arrows, plain filled shapes. Whatever
 * else a metafile holds (text, bitmaps, clips, hatches, records the player
 * does not know) makes it `undefined`, since a part of a picture is worse than
 * the notice that it is missing.
 *
 * SECURITY: the bytes are untrusted. The SVG is made of numbers and
 * `#rrggbb` colours only, of bounded size, with nothing outside its picture,
 * so it can refer to nothing and costs a bounded amount to draw.
 */
import type { DisplayCommand, Path } from './display-list.js';
import { outputSize, parseMetafile } from './index.js';

const MAX_BYTES = 256 * 1024;
const MAX_POINTS = 5000;
/** Dashes of all lines: each costs as much to draw as a line of its own. */
const MAX_DASHES = 20_000;
const MAX_PIXELS = 1024 * 1024;
/** Pixels of the raster per CSS pixel: these are thin lines, and get printed. */
const SCALE = 3;
const COLOR = /^#[0-9a-f]{6}$/i;

export interface DrawingSvg {
  svg: string;
  /** Size of the raster, in pixels, which is also that of the SVG. */
  width: number;
  height: number;
}

/** Metafile `bytes` of type `mime` as SVG, or `undefined` when they are no simple drawing. */
export function drawingSvg(bytes: Uint8Array, mime: string): DrawingSvg | undefined {
  const kind = mime === 'image/emf' ? 'emf' : mime === 'image/wmf' ? 'wmf' : undefined;
  if (!kind || bytes.byteLength > MAX_BYTES) return undefined;
  const list = parseMetafile(bytes, kind);
  if (!list || list.stats.truncated || Object.keys(list.stats.unknown).length > 0) return undefined;
  const size = outputSize(list, { maxPixels: MAX_PIXELS, scale: SCALE });
  if (!size) return undefined;

  const { width, height, pixelScale } = size;
  const { left, top, right, bottom } = list.viewBox;
  const sx = width / (right - left);
  const sy = height / (bottom - top);
  let points = 0;
  let dashes = 0;
  /** `path` in pixels, and how long it is at most. */
  const place = (path: Path): { d: string; length: number } | undefined => {
    let d = '';
    let length = 0;
    let last: [number, number] | undefined;
    for (const [op, ...at] of path) {
      d += op;
      for (let i = 0; i < at.length; i += 2) {
        const x = (at[i] - left) * sx;
        const y = (at[i + 1] - top) * sy;
        // A dashed line far out of the picture would be cut into dashes all the way.
        if (!(++points <= MAX_POINTS && Math.abs(x - width / 2) <= width && Math.abs(y - height / 2) <= height)) return undefined;
        d += `${i > 0 ? ' ' : ''}${round(x)} ${round(y)}`;
        if (last) length += Math.hypot(x - last[0], y - last[1]);
        last = [x, y];
      }
    }
    // Closing it may go all the way back.
    return { d, length: 2 * length };
  };

  const lineScale = Math.sqrt(Math.abs(sx * sy));
  const draw = (cmd: DisplayCommand): string | undefined => {
    if (cmd.kind !== 'path' || cmd.clip?.length || cmd.fill?.hatch !== undefined) return undefined;
    const { fill, stroke } = cmd;
    if ((fill && !COLOR.test(fill.color)) || (stroke && !COLOR.test(stroke.color))) return undefined;
    const placed = place(cmd.path);
    if (!placed) return undefined;
    const { d, length } = placed;
    let attrs = fill ? ` fill="${fill.color}" fill-rule="${fill.rule}"` : ' fill="none"';
    if (stroke) {
      // As the canvas painter: a pixel of the page at least.
      const w = Math.max(stroke.cosmetic ? 0 : stroke.width * lineScale, pixelScale, 1);
      attrs += ` stroke="${stroke.color}" stroke-width="${round(w)}" stroke-linecap="${stroke.cap}" stroke-linejoin="${stroke.join}"`;
      if (stroke.dash) {
        const period = stroke.dash.reduce((sum, v) => sum + round(v * w), 0);
        dashes += (stroke.dash.length * length) / period;
        if (!(dashes <= MAX_DASHES)) return undefined;
      }
      if (stroke.dash) attrs += ` stroke-dasharray="${stroke.dash.map((v) => round(v * w)).join(' ')}"`;
    }
    return `<path d="${d}"${attrs}/>`;
  };

  let body = '';
  for (const cmd of list.commands) {
    const drawn = draw(cmd);
    if (drawn === undefined) return undefined;
    body += drawn;
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`, width, height };
}

const round = (v: number) => Math.round(v * 100) / 100;
