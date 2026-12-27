import { createHash } from 'node:crypto';
import {
  PATTERN_PIXEL,
  blendedStops,
  gradientAxis,
  followedGradient,
  gradientFocus,
  type GradientPath,
  LUMA,
  blurSigma,
  colorChangeRgb,
  duotoneRgb,
  outlineLevels,
  patternBitmap,
  readBiLevel,
  readColorChange,
  filterColor,
  opacityAfter,
  readDuotone,
  readPictureFilters,
  readPaint,
  readPicture,
  readTile,
  tileOrigin,
} from '@wafflebase/slides';
import type {
  GradientFill,
  PaintedColor,
  Picture,
  PictureFilter,
  Theme,
} from '@wafflebase/slides';
import { resolvePaint } from './color';
import { attrs, n } from './svg';

/** `<defs>` content of one drawing by element id; equal content shares one. */
export type Defs = Map<string, string>;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Path data a `shape` gradient follows, for a box at the origin. */
  outline?: string;
  /** What a `shape` gradient is on. Absent: a rectangle. */
  as?: GradientPath;
}

/** Register `body(id)` under an id derived from it and return `url(#id)`. */
export function addDef(defs: Defs, body: (id: string) => string): string {
  const id = `d${createHash('sha1').update(body('')).digest('hex').slice(0, 12)}`;
  defs.set(id, body(id));
  return `url(#${id})`;
}

/**
 * The gradient or pattern a stored fill, stroke or cell colour stands for, as
 * an SVG paint server reference. `box` is what a gradient spans, in the
 * coordinates being drawn in. `undefined` for a plain colour.
 */
export function paintServer(
  value: unknown,
  box: Box,
  theme: Theme,
  defs: Defs,
): string | undefined {
  // A shape's own gradient is the fill itself rather than a colour's `paint`.
  const isGradient = (value as { kind?: unknown } | null)?.kind === 'gradient';
  const paint = readPaint(isGradient ? { paint: value } : value);
  if (!paint) return undefined;
  if (paint.kind === 'gradient') {
    if (paint.type !== 'linear') return pathGradient(paint, box, theme, defs);
    const axis = gradientAxis(paint.angle, box.w, box.h, box.x, box.y);
    if (!axis) return undefined;
    return linearGradient(axis, paint, theme, defs);
  }
  const [fg, bg] = [paint.fg, paint.bg].map((c) => resolvePaint(c, theme));
  const cells = (patternBitmap(paint.preset) ?? []).flatMap((row, y) =>
    Array.from({ length: 8 }, (_, x) =>
      (row >> (7 - x)) & 1 ? `M${x} ${y}h1v1h-1z` : '',
    ),
  );
  return addDef(
    defs,
    (id) =>
      `<pattern ${attrs({ id, patternUnits: 'userSpaceOnUse', width: 8, height: 8, patternTransform: `scale(${PATTERN_PIXEL})` })}>` +
      `<rect ${attrs({ width: 8, height: 8, fill: bg?.color, 'fill-opacity': bg?.opacity })}/>` +
      `<path ${attrs({ d: cells.join(''), fill: fg?.color, 'fill-opacity': fg?.opacity })}/></pattern>`,
  );
}

function stopsMarkup(gradient: GradientFill, theme: Theme, inner = 0): string {
  return blendedStops(gradient, theme)
    .map((s) => {
      const c = resolvePaint(s.color, theme);
      const offset = `${n((inner + s.pos * (1 - inner)) * 100)}%`;
      return `<stop ${attrs({ offset, 'stop-color': c?.color, 'stop-opacity': c?.opacity })}/>`;
    })
    .join('');
}

function linearGradient(
  axis: { x1: number; y1: number; x2: number; y2: number },
  gradient: GradientFill,
  theme: Theme,
  defs: Defs,
): string {
  const stops = stopsMarkup(gradient, theme);
  return addDef(
    defs,
    (id) =>
      `<linearGradient ${attrs({ id, gradientUnits: 'userSpaceOnUse', ...axis })}>${stops}</linearGradient>`,
  );
}

