import type { Point } from '@wafflebase/core/geometry';
import type { ConnectorElement, ConnectorPreset } from './connector';

/**
 * Geometry of the stored OOXML connector presets (`bentConnector2..5`,
 * `curvedConnector2..5`), from ECMA-376's `presetShapeDefinitions.xml`.
 *
 * The definitions draw from the top left to the bottom right of a frame that
 * `<a:xfrm>` then mirrors and turns. Both ends of the line are corners of that
 * frame, so the ends and the turn say everything: the mirroring is which end
 * lies where. Every value here is along (`x`) or across (`y`) the turned axes.
 */

const DEFAULT_ADJ = 50000;
/**
 * Farthest a leg may reach past the ends, in slide px: about five slides. Our
 * bound on peer-written numbers, not one from the format.
 */
const MAX_REACH = 10000;
/** How far (px) glued ends may be from where the file had them, unmoved. */
export const PRESET_SLACK = 2;
/** Narrowest box a loop is written against: one point, PowerPoint's own. */
const MIN_BOX = 2;

/**
 * The connector's stored preset if it is well formed and in use. A bend beside
 * it was written by a client that does not know presets, and wins.
 */
export function readConnectorPreset(c: ConnectorElement): Required<ConnectorPreset> | undefined {
  const p = c.preset;
  if (!p || typeof p !== 'object' || (c.routing !== 'elbow' && c.routing !== 'curved')) return undefined;
  if (c.elbowBend !== undefined || c.curveBend !== undefined) return undefined;
  const angle = p.angle ?? 0;
  if (![2, 3, 4, 5].includes(p.bends) || ![angle, p.span?.x, p.span?.y].every(Number.isFinite)) return undefined;
  const adj = Array.from({ length: p.bends - 2 }, (_, i) => {
    const v = p.adj?.[i];
    return Number.isFinite(v) ? v! : DEFAULT_ADJ;
  });
  return { bends: p.bends, adj, angle, span: p.span };
}

/** Turn `p` by `angle`; whole quarter turns stay exact. */
function turn(p: Point, angle: number): Point {
  const snap = (n: number) => (Math.abs(n) < 1e-9 ? 0 : n);
  const cos = snap(Math.cos(angle));
  const sin = snap(Math.sin(angle));
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/**
 * Where an adjustment puts its leg between ends `a` and `b`. Inside the box it
 * is a share of it. Outside it keeps the distance the file drew it at, on the
 * same side: files describe a U-turn as a box one point wide with an
 * adjustment of 1800%, and scaling that with the box would throw the loop off
 * the slide as soon as an end moves.
 */
function legAt(adj: number, a: number, b: number, span: number): number {
  const f = adj / 100000;
  if (f >= 0 && f <= 1) return a + f * (b - a);
  const past = Math.min(MAX_REACH, Math.max(-MAX_REACH, (f < 0 ? f : f - 1) * span));
  return (past > 0 ? Math.max(a, b) : Math.min(a, b)) + past;
}

/** Inverse of {@link legAt} for a box from `a` to `b`. */
function adjOf(leg: number, a: number, b: number): number {
  const span = b - a;
  return Math.round(((leg - a) / span) * 100000);
}

type P = Required<ConnectorPreset>;
interface Laid {
  a: Point;
  b: Point;
  /** One per adjustment, alternately along and across. */
  legs: number[];
}

/** The ends and legs in the preset's own axes. */
function lay(p: P, start: Point, end: Point): Laid {
  const a = turn(start, -p.angle);
  const b = turn(end, -p.angle);
  const span = turn(p.span, -p.angle);
  const legs = p.adj.map((v, i) => (i % 2 ? legAt(v, a.y, b.y, span.y) : legAt(v, a.x, b.x, span.x)));
  return { a, b, legs };
}

/** Corner points of the preset between two world points, ends included. */
export function presetCorners(p: P, start: Point, end: Point): Point[] {
  const { a, b, legs } = lay(p, start, end);
  const pts = [a];
  // Each leg fixes one coordinate; the last corner lines up with the end.
  for (const [i, leg] of [...legs, p.bends % 2 ? b.y : b.x].entries()) {
    const prev = pts[pts.length - 1];
    pts.push(i % 2 ? { x: prev.x, y: leg } : { x: leg, y: prev.y });
  }
  return [{ ...start }, ...pts.slice(1).map((q) => turn(q, p.angle)), { ...end }];
}

/**
 * The preset after its adjustment `index` was dragged to `cursor`. It is
 * written against the box of the current ends, widened to {@link MIN_BOX}
 * where they line up.
 */
export function movePresetLeg(p: P, start: Point, end: Point, index: number, cursor: Point): ConnectorPreset {
  const laid = lay(p, start, end);
  const at = turn(cursor, -p.angle);
  laid.legs[index] = index % 2 ? at.y : at.x;
  const { a, b } = laid;
  // `span` only scales what lies outside the box, so it may be wider than it.
  const wide = (d: number) => (Math.abs(d) < MIN_BOX ? (d < 0 ? -MIN_BOX : MIN_BOX) : d);
  const span = { x: wide(b.x - a.x), y: wide(b.y - a.y) };
  const adj = laid.legs.map((leg, i) => {
    const [lo, hi, s] = i % 2 ? [a.y, b.y, span.y] : [a.x, b.x, span.x];
    if (leg >= Math.min(lo, hi) && leg <= Math.max(lo, hi)) return lo === hi ? DEFAULT_ADJ : adjOf(leg, lo, hi);
    const past = leg > Math.max(lo, hi) ? leg - Math.max(lo, hi) : leg - Math.min(lo, hi);
    return Math.round((past / s + (past / s > 0 ? 1 : 0)) * 100000);
  });
  return { bends: p.bends, adj, ...(p.angle ? { angle: p.angle } : {}), span: turn(span, p.angle) };
}

export interface PresetBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  flipH?: true;
  flipV?: true;
  bends: ConnectorPreset['bends'];
  adj?: number[];
}

