import { crc32, deflateSync } from 'node:zlib';
import {
  bakeSolid,
  invert,
  isSolid,
  isTurned,
  isWire,
  MAX_LIGHT,
  pictureOutline,
  projection,
  readThreeD,
  sideColor,
  solidOutline,
  wireLines,
} from '@wafflebase/slides';
import type {
  Affine,
  Element,
  Frame,
  Projection,
  SolidBake,
  SolidOutline,
  TextBody,
  ThreeD,
} from '@wafflebase/slides';
import { resolvePaint } from './color';
import { MASK_COST, matrix, spendRaster, type EffectContext } from './effects';
import { addDef } from './paint';
import { attrs, n } from './svg';

/**
 * Bevels, depth and cameras, as `solid-renderer.ts` of the slides package
 * draws them: the same light maps, laid over the element with blend modes.
 * Text has no outline here, so solid letters get depth and camera but no light.
 */

export interface SolidContext extends EffectContext {
  /** Deck font pre-scale, which is its pixels per inch over 96. */
  fontScale: number;
  stats: EffectContext['stats'] & { solidCells: number };
  textBudget: { markup: number };
  /** Inside a turned group: text that is not to turn with it. */
  standing?: StandingText[];
}

/** A text facing the viewer, its markup in the coordinates `frame` is in. */
export type StandingText = { markup: string; frame: Frame; z: number };

/** Pixels of one element's light, and of all: about 0.5 s on the event loop. */
const MAX_CELLS = 40_000;
const MAX_SCENE_CELLS = 300_000;
/** What those of an element seen from the front cost, next to a turned one. */
const FRONTAL = 0.2;
const MAX_FRONTS = 3;
/** Copies of the front that make up a side without a color. */
const SIDES = 8;
/** Squares along each side of a plane in perspective. */
const MESH = 2;
const PREFIX = 'solid';

type Size = { w: number; h: number };
type Drawn = { markup: string; overhang: number };

/** Keeps `paint` for `copies` more uses; `undefined` when they cost too much. */
function reuse(
  paint: string,
  copies: number,
  size: Size,
  ctx: SolidContext,
): string | undefined {
  const { textBudget } = ctx;
  if (paint.length * copies > textBudget.markup) return undefined;
  if (!spendRaster(ctx, copies * (MASK_COST / 3), size)) return undefined;
  textBudget.markup -= paint.length * copies;
  const used = [...ctx.defs.keys()].filter((k) => k.startsWith(PREFIX)).length;
  const id = `${PREFIX}${used}`;
  ctx.defs.set(id, `<g ${attrs({ id })}>${paint}</g>`);
  return `<use ${attrs({ href: `#${id}` })}/>`;
}

const group = (own: Record<string, string | undefined>, body: string) =>
  `<g ${attrs(own)}>${body}</g>`;

/** An affine through three corners of a `w × h` patch at `x`, `y`. */
function patch(
  camera: Projection,
  z: number,
  x: number,
  y: number,
  w: number,
  h: number,
): Affine {
  const [o, p, q] = [
    camera.project(x, y, z),
    camera.project(x + w, y, z),
    camera.project(x, y + h, z),
  ];
  const [a, b] = [(p.x - o.x) / w, (p.y - o.y) / w];
  const [c, d] = [(q.x - o.x) / h, (q.y - o.y) / h];
  return { a, b, c, d, e: o.x - a * x - c * y, f: o.y - b * x - d * y };
}

/** `paint` where the camera shows the plane `z`; `over` is what it covers. */
function plane(
  paint: string,
  camera: Projection,
  z: number,
  { w, h }: Size,
  over: number,
  ctx: SolidContext,
  squares = MESH,
): string {
  if (camera.parallel || squares === 1) {
    const m = patch(camera, z, 0, 0, w, h);
    return group({ transform: matrix(m) }, paint);
  }
  const [dw, dh] = [(w + 2 * over) / squares, (h + 2 * over) / squares];
  let out = '';
  for (let i = 0; i < 2 * squares * squares; i++) {
    const c = (i >> 1) % squares;
    const r = Math.floor((i >> 1) / squares);
    const [x, y] = [c * dw - over, r * dh - over];
    const [x1, y1] = [x + dw, y + dh];
    const upper = i % 2 === 0;
    const m = upper
      ? patch(camera, z, x, y, dw, dh)
      : patch(camera, z, x1, y1, -dw, -dh);
    const corners = upper ? [x, y, x1, y, x, y1] : [x1, y1, x, y1, x1, y];
    const d = `M${corners.map(n).join(' ')}Z`;
    const clip = addDef(
      ctx.defs,
      (id) =>
        `<clipPath ${attrs({ id })}><path ${attrs({ d, 'shape-rendering': 'crispEdges' })}/></clipPath>`,
    );
    out += group({ transform: matrix(m) }, group({ 'clip-path': clip }, paint));
  }
  return out;
}