/** Copies of the outline in a `shape` gradient: enough not to show in a preview. */
const OUTLINE_STEPS = 64;
/** Definitions past which a drawing gets rectangular gradients instead. */
const MAX_OUTLINE_DEFS = 300;

/** The gradient's colours at even distances, as `feFunc` tables for r, g, b, a. */
function rampTables(gradient: GradientFill, theme: Theme): string[][] {
  const stops = [...gradient.stops]
    .sort((a, b) => a.pos - b.pos)
    .map(({ pos, color }) => {
      const c = resolvePaint(color, theme) ?? { color: '#000000', opacity: 0 };
      const rgb = [1, 3, 5].map(
        (i) => parseInt(c.color.slice(i, i + 2), 16) / 255,
      );
      return { pos, value: [...rgb, c.opacity] };
    });
  const at = (t: number, i: number) => {
    const next = stops.findIndex((s) => s.pos > t);
    if (next === 0) return stops[0].value[i];
    if (next < 0) return stops[stops.length - 1].value[i];
    const [a, b] = [stops[next - 1], stops[next]];
    return (
      a.value[i] + ((b.value[i] - a.value[i]) * (t - a.pos)) / (b.pos - a.pos)
    );
  };
  return [0, 1, 2, 3].map((i) =>
    Array.from({ length: 2 * OUTLINE_STEPS + 1 }, (_, k) =>
      n(at(k / (2 * OUTLINE_STEPS), i)),
    ),
  );
}

/**
 * A gradient that follows an outline: the outline's copies in the grey of
 * their level, which a filter then replaces by the gradient's colours (opacity
 * included, which would pile up if the copies had it themselves).
 */
function outlineGradient(
  gradient: GradientFill,
  { w, h }: Box,
  d: string,
  theme: Theme,
  defs: Defs,
): string {
  const m = Math.max(w, h, 1) / 4;
  const area = { x: -m, y: -m, width: w + 2 * m, height: h + 2 * m };
  const [r, g, b, a] = rampTables(gradient, theme).map(
    (values) => `type="table" tableValues="${values.join(' ')}"`,
  );
  // The colours first, opaque; then the opacity, made of the grey as well.
  const filter = addDef(
    defs,
    (id) =>
      `<filter ${attrs({ id, filterUnits: 'userSpaceOnUse', ...area, 'color-interpolation-filters': 'sRGB' })}>` +
      `<feComponentTransfer in="SourceGraphic" result="c"><feFuncR ${r}/><feFuncG ${g}/><feFuncB ${b}/></feComponentTransfer>` +
      `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0"/>` +
      `<feComponentTransfer result="a"><feFuncA ${a}/></feComponentTransfer>` +
      `<feComposite in="c" in2="a" operator="in"/></filter>`,
  );
  const outline = addDef(defs, (id) => `<path ${attrs({ id, d })}/>`);
  const href = outline.slice('url('.length, -1);
  const copies = outlineLevels(gradient, w, h, OUTLINE_STEPS)
    .map(({ level, ...t }) => {
      const v = Math.round(level * 255);
      return `<use ${attrs({ href, transform: `matrix(${t.a} 0 0 ${t.d} ${t.e} ${t.f})`, fill: `rgb(${v},${v},${v})` })}/>`;
    })
    .join('');
  return addDef(
    defs,
    (id) =>
      `<pattern ${attrs({ id, patternUnits: 'userSpaceOnUse', ...area, viewBox: [-m, -m, area.width, area.height].map(n).join(' ') })}>` +
      `<g ${attrs({ filter })}><rect ${attrs({ ...area, fill: '#ffffff' })}/>${copies}</g></pattern>`,
  );
}

/**
 * A radial gradient, one that follows the box's outline, or a rectangular one
 * as a tile of four linear ones.
 */
