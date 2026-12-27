import type { FreeformPath, ImageClip, ImageElement, ShapeElement, Stroke } from '../../../model/element';
import { arrowheadGeometry, type LineEnds } from '../../../model/arrowhead';
import type { ArrowheadPair } from '../../../model/connector';
import type { Points } from '../../../model/distance-field';
import { fillPaint } from '../../../model/paint';
import { readPicture } from '../../../model/picture';
import { representativeColor, type ThemeColor } from '../../../model/theme';
import type { SolidOutline } from '../../../model/three-d-bake';
import type { FrameSize } from './builder';
import { flattenFreeformPath } from './freeform';
import { drawPreset, type Pen } from './preset';

/** Chords per quarter turn of an arc, and per curve: few enough facets to see none in the light. */
const STEPS = 32;
/** More points than any preset has; a freeform past it stays flat. */
const MAX_POINTS = 20_000;

type Point = { x: number; y: number };

/** A pen that notes straight chords instead of drawing. No DOM here. */
class Chords implements Pen {
  readonly lines: Array<{ points: Point[]; closed: boolean }> = [];
  private last: Point = { x: 0, y: 0 };

  private get line(): Point[] {
    let line = this.lines[this.lines.length - 1];
    if (!line || line.closed) this.lines.push((line = { points: [this.last], closed: false }));
    return line.points;
  }

  private add(x: number, y: number): void {
    const { line } = this;
    this.last = { x, y };
    line.push(this.last);
  }

  moveTo(x: number, y: number): void {
    this.last = { x, y };
    this.lines.push({ points: [this.last], closed: false });
  }