const mirrored = (outline: SolidOutline, { w, h, flipH, flipV }: Frame) =>
  !('loops' in outline) || (!flipH && !flipV)
    ? outline
    : {
        ...outline,
        loops: outline.loops.map((loop) =>
          loop.map((p) => ({
            x: flipH ? w - p.x : p.x,
            y: flipV ? h - p.y : p.y,
          })),
        ),
      };

/**
 * An element, `body` with `text` on it, as a solid in its own coordinates.
 * `undefined` when it is flat or the scene cannot afford more.
 */
export function solidElement(
  el: Extract<Element, { type: 'shape' | 'text' | 'image' }>,
  body: string,
  text: string,
  overhang: number,
  ctx: SolidContext,
): Drawn | undefined {
  const threeD = readThreeD(el.data.effects?.threeD);
  const size = { w: el.frame.w, h: el.frame.h };
  if (!threeD || !(size.w > 0) || !(size.h > 0)) return undefined;
  if (!body)
    return isSolid(threeD)
      ? turned(text, threeD.scene, size, overhang, ctx)
      : undefined;
  const outline =
    el.type === 'image'
      ? pictureOutline(el.data, size)
      : solidOutline(
          el.type === 'shape' ? el.data : { ...el.data, kind: 'rect' },
          size,
        );
  if (!outline) return undefined;
  return solidPaint(
    {
      threeD,
      size,
      outline: mirrored(outline, el.frame),
      side: el.type === 'image' ? el.data.stroke?.color : sideColor(el.data),
      fill: el.type === 'image' ? undefined : el.data.fill,
    },
    body,
    text,
    overhang,
    ctx,
  );
}

type SolidPaint = {
  threeD: ThreeD;
  /** The box the scene is centered on, at the origin. */
  size: Size;
  outline: SolidOutline;
  /** The color of the sides unless the settings name one; none repeats the rim. */
  side?: unknown;
  /** What most of the light falls on. */
  fill?: unknown;
};

/** The edges alone, one pixel of the deck wide, and the text. */
function wireframe(
  { threeD, size, outline }: SolidPaint,
  text: string,
  overhang: number,
  ctx: SolidContext,
): Drawn | undefined {
  const lines = wireLines(outline, threeD, size, pxPerInch(ctx));
  const points = lines.reduce((sum, line) => sum + line.length, 0);
  if (!points) return undefined;
  if (points > MAX_WIRE_POINTS) {
    ctx.stats.effectsSkipped += 1;
    return undefined;
  }
  const d = lines
    .map((line) => `M${line.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}`)
    .join('');
  const camera = projection(threeD.scene, size, pxPerInch(ctx));
  const letters =
    text && !camera.frontal
      ? reuse(text, camera.parallel ? 1 : 2 * MESH * MESH, size, ctx)
      : undefined;
  const reach = lines
    .flat()
    .reduce(
      (most, p) => Math.max(most, -p.x, -p.y, p.x - size.w, p.y - size.h),
      0,
    );
  return {
    markup:
      `<path ${attrs({ d, fill: 'none', stroke: '#000000', 'stroke-width': 1 })}/>` +
      (letters
        ? plane(letters, camera, threeD.shape?.z ?? 0, size, overhang, ctx)
        : text),
    overhang: Math.max(overhang, reach + 1),
  };
}

const MAX_WIRE_POINTS = 5_000;