function pathGradient(
  stored: GradientFill,
  box: Box,
  theme: Theme,
  defs: Defs,
): string | undefined {
  const { x, y, w, h, outline } = box;
  const gradient = followedGradient(stored, box.as ?? 'rect');
  const f = gradientFocus(gradient, w, h, x, y);
  if (!f) return undefined;
  if (gradient.type === 'shape' && outline && defs.size < MAX_OUTLINE_DEFS) {
    return outlineGradient(gradient, box, outline, theme, defs);
  }
  if (gradient.type === 'radial') {
    const stops = stopsMarkup(gradient, theme, f.inner);
    return addDef(
      defs,
      (id) =>
        `<radialGradient ${attrs({ id, gradientUnits: 'userSpaceOnUse', cx: f.cx, cy: f.cy, r: f.r })}>${stops}</radialGradient>`,
    );
  }
  const [r, b] = [x + w, y + h];
  const solid = (d: string, stop: GradientFill['stops'][number]) => {
    const c = resolvePaint(stop.color, theme);
    return `<path ${attrs({ d, 'fill-rule': 'evenodd', fill: c?.color, 'fill-opacity': c?.opacity })}/>`;
  };
  const rect = (l: number, t: number, r: number, b: number) =>
    `M${n(l)} ${n(t)}H${n(r)}V${n(b)}H${n(l)}Z`;
  /** From the focus's side `p`-`q` out to the box's side `s`-`t`, along x or y. */
  const side = (
    dir: 'x' | 'y',
    p: number[],
    q: number[],
    s: number[],
    t: number[],
  ) => {
    const i = dir === 'x' ? 0 : 1;
    if (p[i] === s[i]) return '';
    const axis =
      dir === 'x'
        ? { x1: p[0], y1: 0, x2: s[0], y2: 0 }
        : { x1: 0, y1: p[1], x2: 0, y2: s[1] };
    const d = `M${[p, q, t, s].map(([u, v]) => `${n(u)} ${n(v)}`).join('L')}Z`;
    return `<path ${attrs({ d, fill: linearGradient(axis, gradient, theme, defs) })}/>`;
  };
  const sorted = [...gradient.stops].sort((a, c) => a.pos - c.pos);
  // Outlines reach outside the box, where the last stop goes on; on a side
  // the focus touches, the focus does.
  const m = Math.max(w, h, 1) / 4;
  const [x0, x1] = [f.left <= x ? x - m : x, f.right >= r ? r + m : r];
  const [y0, y1] = [f.top <= y ? y - m : y, f.bottom >= b ? b + m : b];
  const [fx0, fx1] = [f.left <= x ? x0 : f.left, f.right >= r ? x1 : f.right];
  const [fy0, fy1] = [f.top <= y ? y0 : f.top, f.bottom >= b ? y1 : f.bottom];
  const [tl, tr, bl, br] = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ];
  const [ftl, ftr, fbl, fbr] = [
    [fx0, fy0],
    [fx1, fy0],
    [fx0, fy1],
    [fx1, fy1],
  ];
  const body =
    solid(
      rect(x - m, y - m, r + m, b + m) + rect(x0, y0, x1, y1),
      sorted[sorted.length - 1],
    ) +
    solid(rect(fx0, fy0, fx1, fy1), sorted[0]) +
    side('x', ftl, fbl, tl, bl) +
    side('x', ftr, fbr, tr, br) +
    side('y', ftl, ftr, tl, tr) +
    side('y', fbl, fbr, bl, br);
  const [pw, ph] = [w + 2 * m, h + 2 * m];
  // Without anti-aliasing: the sides meet in hairlines otherwise.
  return addDef(
    defs,
    (id) =>
      `<pattern ${attrs({ id, patternUnits: 'userSpaceOnUse', x: x - m, y: y - m, width: pw, height: ph, viewBox: [x - m, y - m, pw, ph].map(n).join(' ') })}>` +
      `<g shape-rendering="crispEdges">${body}</g></pattern>`,
  );
}

/** The bitmap once per drawing, however many places show it. */
const IMAGE_UNIT = 1000;

/**
 * A pattern showing `picture` over `box`, stretched or tiled as the canvas
 * does. `hrefs` finds the bytes of a `src`; `undefined` without its own.
 */
