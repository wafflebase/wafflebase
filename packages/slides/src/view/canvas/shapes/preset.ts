import type { FreeformPath, Frame, ShapeKind, TextInset } from '../../../model/element';
import { freeformTextRect } from '../../../model/freeform-parts';
import type { GradientPath } from '../../../model/paint';
import type { FrameSize, Point } from './builder';
import { PRESET_SHAPES } from './preset-shapes.generated';
import { PRESET_TEXT_WARPS } from './preset-text-warps.generated';

/**
 * Evaluates the ECMA-376 preset shape definitions (Part 1, §20.1.9). Every
 * preset is drawn from its definition, so the outline, the text box, the
 * connection sites and the adjustment handles all follow the shape's real size
 * and adjustments. The size and the adjustments are stored by peers: whatever
 * cannot be computed is 0, and nothing here throws or loops on them.
 */

/** A guide name or a literal. */
type Token = string | number;
type Env = Map<string, number>;
type FillMode = 'norm' | 'none' | 'lighten' | 'lightenLess' | 'darken' | 'darkenLess';

/** An adjustment a handle drags, within a range that may depend on the size. */
export type PresetRef = { index: number; name: string; min: Token; max: Token };

export type PresetHandle = {
  /** `x` / `y` follow the pointer along one axis; `angle` / `radius` turn and stretch. */
  refs: Array<PresetRef & { axis: 'x' | 'y' | 'angle' | 'radius' }>;
  x: Token;
  y: Token;
};

type Definition = {
  adjustments: Array<{ name: string; value: number }>;
  guides: Array<{ name: string; op: string; args: Token[] }>;
  handles: PresetHandle[];
  sites: Array<[angle: Token, x: Token, y: Token]>;
  rect: Token[];
  paths: Array<{ fill: FillMode; stroke: boolean; w: number; h: number; commands: Array<[op: string, ...Token[]]> }>;
};

/** One `<a:path>` of a shape: painted in order, fill before stroke. */
export type PresetLayer = {
  path: Path2D;
  fill: boolean;
  stroke: boolean;
  /** Lightens (> 0) or darkens the fill, see `applyShade`. */
  shade: number;
  /** All loose ends, so that it has no inside. */
  open: boolean;
};

/**
 * How far the lighter and darker faces go towards white and black. ECMA-376
 * only names the modes; these are the shares Office and LibreOffice paint.
 */
const SHADE: Record<FillMode, number> = {
  norm: 0, none: 0, lighten: 0.4, lightenLess: 0.2, darken: -0.4, darkenLess: -0.2,
};

/** DrawingML angles are 60000ths of a degree. */
const RADIAN = 10_800_000 / Math.PI;

const words = (s: string): string[] => s.split(' ');
const items = (s: string): string[][] => (s ? s.split(',').map(words) : []);
const token = (s: string): Token => (/^-?\d+$/.test(s) ? Number(s) : s);

/** The generated strings, whose format `scripts/gen-preset-shapes.mjs` documents. */
function parse(source: string): Definition {
  const [adjustments, guides, handles, sites, rect, paths] = source.split('|');
  const names = items(adjustments).map(([name, value]) => ({ name, value: Number(value) }));
  return {
    adjustments: names,
    guides: items(guides).map(([name, op, ...args]) => ({ name, op, args: args.map(token) })),
    handles: items(handles).map(([kind, ...w]) => {
      const refs = (kind === 'x' ? (['x', 'y'] as const) : (['angle', 'radius'] as const)).map((axis, i) => {
        const [name, min, max] = w.slice(3 * i);
        return { axis, name, index: names.findIndex((a) => a.name === name), min: token(min), max: token(max) };
      });
      return { refs: refs.filter((r) => r.index >= 0), x: token(w[6]), y: token(w[7]) };
    }),
    sites: items(sites).map((s) => s.map(token) as [Token, Token, Token]),
    rect: words(rect).map(token),
    paths: paths.split(';').map((p) => {
      const [[fill, stroke, w, h], ...commands] = items(p);
      return {
        fill: fill as FillMode,
        stroke: stroke === '1',
        w: Number(w),
        h: Number(h),
        commands: commands.map(([op, ...args]) => [op, ...args.map(token)]),
      };
    }),
  };
}

