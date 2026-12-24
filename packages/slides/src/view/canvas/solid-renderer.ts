import type { ThemeColor, Theme } from '../../model/theme';
import type { ThreeD } from '../../model/three-d';
import { alphaField, boundsOf } from '../../model/distance-field';
import {
  bakeSolid,
  isSolid,
  isTurned,
  MAX_LIGHT,
  projection,
  type Mirror,
  type Projection,
  type SolidBake,
  type SolidOutline,
} from '../../model/three-d-bake';
import { isWire, wireLines } from '../../model/three-d-wire';
import { recordsLinks } from './link-recorder';
import { blankCanvas, createLayer, drawLayer, type PaintLayer } from './paint-layer';
import { fontsReady, PixelCache } from './pixel-cache';
import { resolveFillStyle } from './render-context';

/**
 * Bevels, depth and camera on a canvas. The light is worked out apart from
 * what is painted (`model/three-d-bake.ts`) and laid over it with blend modes,
 * so that no pixels are read back. Those maps are kept: they take tens of
 * milliseconds, and a slide is repainted for every pointer move.
 */

type Body = (target: CanvasRenderingContext2D) => void;
type Size = { w: number; h: number };

/** A bake as pictures. */
type Solid = Pick<SolidBake, 'x' | 'y' | 'w' | 'h' | 'face' | 'textLight'> & {
  /** Darkens by multiplying, `glare` lightens past the color, `shine` is added. */
  light: HTMLCanvasElement;
  glare?: HTMLCanvasElement;
  shine?: HTMLCanvasElement;
  cover?: HTMLCanvasElement;
  wall?: HTMLCanvasElement;
  contour?: HTMLCanvasElement;
  fronts?: Array<{ z: number; mask: HTMLCanvasElement }>;
};

const pixelsOf = (s: Solid | undefined): number => {
  if (!s) return 0;
  const maps = [s.light, s.glare, s.shine, s.cover, s.wall, s.contour, ...(s.fronts ?? []).map((f) => f.mask)];
  return maps.reduce((n, c) => n + (c ? c.width * c.height : 0), 0);
};

const solids = new PixelCache<Solid | undefined>(pixelsOf);
const painted = new PixelCache<PaintLayer>(({ canvas }) => canvas.width * canvas.height);

function picture(rgba: Uint8ClampedArray, cols: number, rows: number): HTMLCanvasElement | undefined {
  const blank = blankCanvas(cols, rows);
  const image = blank?.ctx.createImageData?.(cols, rows);
  if (!blank || !image) return undefined;
  image.data.set(rgba);
  blank.ctx.putImageData(image, 0, 0);
  return blank.canvas;
}

function toPictures(bake: SolidBake): Solid | undefined {
  const { x, y, w, h, cols, rows, face, textLight } = bake;
  const dark = new Uint8ClampedArray(bake.light.length);
  const glare = new Uint8ClampedArray(bake.light.length);
  let glares = false;
  for (let i = 0; i < dark.length; i++) {
    if (i % 4 === 3) {
      dark[i] = glare[i] = 255;
      continue;
    }
    const light = (bake.light[i] / 255) * MAX_LIGHT;
    dark[i] = Math.min(1, light) * 255;
    // What `color-dodge` divides by: 1 - glare.
    glare[i] = light > 1 ? (1 - 1 / light) * 255 : 0;
    glares ||= glare[i] > 0;
  }
  const map = (rgba: Uint8ClampedArray | undefined) => rgba && picture(rgba, cols, rows);
  const light = map(dark);
  if (!light) return undefined;
  const fronts = bake.fronts?.flatMap(({ z, mask }) => {
    const canvas = map(mask);
    return canvas ? [{ z, mask: canvas }] : [];
  });
  return {
    x, y, w, h, face, textLight, light, fronts,
    glare: glares ? map(glare) : undefined,
    shine: map(bake.shine),
    cover: map(bake.cover),
    wall: map(bake.wall),
    contour: map(bake.contour),
  };
}

/** Cells and fronts of a draft, which has to be ready within a frame. */
const DRAFT = { maxCells: 6000, maxFronts: 2 };

let drafts = false;