export function pictureServer(
  picture: Picture,
  hrefs: (src: string) => string | undefined,
  box: Box,
  theme: Theme,
  defs: Defs,
): string | undefined {
  const href = hrefs(picture.src);
  if (!href) return undefined;
  const image = addDef(
    defs,
    (id) =>
      `<image ${attrs({ id, width: IMAGE_UNIT, height: IMAGE_UNIT, preserveAspectRatio: 'none', href })}/>`,
  ).slice(4, -1);
  const tile = readTile(picture.tile);
  const cell = tile ?? box;
  const { x: cx, y: cy, w: cw, h: ch } = readCrop(picture.crop);
  const [sx, sy] = [cell.w / cw / IMAGE_UNIT, cell.h / ch / IMAGE_UNIT];
  const scale = [sx, sy].map((v) => v.toFixed(6));
  const use = `<use ${attrs({
    transform: `translate(${n((-cx / cw) * cell.w)} ${n((-cy / ch) * cell.h)}) scale(${scale.join(' ')})`,
    href: image,
    ...pictureEffects(picture, theme, defs, {
      w: IMAGE_UNIT,
      h: IMAGE_UNIT,
      unit: { x: sx, y: sy },
      href: hrefs,
    }),
  })}/>`;
  const columns = tile?.flip?.includes('x') ? 2 : 1;
  const rows = tile?.flip?.includes('y') ? 2 : 1;
  let body = use;
  if (columns * rows > 1) {
    // A crop is the whole bitmap drawn too large: keep it off its neighbours.
    const clip = addDef(
      defs,
      (id) =>
        `<clipPath ${attrs({ id })}><rect ${attrs({ width: cell.w, height: cell.h })}/></clipPath>`,
    );
    const copies: string[] = [];
    for (let i = 0; i < columns; i++) {
      for (let j = 0; j < rows; j++) {
        const transform = `translate(${n(i * 2 * cell.w)} ${n(j * 2 * cell.h)}) scale(${i ? -1 : 1} ${j ? -1 : 1})`;
        copies.push(
          `<g ${attrs({ transform })}><g ${attrs({ 'clip-path': clip })}>${use}</g></g>`,
        );
      }
    }
    body = copies.join('');
  }
  const at = tile ? tileOrigin(tile, box.w, box.h) : { x: 0, y: 0 };
  const place = {
    x: box.x + at.x,
    y: box.y + at.y,
    width: cell.w * columns,
    height: cell.h * rows,
  };
  return addDef(
    defs,
    (id) =>
      `<pattern ${attrs({ id, patternUnits: 'userSpaceOnUse', ...place })}>${body}</pattern>`,
  );
}

/** The part of a bitmap a stored crop shows; all of it for a malformed one. */
export function readCrop(crop: Picture['crop']): Box {
  const valid =
    !!crop &&
    [crop.x, crop.y, crop.w, crop.h].every(Number.isFinite) &&
    crop.w > 0 &&
    crop.h > 0;
  return valid ? crop : { x: 0, y: 0, w: 1, h: 1 };
}

/** The box a picture is drawn in, for what its filters lay over it. */
type Shown = {
  w: number;
  h: number;
  /** Deck px per unit of `w` and `h`. */
  unit: { x: number; y: number };
  href: (src: string) => string | undefined;
};