/** A `Map`, because `kind` comes from stored JSON. */
const SOURCES = new Map<string, string>(
  Object.entries(PRESET_SHAPES satisfies Record<Exclude<ShapeKind, 'freeform'>, string>),
);
const parsed = new Map<string, Definition>();

export function presetDefinition(kind: string): Definition | undefined {
  let def = parsed.get(kind);
  const source = SOURCES.get(kind);
  if (!def && source !== undefined) parsed.set(kind, (def = parse(source)));
  return def;
}

export const PRESET_KINDS = [...SOURCES.keys()] as ShapeKind[];

/** What a `shape` gradient on this geometry is on; see `followedGradient`. */
export function gradientPathOf(kind: string): GradientPath {
  if (kind === 'rect' || kind === 'ellipse') return kind;
  const holed = presetDefinition(kind)?.paths.some(
    (p) => p.fill !== 'none' && p.commands.filter(([op]) => op === 'M').length > 1,
  );
  return kind === 'freeform' || holed ? 'other' : 'polygon';
}

/** The adjustments' names in stored order: `['adj']`, `['adj1', 'adj2']`, … */
export function presetAdjustmentNames(kind: string): string[] {
  return presetDefinition(kind)?.adjustments.map((a) => a.name) ?? [];
}

const DIVISORS = [2, 3, 4, 5, 6, 8, 10, 12, 16, 32];

/** The guides every shape has, by name, for its size. */
export function builtinGuides({ w, h }: FrameSize): Env {
  const ss = Math.min(w, h);
  const env: Env = new Map(
    Object.entries({
      w, h, ss, ls: Math.max(w, h), l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2,
      cd2: 10_800_000, cd4: 5_400_000, cd8: 2_700_000,
      '3cd4': 16_200_000, '3cd8': 8_100_000, '5cd8': 13_500_000, '7cd8': 18_900_000,
    }),
  );
  for (const n of DIVISORS) env.set(`wd${n}`, w / n).set(`hd${n}`, h / n).set(`ssd${n}`, ss / n);
  return env;
}

/** The guide operators of ECMA-376 Part 1, §20.1.9.11. */
const OPERATORS: Record<string, (x: number, y: number, z: number) => number> = {
  val: (x) => x,
  '*/': (x, y, z) => (x * y) / z,
  '+-': (x, y, z) => x + y - z,
  '+/': (x, y, z) => (x + y) / z,
  '?:': (x, y, z) => (x > 0 ? y : z),
  abs: (x) => Math.abs(x),
  sqrt: (x) => Math.sqrt(x),
  max: (x, y) => Math.max(x, y),
  min: (x, y) => Math.min(x, y),
  pin: (x, y, z) => (y < x ? x : y > z ? z : y),
  mod: (x, y, z) => Math.sqrt(x * x + y * y + z * z),
  sin: (x, y) => x * Math.sin(y / RADIAN),
  cos: (x, y) => x * Math.cos(y / RADIAN),
  tan: (x, y) => x * Math.tan(y / RADIAN),
  at2: (x, y) => Math.atan2(y, x) * RADIAN,
  cat2: (x, y, z) => x * Math.cos(Math.atan2(z, y)),
  sat2: (x, y, z) => x * Math.sin(Math.atan2(z, y)),
};

/**
 * A formula as a file has it (`*\/ w 1 2`), with `resolve` for its operands.
 * `undefined` for an unknown operator, or when an operand it needs is.
 */
