import { readReflectionCopy, type Block, type TextEffects } from '@wafflebase/docs';
import type { BoxAnchor, DropShadow, Effects, Glow, InnerShadow, Reflection, ShapeElement } from './element';
import { isColor } from './paint';
import { readThreeD } from './three-d';

/**
 * Stored effects, checked, and where a shadow falls. Shared by the canvas and
 * the server's SVG preview. No DOM here.
 */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Longer than any slide: past it a stored length is junk. */
const MAX_LENGTH = 2000;
const MAX_SCALE = 10;
/** Short of a right angle, where a slant has no end. */
const MAX_SKEW = (85 * Math.PI) / 180;

const clamp = (v: unknown, lo: number, hi: number, absent: number): number =>
  finite(v) ? Math.max(lo, Math.min(hi, v)) : absent;
const length = (v: unknown): number => clamp(v, 0, MAX_LENGTH, 0);

const ANCHORS = new Map<unknown, readonly [number, number]>([
  ['tl', [0, 0]], ['t', [0.5, 0]], ['tr', [1, 0]],
  ['l', [0, 0.5]], ['ctr', [0.5, 0.5]], ['r', [1, 0.5]],
  ['bl', [0, 1]], ['b', [0.5, 1]], ['br', [1, 1]],
]);

export function isBoxAnchor(value: unknown): value is BoxAnchor {
  return ANCHORS.has(value);
}

function readShade(value: unknown): InnerShadow | undefined {
  const s = value as Partial<InnerShadow> | null | undefined;
  if (!s || typeof s !== 'object' || !(typeof s.color === 'string' || isColor(s.color))) return undefined;
  return {
    color: s.color,
    opacity: clamp(s.opacity, 0, 1, 1),
    angle: finite(s.angle) ? s.angle : 0,
    distance: length(s.distance),
    blur: length(s.blur),
  };
}

function readShadow(value: unknown): DropShadow | undefined {
  const base = readShade(value);
  if (!base) return undefined;
  const s = value as Partial<DropShadow>;
  return {
    ...base,
    rotWithShape: s.rotWithShape !== false,
    scaleX: clamp(s.scaleX, -MAX_SCALE, MAX_SCALE, 1),
    scaleY: clamp(s.scaleY, -MAX_SCALE, MAX_SCALE, 1),
    skewX: clamp(s.skewX, -MAX_SKEW, MAX_SKEW, 0),
    skewY: clamp(s.skewY, -MAX_SKEW, MAX_SKEW, 0),
    align: isBoxAnchor(s.align) ? s.align : 'b',
  };
}

function readGlow(value: unknown): Glow | undefined {
  const g = value as Partial<Glow> | null | undefined;
  const shade = readShade(value);
  const radius = length(g?.radius);
  return shade && radius > 0 ? { color: shade.color, opacity: shade.opacity, radius } : undefined;
}

/**
 * The effects that are painted from the element's silhouette, checked.
 * `undefined` when there are none, or just a drop shadow or a reflection as
 * the app makes them, which the canvas paints by its own means.
 */
export function readEffects(value: unknown): Omit<Effects, 'reflection' | 'threeD'> | undefined {
  const { reflection: _, threeD: _3d, ...e } = checkedEffects(value) ?? {};
  const imported = typeof (value as Effects | null | undefined)?.shadow?.rotWithShape === 'boolean';
  if (!e.glow && !e.innerShadow && !e.softEdge && !(e.shadow && imported)) return undefined;
  return e;
}

export function readReflection(value: unknown): Reflection | undefined {
  const r = value as Partial<Reflection> | null | undefined;
  if (!r || typeof r !== 'object') return undefined;
  return {
    opacity: clamp(r.opacity, 0, 1, 1),
    distance: length(r.distance),
    size: clamp(r.size, 0, 1, 1),
    ...readReflectionCopy(r, MAX_LENGTH),
  };
}

/** Whether a reflection is the mirror image straight down the app makes, sharp and fading to nothing. */
export function isPlainReflection({ opacity: _o, distance: _d, size: _s, ...copy }: Reflection): boolean {
  return Object.keys(copy).length === 0;
}

const DOWN = Math.PI / 2;

/**
 * Where the reflection of a `w × h` box falls, as {@link shadowMatrix} has it,
 * and the line it fades along in the space `m` leads to: `stops` are places
 * (0..1) on it with the opacity there.
 */