/** `body`, painted in a box at the origin, as a solid with `text` on it. */
export function solidPaint(
  paint: SolidPaint,
  body: string,
  text: string,
  overhang: number,
  ctx: SolidContext,
): Drawn | undefined {
  const { threeD, size, outline } = paint;
  if (isWire(threeD)) return wireframe(paint, text, overhang, ctx);
  if (!isSolid(threeD)) return undefined;
  const side = resolvePaint(threeD.shape?.depthColor ?? paint.side, ctx.theme);
  const fill = resolvePaint(paint.fill, ctx.theme);
  const maps = bake(outline, threeD, size, side?.color, fill?.color, ctx);
  if (!maps) return undefined;
  const { x, y, w, h, fronts, wall, contour } = maps;
  const camera = fronts && projection(threeD.scene, size, pxPerInch(ctx));
  const triangles = camera && !camera.parallel ? 2 * MESH * MESH : 1;
  const sides = wall && !side ? SIDES : 0;
  const copies = (fronts?.length ?? 1) * triangles + sides;
  const once = reuse(body, copies, { w, h }, ctx);
  if (!once) return undefined;
  const at = { x, y, width: w, height: h, preserveAspectRatio: 'none' };
  const map = (href: string, blend?: string) =>
    `<image ${attrs({ ...at, href, style: blend && `mix-blend-mode:${blend}` })}/>`;
  const mask = (inner: string) => {
    const area = areaOf(x, y, w, h, size, overhang);
    return addDef(
      ctx.defs,
      (id) =>
        `<mask ${attrs({ id, maskUnits: 'userSpaceOnUse', ...area, 'mask-type': 'alpha' })}>${inner}</mask>`,
    );
  };
  let front = once;
  if (camera) {
    // The lowest whole, for the edges of the masks to have something under them.
    front = fronts
      .map(({ z, mask: part }, i) => {
        const shown = plane(once, camera, z, size, overhang, ctx);
        return i ? group({ mask: mask(map(part)) }, shown) : shown;
      })
      .join('');
    if (wall && side) {
      front += group(
        { mask: mask(map(wall)) },
        `<rect ${attrs({ x, y, width: w, height: h, fill: side.color })}/>`,
      );
    } else if (wall) {
      const { z = 0, depth = 0, bevelBottom } = threeD.shape ?? {};
      const down = depth + (bevelBottom?.h ?? 0);
      const rims = Array.from({ length: SIDES }, (_, i) =>
        plane(
          once,
          camera,
          z - down * (1 - (i + 1) / SIDES),
          size,
          overhang,
          ctx,
          1,
        ),
      );
      front += group({ mask: mask(map(wall)) }, rims.join(''));
    }
  }
  // Behind an opaque front, `cover` alone gives a turned solid its edges.
  const own = !camera || (fill?.opacity ?? 0) < 1;
  const flat = reuse(front, own ? 2 : 1, { w, h }, ctx);
  if (!flat) return undefined;
  // Opaque up to its edges, where the light would show through; the mask below
  // makes them soft again.
  const region = {
    filterUnits: 'userSpaceOnUse',
    ...areaOf(x, y, w, h, size, overhang),
  };
  const solidify = addDef(
    ctx.defs,
    (id) =>
      `<filter ${attrs({ id, ...region, 'color-interpolation-filters': 'sRGB' })}><feComponentTransfer><feFuncA type="linear" slope="64"/></feComponentTransfer></filter>`,
  );
  const lit =
    group({ filter: solidify }, flat) +
    map(maps.light, 'multiply') +
    (maps.glare ? map(maps.glare, 'color-dodge') : '') +
    (maps.shine ? map(maps.shine, 'screen') : '');
  let markup = group({ style: 'isolation:isolate' }, lit);
  if (own) markup = group({ mask: mask(flat) }, markup);
  if (contour) {
    const line = resolvePaint(threeD.shape?.contourColor, ctx.theme)?.color;
    markup += group(
      { mask: mask(map(contour)) },
      `<rect ${attrs({ x, y, width: w, height: h, fill: line ?? '#000000' })}/>`,
    );
  }
  if (maps.cover) markup = group({ mask: mask(map(maps.cover)) }, markup);
  if (text && !camera) markup += text;
  else if (text && camera!.sight(size.w / 2, size.h / 2).along[2] > 0) {
    const letters = reuse(text, triangles, size, ctx);
    if (letters) {
      const l = maps.textLight;
      const dim = `<feColorMatrix values="${l} 0 0 0 0 0 ${l} 0 0 0 0 0 ${l} 0 0 0 0 0 1 0"/>`;
      const filter = addDef(
        ctx.defs,
        (id) =>
          `<filter ${attrs({ id, ...region, 'color-interpolation-filters': 'sRGB' })}>${dim}</filter>`,
      );
      markup += group(
        { filter: l < 1 ? filter : undefined },
        plane(letters, camera!, maps.face, size, overhang, ctx),
      );
    }
  }
  return {
    markup,
    overhang: Math.max(overhang, -x, -y, x + w - size.w, y + h - size.h),
  };
}

/** The maps of a solid and the flat element, both. */
function areaOf(
  x: number,
  y: number,
  w: number,
  h: number,
  size: Size,
  overhang: number,
) {
  const [x0, y0] = [Math.min(x, -overhang), Math.min(y, -overhang)];
  return {
    x: x0,
    y: y0,
    width: Math.max(x + w, size.w + overhang) - x0,
    height: Math.max(y + h, size.h + overhang) - y0,
  };
}

