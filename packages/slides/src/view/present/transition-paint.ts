/**
 * Paint one frame between two slides: every effect of `transition-effects.ts`
 * but Morph, from pictures of the slides that were made once. ECMA-376 names
 * the 2007 effects by what they uncover; the later ones turn and fly in a space
 * [MS-PPTX] gives no measures of, so the camera and the numbers here are ours.
 */

import { applyEasing } from '../../anim/easing';
import { revealRegion, shuffled } from '../../anim/reveal';
import { sampleTransition } from '../../anim/transition';
import type { TransitionEffect } from '../../anim/transition-effects';
import type { SlideTransition } from '../../model/presentation';
import { regionPath } from '../canvas/anim-paint';

export interface TransitionScene {
  ctx: CanvasRenderingContext2D;
  /** Pictures of the whole slides, as large as the canvas. */
  prev: HTMLCanvasElement;
  next: HTMLCanvasElement;
  /** The slides in two: what stays and what moves over it. Only for effects that `movesContent`. */
  prevLayers?: SlideLayers;
  nextLayers?: SlideLayers;
  w: number;
  h: number;
}

export interface SlideLayers {
  background: HTMLCanvasElement;
  content: HTMLCanvasElement;
}

/** The effects that leave the background where it is. */
export function movesContent({ name, attrs }: TransitionEffect): boolean {
  return (
    ['pan', 'ferris', 'conveyor', 'flythrough', 'window'].includes(name) ||
    (name === 'prism' && attrs.get('isContent') === '1')
  );
}

const lerp = (a: number, b: number, p: number): number => a + (b - a) * p;
const clamp = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (p: number): number => applyEasing('easeInOut', p);

const VECTORS = new Map<string, readonly [x: number, y: number]>([
  ['l', [-1, 0]], ['r', [1, 0]], ['u', [0, -1]], ['d', [0, 1]],
  ['lu', [-1, -1]], ['ru', [1, -1]], ['ld', [-1, 1]], ['rd', [1, 1]],
]);
const vector = (dir: string | undefined): readonly [x: number, y: number] => VECTORS.get(dir ?? 'l') ?? [-1, 0];

const CORNER_WORDS = new Map<string, string>([
  ['lu', 'upLeft'], ['ru', 'upRight'], ['ld', 'downLeft'], ['rd', 'downRight'],
]);

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

type Picture = HTMLCanvasElement;

function draw({ ctx }: TransitionScene, image: Picture, x = 0, y = 0, alpha = 1): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(image, x, y);
  ctx.restore();
}