/** The `opacity` and `filter` of a picture. Brightness and contrast are left out. */
export function pictureEffects(
  { opacity, recolor, colorChange, filters }: Omit<Picture, 'src'>,
  theme: Theme,
  defs: Defs,
  shown: Shown,
): { opacity?: number; filter?: string } {
  const out: { opacity?: number; filter?: string } = {};
  if (typeof opacity === 'number' && opacity < 1) {
    out.opacity = Math.max(0, opacity);
  }
  const duotone = readDuotone(recolor);
  const biLevel = readBiLevel(recolor);
  let steps = '';
  let rows: number[][] | undefined;
  if (duotone) {
    const { dark, light } = duotoneRgb(duotone, theme);
    rows = dark.map((from, c) => {
      const span = (light[c] - from) / 255;
      return [...LUMA.map((l) => l * span), 0, from / 255];
    });
  } else if (biLevel || recolor === 'grayscale') {
    rows = [0, 1, 2].map(() => [...LUMA, 0, 0]);
  } else if (recolor === 'sepia') {
    // The matrix of the CSS `sepia(1)` the canvas uses.
    rows = [
      [0.393, 0.769, 0.189, 0, 0],
      [0.349, 0.686, 0.168, 0, 0],
      [0.272, 0.534, 0.131, 0, 0],
    ];
  }
  const change = readColorChange(colorChange);
  if (change) steps += colorChangeSteps(colorChangeRgb(change, theme));
  if (rows) steps += colorMatrix(rows);
  if (biLevel) {
    // Like the canvas: white from the threshold on.
    const cut = biLevel.threshold * 255;
    steps += transfer(() => (value) => value >= cut);
  }
  const listed = readPictureFilters(filters) ?? [];
  for (const f of listed) steps += filterSteps(f, theme, defs, shown);
  // Some paint where there is no picture.
  const area = listed.length && { x: 0, y: 0, width: '100%', height: '100%' };
  if (steps) {
    out.filter = addDef(
      defs,
      (id) =>
        `<filter ${attrs({ id, ...area, 'color-interpolation-filters': 'sRGB' })}>${steps}</filter>`,
    );
  }
  return out;
}

/** `rows` give R, G and B; alpha stays unless `alpha` gives it too. */
const IDENTITY = [0, 1, 2].map((i) => [0, 1, 2, 3, 4].map((j) => +(i === j)));

/**
 * One of the filters the canvas runs the pixels through (`filterPixels`). SVG
 * has no HSL: turning the hue keeps the luminance here, not the lightness.
 */
function filterSteps(
  f: PictureFilter,
  theme: Theme,
  defs: Defs,
  shown: Shown,
): string {
  if (f.kind === 'blur') {
    const { x, y } = shown.unit;
    const sigma = [x, y]
      .map((v) => n(blurSigma(f.radius) / (v || 1)))
      .join(' ');
    // At the edges, what the blur lets fade is made up from the picture.
    return (
      `${keep('sharp')}<feGaussianBlur ${attrs({ stdDeviation: sigma, result: 'soft' })}/>` +
      `<feFlood flood-color="#000"/><feGaussianBlur ${attrs({ stdDeviation: sigma, result: 'weight' })}/>` +
      `<feComposite in="sharp" in2="weight" operator="out" result="rest"/>` +
      `<feComposite in="soft" in2="rest" operator="arithmetic" k2="1" k3="1"/>`
    );
  }
  if (f.kind === 'alphaMod') {
    const by = f.by.map((g) => filterSteps(g, theme, defs, shown)).join('');
    return `${keep('kept')}${by}${keep('mask')}<feComposite in="kept" in2="mask" operator="in"/>`;
  }
  if (f.kind === 'fill') return laid(f.color, theme, defs, shown, 'fill');
  const rgb =
    'color' in f && f.color ? filterColor(f.color, theme).rgb : undefined;
  if (f.kind === 'hsl') {
    const lum = IDENTITY.map((row) => row.map((v) => v * (1 + f.lum)));
    return (
      `<feColorMatrix ${attrs({ type: 'hueRotate', values: f.hue })}/>` +
      `<feColorMatrix ${attrs({ type: 'saturate', values: 1 + f.sat })}/>` +
      (f.lum ? colorMatrix(lum) : '')
    );
  }
  if (f.kind === 'overlay') {
    const mode = { over: 'normal', mult: 'multiply' }[f.blend as string];
    return (
      keep('base') +
      laid(f.color, theme, defs, shown, 'over') +
      `<feComposite in="over" in2="base" operator="in" result="ink"/>` +
      `<feBlend ${attrs({ in: 'ink', in2: 'base', mode: mode ?? f.blend, result: 'mixed' })}/>` +
      // Where the picture is translucent it stays so.
      `<feComposite in="mixed" in2="base" operator="in"/>`
    );
  }
  let steps = rgb ? colorMatrix(rgb.map((v) => [0, 0, 0, 0, v / 255])) : '';
  if (f.kind === 'alpha') {
    const table = Array.from({ length: 256 }, (_, a) =>
      n(opacityAfter(f, a / 255)),
    );
    steps += `<feComponentTransfer><feFuncA ${attrs({ type: 'discrete', tableValues: table.join(' ') })}/></feComponentTransfer>`;
  }
  return steps;
}