export function reflectionPlace(
  r: Reflection,
  size: { w: number; h: number },
  m: Affine,
  mirror?: { h: boolean; v: boolean },
): { matrix: Affine; fade: { x1: number; y1: number; x2: number; y2: number; stops: Array<[number, number]> } } {
  const { angle = DOWN, fadeAngle = DOWN, scaleX = 1, scaleY = -1, align = 'bl', rotWithShape = true, start = 0 } = r;
  const matrix = shadowMatrix(
    { ...r, color: '#000000', blur: 0, angle, scaleX, scaleY, align, rotWithShape },
    size, m, mirror,
  );
  const placed = multiply(matrix, m);
  const turn = rotWithShape ? Math.atan2(m.b * (mirror?.h ? -1 : 1), m.a * (mirror?.h ? -1 : 1)) : 0;
  const [ux, uy] = [Math.cos(fadeAngle + turn), Math.sin(fadeAngle + turn)];
  const along = [[0, 0], [size.w, 0], [0, size.h], [size.w, size.h]].map(
    ([x, y]) => (placed.a * x + placed.c * y + placed.e) * ux + (placed.b * x + placed.d * y + placed.f) * uy,
  );
  const [from, to] = [Math.min(...along), Math.max(...along)];
  const end = Math.max(start, r.size);
  return {
    matrix,
    fade: {
      x1: from * ux, y1: from * uy, x2: to * ux, y2: to * uy,
      stops: [[start, r.opacity], [end, r.endOpacity ?? 0]],
    },
  };
}

/** All stored effects, checked; `undefined` when there are none. */
export function checkedEffects(value: unknown): Effects | undefined {
  const e = value as Effects | null | undefined;
  if (!e || typeof e !== 'object') return undefined;
  const shadow = readShadow(e.shadow);
  const glow = readGlow(e.glow);
  const innerShadow = readShade(e.innerShadow);
  const radius = length(e.softEdge?.radius);
  const reflection = readReflection(e.reflection);
  const threeD = readThreeD(e.threeD);
  if (!shadow && !glow && !innerShadow && !radius && !reflection && !threeD) return undefined;
  return {
    ...(shadow ? { shadow } : {}),
    ...(glow ? { glow } : {}),
    ...(innerShadow ? { innerShadow } : {}),
    ...(radius ? { softEdge: { radius } } : {}),
    ...(reflection ? { reflection } : {}),
    ...(threeD ? { threeD } : {}),
  };
}

/**
 * `effects` for an element whose box no longer has the `rotation` they turned
 * with: a line keeps only its ends, an imported group only its members.
 */
export function turnEffects(effects: Effects, rotation: number): Effects {
  const { shadow, innerShadow } = effects;
  if (!rotation) return effects;
  return {
    ...effects,
    ...(shadow?.rotWithShape ? { shadow: { ...shadow, angle: shadow.angle + rotation } } : {}),
    ...(innerShadow ? { innerShadow: { ...innerShadow, angle: innerShadow.angle + rotation } } : {}),
  };
}

/** `x' = a·x + c·y + e`, `y' = b·x + d·y + f`, as a canvas has it. */
export type Affine = { a: number; b: number; c: number; d: number; e: number; f: number };

export function multiply(m: Affine, n: Affine): Affine {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

/** `undefined` for a matrix that flattens everything onto a line. */
export function invert({ a, b, c, d, e, f }: Affine): Affine | undefined {
  const det = a * d - b * c;
  if (!(Math.abs(det) > 1e-12) || !Number.isFinite(det)) return undefined;
  return {
    a: d / det,
    b: -b / det,
    c: -c / det,
    d: a / det,
    e: (c * f - d * e) / det,
    f: (b * e - a * f) / det,
  };
}

/** Whether a shadow is its shape moved, neither scaled nor slanted. */
export function isPlainShadow(s: DropShadow): boolean {
  return s.scaleX === 1 && s.scaleY === 1 && !s.skewX && !s.skewY;
}

/**
 * Where the shadow of a `w × h` box at the origin of `m` falls: the matrix
 * that takes the painted box to it. `m` leads to the space the matrix works
 * in. A shadow turns with its shape but is not mirrored with it, so `mirror`
 * names the flips in `m`; without `rotWithShape` only the scale of `m` counts,
 * and the anchor is one of the upright box around the turned shape.
 */
export function shadowMatrix(
  s: DropShadow,
  { w, h }: { w: number; h: number },
  m: Affine,
  mirror: { h: boolean; v: boolean } = { h: false, v: false },
): Affine {
  const at = (x: number, y: number) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });
  const [fx, fy] = ANCHORS.get(s.align)!;
  let axes: Affine;
  let anchor: { x: number; y: number };
  if (s.rotWithShape) {
    const [sx, sy] = [mirror.h ? -1 : 1, mirror.v ? -1 : 1];
    axes = { a: m.a * sx, b: m.b * sx, c: m.c * sy, d: m.d * sy, e: 0, f: 0 };
    anchor = at((mirror.h ? 1 - fx : fx) * w, (mirror.v ? 1 - fy : fy) * h);
  } else {
    const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    axes = { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 };
    const corners = [at(0, 0), at(w, 0), at(0, h), at(w, h)];
    const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)];
    const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
    anchor = { x: x0 + fx * (Math.max(...xs) - x0), y: y0 + fy * (Math.max(...ys) - y0) };
  }
  const shape: Affine = {
    a: s.scaleX ?? 1,
    b: Math.tan(s.skewY ?? 0),
    c: Math.tan(s.skewX ?? 0),
    d: s.scaleY ?? 1,
    e: s.distance * Math.cos(s.angle),
    f: s.distance * Math.sin(s.angle),
  };
  const back = invert(axes);
  if (!back) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  // About the anchor, along the axes.
  const local = multiply(multiply(axes, shape), back);
  return multiply({ ...local, e: local.e + anchor.x, f: local.f + anchor.y }, {
    a: 1, b: 0, c: 0, d: 1, e: -anchor.x, f: -anchor.y,
  });
}