/**
 * The unturned `<a:xfrm>` box and adjustments that draw this preset. Within
 * `slack` px of the stored box it is the file's own: PowerPoint keeps a box one
 * point wide between glued ends that line up exactly.
 */
export function presetBox(p: P, start: Point, end: Point, slack = 1e-3): PresetBox {
  const { a, b, legs } = lay(p, start, end);
  const d = { x: b.x - a.x, y: b.y - a.y };
  const span = turn(p.span, -p.angle);
  const asStored = Math.abs(d.x - span.x) <= slack && Math.abs(d.y - span.y) <= slack;
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const local = turn(mid, -p.angle);
  /** Widen a box too thin to express a loop as a share of it. */
  const side = (axis: 'x' | 'y', parity: number) => {
    let size = asStored ? span[axis] : d[axis];
    const lo = Math.min(a[axis], b[axis]) - 1e-6;
    const hi = Math.max(a[axis], b[axis]) + 1e-6;
    const loops = legs.some((leg, i) => i % 2 === parity && (leg < lo || leg > hi));
    if (!asStored && loops && Math.abs(size) < MIN_BOX) size = size < 0 ? -MIN_BOX : MIN_BOX;
    // Float noise from turning a flat box is not a direction.
    return Math.abs(size) < 1e-6 ? 0 : size;
  };
  const w = side('x', 0);
  const h = side('y', 1);
  const adj = asStored
    ? p.adj
    : legs.map((leg, i) => {
        const [c, s] = i % 2 ? [local.y, h] : [local.x, w];
        return s === 0 ? DEFAULT_ADJ : adjOf(leg, c - s / 2, c + s / 2);
      });
  return {
    x: mid.x - Math.abs(w) / 2,
    y: mid.y - Math.abs(h) / 2,
    w: Math.abs(w),
    h: Math.abs(h),
    rotation: p.angle,
    ...(w < 0 ? { flipH: true } : {}),
    ...(h < 0 ? { flipV: true } : {}),
    bends: p.bends,
    ...(adj.length > 0 && adj.some((v) => v !== DEFAULT_ADJ) ? { adj } : {}),
  };
}

/**
 * The connector's preset seen through the affine `map` its free ends go
 * through (a group, a rotation), as `{ preset }` to spread, or `{}`.
 */
export function mapConnectorPreset(c: ConnectorElement, map: (p: Point) => Point): { preset?: ConnectorPreset } {
  const p = readConnectorPreset(c);
  if (!p) return {};
  const o = map({ x: 0, y: 0 });
  const linear = (v: Point): Point => {
    const q = map(v);
    return { x: q.x - o.x, y: q.y - o.y };
  };
  const axis = linear(turn({ x: 1, y: 0 }, p.angle));
  const angle = (Math.atan2(axis.y, axis.x) + 2 * Math.PI) % (2 * Math.PI);
  return { preset: { ...c.preset!, angle, span: linear(p.span) } };
}