/** `share` of `b` and the rest of `a`; two opaque pictures stay opaque. */
export function blend(ctx: CanvasRenderingContext2D, a: Picture, b: Picture, share: number): void {
  const p = clamp(share);
  ctx.save();
  ctx.globalCompositeOperation = 'copy';
  ctx.globalAlpha = 1 - p;
  ctx.drawImage(a, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = p;
  ctx.drawImage(b, 0, 0);
  ctx.restore();
}

function veil({ ctx, w, h }: TransitionScene, color: string, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = clamp(alpha);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function black(scene: TransitionScene): void {
  veil(scene, '#000000', 1);
}

/** `image` resized and turned about its middle, which is moved by (`dx`, `dy`). */
function place(
  { ctx, w, h }: TransitionScene,
  image: Picture,
  { dx = 0, dy = 0, scale = 1, turn = 0, alpha = 1 }: { dx?: number; dy?: number; scale?: number; turn?: number; alpha?: number },
): void {
  if (scale <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.translate(w / 2 + dx, h / 2 + dy);
  ctx.rotate(turn);
  ctx.scale(scale, scale);
  ctx.drawImage(image, -w / 2, -h / 2);
  ctx.restore();
}

/** How far the eye is from the slide, in slide widths. */
const CAMERA = 2;
/** Slices a turned picture is drawn in. */
const SLICES = 96;
/** And one that is bent, whose edge shows them. */
const WAVES = 320;

interface Turned {
  /** The side the axis runs along: `y` turns like a door, `x` like a flap. */
  axis: 'x' | 'y';
  /** Radians; 0 faces the viewer, more turns the right (lower) side away. */
  angle: number;
  /** Where the middle of the picture is, off that of the slide; `z` is away from the viewer. */
  at?: number;
  z?: number;
  /** The part of the picture that is drawn, along the way it turns; the middle is that of the part. */
  from?: number;
  to?: number;
  /** The back shows too, mirrored. */
  back?: boolean;
}

/** `image` turned in space, seen from in front of the middle of the slide. */
function drawTurned({ ctx, w, h }: TransitionScene, image: Picture, t: Turned): void {
  const { axis, angle, at = 0, z = 0, from = 0, to = 1 } = t;
  const [along, across] = axis === 'y' ? [w, h] : [h, w];
  const camera = CAMERA * w;
  const size = along * (to - from);
  const project = (share: number): { pos: number; scale: number } => {
    const u = (share - 0.5) * size;
    const depth = camera + z + u * Math.sin(angle);
    const scale = depth > camera * 0.05 ? camera / depth : 0;
    return { pos: along / 2 + (at + u * Math.cos(angle)) * scale, scale };
  };
  if (project(1).pos <= project(0).pos && !t.back) return;
  for (let i = 0; i < SLICES; i++) {
    const [a, b] = [project(i / SLICES), project((i + 1) / SLICES)];
    if (a.scale === 0 || b.scale === 0) continue;
    const start = Math.min(a.pos, b.pos);
    // A little wider, or the seams would show.
    const length = Math.abs(b.pos - a.pos) + 0.6;
    const side = (across * (a.scale + b.scale)) / 2;
    const [s0, s1] = [(from + ((to - from) * i) / SLICES) * along, size / SLICES];
    if (axis === 'y') ctx.drawImage(image, s0, 0, s1, h, start, (h - side) / 2, length, side);
    else ctx.drawImage(image, 0, s0, w, s1, (w - side) / 2, start, side, length);
  }
}

/** What `name(argument)` has uncovered of the next slide so far. */
function reveal(scene: TransitionScene, name: string, argument: string, p: number): void {
  draw(scene, scene.prev);
  const region = revealRegion(name, argument, p);
  if (!region) return;
  const { ctx, w, h } = scene;
  ctx.save();
  ctx.clip(regionPath(ctx, region, { x: 0, y: 0, w, h }));
  ctx.drawImage(scene.next, 0, 0);
  ctx.restore();
}

/** Both slides fade by way of black. */
function throughBlack(scene: TransitionScene, p: number): void {
  black(scene);
  if (p < 0.5) draw(scene, scene.prev, 0, 0, 1 - 2 * p);
  else draw(scene, scene.next, 0, 0, 2 * p - 1);
}

interface Cell {
  x: number;
  y: number;
  /** Radius of the cell. */
  r: number;
  /** 0–1, the same in every frame. */
  luck: number;
}

/** The middles of the cells that tile the slide, `columns` across. */
function cellsOf({ w, h }: TransitionScene, columns: number): Cell[] {
  const size = w / columns;
  const rows = Math.ceil(h / size) + 1;
  const count = (columns + 1) * rows;
  const order = shuffled(count);
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / (columns + 1));
    return { x: ((i % (columns + 1)) + (row % 2 ? 0 : 0.5)) * size, y: (row + 0.25) * size, r: size * 0.62, luck: order[i] / count };
  });
}

function polygon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, corners: number): void {
  for (let i = 0; i < corners; i++) {
    const a = (i / corners) * 2 * Math.PI;
    if (i === 0) ctx.moveTo(x + r * Math.sin(a), y - r * Math.cos(a));
    else ctx.lineTo(x + r * Math.sin(a), y - r * Math.cos(a));
  }
  ctx.closePath();
}

/** The next slide shows in cells that grow, each once `begins` says so. */
function growCells(scene: TransitionScene, cells: Cell[], corners: number, p: number, begins: (c: Cell) => number): void {
  const { ctx } = scene;
  draw(scene, scene.prev);
  if (p >= 1) return draw(scene, scene.next);
  ctx.save();
  ctx.beginPath();
  for (const c of cells) {
    // Each takes a third of the time; corner to corner they need twice the radius.
    const share = clamp((p - begins(c) * (2 / 3)) * 3);
    if (share > 0) polygon(ctx, c.x, c.y, c.r * 1.7 * share, corners);
  }
  ctx.clip();
  ctx.drawImage(scene.next, 0, 0);
  ctx.restore();
}