/**
 * Paint what is not settled yet, such as a shape while its size is dragged. A
 * solid that has not been baked at that size is baked coarsely, as it takes a
 * bake per frame. What is painted afterwards is baked in full.
 */
export function drafting(paint: () => void): void {
  const before = drafts;
  drafts = true;
  try {
    paint();
  } finally {
    drafts = before;
  }
}

/** What is to be made solid. */
export type SolidSource = {
  /** The outline, or `'painted'` to take that of whatever `body` paints. */
  outline: SolidOutline | 'painted' | undefined;
  /** What the outline depends on; absent when the bake must not be kept. */
  key?: string;
  /** What `body` and `text` paint depends on; absent when the result must not be kept. */
  paintKey?: () => string | undefined;
  /** How far `body` paints beyond the box. */
  overhang: number;
  mirror: Mirror;
  pxPerInch: number;
  /** The color of the sides and of what metal mirrors, unless the settings name one. */
  color?: ThemeColor | string;
  /** Paint the flat element in the coordinates of its box. */
  body: Body;
  /** Paint what stands on its front, without bevels: a shape's text. */
  text?: Body;
};

/**
 * The element as a solid, as a body that can go on any context set up like
 * `ctx`, and how far that paints beyond the box. `undefined` when it is flat
 * or there is no canvas to make it on.
 */
export function solidBody(
  ctx: CanvasRenderingContext2D,
  size: Size,
  threeD: ThreeD | undefined,
  source: SolidSource,
  theme: Theme,
): { body: Body; overhang: number } | undefined {
  const m = ctx.getTransform?.();
  const zoom = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 0;
  if (!(zoom > 0) || recordsLinks(ctx) || !source.outline) return undefined;
  if (threeD && isWire(threeD) && source.outline !== 'painted') return wireBody(size, zoom, threeD, source, source.outline);
  if (!isSolid(threeD)) return undefined;
  // Steps of the zoom share a bake.
  const scale = 2 ** (Math.ceil(Math.log2(zoom) * 2) / 2);
  const rgb = parseColor(resolve(ctx, source.color, theme));
  const settled = source.key !== undefined && fontsReady(solids)
    ? JSON.stringify([source.key, size, threeD, source.mirror, source.pxPerInch, scale, rgb])
    : undefined;
  const draft = drafts && !(settled !== undefined && solids.has(settled));
  const key = draft && settled !== undefined ? `draft ${settled}` : settled;
  let solid = key === undefined ? undefined : solids.get(key);
  if (!solid && !(key !== undefined && solids.has(key))) {
    const outline = source.outline === 'painted' ? paintedOutline(size, scale, source, draft ? DRAFT.maxCells : MAX_PAINTED) : source.outline;
    const bake = outline && bakeSolid(outline, threeD, {
      size, scale, color: rgb, mirror: source.mirror, pxPerInch: source.pxPerInch, ...(draft && DRAFT),
    });
    solid = bake && toPictures(bake);
  }
  if (key !== undefined) solids.keep(key, solid);
  if (!solid) return undefined;
  const paintKey = key !== undefined && fontsReady(painted) ? source.paintKey?.() : undefined;
  // Moved by whole pixels it is the same picture.
  const pixel = [m.a, m.b, m.c, m.d, m.e - Math.floor(m.e), m.f - Math.floor(m.f)].map((v) => v.toFixed(4));
  const layerKey = paintKey !== undefined ? JSON.stringify([key, pixel, theme.colors, paintKey]) : undefined;
  const layer = (layerKey !== undefined ? painted.get(layerKey) : undefined) ??
    compose(ctx, size, zoom, solid, threeD, source, theme, draft);
  if (!layer) return undefined;
  if (layerKey !== undefined) painted.keep(layerKey, layer);
  const { x, y, w, h } = solid;
  return {
    body: (target) => drawLayer(target, layer),
    overhang: Math.max(source.overhang, -x, -y, x + w - size.w, y + h - size.h),
  };
}

