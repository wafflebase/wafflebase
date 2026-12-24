import type { Point, Rect } from '@wafflebase/core/geometry';
import type { ArrowheadPair, ArrowheadStyle } from './connector';
import type { FreeformCommand, FreeformPath, ShapeKind } from './element';
import { freeformSubpaths } from './freeform-parts';

/**
 * Where line ends sit and what they look like, shared by the canvas and the
 * server's SVG preview. No DOM here.
 */

type Pt = { x: number; y: number };

/**
 * An end of a line. `angle` is the path tangent in radians pointing AWAY from
 * the line's body, so a head's tip lands on `(x, y)` and its base extends
 * backward into the body.
 */
export type ArrowheadEndpoint = { x: number; y: number; angle: number };

export type ArrowheadGeometry = {
  points: Pt[];
  /** Outlined with the line's own width instead of filled. */
  open: boolean;
  /** Joined back to the first point. */
  closed: boolean;
  /** The line is not to be painted inside this polygon. */
  cut?: Pt[];
};

// `Map`s, because the keys are stored JSON.
/** Fixed sizes in px, for heads drawn in the app. */
const FIXED_LEN = new Map([['sm', 8], ['md', 12], ['lg', 18]]);
const FIXED_WIDTH = new Map([['sm', 6], ['md', 10], ['lg', 14]]);
/** PowerPoint's sizes, in line widths. */
const MULTIPLE = new Map([['sm', 2], ['md', 3], ['lg', 5]]);
/** 2pt in px of a 13.33 inch wide slide: thinner lines keep the heads of this one. */
const MIN_BASE = 4;

/**
 * Length along the line and breadth across it. A head with a `width` came from
 * a PPTX and is a multiple of the line's width. The others are fixed, but at
 * least twice as broad as the line (PowerPoint's smallest), below which they
 * would disappear in it. `blunt`: the line's square end would hide the tip.
 */
function headSize(style: ArrowheadStyle, line: number): { len: number; breadth: number; blunt: boolean } {
  const relative = MULTIPLE.get(style.width as string);
  if (relative) {
    const base = Math.max(line, MIN_BASE);
    return { len: (MULTIPLE.get(style.size) ?? 3) * base, breadth: relative * base, blunt: true };
  }
  const breadth = FIXED_WIDTH.get(style.size) ?? 10;
  const grow = Math.max(1, (2 * line) / breadth);
  return { len: (FIXED_LEN.get(style.size) ?? 12) * grow, breadth: breadth * grow, blunt: 3 * line > breadth };
}

const CIRCLE_POINTS = 48;
/**
 * How far behind the tip a stealth head's notch lies, in head lengths. No
 * public specification gives it; this is LibreOffice's (`lineproperties.cxx`).
 */
const STEALTH_NOTCH = 0.6;

/** Whether a stored head is the notched kind. */
export function isStealth(style: ArrowheadStyle): boolean {
  return style.kind === 'triangle' && style.stealth === true;
}

/** The head at `end` of a line `lineWidth` px wide, or `undefined` for no known kind. */
export function arrowheadGeometry(
  end: ArrowheadEndpoint,
  style: ArrowheadStyle | null | undefined,
  lineWidth: number,
): ArrowheadGeometry | undefined {
  if (!style || typeof style !== 'object') return undefined;
  const line = lineWidth > 0 && Number.isFinite(lineWidth) ? lineWidth : 1;
  const { len, breadth, blunt } = headSize(style, line);
  const cos = Math.cos(end.angle);
  const sin = Math.sin(end.angle);
  /** `along` the line from the end point outward, `across` to its left. */
  const at = (along: number, across: number): Pt => ({
    x: end.x + cos * along - sin * across,
    y: end.y + sin * along + cos * across,
  });
  const b = breadth / 2;
  /** Everything of the line within `depth` of its end. */
  const cutBack = (depth: number) =>
    [[line, line], [line, -line], [-depth, -line], [-depth, line]].map(([u, v]) => at(u, v));

  switch (style.kind) {
    case 'triangle':
      return {
        points: [
          at(0, 0),
          at(-len, b),
          ...(isStealth(style) ? [at(-len * STEALTH_NOTCH, 0)] : []),
          at(-len, -b),
        ],
        open: false,
        closed: true,
        // Back to where the triangle is as broad as the line. A thin line
        // ending in a native head keeps its pixels. That is at most half its
        // length, so a stealth head's notch never shows a gap.
        ...(blunt ? { cut: cutBack((len * line) / breadth) } : {}),
      };
    case 'triangle-open': {
      // Two strokes whose mitered point, not their center line, ends the line.
      const miter = (line / 2) * Math.hypot(1, len / b);
      return {
        points: [at(-len - miter, b), at(-miter, 0), at(-len - miter, -b)],
        open: true,
        closed: false,
        cut: cutBack(miter),
      };
    }
    default: {
      // The rest are centered on the end point.
      const [kind, open] = String(style.kind).split('-');
      const l = len / 2;
      let points: Pt[];
      if (kind === 'diamond') points = [at(l, 0), at(0, b), at(-l, 0), at(0, -b)];
      else if (kind === 'square') points = [at(l, b), at(-l, b), at(-l, -b), at(l, -b)];
      else if (kind === 'circle') {
        points = Array.from({ length: CIRCLE_POINTS }, (_, i) => {
          const t = (2 * Math.PI * i) / CIRCLE_POINTS;
          return at(l * Math.cos(t), b * Math.sin(t));
        });
      } else return undefined;
      return { points, open: !!open, closed: true, ...(open ? { cut: points } : {}) };
    }
  }
}