/** Pieces of the slide that leaves, or of the one that comes, fly on their own. */
function flyPieces(
  scene: TransitionScene,
  image: Picture,
  [columns, rows]: readonly [number, number],
  to: (piece: { x: number; y: number; luck: number }) => { dx: number; dy: number; scale: number; turn: number; alpha: number },
): void {
  const { ctx, w, h } = scene;
  const [cw, ch] = [w / columns, h / rows];
  const order = shuffled(columns * rows);
  for (let i = 0; i < columns * rows; i++) {
    const [c, r] = [i % columns, Math.floor(i / columns)];
    const { dx, dy, scale, turn, alpha } = to({ x: (c + 0.5) / columns, y: (r + 0.5) / rows, luck: order[i] / order.length });
    if (alpha <= 0 || scale <= 0) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.translate((c + 0.5) * cw + dx * w, (r + 0.5) * ch + dy * h);
    ctx.rotate(turn);
    ctx.scale(scale, scale);
    ctx.drawImage(image, c * cw, r * ch, cw, ch, -cw / 2, -ch / 2, cw + 0.5, ch + 0.5);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// The effects
// ---------------------------------------------------------------------------

type Paint = (scene: TransitionScene, p: number, attrs: ReadonlyMap<string, string>) => void;

const COMB = 10;

/** The two pictures side by side, `gap` slides apart, moving along `dir`. */
const row = (scene: TransitionScene, a: Picture, b: Picture, dir: string | undefined, p: number, gap: number, z: number): void => {
  const { w } = scene;
  const way = vector(dir)[0];
  const step = w * (1 + gap);
  drawTurned(scene, a, { axis: 'y', angle: 0, at: way * p * step, z });
  drawTurned(scene, b, { axis: 'y', angle: 0, at: way * (p - 1) * step, z });
};

/** The sides of a box about the slide, seen from outside or from inside. */
function turnBox(scene: TransitionScene, a: Picture, b: Picture, dir: string | undefined, p: number, inside: boolean): void {
  const [vx, vy] = vector(dir);
  const axis = vx ? 'y' : 'x';
  const size = vx ? scene.w : scene.h;
  const way = vx || vy;
  const face = (image: Picture, turn: number): void => {
    const out = Math.sin(turn) * (size / 2);
    const depth = (size / 2) * (1 - Math.cos(turn));
    drawTurned(scene, image, { axis, angle: inside ? -turn : turn, at: out, z: inside ? -depth : depth });
  };
  const turn = (Math.PI / 2) * p;
  // The one further away first.
  const sides: Array<() => void> = [() => face(a, way * turn), () => face(b, way * (turn - Math.PI / 2))];
  for (const side of p < 0.5 ? sides.reverse() : sides) side();
}

/** Two halves that hang on the outer sides of the slide, open by `angle`. */
function halves(scene: TransitionScene, image: Picture, axis: 'x' | 'y', angle: number, slide = 0): void {
  const size = axis === 'y' ? scene.w : scene.h;
  const reach = size / 4;
  for (const side of [-1, 1]) {
    // From the hinge to the middle of the half.
    const at = side * (size / 2 - reach * Math.cos(angle) + slide * size);
    drawTurned(scene, image, {
      axis, angle: side * angle, at, z: reach * Math.sin(angle) * -1,
      ...(side < 0 ? { from: 0, to: 0.5 } : { from: 0.5, to: 1 }),
    });
  }
}

/** The backgrounds cross, for an effect that moves only what is on them. */
function crossBackgrounds(scene: TransitionScene, p: number): readonly [Picture, Picture] {
  const { prevLayers, nextLayers } = scene;
  if (!prevLayers || !nextLayers) {
    black(scene);
    return [scene.prev, scene.next];
  }
  blend(scene.ctx, prevLayers.background, nextLayers.background, p);
  return [prevLayers.content, nextLayers.content];
}

const axisOf = (dir: string | undefined): 'x' | 'y' => (dir === 'vert' ? 'y' : 'x');

const PAINTS = new Map<string, Paint>([
  ['blinds', (s, p, a) => reveal(s, 'blinds', a.get('dir') === 'vert' ? 'vertical' : 'horizontal', p)],
  ['checker', (s, p, a) => reveal(s, 'checkerboard', a.get('dir') === 'vert' ? 'down' : 'across', p)],
  ['circle', (s, p) => reveal(s, 'circle', 'out', p)],
  ['diamond', (s, p) => reveal(s, 'diamond', 'out', p)],
  ['plus', (s, p) => reveal(s, 'plus', 'out', p)],
  ['dissolve', (s, p) => reveal(s, 'dissolve', '', p)],
  ['randomBar', (s, p, a) => reveal(s, 'randombar', a.get('dir') === 'vert' ? 'vertical' : 'horizontal', p)],
  ['split', (s, p, a) => reveal(s, 'barn', `${a.get('dir')}${a.get('orient') === 'vert' ? 'Vertical' : 'Horizontal'}`, p)],
  ['strips', (s, p, a) => reveal(s, 'strips', CORNER_WORDS.get(a.get('dir') ?? '') ?? 'upLeft', p)],
  ['wedge', (s, p) => reveal(s, 'wedge', '', p)],
  ['wheel', (s, p, a) => reveal(s, 'wheel', a.get('spokes') ?? '4', p)],
  ['wheelReverse', (s, p, a) => reveal(s, 'wheelreverse', a.get('spokes') ?? '4', p)],
  ['zoom', (s, p, a) => reveal(s, 'box', a.get('dir') ?? 'out', p)],
  ['comb', (s, p, a) => {
    const { ctx, w, h } = s;
    const upright = a.get('dir') === 'vert';
    for (let i = 0; i < COMB; i++) {
      const way = i % 2 ? 1 : -1;
      const [x, y, cw, ch] = upright ? [(i * w) / COMB, 0, w / COMB, h] : [0, (i * h) / COMB, w, h / COMB];
      const [dx, dy] = upright ? [0, way * h] : [way * w, 0];
      ctx.drawImage(s.prev, x, y, cw, ch, x + dx * p, y + dy * p, cw, ch);
      ctx.drawImage(s.next, x, y, cw, ch, x - dx * (1 - p), y - dy * (1 - p), cw, ch);
    }
  }],
  ['cover', (s, p, a) => {
    const [x, y] = vector(a.get('dir'));
    draw(s, s.prev);
    draw(s, s.next, -x * s.w * (1 - p), -y * s.h * (1 - p));
  }],
  ['pull', (s, p, a) => {
    const [x, y] = vector(a.get('dir'));
    draw(s, s.next);
    draw(s, s.prev, x * s.w * p, y * s.h * p);
  }],
  ['fade', throughBlack],
  // A cut by way of black: nothing in between.
  ['cut', (s, p) => (p < 1 ? black(s) : draw(s, s.next))],
  ['newsflash', (s, p) => {
    draw(s, s.prev);
    place(s, s.next, { scale: p, turn: 4 * Math.PI * (1 - p) });
  }],

  ['flash', (s, p) => {
    draw(s, s.next);
    veil(s, '#ffffff', 1 - p);
  }],
  ['flip', (s, p, a) => {
    black(s);
    const way = vector(a.get('dir'))[0];
    const turn = Math.PI * smooth(p);
    // Edge-on both are gone; the turned slide keeps clear of the viewer.
    const z = Math.sin(turn) * s.w * 0.25;
    if (turn < Math.PI / 2) drawTurned(s, s.prev, { axis: 'y', angle: way * turn, z });
    else drawTurned(s, s.next, { axis: 'y', angle: way * (turn - Math.PI), z });
  }],
  ['prism', (s, p, a) => {
    const [from, to] = a.get('isContent') === '1' ? crossBackgrounds(s, p) : (black(s), [s.prev, s.next] as const);
    turnBox(s, from, to, a.get('dir'), smooth(p), a.get('isInverted') === '1');
  }],
  ['gallery', (s, p, a) => {
    black(s);
    row(s, s.prev, s.next, a.get('dir'), smooth(p), 0.15, Math.sin(Math.PI * p) * s.w * 0.4);
  }],
  ['conveyor', (s, p, a) => {
    const [from, to] = crossBackgrounds(s, p);
    row(s, from, to, a.get('dir'), smooth(p), 0.15, Math.sin(Math.PI * p) * s.w * 0.4);
  }],
  ['pan', (s, p, a) => {
    const [from, to] = crossBackgrounds(s, p);
    const [x, y] = vector(a.get('dir'));
    const q = smooth(p);
    draw(s, from, x * s.w * q, y * s.h * q);
    draw(s, to, -x * s.w * (1 - q), -y * s.h * (1 - q));
  }],
  ['ferris', (s, p, a) => {
    const [from, to] = crossBackgrounds(s, p);
    const way = vector(a.get('dir'))[0];
    const q = smooth(p) * (Math.PI / 2);
    // The cars of a wheel below the slide stay upright.
    const radius = s.w * 1.2;
    const car = (angle: number) => ({ dx: way * radius * Math.sin(angle), dy: radius * (1 - Math.cos(angle)) });
    place(s, from, car(q));
    place(s, to, car(q - Math.PI / 2));
  }],
  ['flythrough', (s, p, a) => {
    const [from, to] = crossBackgrounds(s, p);
    const inward = a.get('dir') !== 'out';
    const q = smooth(p);
    const over = a.get('hasBounce') === '1' ? Math.sin(Math.PI * clamp((p - 0.6) / 0.4)) * 0.06 : 0;
    place(s, from, { scale: inward ? 1 + 2 * q : 1 - 0.7 * q, alpha: 1 - 2 * q });
    place(s, to, { scale: (inward ? lerp(0.3, 1, q) : lerp(3, 1, q)) + (inward ? over : -over), alpha: 2 * q - 1 });
  }],
  ['warp', (s, p, a) => {
    const inward = a.get('dir') === 'in';
    const q = smooth(p);
    black(s);
    place(s, s.prev, { scale: inward ? 1 + 2 * q : lerp(1, 0.5, q), alpha: 1 - q });
    place(s, s.next, { scale: inward ? lerp(0.5, 1, q) : lerp(3, 1, q), alpha: q });
  }],
  ['doors', (s, p, a) => {
    black(s);
    const q = smooth(p);
    drawTurned(s, s.next, { axis: 'y', angle: 0, z: s.w * (1 - q) });
    if (q < 1) halves(s, s.prev, axisOf(a.get('dir')), (Math.PI / 2) * q);
  }],
  ['window', (s, p, a) => {
    const [from, to] = crossBackgrounds(s, p);
    const q = smooth(p);
    place(s, from, { scale: 1 + q, alpha: 1 - 2 * q });
    halves(s, to, axisOf(a.get('dir')), (Math.PI / 2) * (1 - q));
  }],
  ['switch', (s, p, a) => {
    black(s);
    const way = vector(a.get('dir'))[0];
    const q = smooth(p);
    const aside = Math.sin(Math.PI * q) * s.w * 0.6;
    const sides = [
      () => drawTurned(s, s.prev, { axis: 'y', angle: way * 0.5 * Math.sin(Math.PI * q), at: way * aside, z: s.w * q }),
      () => drawTurned(s, s.next, { axis: 'y', angle: -way * 0.5 * Math.sin(Math.PI * q), at: -way * aside, z: s.w * (1 - q) }),
    ];
    for (const side of q < 0.5 ? sides.reverse() : sides) side();
  }],
  ['reveal', (s, p, a) => {
    const way = vector(a.get('dir'))[0];
    const drift = s.w * 0.05;
    if (a.get('thruBlk') === '1') {
      black(s);
      if (p < 0.5) place(s, s.prev, { dx: way * drift * 2 * p, alpha: 1 - 2 * p });
      else place(s, s.next, { dx: way * drift * (2 * p - 2), alpha: 2 * p - 1 });
      return;
    }
    draw(s, s.next);
    place(s, s.prev, { dx: way * drift * p, alpha: 1 - p });
  }],
  ['glitter', (s, p, a) => {
    const [x, y] = vector(a.get('dir'));
    const behind = (c: Cell): number => {
      const [cx, cy] = [c.x / s.w, c.y / s.h];
      return x ? (x > 0 ? cx : 1 - cx) : y > 0 ? cy : 1 - cy;
    };
    growCells(s, cellsOf(s, 40), a.get('pattern') === 'hexagon' ? 6 : 4, p, (c) => clamp(0.8 * behind(c) + 0.2 * c.luck));
  }],
  ['honeycomb', (s, p) => growCells(s, cellsOf(s, 14), 6, p, (c) => c.luck)],
  ['ripple', (s, p, a) => {
    const dir = a.get('dir');
    const [x, y] = dir === 'center' ? [0, 0] : vector(dir);
    const [cx, cy] = [(s.w * (1 + x)) / 2, (s.h * (1 + y)) / 2];
    const reach = Math.hypot(s.w, s.h) * (dir === 'center' ? 0.5 : 1);
    const wave = reach * 0.15;
    const front = p * (reach + wave);
    draw(s, s.prev);
    const { ctx } = s;
    // Rings about the front are a little larger than they should be, like water.
    for (let i = 0; i <= 8; i++) {
      const r = front - (wave * i) / 8;
      if (r <= 0) break;
      const scale = 1 + 0.03 * Math.sin((Math.PI * i) / 8);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      ctx.clip();
      ctx.globalAlpha = (i + 1) / 9;
      ctx.translate(cx * (1 - scale), cy * (1 - scale));
      ctx.scale(scale, scale);
      ctx.drawImage(s.next, 0, 0);
      ctx.restore();
    }
  }],
  ['shred', (s, p, a) => {
    black(s);
    const inward = a.get('dir') !== 'out';
    const grid = a.get('pattern') === 'rectangle' ? ([12, 8] as const) : ([30, 1] as const);
    const scatter = (q: number, sign: number) => ({ x, y, luck }: { x: number; y: number; luck: number }) => ({
      dx: (x - 0.5) * q * sign, dy: (y - 0.5) * q * sign + (luck - 0.5) * q, scale: 1 - q * 0.5 * sign, turn: (luck - 0.5) * q * 2, alpha: 1 - q,
    });
    if (p < 0.5) flyPieces(s, s.prev, grid, scatter(smooth(2 * p), inward ? 1 : -1));
    else flyPieces(s, s.next, grid, scatter(smooth(2 - 2 * p), inward ? -1 : 1));
  }],
  ['vortex', (s, p, a) => {
    const [x, y] = vector(a.get('dir'));
    draw(s, s.next);
    veil(s, '#000000', 1 - smooth(clamp(2 * p - 1)));
    flyPieces(s, s.prev, [32, 18], ({ x: px, y: py, luck }) => {
      const behind = x ? (x > 0 ? 1 - px : px) : y > 0 ? 1 - py : py;
      const q = clamp((p - 0.4 * (0.7 * behind + 0.3 * luck)) / 0.6);
      const angle = q * Math.PI * 1.5;
      const [ox, oy] = [px - 0.5, py - 0.5];
      const [nx, ny] = [(ox * Math.cos(angle) - oy * Math.sin(angle)) * (1 - q), (ox * Math.sin(angle) + oy * Math.cos(angle)) * (1 - q)];
      return { dx: nx - ox + x * q * 0.3, dy: ny - oy + y * q * 0.3, scale: 1 - q, turn: angle, alpha: 1 - q };
    });
  }],
]);

/** `<p15:prstTrans prst>`; `side` is -1 or 1 as `invX` has it. */
const PRESET_PAINTS = new Map<string, (scene: TransitionScene, p: number, side: number, down: number) => void>([
  ['fallOver', (s, p, side) => {
    draw(s, s.next);
    const { ctx, w, h } = s;
    ctx.save();
    // About a lower corner, faster and faster.
    const corner = side > 0 ? w : 0;
    ctx.translate(corner, h);
    ctx.rotate(side * (Math.PI / 2) * p * p);
    ctx.drawImage(s.prev, -corner, -h);
    ctx.restore();
  }],
  ['drape', (s, p) => {
    draw(s, s.next);
    waves(s, s.prev, (x) => ({ dy: -s.h * 1.1 * smooth(clamp(p * 1.4 - 0.4 * x)), bend: Math.sin(Math.PI * p) * 0.03 }));
  }],
  ['curtains', (s, p) => {
    const { ctx, w, h } = s;
    draw(s, s.next);
    const q = smooth(p);
    const width = (w / 2) * (1 - q);
    if (width < 1) return;
    ctx.drawImage(s.prev, 0, 0, w / 2, h, 0, 0, width, h);
    ctx.drawImage(s.prev, w / 2, 0, w / 2, h, w - width, 0, width, h);
  }],
  ['wind', (s, p, side) => {
    draw(s, s.next);
    const q = smooth(p);
    waves(s, s.prev, (x) => ({ dx: side * s.w * 1.2 * q, dy: Math.sin(x * 6 + p * 12) * s.h * 0.08 * Math.sin(Math.PI * clamp(p * 1.5)) }));
  }],
  ['prestige', (s, p) => {
    draw(s, s.next);
    veil(s, '#000000', 1 - p);
    waves(s, s.prev, (x) => ({ dy: s.h * 1.2 * smooth(clamp(p * 1.5 - Math.abs(x - 0.5))) }));
  }],
  ['fracture', (s, p, side) => {
    draw(s, s.next);
    flyPieces(s, s.prev, [10, 6], ({ x, y, luck }) => {
      const q = clamp((p - 0.3 * luck) / 0.7);
      return { dx: (x - 0.5) * q, dy: (y - 0.5) * q * 0.5 + q * q, scale: 1 + q * 0.3, turn: side * (luck - 0.5) * q * 4, alpha: 1 - q * q };
    });
  }],
  ['crush', (s, p) => {
    draw(s, s.next);
    const q = smooth(p);
    place(s, s.prev, { scale: 1 - q, turn: q * 1.2, dy: s.h * 0.3 * q * q });
  }],
  ['peelOff', (s, p, side, down) => {
    const q = smooth(p);
    draw(s, s.next);
    const { ctx, w, h } = s;
    const [fx, fy] = [side > 0 ? 0 : 1, down > 0 ? 0 : 1];
    // What is left of the page, up to a line across the corner it is peeled from.
    const at = (x: number, y: number): readonly [number, number] => [Math.abs(fx - x) * w, Math.abs(fy - y) * h];
    ctx.save();
    ctx.beginPath();
    for (const [i, [x, y]] of [at(2 * q - 1, 1), at(2 * q, 0), at(3, 0), at(3, 1)].entries()) {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(s.prev, 0, 0);
    ctx.restore();
  }],
  ['pageCurlDouble', (s, p, side) => {
    // The leaf between the two halves of an open book turns over.
    const { ctx, w, h } = s;
    const [leaf, rest] = side > 0 ? [0, w / 2] : [w / 2, 0];
    ctx.drawImage(s.next, leaf, 0, w / 2, h, leaf, 0, w / 2, h);
    ctx.drawImage(s.prev, rest, 0, w / 2, h, rest, 0, w / 2, h);
    const turn = Math.PI * smooth(p);
    const front = turn < Math.PI / 2;
    const onLeaf = front === side > 0;
    const angle = front ? turn : Math.PI - turn;
    drawTurned(s, front ? s.prev : s.next, {
      axis: 'y', angle: onLeaf ? angle : -angle, at: (onLeaf ? -1 : 1) * (w / 4) * Math.cos(angle), z: -(w / 4) * Math.sin(angle),
      ...(onLeaf ? { from: 0, to: 0.5 } : { from: 0.5, to: 1 }),
    });
  }],
  ['pageCurlSingle', (s, p, side) => {
    draw(s, s.next);
    const turn = (Math.PI / 2) * smooth(p);
    // About one side of the slide, towards the viewer.
    drawTurned(s, s.prev, {
      axis: 'y', angle: side * -turn, at: -side * (s.w / 2) * (1 - Math.cos(turn)), z: -(s.w / 2) * Math.sin(turn),
    });
  }],
  ['airplane', (s, p, side) => {
    draw(s, s.next);
    const [fold, fly] = [smooth(clamp(2 * p)), clamp(2 * p - 1)];
    place(s, s.prev, {
      scale: lerp(1, 0.25, fold) * (1 - 0.6 * fly), turn: -side * 0.3 * fold, dx: side * s.w * 0.8 * fly * fly, dy: -s.h * 0.7 * fly * fly,
    });
  }],
  ['origami', (s, p, side) => {
    draw(s, s.next);
    const { ctx, w, h } = s;
    const [fold, fly] = [smooth(clamp(2 * p)), smooth(clamp(2 * p - 1))];
    const width = (w / 2) * (1 - fold * 0.8);
    ctx.save();
    ctx.translate(side * w * fly, -h * 0.5 * Math.sin((Math.PI / 2) * fly));
    ctx.globalAlpha = 1 - fly;
    ctx.drawImage(s.prev, 0, 0, w / 2, h, w / 2 - width, 0, width, h);
    ctx.drawImage(s.prev, w / 2, 0, w / 2, h, w / 2, 0, width, h);
    ctx.restore();
  }],
]);

/** `image` in upright slices, each moved on its own. */
function waves(
  { ctx, w, h }: TransitionScene,
  image: Picture,
  to: (x: number) => { dx?: number; dy?: number; bend?: number },
): void {
  for (let i = 0; i < WAVES; i++) {
    const x = i / WAVES;
    const { dx = 0, dy = 0, bend = 0 } = to(x);
    const size = h * (1 + bend * Math.sin(x * 20));
    ctx.drawImage(image, x * w, 0, w / WAVES, h, x * w + dx, dy, w / WAVES + 0.6, size);
  }
}

/** The effects a random transition picks from: all that ECMA-376 has. */
const RANDOM = [
  'blinds', 'checker', 'circle', 'comb', 'cover', 'diamond', 'dissolve', 'newsflash', 'plus', 'pull', 'randomBar',
  'split', 'strips', 'wedge', 'wheel', 'zoom',
];

/** The painter of an effect; a random one is picked here, so once per transition. */
export function transitionPainter(
  effect: TransitionEffect | undefined,
  transition: SlideTransition,
  luck: () => number = Math.random,
): (scene: TransitionScene, progress: number) => void {
  if (effect?.name === 'prstTrans') {
    const preset = PRESET_PAINTS.get(effect.attrs.get('prst') ?? '');
    const side = effect.attrs.get('invX') === '1' ? -1 : 1;
    const down = effect.attrs.get('invY') === '1' ? -1 : 1;
    if (preset) return (scene, p) => preset(scene, clamp(p), side, down);
  }
  const name = effect?.name === 'random' ? RANDOM[Math.min(RANDOM.length - 1, Math.floor(luck() * RANDOM.length))] : effect?.name;
  const paint = name === undefined ? undefined : PAINTS.get(name);
  // The plain types are the ones the app has itself.
  if (effect && paint && (name !== 'fade' || effect.attrs.get('thruBlk') === '1')) {
    return (scene, p) => paint(scene, clamp(p), effect.attrs);
  }
  return (scene, p) => paintPlain(scene, transition, clamp(p));
}

function paintPlain(scene: TransitionScene, transition: SlideTransition, p: number): void {
  const { ctx, w, h } = scene;
  const at = sampleTransition(transition, p, { w, h });
  if (at.prevAlpha < 1 && at.nextAlpha < 1) return blend(ctx, scene.prev, scene.next, p);
  draw(scene, scene.prev, at.prevDx, at.prevDy, at.prevAlpha);
  ctx.save();
  if (at.clipNext) {
    ctx.beginPath();
    ctx.rect(at.clipNext.x, at.clipNext.y, at.clipNext.w, at.clipNext.h);
    ctx.clip();
  }
  draw(scene, scene.next, at.nextDx, at.nextDy, at.nextAlpha);
  ctx.restore();
}