  lineTo(x: number, y: number): void {
    this.add(x, y);
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    const { last } = this;
    this.bezierCurveTo(
      last.x + (2 / 3) * (x1 - last.x), last.y + (2 / 3) * (y1 - last.y),
      x + (2 / 3) * (x1 - x), y + (2 / 3) * (y1 - y), x, y,
    );
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    const from = this.last;
    for (let i = 1; i <= STEPS; i++) {
      const [t, u] = [i / STEPS, 1 - i / STEPS];
      const at = (a: number, b: number, c: number, d: number) =>
        u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
      this.add(at(from.x, x1, x2, x), at(from.y, y1, y2, y));
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, _turn: number, from: number, to: number): void {
    const steps = Math.max(1, Math.min(4 * STEPS, Math.ceil((Math.abs(to - from) / (Math.PI / 2)) * STEPS)));
    for (let i = 0; i <= steps; i++) {
      const a = from + ((to - from) * i) / steps;
      this.add(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
    }
  }

  closePath(): void {
    const line = this.lines[this.lines.length - 1];
    if (!line) return;
    line.closed = true;
    this.last = line.points[0];
  }
}

const rectangle = ({ w, h }: FrameSize): Points[] => [[{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]];

/** The way back closes an open line without another edge, and holds no area. */
const thereAndBack = (points: Points): Points => [...points, ...points.slice(1, -1).reverse()];

function loopsOf(
  geom: { kind: string; adjustments?: number[]; path?: FreeformPath },
  size: FrameSize,
  part: 'fill' | 'stroke',
): Points[] | undefined {
  let lines: Array<{ points: Points; closed: boolean }>;
  if (geom.kind === 'freeform') {
    if (!geom.path) return rectangle(size);
    lines = flattenFreeformPath(size, geom.path).map((points) => {
      const [a, b] = [points[0], points[points.length - 1]];
      return { points, closed: part === 'fill' || (points.length > 2 && a.x === b.x && a.y === b.y) };
    });
  } else {
    const pen = new Chords();
    if (!drawPreset(pen, geom.kind, part, size, geom.adjustments)) return rectangle(size);
    lines = pen.lines;
  }
  const loops = lines.filter((l) => l.points.length > 1)
    .map((l) => (l.closed || part === 'fill' ? l.points : thereAndBack(l.points)));
  const points = loops.reduce((n, l) => n + l.length, 0);
  if (!points || points > MAX_POINTS || loops.some((l) => l.some((p) => !Number.isFinite(p.x + p.y)))) return undefined;
  return loops;
}

/** How far a line reaches outside the outline it follows: half its width, unless aligned. */
export const growth = (stroke: Stroke | undefined): number =>
  stroke && stroke.width > 0 && stroke.align !== 'inside'
    ? Math.min(stroke.width, 2000) / (stroke.align === 'outside' ? 1 : 2)
    : 0;

/** What a shape's bevels and walls follow; `undefined` when it paints nothing. */
export function solidOutline(data: ShapeElement['data'], size: FrameSize): SolidOutline | undefined {
  const grow = growth(data.stroke);
  const evenodd = data.path?.rule === 'evenodd';
  if (data.fill) {
    const loops = loopsOf(data, size, 'fill');
    if (loops) return { loops, evenodd, grow };
  }
  const loops = grow > 0 ? loopsOf(data, size, 'stroke') : undefined;
  return loops && { loops, evenodd, grow, hollow: true };
}

/**
 * The color of the sides unless they have their own: that of the front
 * ([MS-OI29500] on `extrusionClr`), the line's where there is no fill. A
 * gradient or picture has none, and its sides repeat its rim.
 */
export function sideColor({ fill, stroke }: Pick<ShapeElement['data'], 'fill' | 'stroke'>): ThemeColor | string | undefined {
  const front = fill ?? (stroke && stroke.width > 0 ? stroke.color : undefined);
  if (typeof front === 'string') return front;
  return front && !fillPaint(front) && !readPicture(front) ? representativeColor(front) : undefined;
}

/** The same for a picture, cut to its clip. */
export function pictureOutline(data: ImageElement['data'], size: FrameSize): SolidOutline | undefined {
  const clip: ImageClip | undefined = data.clip;
  const loops = clip ? loopsOf(clip, size, 'fill') : rectangle(size);
  return loops && { loops, evenodd: clip?.path?.rule === 'evenodd', grow: growth(data.stroke) };
}

/** A line `width` wide through `points` with its heads, whatever its dashes. */
export function lineOutline(
  points: Points, ends: LineEnds, styles: ArrowheadPair | undefined, width: number,
): SolidOutline | undefined {
  if (!(width > 0) || points.length > MAX_POINTS) return undefined;
  const wide = Math.min(width, 2000);
  const heads = (['start', 'end'] as const).map((side) => {
    const at = ends[side];
    return at && arrowheadGeometry(at, styles?.[side], width);
  });
  // The line ends where a head begins to stand for it.
  const [first, last] = heads.map((head, i) => {
    const at = i ? ends.end : ends.start;
    return !head?.cut || !at ? 0
      : Math.max(...head.cut.map((p) => (at.x - p.x) * Math.cos(at.angle) + (at.y - p.y) * Math.sin(at.angle)));
  });
  const line = strip(shortened(shortened(points, last).reverse(), first).reverse(), wide);
  if (!line) return undefined;
  return {
    loops: [line],
    areas: heads.flatMap((head) => {
      if (!head) return [];
      const { points: at, open, closed } = head;
      const area = open ? strip(closed ? [...at, at[0]] : at, wide) : at;
      return area ? [area] : [];
    }),
  };
}

/** `points` without the last `by` of their way. */
function shortened(points: Points, by: number): Point[] {
  const out = [...points];
  for (let left = by; left > 0 && out.length > 1; ) {
    const [a, b] = [out[out.length - 2], out[out.length - 1]];
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    out.pop();
    if (long > left) out.push({ x: b.x + ((a.x - b.x) * left) / long, y: b.y + ((a.y - b.y) * left) / long });
    left -= long;
  }
  return out;
}

/** The two sides of a line, with butt ends and mitered corners as it is painted. */
function strip(points: Points, width: number): Points | undefined {
  const way = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > 1e-6);
  if (way.length < 2) return undefined;
  const normals = way.slice(1).map((p, i) => {
    const [dx, dy] = [p.x - way[i].x, p.y - way[i].y];
    const long = Math.hypot(dx, dy);
    return { x: -dy / long, y: dx / long };
  });
  const side = (sign: number) =>
    way.flatMap((p, i) => {
      const [m, n] = [normals[Math.max(0, i - 1)], normals[Math.min(i, normals.length - 1)]];
      const turn = 1 + m.x * n.x + m.y * n.y;
      const off = (x: number, y: number) => ({ x: p.x + (sign * width * x) / 2, y: p.y + (sign * width * y) / 2 });
      // Past the miter limit of a canvas, 10, the corner is cut.
      return turn > 0.02 ? [off((m.x + n.x) / turn, (m.y + n.y) / turn)] : [off(m.x, m.y), off(n.x, n.y)];
    });
  return [...side(1), ...side(-1).reverse()];
}