/** The box around `points`; there has to be one. */
export function pointBounds(points: readonly Point[]): Rect {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    [x0, y0] = [Math.min(x0, x), Math.min(y0, y)];
    [x1, y1] = [Math.max(x1, x), Math.max(y1, y)];
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The box around what a line `width` wide through `points` paints, its heads
 * included: what its effects are made of. Never flat, unlike that of `points`.
 */
export function lineBounds(
  points: readonly Point[],
  ends: LineEnds,
  styles: ArrowheadPair | undefined,
  width: number,
): Rect {
  const heads = (['start', 'end'] as const).flatMap(
    (side) => (ends[side] && arrowheadGeometry(ends[side], styles?.[side], width)?.points) ?? [],
  );
  const { x, y, w, h } = pointBounds([...points, ...heads]);
  const line = width > 0 && Number.isFinite(width) ? width : 0;
  return { x: x - line / 2, y: y - line / 2, w: w + line, h: h + line };
}

export type LineEnds = { start?: ArrowheadEndpoint; end?: ArrowheadEndpoint };

/** Subpaths past this many keep their ends bare: every head costs a clip. */
const MAX_ENDS = 64;

/**
 * Both ends of every open subpath of a freeform. Coordinates are
 * the path's normalized `[0,1]` commands scaled anisotropically by the
 * frame (`x*w`, `y*h`) — the same space `buildFreeformPath` strokes into —
 * so the tip lands exactly on the stroked endpoint and the tangent matches
 * the drawn curve. The start tangent is reversed to point out of the body,
 * mirroring `connector-renderer`'s `endpointPose`.
 */
export function freeformEnds(
  path: Pick<FreeformPath, 'commands'>,
  size: { w: number; h: number },
): LineEnds[] {
  return freeformSubpaths(path.commands)
    .filter((s) => !s.closed)
    .slice(0, MAX_ENDS)
    .map((s) => subpathEnds(s.commands, size));
}

function subpathEnds(commands: readonly FreeformCommand[], { w, h }: { w: number; h: number }): LineEnds {
  let first: Pt | undefined; // path's very first anchor (M)
  let startCtrl: Pt | undefined; // outgoing tangent handle of the first segment
  let endTip: Pt | undefined; // last segment's endpoint
  let endCtrl: Pt | undefined; // incoming tangent handle at the last endpoint
  let cur: Pt | undefined; // running current point
  const s = (x: number, y: number): Pt => ({ x: x * w, y: y * h });

  for (const cmd of commands) {
    switch (cmd.c) {
      case 'M':
        cur = s(cmd.x, cmd.y);
        if (!first) first = cur;
        break;
      case 'L': {
        const to = s(cmd.x, cmd.y);
        if (!startCtrl) startCtrl = to;
        endCtrl = cur;
        endTip = cur = to;
        break;
      }
      case 'Q': {
        const c1 = s(cmd.x1, cmd.y1);
        const to = s(cmd.x, cmd.y);
        if (!startCtrl) startCtrl = c1;
        endCtrl = c1;
        endTip = cur = to;
        break;
      }
      case 'C': {
        const c1 = s(cmd.x1, cmd.y1);
        const to = s(cmd.x, cmd.y);
        if (!startCtrl) startCtrl = c1;
        endCtrl = s(cmd.x2, cmd.y2);
        endTip = cur = to;
        break;
      }
      case 'A': {
        // True ellipse tangent at each endpoint (not the chord). For the
        // centre-parametric arc P(θ)=(cx+rx·cosθ, cy+ry·sinθ) scaled by the
        // frame, dP/dθ = (−rx·sinθ·w, ry·cosθ·h); the direction of travel
        // flips with the sweep sign. Synthesize a control point one tangent
        // step behind the anchor so `arrowPose` yields the curve tangent.
        const a0 = cmd.start;
        const a1 = cmd.start + cmd.sweep;
        const dir = cmd.sweep >= 0 ? 1 : -1;
        const end = { x: (cmd.cx + cmd.rx * Math.cos(a1)) * w, y: (cmd.cy + cmd.ry * Math.sin(a1)) * h };
        // Outgoing tangent at the arc start (into the body from `cur`).
        const t0 = { x: dir * -cmd.rx * Math.sin(a0) * w, y: dir * cmd.ry * Math.cos(a0) * h };
        // Direction of travel at the arc end (out of `end`).
        const t1 = { x: dir * -cmd.rx * Math.sin(a1) * w, y: dir * cmd.ry * Math.cos(a1) * h };
        if (!startCtrl && cur) startCtrl = { x: cur.x + t0.x, y: cur.y + t0.y };
        endCtrl = { x: end.x - t1.x, y: end.y - t1.y };
        endTip = cur = end;
        break;
      }
      // 'Z' closes the outline; arrowheads decorate open ends, so ignore it.
    }
  }

  // Both ends resolve the same way: the tip sits on the anchor and the angle
  // points from the tangent handle toward the tip, which is "away from the
  // body" at the start (handle = outgoing control) and "direction of travel"
  // at the end (handle = incoming control).
  return {
    ...(first && startCtrl ? { start: arrowPose(first, startCtrl, endTip ?? startCtrl) } : {}),
    ...(endTip && endCtrl ? { end: arrowPose(endTip, endCtrl, first ?? endCtrl) } : {}),
  };
}

/** Tip at `p`, angle from `ctrl` → `p`; `fallback` covers a degenerate handle. */
function arrowPose(p: Pt, ctrl: Pt, fallback: Pt): ArrowheadEndpoint {
  let dx = p.x - ctrl.x;
  let dy = p.y - ctrl.y;
  if (dx === 0 && dy === 0) {
    dx = p.x - fallback.x;
    dy = p.y - fallback.y;
  }
  return { x: p.x, y: p.y, angle: Math.atan2(dy, dx) };
}

type KindEnds = (size: { w: number; h: number }, adjustments?: number[]) => LineEnds[];

const RIGHT = 0;
const LEFT = Math.PI;
/** Adjustment of a bracket or brace pair, its default and limit in `presetShapeDefinitions.xml`. */
const pairInset = ({ w, h }: { w: number; h: number }, value: unknown, absent: number, max: number): number => {
  const a = typeof value === 'number' && Number.isFinite(value) ? value : absent;
  return (Math.min(w, h) * Math.max(0, Math.min(max, a))) / 100_000;
};
/** The left half runs up from the bottom, the right half down from the top. */
const pairEnds = ({ w, h }: { w: number; h: number }, x: number): LineEnds[] => [
  { start: { x, y: h, angle: RIGHT }, end: { x, y: 0, angle: RIGHT } },
  { start: { x: w - x, y: 0, angle: LEFT }, end: { x: w - x, y: h, angle: LEFT } },
];

/**
 * Where the lines of the presets with loose ends start and stop, from their
 * `<a:pathLst>`. Brackets and braces all end in a quarter turn, so level.
 */
export const OPEN_KIND_ENDS: ReadonlyMap<ShapeKind, KindEnds> = new Map<ShapeKind, KindEnds>([
  ['arc', (size, adj) => {
    const FULL = 21_600_000;
    const angle = (v: unknown, absent: number) =>
      ((typeof v === 'number' && Number.isFinite(v) ? v : absent) / FULL) * 2 * Math.PI;
    const [start, end] = [angle(adj?.[0], 16_200_000), angle(adj?.[1], 0)];
    const sweep = end < start ? end - start + 2 * Math.PI : end - start;
    if (sweep === 0) return [];
    return freeformEnds(
      {
        commands: [
          { c: 'M', x: 0.5 + Math.cos(start) / 2, y: 0.5 + Math.sin(start) / 2 },
          { c: 'A', cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, start, sweep },
        ],
      },
      size,
    );
  }],
  ...(['leftBracket', 'leftBrace'] as const).map((kind): [ShapeKind, KindEnds] => [kind, ({ w, h }) => [
    { start: { x: w, y: h, angle: RIGHT }, end: { x: w, y: 0, angle: RIGHT } },
  ]]),
  ...(['rightBracket', 'rightBrace'] as const).map((kind): [ShapeKind, KindEnds] => [kind, ({ h }) => [
    { start: { x: 0, y: 0, angle: LEFT }, end: { x: 0, y: h, angle: LEFT } },
  ]]),
  ['bracketPair', (size, adj) => pairEnds(size, pairInset(size, adj?.[0], 16667, 50_000))],
  ['bracePair', (size, adj) => pairEnds(size, 2 * pairInset(size, adj?.[0], 8333, 25_000))],
]);