/** The edges alone, one slide pixel wide so that a thumbnail and a PDF show them alike, and the text. */
function wireBody(
  size: Size, zoom: number, threeD: ThreeD, { mirror, pxPerInch, text, overhang }: SolidSource, outline: SolidOutline,
): { body: Body; overhang: number } | undefined {
  const lines = wireLines(outline, threeD, size, pxPerInch, mirror);
  const box = boundsOf(lines);
  if (!box) return undefined;
  const camera = projection(threeD.scene, size, pxPerInch, mirror);
  const letters = text && !(camera.frontal && camera.parallel) ? flatPicture(size, overhang, zoom, text) : undefined;
  return {
    body: (target) => {
      target.save();
      target.lineWidth = 1;
      target.strokeStyle = '#000000';
      target.beginPath();
      for (const line of lines) line.forEach((p, i) => (i ? target.lineTo(p.x, p.y) : target.moveTo(p.x, p.y)));
      target.stroke();
      target.restore();
      if (letters) drawPlane(target, letters, camera, threeD.shape?.z ?? 0);
      else text?.(target);
    },
    overhang: Math.max(overhang, 1 - box.x0, 1 - box.y0, 1 + box.x1 - size.w, 1 + box.y1 - size.h),
  };
}

const resolve = (ctx: CanvasRenderingContext2D, color: ThemeColor | string | undefined, theme: Theme): string | undefined => {
  if (color === undefined) return undefined;
  const style = typeof color === 'string' ? color : resolveFillStyle(ctx, color, theme, 1, 1);
  return typeof style === 'string' ? style : undefined;
};

function parseColor(css: string | undefined): [number, number, number] | undefined {
  const hex = css && /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(css);
  if (hex) return [1, 2, 3].map((i) => parseInt(hex[i], 16) / 255) as [number, number, number];
  const rgb = css && /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(css);
  return rgb ? ([1, 2, 3].map((i) => Number(rgb[i]) / 255) as [number, number, number]) : undefined;
}

/** Painted text may be this many pixels large when its outline is taken. */
const MAX_PAINTED = 250_000;

/** The outline of whatever is painted. Its own canvas: a picture there from elsewhere forbids reading. */
function paintedOutline(
  { w, h }: Size, scale: number, { body, overhang }: SolidSource, most: number,
): SolidOutline | undefined {
  const [bw, bh] = [w + 2 * overhang, h + 2 * overhang];
  const k = Math.min(scale, Math.sqrt(most / (bw * bh)));
  const blank = blankCanvas(bw * k, bh * k);
  if (!blank?.ctx.getImageData) return undefined;
  const { canvas: { width: cols, height: rows }, ctx } = blank;
  ctx.setTransform(k, 0, 0, k, overhang * k, overhang * k);
  body(ctx);
  try {
    const { data } = ctx.getImageData(0, 0, cols, rows);
    const cell = 1 / k;
    return { field: alphaField((i) => data[4 * i + 3], { x: cell / 2 - overhang, y: cell / 2 - overhang, cell, cols, rows }) };
  } catch {
    return undefined;
  }
}