/** What the steps so far made, under a name. */
const keep = (result: string) =>
  `<feColorMatrix ${attrs({ values: '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0', result })}/>`;

/** A color or paint all over the picture, as a step called `result`. */
function laid(
  color: PaintedColor,
  theme: Theme,
  defs: Defs,
  { w, h, unit, href }: Shown,
  result: string,
): string {
  const box = { x: 0, y: 0, w: w * unit.x, h: h * unit.y };
  const picture = readPicture(color);
  const fill = picture
    ? pictureServer(picture, href, box, theme, defs)
    : paintServer(color, box, theme, defs);
  if (!fill) {
    const { rgb, alpha } = filterColor(color, theme);
    return `<feFlood ${attrs({ 'flood-color': `rgb(${rgb.join(',')})`, 'flood-opacity': alpha, result })}/>`;
  }
  const scale = [unit.x, unit.y]
    .map((v) => (1 / (v || 1)).toFixed(6))
    .join(' ');
  const sheet = addDef(
    defs,
    (id) =>
      `<g ${attrs({ id, transform: `scale(${scale})` })}><rect ${attrs({ width: box.w, height: box.h, fill })}/></g>`,
  );
  // Placed at the corner of the filter's region, which is the picture's box.
  return `<feImage ${attrs({ href: sheet.slice(4, -1), result })}/>`;
}

function colorMatrix(rows: number[][], alpha = [0, 0, 0, 1, 0]): string {
  const values = [...rows, alpha]
    .flat()
    .map((v) => (Number.isInteger(v) ? String(v) : v.toFixed(4)))
    .join(' ');
  return `<feColorMatrix ${attrs({ type: 'matrix', values })}/>`;
}

/** Set each channel to 1 or 0, by its value (0..255). */
function transfer(
  test: (channel: number) => (value: number) => boolean,
): string {
  const table = (channel: number): string =>
    Array.from({ length: 256 }, (_, v) => (test(channel)(v) ? 1 : 0)).join(' ');
  const funcs = ['R', 'G', 'B'].map(
    (name, i) =>
      `<feFunc${name} ${attrs({ type: 'discrete', tableValues: table(i) })}/>`,
  );
  return `<feComponentTransfer>${funcs.join('')}</feComponentTransfer>`;
}

/** Cut out the pixels that are exactly `from` and put `to` in their place. */
function colorChangeSteps({
  from,
  to,
  alpha,
}: ReturnType<typeof colorChangeRgb>): string {
  const mask =
    transfer((channel) => (value) => value === from[channel]) +
    // Only a pixel that matches in all three channels stays opaque.
    colorMatrix(
      [0, 1, 2].map(() => [0, 0, 0, 0, 0]),
      [1, 1, 1, 0, -2],
    ).replace('/>', ' result="mask"/>');
  const rest =
    '<feComposite in="SourceGraphic" in2="mask" operator="out" result="rest"/>';
  if (alpha === 0) return mask + rest;
  const flood = attrs({
    'flood-color': `rgb(${to.join(',')})`,
    'flood-opacity': alpha,
  });
  return (
    mask +
    rest +
    `<feFlood ${flood}/><feComposite in2="mask" operator="in"/>` +
    '<feComposite in2="SourceAlpha" operator="in" result="new"/>' +
    '<feMerge><feMergeNode in="rest"/><feMergeNode in="new"/></feMerge>'
  );
}