export function evaluateFormula(
  formula: string,
  resolve: (operand: string) => number | undefined,
): number | undefined {
  const [op, ...operands] = formula.trim().split(/\s+/);
  const operator = Object.hasOwn(OPERATORS, op) ? OPERATORS[op] : undefined;
  if (!operator) return undefined;
  const values = Array.from({ length: operator.length }, (_, i) =>
    operands[i] === undefined ? undefined : resolve(operands[i]),
  );
  if (values.includes(undefined)) return undefined;
  const [x = 0, y = 0, z = 0] = values;
  return operator(x, y, z);
}

const finite = (v: number): number => (Number.isFinite(v) ? v : 0);
const read = (env: Env, t: Token): number => (typeof t === 'number' ? t : (env.get(t) ?? 0));

/** `adjustments` with every missing or unusable entry at its default. */
export function presetAdjustments(def: Definition, adjustments: unknown): number[] {
  const stored = Array.isArray(adjustments) ? adjustments : [];
  return def.adjustments.map(({ value }, i) => (Number.isFinite(stored[i]) ? stored[i] : value));
}

function evaluate(def: Definition, size: FrameSize, adjustments: unknown): Env {
  const env = builtinGuides({ w: finite(size.w), h: finite(size.h) });
  const values = presetAdjustments(def, adjustments);
  def.adjustments.forEach(({ name }, i) => env.set(name, values[i]));
  for (const { name, op, args } of def.guides) {
    const [x = 0, y = 0, z = 0] = args.map((a) => read(env, a));
    env.set(name, finite(OPERATORS[op](x, y, z)));
  }
  return env;
}

/** The part of `Path2D` a preset needs. */
export type Pen = Pick<Path2D, 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'ellipse' | 'closePath'>;

/**
 * Points are in the path's own `w × h`, which `sx` / `sy` stretch to the shape.
 * An arc without a radius is left out, or drawn with `minRadius`.
 */
function drawPath(pen: Pen, path: Definition['paths'][number], env: Env, size: FrameSize, minRadius = 0): void {
  const sx = path.w ? finite(size.w) / path.w : 1;
  const sy = path.h ? finite(size.h) / path.h : 1;
  let cur: Point = { x: 0, y: 0 };
  let start = cur;
  for (const [op, ...tokens] of path.commands) {
    const v = tokens.map((t) => read(env, t));
    if (op === 'Z') {
      pen.closePath();
      cur = start;
      continue;
    }
    if (op === 'A') {
      const arc = arcTo(cur, Math.abs(v[0]) || minRadius, Math.abs(v[1]) || minRadius, v[2] / RADIAN, v[3] / RADIAN);
      if (!arc) continue;
      // `ellipse` throws on the radius a negative stored size would give.
      pen.ellipse(arc.cx * sx, arc.cy * sy, Math.abs(arc.rx * sx), Math.abs(arc.ry * sy), 0, arc.from, arc.to, arc.to < arc.from);
      cur = arc.end;
      continue;
    }
    const p = v.map((n, i) => n * (i % 2 ? sy : sx));
    if (op === 'M') pen.moveTo(p[0], p[1]);
    else if (op === 'L') pen.lineTo(p[0], p[1]);
    else if (op === 'Q') pen.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else pen.bezierCurveTo(p[0], p[1], p[2], p[3], p[4], p[5]);
    cur = { x: v[v.length - 2], y: v[v.length - 1] };
    if (op === 'M') start = cur;
  }
}

/**
 * `<a:arcTo>` as an ellipse: the current point lies on it at `angle`. Angles
 * are those of the ray from the center, not the ellipse's parameter; only then
 * do the eleven arcs of `cloud` meet again and fill its box.
 */
function arcTo(cur: Point, rx: number, ry: number, angle: number, sweep: number) {
  if (!(rx > 0 && ry > 0) || !sweep) return undefined;
  const parameter = (a: number): number => {
    const turns = Math.round((a - Math.atan2(Math.sin(a), Math.cos(a))) / (2 * Math.PI));
    return Math.atan2(rx * Math.sin(a), ry * Math.cos(a)) + turns * 2 * Math.PI;
  };
  const from = parameter(angle);
  const to = Math.abs(sweep) < 2 * Math.PI ? parameter(angle + sweep) : from + Math.sign(sweep) * 2 * Math.PI;
  const cx = cur.x - rx * Math.cos(from);
  const cy = cur.y - ry * Math.sin(from);
  return { cx, cy, rx, ry, from, to, end: { x: cx + rx * Math.cos(to), y: cy + ry * Math.sin(to) } };
}