function compose(
  ctx: CanvasRenderingContext2D,
  size: Size,
  zoom: number,
  solid: Solid,
  threeD: ThreeD,
  { body, text, overhang, mirror, pxPerInch, color }: SolidSource,
  theme: Theme,
  draft: boolean,
): PaintLayer | undefined {
  const { x, y, w, h } = solid;
  const box = solid.fronts ? { x, y, w, h } : {
    x: Math.min(x, -overhang), y: Math.min(y, -overhang),
    w: Math.max(x + w, size.w + overhang) - Math.min(x, -overhang),
    h: Math.max(y + h, size.h + overhang) - Math.min(y, -overhang),
  };
  const layer = createLayer(ctx, box, 0);
  if (!layer) return undefined;
  const lay = (to: CanvasRenderingContext2D, map: HTMLCanvasElement, op: GlobalCompositeOperation) => {
    to.save();
    to.globalCompositeOperation = op;
    to.drawImage(map, x, y, w, h);
    to.restore();
  };
  /** What `paint` leaves inside `mask`, laid on `to`. */
  const inlay = (to: PaintLayer, mask: HTMLCanvasElement, paint: Body) => {
    const part = createLayer(ctx, box, 0);
    if (!part) return;
    paint(part.ctx);
    lay(part.ctx, mask, 'destination-in');
    drawLayer(to.ctx, part);
  };
  const tint = (style: string): Body => (to) => {
    to.fillStyle = style;
    to.fillRect(box.x, box.y, box.w, box.h);
  };
  const { depthColor, contourColor } = threeD.shape ?? {};
  const camera = solid.fronts && projection(threeD.scene, size, pxPerInch, mirror);
  if (camera && solid.fronts) {
    const flat = flatPicture(size, overhang, zoom, body);
    if (!flat) return undefined;
    // Whole first, for the edges of the masks to have something under them.
    drawPlane(layer.ctx, flat, camera, solid.fronts[0].z);
    for (const { z, mask } of solid.fronts) inlay(layer, mask, (to) => drawPlane(to, flat, camera, z));
    if (solid.wall) {
      const side = resolve(ctx, depthColor ?? color, theme);
      inlay(layer, solid.wall, side ? tint(side) : (to) => {
        // The rim of the front, all the way down.
        const depth = (threeD.shape?.depth ?? 0) + (threeD.shape?.bevelBottom?.h ?? 0);
        const [a, b] = [camera.project(0, 0, 0), camera.project(0, 0, -depth)];
        const steps = Math.max(1, Math.min(draft ? DRAFT_SIDES : MAX_SIDES, Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) * zoom)));
        const front = threeD.shape?.z ?? 0;
        for (let i = 0; i <= steps; i++) drawPlane(to, flat, camera, front - depth * (1 - i / steps), SIDE_MESH);
      });
    }
  } else {
    body(layer.ctx);
  }

  const lit = blankCanvas(layer.canvas.width, layer.canvas.height);
  if (!lit) return undefined;
  // Opaque, so that the light does not show through the soft edges. They come back below.
  for (let i = 0; i < 6; i++) lit.ctx.drawImage(i ? lit.canvas : layer.canvas, 0, 0);
  lit.ctx.setTransform(layer.ctx.getTransform());
  lay(lit.ctx, solid.light, 'multiply');
  if (solid.glare) lay(lit.ctx, solid.glare, 'color-dodge');
  if (solid.shine) lay(lit.ctx, solid.shine, 'lighter');
  layer.ctx.save();
  layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
  layer.ctx.globalCompositeOperation = 'source-in';
  layer.ctx.drawImage(lit.canvas, 0, 0);
  layer.ctx.restore();

  if (solid.contour) inlay(layer, solid.contour, tint(resolve(ctx, contourColor, theme) ?? '#000000'));
  if (solid.cover) lay(layer.ctx, solid.cover, 'destination-in');
  if (text) {
    if (!camera) text(layer.ctx);
    // Seen from behind, the solid hides it.
    else if (camera.sight(size.w / 2, size.h / 2).along[2] > 0) {
      const flat = flatPicture(size, overhang, zoom, (to) => {
        text(to);
        to.globalCompositeOperation = 'source-atop';
        to.fillStyle = `rgba(0, 0, 0, ${1 - solid.textLight})`;
        to.fillRect(-overhang, -overhang, size.w + 2 * overhang, size.h + 2 * overhang);
      });
      if (flat) drawPlane(layer.ctx, flat, camera, solid.face);
    }
  }
  return layer;
}

/** Copies of the front that make up a side without a color of its own. */
const MAX_SIDES = 48;
const DRAFT_SIDES = 8;

type Flat = { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number };

const MAX_FLAT_SIDE = 4096;

function flatPicture({ w, h }: Size, overhang: number, zoom: number, body: Body): Flat | undefined {
  const [bw, bh] = [w + 2 * overhang, h + 2 * overhang];
  const k = Math.min(zoom, MAX_FLAT_SIDE / bw, MAX_FLAT_SIDE / bh);
  const blank = blankCanvas(bw * k, bh * k);
  if (!blank) return undefined;
  blank.ctx.setTransform(k, 0, 0, k, overhang * k, overhang * k);
  body(blank.ctx);
  return { canvas: blank.canvas, x: -overhang, y: -overhang, w: blank.canvas.width / k, h: blank.canvas.height / k };
}

/** Squares along each side of a plane in perspective, which no matrix of a canvas can show. */
const MESH = 10;
/** Enough for the rims of {@link MAX_SIDES} copies. */
const SIDE_MESH = 3;