/** Room for text that overflows its box, and for what grouped elements paint beyond theirs. */
export const TEXT_OVERHANG = 64;

/** Kinds that may reach outside their frame, by a tail or by their own points. */
const LOOSE_KINDS = /callout\d?$|^freeform$/i;

/** How far a shape, picture or text box paints beyond its frame, in px. */
export function paintOverhang(
  { w, h }: { w: number; h: number },
  { stroke, kind, arrowheads }: Partial<Pick<ShapeElement['data'], 'stroke' | 'kind' | 'arrowheads'>>,
): number {
  const width = stroke && stroke.width > 0 ? stroke.width : 0;
  // The largest head is five line widths of at least four px.
  const line = arrowheads ? 5 * Math.max(width, 4) : 2 * width;
  return line + (kind && LOOSE_KINDS.test(kind) ? Math.max(w, h) : 0);
}

const PX_PER_PT = 96 / 72;

/** A reflection with its lengths `scale` times as long. */
export function scaleReflection<T extends { distance: number; blur?: number }>(r: T, scale: number): T {
  return { ...r, distance: r.distance * scale, ...(r.blur && { blur: r.blur * scale }) };
}

/** Effects of a run, in points, as those of an element, in px. */
export function effectsOfText({ shadow, glow, innerShadow, softEdge, reflection }: TextEffects): Effects {
  // An element's effect has its opacity beside the color.
  const tint = (stored: NonNullable<TextEffects['shadow']>['color']) => {
    if (typeof stored === 'string') return { color: stored, opacity: 1 };
    const { alpha = 1, ...color } = stored;
    return { color: color as Glow['color'], opacity: alpha };
  };
  const shade = ({ color, blur, dx, dy }: NonNullable<TextEffects['shadow']>): InnerShadow => ({
    ...tint(color),
    blur: blur * PX_PER_PT,
    distance: Math.hypot(dx, dy) * PX_PER_PT,
    angle: Math.atan2(dy, dx),
  });
  return {
    ...(shadow && { shadow: { ...shade(shadow), rotWithShape: true } }),
    ...(glow && { glow: { ...tint(glow.color), radius: glow.radius * PX_PER_PT } }),
    ...(innerShadow && { innerShadow: shade(innerShadow) }),
    ...(softEdge && { softEdge: { radius: softEdge.radius * PX_PER_PT } }),
    ...(reflection && { reflection: scaleReflection(reflection, PX_PER_PT) }),
  };
}

/**
 * Take the effects off text whose every run has the same ones, to paint them
 * for the whole of it instead. `effects` is absent where runs differ, which
 * keep theirs.
 */
export function liftTextEffects(blocks: Block[]): { blocks: Block[]; effects?: Effects } {
  const lifted = blocks.flatMap((b) => b.inlines.filter((i) => i.text.trim()).map((i) => {
    const { shadow, glow, innerShadow, softEdge, reflection } = i.style.textEffects ?? {};
    return { shadow, glow, innerShadow, softEdge, reflection };
  }));
  const [first] = lifted;
  const key = JSON.stringify(first);
  if (!first || key === '{}' || lifted.some((e) => JSON.stringify(e) !== key)) return { blocks };
  const rest = blocks.map((b) => ({
    ...b,
    inlines: b.inlines.map((i) => {
      const { outline, hollow } = i.style.textEffects ?? {};
      return { ...i, style: { ...i.style, textEffects: { ...(outline && { outline }), ...(hollow && { hollow }) } } };
    }),
  }));
  return { blocks: rest, effects: effectsOfText(first) };
}