/** What to paint for a preset, or `undefined` for a kind that is not one. */
export function presetLayers(kind: string, size: FrameSize, adjustments?: number[]): PresetLayer[] | undefined {
  const def = presetDefinition(kind);
  if (!def) return undefined;
  const env = evaluate(def, size, adjustments);
  return def.paths.map((p) => {
    const path = new Path2D();
    drawPath(path, p, env, size);
    const open = !p.commands.some(([op]) => op === 'Z');
    return { path, fill: p.fill !== 'none', stroke: p.stroke, shade: SHADE[p.fill], open };
  });
}

/**
 * The paths that are filled, or those that are stroked, in one: the silhouette
 * for hit tests, picture clips and gradients, and the lines for icons.
 */
export function presetPath(
  kind: string,
  part: 'fill' | 'stroke',
  size: FrameSize,
  adjustments?: number[],
): Path2D {
  const path = new Path2D();
  drawPreset(path, kind, part, size, adjustments);
  return path;
}

/** {@link presetPath} with any pen; `false` for a kind that is not a preset. */
export function drawPreset(
  pen: Pen,
  kind: string,
  part: 'fill' | 'stroke',
  size: FrameSize,
  adjustments?: number[],
): boolean {
  const def = presetDefinition(kind);
  if (!def) return false;
  const env = evaluate(def, size, adjustments);
  for (const p of def.paths) {
    if (part === 'fill' ? p.fill !== 'none' : p.stroke) drawPath(pen, p, env, size);
  }
  return true;
}

/** Where a shape's text goes, in px; the whole frame when nothing is left of it. */
export function presetTextRect(
  kind: string,
  size: FrameSize,
  adjustments?: number[],
  path?: FreeformPath,
): { l: number; t: number; r: number; b: number } {
  const own = kind === 'freeform' ? freeformTextRect(path) : undefined;
  if (own) return { l: own.l * size.w, t: own.t * size.h, r: own.r * size.w, b: own.b * size.h };
  const def = presetDefinition(kind);
  if (def) {
    const env = evaluate(def, size, adjustments);
    const [l, t, r, b] = def.rect.map((v) => read(env, v));
    if (r > l && b > t) return { l, t, r, b };
  }
  return { l: 0, t: 0, r: size.w, b: size.h };
}

/**
 * `pad` within the text rectangle, as distances from the frame's sides. The
 * rectangle mirrors with a flipped outline; the text and its padding do not.
 */
export function presetTextInset(
  kind: string,
  size: FrameSize,
  pad: TextInset,
  adjustments?: number[],
  { flipH, flipV }: Pick<Frame, 'flipH' | 'flipV'> = {},
  path?: FreeformPath,
): TextInset {
  const { l, t, r, b } = presetTextRect(kind, size, adjustments, path);
  const [left, right] = flipH ? [size.w - r, l] : [l, size.w - r];
  const [top, bottom] = flipV ? [size.h - b, t] : [t, size.h - b];
  return {
    left: left + pad.left,
    top: top + pad.top,
    right: right + pad.right,
    bottom: bottom + pad.bottom,
  };
}

/** The connection sites in `<a:cxnLst>` order, in px; angles in radians, -π to π. */
export function presetSites(
  kind: string,
  size: FrameSize,
  adjustments?: number[],
): Array<Point & { angle: number }> {
  const def = presetDefinition(kind);
  if (!def) return [];
  const env = evaluate(def, size, adjustments);
  return def.sites.map(([a, x, y]) => {
    const angle = read(env, a) / RADIAN;
    return { angle: Math.atan2(Math.sin(angle), Math.cos(angle)), x: read(env, x), y: read(env, y) };
  });
}