/** Draw a flat picture where the camera shows the plane `z`. */
function drawPlane(to: CanvasRenderingContext2D, flat: Flat, camera: Projection, z: number, squares = MESH): void {
  const { canvas, x, y, w, h } = flat;
  const patch = (x0: number, y0: number, x1: number, y1: number, half?: 0 | 1) => {
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const;
    const [i, j, k] = half ? [2, 3, 1] : [0, 1, 3];
    const [o, p, q] = [i, j, k].map((c) => camera.project(corners[c][0], corners[c][1], z));
    const [dx, dy] = [corners[j][0] - corners[i][0], corners[k][1] - corners[i][1]];
    const [a, b, c, d] = [(p.x - o.x) / dx, (p.y - o.y) / dx, (q.x - o.x) / dy, (q.y - o.y) / dy];
    to.save();
    to.transform(a, b, c, d, o.x - a * corners[i][0] - c * corners[i][1], o.y - b * corners[i][0] - d * corners[i][1]);
    if (half !== undefined) {
      to.beginPath();
      for (const n of [i, j, k]) to.lineTo(corners[n][0], corners[n][1]);
      to.closePath();
      to.clip();
    }
    to.drawImage(canvas, x, y, w, h);
    to.restore();
  };
  if (camera.parallel) return patch(x, y, x + w, y + h);
  const mesh = createLayer(to, planeBox(flat, camera, z), 1);
  if (!mesh) return;
  const [target, before] = [mesh.ctx, to];
  target.globalCompositeOperation = 'lighter';
  to = target;
  for (let r = 0; r < squares; r++) {
    for (let c = 0; c < squares; c++) {
      const [x0, y0] = [x + (w * c) / squares, y + (h * r) / squares];
      patch(x0, y0, x0 + w / squares, y0 + h / squares, 0);
      patch(x0, y0, x0 + w / squares, y0 + h / squares, 1);
    }
  }
  drawLayer(before, mesh);
}

function planeBox({ x, y, w, h }: Flat, camera: Projection, z: number): { x: number; y: number; w: number; h: number } {
  const at = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => camera.project(px, py, z));
  const [xs, ys] = [at.map((p) => p.x), at.map((p) => p.y)];
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

/** Text that faces the viewer in a turned group: `place` takes its box into the group's. */
export type StandingText = {
  place: { a: number; b: number; c: number; d: number; tx: number; ty: number };
  size: Size;
  /** Its height above the group. */
  z: number;
  paint: Body;
};

/**
 * A group in front of a turned camera, which shows its members on one plane.
 * They have no light, as they are not one solid. Text that is to stand is left
 * out by `body` and noted, and drawn where the camera shows its middle.
 */
export function planeBody(
  ctx: CanvasRenderingContext2D,
  size: Size,
  threeD: ThreeD | undefined,
  { body, overhang, mirror, pxPerInch }: Pick<SolidSource, 'overhang' | 'mirror' | 'pxPerInch'> & {
    body: (target: CanvasRenderingContext2D, standing: StandingText[]) => void;
  },
): { body: Body; overhang: number } | undefined {
  const m = ctx.getTransform?.();
  const zoom = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 0;
  if (!(zoom > 0) || recordsLinks(ctx) || !isTurned(threeD?.scene)) return undefined;
  const camera = projection(threeD!.scene, size, pxPerInch, mirror);
  const texts: StandingText[] = [];
  const flat = flatPicture(size, overhang, zoom, (to) => body(to, texts));
  if (!flat) return undefined;
  const box = planeBox(flat, camera, 0);
  return {
    body: (target) => {
      drawPlane(target, flat, camera, 0);
      for (const { place: { a, b, c, d, tx, ty }, size: { w, h }, z, paint } of texts) {
        const [x, y] = [a * (w / 2) + c * (h / 2) + tx, b * (w / 2) + d * (h / 2) + ty];
        const to = camera.project(x, y, z);
        target.save();
        target.transform(a, b, c, d, tx + to.x - x, ty + to.y - y);
        paint(target);
        target.restore();
      }
    },
    overhang: Math.max(overhang, -box.x, -box.y, box.x + box.w - size.w, box.y + box.h - size.h),
  };
}