const pxPerInch = ({ fontScale }: Pick<SolidContext, 'fontScale'>) =>
  96 * fontScale;

/** Something flat, `body`, in front of a turned camera. */
function turned(
  body: string,
  scene: ThreeD['scene'],
  size: Size,
  overhang: number,
  ctx: SolidContext,
): Drawn | undefined {
  if (!isTurned(scene) || !(size.w > 0) || !(size.h > 0)) return undefined;
  const camera = projection(scene, size, pxPerInch(ctx));
  const once = reuse(body, camera.parallel ? 1 : 2 * MESH * MESH, size, ctx);
  if (!once) return undefined;
  const corners = [
    [0, 0],
    [size.w, 0],
    [0, size.h],
    [size.w, size.h],
  ].map(([x, y]) => camera.project(x, y, 0));
  const reach = corners.flatMap((p) => [
    -p.x,
    -p.y,
    p.x - size.w,
    p.y - size.h,
  ]);
  return {
    markup: plane(once, camera, 0, size, overhang, ctx),
    overhang: overhang + Math.max(0, ...reach),
  };
}

/** A group, whose `body` is in the coordinates `frame` is in, before its camera. */
export function turnedGroup(
  body: string,
  frame: Frame,
  effects: { threeD?: unknown } | undefined,
  overhang: number,
  ctx: SolidContext,
  standing: readonly StandingText[] = [],
): Drawn | undefined {
  const scene =
    body || standing.length ? readThreeD(effects?.threeD)?.scene : undefined;
  if (!scene) return undefined;
  const { x, y, w, h, rotation = 0 } = frame;
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  const place: Affine = {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    e: x + w / 2 - (cos * w) / 2 + (sin * h) / 2,
    f: y + h / 2 - (sin * w) / 2 - (cos * h) / 2,
  };
  const back = invert(place)!;
  const local = group({ transform: matrix(back) }, body);
  const drawn = turned(local, scene, { w, h }, overhang, ctx);
  if (!drawn) return undefined;
  const camera = projection(scene, { w, h }, pxPerInch(ctx));
  const texts = standing.map(({ markup, frame: f, z }) => {
    // Where the camera shows the middle of its box.
    const middle = apply(back, f.x + f.w / 2, f.y + f.h / 2);
    const seen = camera.project(middle.x, middle.y, z);
    const to = apply(place, seen.x, seen.y);
    const [dx, dy] = [to.x - f.x - f.w / 2, to.y - f.y - f.h / 2];
    return group({ transform: `translate(${n(dx)} ${n(dy)})` }, markup);
  });
  return {
    ...drawn,
    markup: group({ transform: matrix(place) }, drawn.markup) + texts.join(''),
  };
}

const apply = ({ a, b, c, d, e, f }: Affine, x: number, y: number) => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
});

/** Solid letters: turned, with sides that are darker copies, unlit. */
export function solidText(
  text: string,
  body: TextBody | undefined,
  size: Size,
  overhang: number,
  ctx: SolidContext,
): string {
  const threeD = text ? readThreeD(body?.threeD) : undefined;
  if (!isSolid(threeD) || !(size.w > 0) || !(size.h > 0)) return text;
  if (threeD.shape?.bevelTop || threeD.shape?.contour) {
    ctx.stats.effectsSkipped += 1;
  }
  const camera = projection(threeD.scene, size, pxPerInch(ctx));
  const { depth = 0, z = 0 } = threeD.shape ?? {};
  const triangles = camera.parallel ? 1 : 2 * MESH * MESH;
  const sides = depth ? 2 * SIDES : 0;
  const once = reuse(text, triangles + sides, size, ctx);
  if (!once) return text;
  let rims = '';
  for (let i = 0; i < sides; i++) {
    rims += plane(
      once,
      camera,
      z - depth * (1 - i / sides),
      size,
      overhang,
      ctx,
      1,
    );
  }
  if (rims) {
    // As dark as a side away from the light.
    const tone = resolvePaint(threeD.shape?.depthColor, ctx.theme)?.color;
    const steps = tone
      ? `<feFlood flood-color="${tone}"/><feComposite in2="SourceAlpha" operator="in"/>`
      : `<feColorMatrix values=".5 0 0 0 0 0 .5 0 0 0 0 0 .5 0 0 0 0 0 1 0"/>`;
    const filter = addDef(
      ctx.defs,
      (id) =>
        `<filter ${attrs({ id, 'color-interpolation-filters': 'sRGB' })}>${steps}</filter>`,
    );
    rims = group({ filter }, rims);
  }
  return rims + plane(once, camera, z, size, overhang, ctx);
}