export function presetHandlePosition(
  def: Definition,
  handle: PresetHandle,
  size: FrameSize,
  adjustments: number[],
): Point {
  const env = evaluate(def, size, adjustments);
  return { x: read(env, handle.x), y: read(env, handle.y) };
}

const GRID = 32;
/** Enough to narrow the widest range of the definitions, 2^32, to one. */
const STEPS = 48;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

/**
 * The adjustments that bring `handle` closest to `pointer`. The definitions say
 * where a handle is for an adjustment, not the reverse, so each adjustment is
 * searched for in turn: a grid over its range, then a golden-section search
 * around the best point. An angle is searched for by direction from the middle
 * of the frame, which every definition turns about; as the direction of a
 * squashed shape also depends on the radius, the two take a few turns.
 */
export function dragPresetHandle(
  def: Definition,
  handle: PresetHandle,
  size: FrameSize,
  adjustments: number[],
  pointer: Point,
): number[] {
  const out = presetAdjustments(def, adjustments);
  const polar = handle.refs.length > 1 && handle.refs[0].axis === 'angle';
  const turns = polar ? [...handle.refs, ...handle.refs, ...handle.refs] : handle.refs;
  const direction = (p: Point) => Math.atan2(p.y - size.h / 2, p.x - size.w / 2);
  for (const { axis, index, min, max } of turns) {
    const env = evaluate(def, size, out);
    const [lo, hi] = [read(env, min), read(env, max)];
    if (!(hi > lo)) continue;
    const distance = (value: number): number => {
      const p = presetHandlePosition(def, handle, size, out.map((v, i) => (i === index ? value : v)));
      if (axis === 'x') return Math.abs(p.x - pointer.x);
      if (axis === 'y') return Math.abs(p.y - pointer.y);
      if (axis === 'angle') {
        const turn = direction(p) - direction(pointer);
        return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      }
      return Math.hypot(p.x - pointer.x, p.y - pointer.y);
    };
    const step = (hi - lo) / GRID;
    let best = 0;
    for (let i = 1; i <= GRID; i++) {
      if (distance(lo + i * step) < distance(lo + best * step)) best = i;
    }
    let a = Math.max(lo, lo + (best - 1) * step);
    let b = Math.min(hi, lo + (best + 1) * step);
    for (let i = 0; i < STEPS && b - a > 0.5; i++) {
      const c = b - GOLDEN * (b - a);
      const d = a + GOLDEN * (b - a);
      if (distance(c) <= distance(d)) b = d;
      else a = c;
    }
    const found = Math.round(Math.min(hi, Math.max(lo, (a + b) / 2)));
    // Where the handle no longer moves, the search would run off to one side.
    if (distance(found) < distance(out[index])) out[index] = found;
  }
  return out;
}

const warps = new Map<string, Definition | string>(Object.entries(PRESET_TEXT_WARPS));

function warpDefinition(preset: string): Definition | undefined {
  const known = warps.get(preset);
  if (typeof known !== 'string') return known;
  const def = parse(known);
  warps.set(preset, def);
  return def;
}

export const TEXT_WARP_PRESETS: readonly string[] = [...warps.keys()];

/** The adjustments of a text warp at their defaults; `undefined` when `preset` is not one. */
export function textWarpAdjustments(preset: string): Definition['adjustments'] | undefined {
  return warpDefinition(preset)?.adjustments;
}

/**
 * Draw each path of a text warp on a pen of its own. A flat arc is still a
 * path there: it is the straight edge an adjustment of 0 leaves.
 */
export function drawTextWarp(preset: string, size: FrameSize, adjustments: unknown, newPen: () => Pen): void {
  const def = warpDefinition(preset);
  if (!def) return;
  const env = evaluate(def, size, adjustments);
  for (const p of def.paths) drawPath(newPen(), p, env, size, 1e-6);
}