/** The maps of a {@link SolidBake} as `data:` URIs. */
type Maps = Pick<SolidBake, 'x' | 'y' | 'w' | 'h' | 'face' | 'textLight'> & {
  light: string;
  glare?: string;
  shine?: string;
  cover?: string;
  wall?: string;
  contour?: string;
  fronts?: Array<{ z: number; mask: string }>;
};

/** A view is built twice, first to find its pictures. */
const recent = new Map<string, Maps>();
const MAX_RECENT = 32;

function bake(
  outline: SolidOutline,
  threeD: ThreeD,
  size: Size,
  color: string | undefined,
  /** What most of the light falls on. */
  body: string | undefined,
  ctx: SolidContext,
): Maps | undefined {
  const { scene, shape } = threeD;
  const camera = projection(scene, size, pxPerInch(ctx));
  const plain = camera.frontal && !shape?.depth;
  const cost = MAX_CELLS * (plain ? FRONTAL : 1);
  if (ctx.stats.solidCells + cost > MAX_SCENE_CELLS) {
    ctx.stats.effectsSkipped += 1;
    return undefined;
  }
  // Drawn at up to 1600 px across; two pixels of that are enough for light.
  const scale = Math.min(1, 1600 / ctx.view.w);
  const key = JSON.stringify([
    outline,
    threeD,
    size,
    color,
    body,
    scale,
    ctx.fontScale,
  ]);
  let maps = recent.get(key);
  if (!maps) {
    const solid = bakeSolid(outline, threeD, {
      size,
      pxPerInch: pxPerInch(ctx),
      scale,
      color: toRgb(color),
      maxCells: MAX_CELLS,
      maxFronts: camera.parallel ? MAX_FRONTS : 2,
    });
    if (!solid) return undefined;
    maps = encode(solid, toRgb(body));
    recent.set(key, maps);
    const [oldest] = recent.keys();
    if (recent.size > MAX_RECENT) recent.delete(oldest);
  }
  ctx.stats.solidCells += cost;
  return maps;
}

type Rgb = [number, number, number];

function toRgb(color: string | undefined): Rgb | undefined {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color ?? '');
  return hex
    ? ([1, 2, 3].map((i) => parseInt(hex[i], 16) / 255) as Rgb)
    : undefined;
}

function encode(solid: SolidBake, body: Rgb | undefined): Maps {
  const { x, y, w, h, cols, rows, face, textLight } = solid;
  const uri = (rgba: Uint8ClampedArray | undefined) =>
    rgba && `data:image/png;base64,${png(rgba, cols, rows).toString('base64')}`;
  const light = solid.light.map((v, i) =>
    i % 4 === 3 ? 255 : Math.min(255, v * MAX_LIGHT),
  );
  const glare = solid.light.map((v, i) => {
    const amount = (v / 255) * MAX_LIGHT;
    return i % 4 === 3 ? 255 : amount > 1 ? (1 - 1 / amount) * 255 : 0;
  });
  // SVG screens where the canvas adds, which falls short by the share the
  // color has already.
  const shine = solid.shine?.map((v, i) => {
    if (i % 4 === 3 || !body) return v;
    const lit = (body[i % 4] * solid.light[i] * MAX_LIGHT) / 255;
    return lit < 1 ? v / (1 - lit) : 255;
  });
  return {
    x,
    y,
    w,
    h,
    face,
    textLight,
    light: uri(light)!,
    glare: glare.some((v, i) => i % 4 < 3 && v > 0) ? uri(glare) : undefined,
    shine: uri(shine),
    cover: uri(solid.cover),
    wall: uri(solid.wall),
    contour: uri(solid.contour),
    fronts: solid.fronts?.map(({ z, mask }) => ({ z, mask: uri(mask)! })),
  };
}

/** An 8-bit RGBA PNG. */
function png(rgba: Uint8ClampedArray, cols: number, rows: number): Buffer {
  const raw = Buffer.alloc(rows * (cols * 4 + 1));
  for (let r = 0; r < rows; r++) {
    raw.set(
      rgba.subarray(r * cols * 4, (r + 1) * cols * 4),
      r * (cols * 4 + 1) + 1,
    );
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(cols, 0);
  head.writeUInt32BE(rows, 4);
  head.set([8, 6], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
