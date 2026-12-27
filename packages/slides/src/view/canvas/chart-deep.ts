import { autoChartColor, hasAxes, isDeep, isStacked, type ChartBarShape, type ChartFormat, type ChartPaint, type ChartPlot } from '../../model/chart';
import { formatNumber } from '../../model/chart-number-format';
import type { ChartElement, FreeformCommand, Stroke } from '../../model/element';
import { readPicture } from '../../model/picture';
import type { Fill } from '../../model/theme';
import { representativeColor } from '../../model/theme';
import {
  AXIS_COLOR, LABEL_GAP, largest, linePath, LINE_HEIGHT, MAX_STEPS, OFFICE, pointsOf, sum,
  type AxisLook, type ChartLayout, type Group, type Point, type Rect, type SeriesLook, type SliceLabel,
} from './chart-layout';
import { minorTicks, valueScale, type Scale } from './chart-scale';

/**
 * Charts with depth: bars, lines, areas and surfaces in a box that `view3d`
 * turns and tilts, and slanted pies. Everything is a flat polygon painted from
 * the back to the front. The box is as wide as 1; `x` goes right, `y` up and
 * `z` away from the viewer.
 */

interface Vec {
  x: number;
  y: number;
  z: number;
}

/** What Office gives a new 3-D chart, for files that say nothing. */
const VIEW = { rotX: 15, rotY: 20, rightAngles: true };
const PIE_TILT = 30;
/** `CT_Perspective`. */
const PERSPECTIVE = 30;
/** Height of a pie of 100%, in radii. */
const PIE_HEIGHT = 0.25;
/**
 * How PowerPoint lights a chart: a color is multiplied by `AMBIENT`, and by the
 * cosine to a light on top of that. Fitted to the faces of its own pictures
 * (0.01 off on average); each kind has its light in another place. Of solids
 * and ribbons it is right of, above and in front of the box, wherever that is
 * seen from; of a surface right of, above and behind it.
 */
const AMBIENT = 0.4;
const SOLID_LIGHT = { x: 0.24, y: 0.364, z: 0.6 };
const SURFACE_LIGHT = { x: 0.424, y: 0.443, z: 0.422 };
/** Of a pie it is left of it, and in front of it by what depends on the tilt. */
const PIE_LIGHT = { left: 0.42, front: 0.385, down: 0.366 };
/** How high the box of a contour is lit as, in widths. */
const CONTOUR_HEIGHT = 0.9;
/** The gap between bars that lines and areas are as deep as if they had, percent. */
const FLAT_GAP = 150;
/** Corners a round solid is drawn with. */
const ROUND = 32;
/** More solids than this are told apart no better than flat ones, which cost a third. {@link reducesDepth} says so. */
const MAX_SOLIDS = 5_000;
/** Triangles a surface is cut into, two a cell: it is sampled if it has more. */
const MAX_PATCHES = 10_000;
const FAR = 1e6;

const minus = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec, b: Vec): Vec => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const middle = (v: readonly Vec[]): Vec => ({ x: sum(v.map((p) => p.x)) / v.length, y: sum(v.map((p) => p.y)) / v.length, z: sum(v.map((p) => p.z)) / v.length });
const closed = (p: readonly Point[]): FreeformCommand[] => [...linePath(p), { c: 'Z' }];

interface Camera {
  eye: Vec;
  /** To a plane whose unit is the width of the box. */
  flat: (p: Vec) => Point;
}

/** A camera on a box of `size` centered on the origin. */
function cameraOn(size: Vec, view: { rotX: number; rotY: number; rightAngles: boolean; perspective: number }): Camera {
  const [a, b] = [(view.rotX * Math.PI) / 180, (view.rotY * Math.PI) / 180];
  if (view.rightAngles) {
    // The front keeps its shape; depth slants as far as turning the box would show of it.
    const [sx, sy] = [Math.sin(b), Math.sin(a)];
    return { eye: { x: sx * FAR, y: sy * FAR, z: -FAR }, flat: (p) => ({ x: p.x + p.z * sx, y: -(p.y + p.z * sy) }) };
  }
  const to = { x: Math.sin(b) * Math.cos(a), y: Math.sin(a), z: -Math.cos(b) * Math.cos(a) };
  const right = { x: Math.cos(b), y: 0, z: Math.sin(b) };
  const top = { x: -Math.sin(b) * Math.sin(a), y: Math.cos(a), z: Math.cos(b) * Math.sin(a) };
  // Stored doubled; a wider view than this would put the eye inside the box.
  const angle = (Math.min(200, view.perspective) / 2 / 180) * Math.PI;
  const reach = Math.hypot(size.x, size.y, size.z) / 2;
  const away = angle > 0.01 ? reach / Math.sin(angle / 2) : FAR;
  return {
    eye: { x: to.x * away, y: to.y * away, z: to.z * away },
    flat: (p) => {
      const k = away / (away - dot(p, to));
      return { x: dot(p, right) * k, y: -dot(p, top) * k };
    },
  };
}

const cornersOf = (s: Vec): Vec[] =>
  [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => ({ x: (x * s.x) / 2, y: (y * s.y) / 2, z: (z * s.z) / 2 }))));

function boundsOf(points: readonly Point[]): Rect {
  const [x, y] = [points.reduce((m, p) => Math.min(m, p.x), Infinity), points.reduce((m, p) => Math.min(m, p.y), Infinity)];
  return { x, y, w: largest(points.map((p) => p.x), -Infinity) - x, h: largest(points.map((p) => p.y), -Infinity) - y };
}

/** The convex outline of `points`. */
function hull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Height of the value axis of a surface, as a share of the chart's. */
const SURFACE_HEIGHT = 0.5;

/** The most bands a surface has room for. The legend lists them before the plot has a size. */
const surfaceSteps = (l: ChartLayout, plot: ChartPlot): number => {
  const { px } = l.inherited(l.format.axes[plot.axes ?? 0].value.text);
  return Math.max(1, Math.min(MAX_STEPS, Math.floor((SURFACE_HEIGHT * l.size.h) / (OFFICE.stepUp * px))));
};

/** The scale of a surface, whose steps are its bands. */
function surfaceScale({ data, format }: Pick<ChartLayout, 'data' | 'format'>, plot: ChartPlot, maxSteps = MAX_STEPS): Scale {
  const axis = format.axes[plot.axes ?? 0].value;
  let [lo, hi] = [Infinity, -Infinity];
  for (const s of plot.series) {
    for (const v of data.series[s.index]?.values ?? []) if (v !== null) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
  }
  return valueScale(lo, hi, axis, { maxSteps, tight: true });
}

/** The heights a surface changes color at. */
const bandEdges = ({ ticks, min, max }: Scale): number[] => [...new Set([min, ...ticks, max])].sort((a, b) => a - b);

/** Of how many points along each side of a surface one is drawn. */
const sampled = (count: number, slots: number, bands: number): number =>
  Math.max(1, Math.ceil(Math.sqrt((2 * (count - 1) * (slots - 1) * Math.max(1, bands / 10)) / MAX_PATCHES)));

/** Whether a chart with depth is so large that it is drawn flat, or a surface with only some of its points. */
export function reducesDepth(data: ChartElement['data'], format: ChartFormat): boolean {
  const [plot] = format.plots;
  if (!plot) return false;
  const lengths = plot.series.map((s) => data.series[s.index]?.values.length ?? 0);
  if (plot.type !== 'surface') return hasAxes(plot.type) && !!plot.solid && sum(lengths) > MAX_SOLIDS;
  const bands = bandEdges(surfaceScale({ data, format }, plot)).length - 1;
  return sampled(Math.max(1, largest(lengths), data.categories.length), Math.max(1, lengths.length), bands) > 1;
}

export function surfaceBands(l: ChartLayout, plot: ChartPlot): { label: string; paint: ChartPaint; from: number; to: number }[] {
  const { numberFormat } = l.format.axes[plot.axes ?? 0].value;
  const edges = bandEdges(surfaceScale(l, plot, surfaceSteps(l, plot)));
  const own = new Map((plot.bands ?? []).map((b) => [b.index, b]));
  return edges.slice(1).map((to, i) => {
    const from = edges[i];
    const color = autoChartColor(i);
    const paint = own.get(i);
    const fill = paint?.fill !== undefined ? paint.fill : color;
    return {
      from, to,
      label: `${formatNumber(from, numberFormat)}-${formatNumber(to, numberFormat)}`,
      paint: plot.wireframe ? { fill: null, line: l.line(paint?.line, color) } : { fill, line: paint?.line },
    };
  });
}

/** Paints the chart if it has depth; `false` leaves it to the flat painter. */
export function drawDeep(l: ChartLayout): boolean {
  const { plots } = l.format;
  const [plot] = plots;
  if (!plot || (!plot.solid && plot.type !== 'surface')) return false;
  const points = sum(plot.series.map((s) => l.looks.get(s)!.values.length));
  // Office combines no solid plot with another.
  if (plot.type !== 'surface' && (plots.length > 1 || points > MAX_SOLIDS)) return false;
  const group = l.groups()[0];
  if (group) new DeepPlot(l, plot, group).draw();
  return true;
}

class DeepPlot {
  private readonly slots: number;
  private readonly count: number;
  private readonly contour: boolean;
  private size: Vec = { x: 1, y: 1, z: 1 };
  private camera!: Camera;
  private rightAngles = false;
  private toArea: (p: Point) => Point = (p) => p;
  private category!: AxisLook;
  private value!: AxisLook;

  constructor(private readonly l: ChartLayout, private readonly plot: ChartPlot, private readonly group: Group) {
    this.slots = isDeep(plot) ? Math.max(1, plot.series.length) : 1;
    this.count = Math.max(1, l.categoryCount([plot]));
    this.contour = plot.type === 'surface' && !plot.solid;
  }

  draw(): void {
    const { l, group, plot } = this;
    const { flipped } = group;
    const at = l.format.plotArea?.at;
    const outer: Rect = at?.w !== undefined && at.h !== undefined && at.w > 0 && at.h > 0
      ? { x: (at.x ?? 0) * l.size.w, y: (at.y ?? 0) * l.size.h, w: at.w * l.size.w, h: at.h * l.size.h }
      : l.free;
    const depth = l.format.axes[plot.axes ?? 0]?.depth;
    const names = l.inherited(depth?.text);
    const named = isDeep(plot) && !!depth && !depth.hidden && depth.tickLabels !== 'none';
    const seriesNames = plot.series.map((s) => l.looks.get(s)!.name);
    const beside = named ? Math.min(0.25 * outer.w, l.width(seriesNames.slice(0, 200), names) + 2 * LABEL_GAP * names.px) : 0;

    let area = outer;
    /** As long as the upright axis is drawn, which is less than the area is high. */
    let height: number | undefined;
    for (let pass = 0; pass < 3; pass++) {
      const inner = { ...area, h: height ?? area.h };
      this.value = l.axisLook(group, group.value, inner);
      this.category = l.axisLook(group, group.category, inner);
      if (plot.type === 'surface') this.value = this.surfaceLook(this.value);
      const [vertical, level] = flipped ? [this.category, this.value] : [this.value, this.category];
      const office = l.env.office && outer === l.free;
      const room = (look: AxisLook) => {
        const title = l.axisTitle(look)?.depth;
        if (!office) return look.depth + (title ?? 0) + (look.axis.title ? 0.6 * l.em : 0);
        return title === undefined ? Math.max(0, look.depth - OFFICE.labels * l.pt) : look.depth + title + l.titleGap(look) + OFFICE.title * l.pt;
      };
      const left = Math.max(this.contour && !office ? 0 : room(vertical), l.table(area)?.names ?? 0);
      const bottom = room(level);
      const top = office ? (this.contour ? 1.3 * l.em : 0) : 0.5 * l.em;
      area = {
        x: outer.x + Math.min(left, 0.4 * outer.w), y: outer.y + top,
        w: outer.w - Math.min(left, 0.4 * outer.w) - beside, h: outer.h - top - Math.min(bottom, 0.5 * outer.h),
      };
      if (!office || this.contour || !(area.w > 1) || !(area.h > 1)) continue;
      this.fit(area);
      const near = this.near('z');
      height = Math.abs(this.px(this.vec(0, 0, near)).y - this.px(this.vec(0, 1, near)).y);
    }
    if (!(area.w > 1) || !(area.h > 1)) return;
    this.fit(area);
    this.walls();
    if (plot.type === 'bar') this.bars();
    else if (plot.type === 'line') this.ribbons();
    else if (plot.type === 'area') this.areas();
    else this.surface();
    this.axes(area, named ? names : undefined, seriesNames);
  }

  private surfaceLook(look: AxisLook): AxisLook {
    const { l, plot } = this;
    const scale = surfaceScale(l, plot, surfaceSteps(l, plot));
    if (look.labels.length === 0) return { ...look, scale };
    const labels = scale.ticks.map((v) => {
      const text = formatNumber(v / (look.axis.displayUnit ?? 1), look.axis.numberFormat);
      return { at: scale.at(v), lines: [text], width: l.env.measure(text, look.style) };
    });
    const before = largest(look.labels.map((x) => x.width));
    return { ...look, scale, labels, depth: look.depth - before + largest(labels.map((x) => x.width)) };
  }

  // ------------------------------------------------------------- projection

  private fit(area: Rect): void {
    const { l, plot, contour, slots } = this;
    const stated = l.format.view3d;
    const view = contour
      ? { rotX: 90, rotY: 0, rightAngles: false, perspective: 0 }
      : stated
        ? { rotX: stated.rotX ?? 0, rotY: stated.rotY ?? 0, rightAngles: stated.rightAngles ?? false, perspective: stated.perspective ?? PERSPECTIVE }
        : { ...VIEW, perspective: PERSPECTIVE };
    this.rightAngles = view.rightAngles;
    const share = (stated?.depth ?? 100) / 100;
    // A bar of 100% is as deep as it is wide, and the chart no deeper than that share of its width.
    const n = plot.type === 'bar' && !isStacked(plot) && slots === 1 ? plot.series.length : 1;
    const width = this.category.scale.slot / (n + (plot.type === 'bar' ? (plot.gapWidth ?? 150) : FLAT_GAP) / 100);
    const z = plot.type === 'surface' ? share : Math.min(share, share * slots * width * (1 + (plot.gapDepth ?? 150) / 100));
    const aim = (y: number, deep = z) => {
      this.size = { x: 1, y, z: Math.max(0.01, deep) };
      this.camera = cameraOn(this.size, view);
      return boundsOf(cornersOf(this.size).map(this.camera.flat));
    };
    let box: Rect;
    if (contour) box = aim(0.01, area.h / area.w);
    else if (stated?.height !== undefined) box = aim(stated.height / 100);
    else {
      // As high as fills the area.
      let [low, high] = [0.02, 50];
      for (let i = 0; i < 40; i++) {
        const y = Math.sqrt(low * high);
        box = aim(y);
        if (box.h / box.w > area.h / area.w) high = y;
        else low = y;
      }
      box = aim(low);
    }
    const k = Math.min(area.w / box.w, area.h / box.h);
    const [dx, dy] = [area.x + (area.w - box.w * k) / 2 - box.x * k, area.y + (area.h - box.h * k) / 2 - box.y * k];
    this.toArea = (p) => ({ x: p.x * k + dx, y: p.y * k + dy });
  }

  /** From shares of the box to its own coordinates. */
  private vec(x: number, y: number, z: number): Vec {
    const s = this.size;
    return { x: (x - 0.5) * s.x, y: (y - 0.5) * s.y, z: (z - 0.5) * s.z };
  }

  /** The same from shares of the category, value and depth axes. */
  private at(category: number, value: number, depth: number): Vec {
    return this.group.flipped ? this.vec(value, category, depth) : this.vec(category, value, depth);
  }

  private px(p: Vec): Point {
    return this.toArea(this.camera.flat(p));
  }

  private path(points: readonly Vec[], paint: ChartPaint, close = true): void {
    const flat = points.map((p) => this.px(p));
    if (!flat.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return;
    if (flat.length === 4 && readPicture(paint.fill)) return this.pictured(flat, paint);
    this.l.path(close ? closed(flat) : linePath(flat), boundsOf(flat), paint);
  }

  /** A face with a picture that lies on it, slanted as the face is; `value` as for `ChartLayout.repeated`. */
  private pictured(face: Point[], paint: ChartPaint, shade = 0, repeat: Parameters<ChartLayout['repeated']>[2] = { own: true }): void {
    const { l } = this;
    // From the corner at the top left, along the flatter side and the steeper one.
    const k = face.reduce((best, p, i) => (p.x + p.y < face[best].x + face[best].y ? i : best), 0);
    const [o, p, q] = [face[k], face[(k + 1) % 4], face[(k + 3) % 4]];
    const slope = (to: Point) => Math.atan2(to.y - o.y, to.x - o.x);
    const [u, v] = slope(p) < slope(q) ? [p, q] : [q, p];
    const [w, h] = [Math.hypot(u.x - o.x, u.y - o.y), Math.hypot(v.x - o.x, v.y - o.y)];
    const m = [(u.x - o.x) / w, (u.y - o.y) / w, (v.x - o.x) / h, (v.y - o.y) / h, o.x, o.y] as const;
    const det = m[0] * m[3] - m[1] * m[2];
    if (!(Math.abs(det) > 1e-3) || !(w > 0.1) || !(h > 0.1)) return;
    // In perspective the fourth corner is a little off.
    const local = face.map(({ x, y }) => ({
      x: (m[3] * (x - o.x) - m[2] * (y - o.y)) / det,
      y: (m[0] * (y - o.y) - m[1] * (x - o.x)) / det,
    }));
    const box = boundsOf(local);
    const { fill } = l.repeated(paint, box, repeat);
    if (fill) l.marks.push({ kind: 'path', path: closed(local), box, fill, matrix: m });
    const over: Fill | undefined = shade ? { kind: 'srgb', value: shade > 0 ? '#FFFFFF' : '#000000', alpha: Math.abs(shade) } : undefined;
    l.path(closed(face), boundsOf(face), { fill: over, line: paint.line });
  }

  private lines(list: readonly (readonly Vec[])[], line: Stroke | null | undefined): void {
    const flat = list.map((points) => points.map((p) => this.px(p)));
    if (line) this.l.path(flat.flatMap(linePath), boundsOf(flat.flat()), { line });
  }

  /** The nearer of two planes across an axis, as a share of the box. */
  private near(axis: 'x' | 'y' | 'z'): 0 | 1 {
    return this.camera.eye[axis] >= 0 ? 1 : 0;
  }

  /** What the color of a face with this outward normal is multiplied by. */
  private lightOn(n: Vec): number {
    const { eye } = this.camera;
    const { x, y, z } = SOLID_LIGHT;
    const cos = (n.x * x * (eye.x < 0 ? -1 : 1) + n.y * y + n.z * z * (eye.z < 0 ? -1 : 1)) / (Math.hypot(n.x, n.y, n.z) || 1);
    return AMBIENT + Math.max(0, cos);
  }

  /** The same for a piece of a surface, with its normal in shares of the box. */
  private lightOnSurface(p: Vec, q: Vec, r: Vec): number {
    const height = this.contour ? CONTOUR_HEIGHT / this.size.y : 1;
    const flat = (v: Vec) => ({ ...v, y: v.y * height });
    const n = cross(minus(flat(q), flat(p)), minus(flat(r), flat(p)));
    const { x, y, z } = SURFACE_LIGHT;
    const up = n.y < 0 ? -1 : 1;
    return AMBIENT + Math.max(0, (up * (n.x * x + n.y * y + n.z * z)) / (Math.hypot(n.x, n.y, n.z) || 1));
  }

  /** A face of a solid around `center`, if it looks at the viewer. */
  private face(points: Vec[], center: Vec, paint: ChartPaint, foot?: { back: boolean; value: number }): void {
    const { fill, line, picture } = paint;
    let n = cross(minus(points[1], points[0]), minus(points[2], points[0]));
    const own = middle(points);
    if (dot(n, minus(own, center)) < 0) n = { x: -n.x, y: -n.y, z: -n.z };
    if (dot(n, minus(this.camera.eye, own)) <= 0) return;
    const light = this.lightOn(n);
    const [x, y, z] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    const side = z >= x && z >= y ? 'front' : y > x === this.group.flipped ? 'sides' : 'end';
    if (points.length === 4 && picture?.[side] !== false && readPicture(fill)) {
      // The end of a bar shows it once.
      const once = side === 'end' ? { ...paint, picture: undefined } : paint;
      return this.pictured(points.map((p) => this.px(p)), once, light - 1, { lying: this.group.flipped, ...foot });
    }
    this.path(points, { fill: fill && this.l.lit(fill, light), line });
  }

  // -------------------------------------------------------- walls and axes

  private walls(): void {
    const { l } = this;
    const { floor, sideWall, backWall } = l.format;
    const [side, back] = [1 - this.near('x'), 1 - this.near('z')];
    const plane = (paint: ChartPaint | undefined, ...points: Vec[]) => paint && this.path(points, paint);
    if (this.near('y') === 1) plane(floor, this.vec(0, 0, 0), this.vec(1, 0, 0), this.vec(1, 0, 1), this.vec(0, 0, 1));
    if (!this.contour) {
      plane(sideWall, this.vec(side, 0, 0), this.vec(side, 1, 0), this.vec(side, 1, 1), this.vec(side, 0, 1));
      plane(backWall, this.vec(0, 0, back), this.vec(1, 0, back), this.vec(1, 1, back), this.vec(0, 1, back));
    }
    const front = 1 - back;
    const across = (t: number) => [this.vec(side, t, front), this.vec(side, t, back), this.vec(1 - side, t, back)];
    const along = (t: number) => [this.vec(t, 0, front), this.vec(t, 0, back), this.vec(t, 1, back)];
    const [vertical, level] = this.group.flipped ? [this.category, this.value] : [this.value, this.category];
    for (const minor of [true, false]) {
      for (const [look, place] of [[vertical, across], [level, along]] as const) {
        const line = minor ? look.axis.minorGridlines : look.axis.gridlines;
        if (!line || (this.contour && look === vertical)) continue;
        const { scale } = look;
        const ticks = minor ? minorTicks(scale, look.axis)
          : scale.slot === 0 ? scale.ticks.map(scale.at)
          : Array.from({ length: Math.min(500, Math.round(1 / scale.slot)) + 1 }, (_, i) => i * scale.slot);
        this.lines(ticks.filter((t) => t >= -1e-6 && t <= 1 + 1e-6).map(place), line);
      }
    }
    const depth = l.format.axes[this.plot.axes ?? 0]?.depth;
    if (depth?.gridlines) {
      this.lines(Array.from({ length: this.slots + 1 }, (_, i) => {
        const z = i / this.slots;
        return [this.vec(1 - side, 0, z), this.vec(side, 0, z), this.vec(side, 1, z)];
      }), depth.gridlines);
    }
  }

  private axes(area: Rect, names: ReturnType<ChartLayout['style']> | undefined, series: string[]): void {
    const { l, group } = this;
    const [vertical, level] = group.flipped ? [this.category, this.value] : [this.value, this.category];
    const near = this.near('z');
    // The upright edge farthest to the left, and the lowest one in front.
    const edge = [[0, 0], [0, 1], [1, 0], [1, 1]]
      .map(([x, z]) => ({ x, z, px: this.px(this.vec(x, 0.5, z)).x }))
      .reduce((best, e) => (e.px < best.px - 1e-6 ? e : best));
    const upright = (t: number, _across: number, off: number): Point => {
      const p = this.px(this.vec(edge.x, t, edge.z));
      return { x: p.x + off, y: p.y };
    };
    const lying = (t: number, _across: number, off: number): Point => {
      const p = this.px(this.vec(t, 0, near));
      return { x: p.x, y: p.y - off };
    };
    if (!this.contour) this.axis(vertical, upright, area);
    // The names of a surface's categories are where its points are.
    this.axis(this.plot.type === 'surface' ? { ...level, labels: level.labels.map((n) => ({ ...n, at: this.across(n.at * (this.count - 1)) })) } : level, lying, area);
    if (names) {
      const side = this.near('x');
      const right = this.px(this.vec(side, 0, 0.5)).x >= this.px(this.vec(0.5, 0, 0.5)).x;
      // Only as many names as have a line's room between them.
      const [a, b] = [0, 1].map((z) => this.px(this.vec(side, 0, z)));
      const every = Math.max(1, Math.ceil((names.px * (l.env.office ? 1.5 : LINE_HEIGHT) * series.length) / Math.max(1, Math.abs(a.y - b.y))));
      const place = (i: number) => (this.plot.type === 'surface' && this.slots > 1 ? i / (this.slots - 1) : (i + 0.5) / this.slots);
      series.forEach((name, i) => {
        if (i % every) return;
        const p = this.px(this.vec(side, 0, place(i)));
        l.text([l.ellipsis(name, 0.25 * l.size.w, names)], p.x + (right ? 1 : -1) * LABEL_GAP * names.px, p.y + 0.3 * names.px, names, right ? 'left' : 'right');
      });
      const depth = l.format.axes[this.plot.axes ?? 0]?.depth;
      const line = l.line(depth?.line, AXIS_COLOR);
      this.lines([[this.vec(side, 0, 0), this.vec(side, 0, 1)]], line);
      if (depth?.tickMarks === 'out' || depth?.tickMarks === 'cross') {
        const surface = this.plot.type === 'surface' && this.slots > 1;
        const count = surface ? this.slots - 1 : this.slots;
        const reach = (right ? 0.3 : -0.3) * names.px;
        const ticks = Array.from({ length: Math.min(500, count) + 1 }, (_, i) => this.px(this.vec(side, 0, i / count)));
        l.path(ticks.flatMap((p) => linePath([p, { x: p.x + reach, y: p.y }])), boundsOf(ticks), { line });
      }
    }
    const [a, b] = [lying(0, 0, 0), lying(1, 0, 0)];
    const left = Math.min(a.x, b.x);
    l.drawTable({ group, category: this.category, value: this.value }, { x: left, y: area.y, w: Math.abs(a.x - b.x), h: Math.max(a.y, b.y) - area.y });
  }

  private axis(look: AxisLook, place: (t: number, across: number, off: number) => Point, area: Rect): void {
    const { l } = this;
    const { axis, style, vertical, rotation } = look;
    if (axis.hidden) return;
    const line = l.line(axis.line, AXIS_COLOR);
    const ends = [place(0, 0, 0), place(1, 0, 0)];
    l.path(linePath(ends), boundsOf(ends), { line });
    const side = { at: 0, dir: -1 as const };
    l.outerLevels(look, side, place, line, area);
    const gap = l.axisGap(style, vertical);
    const lh = style.px * LINE_HEIGHT;
    for (const label of look.labels) {
      if (!(label.at >= -1e-6 && label.at <= 1 + 1e-6)) continue;
      if (vertical) {
        const p = place(label.at, 0, -gap);
        l.text(label.lines, p.x, p.y, style, 'right');
      } else if (rotation) {
        const p = place(label.at, 0, -(gap + (lh / 2) * Math.cos((rotation * Math.PI) / 180)));
        l.text(label.lines, p.x, p.y, style, rotation < 0 ? 'right' : 'left', rotation);
      } else {
        const p = place(label.at, 0, -(gap + (label.lines.length * lh) / 2));
        l.text(label.lines, p.x, p.y, style);
      }
    }
    l.drawUnits(look, -1, (t, off) => place(t, 0, off));
    const title = l.axisTitle(look);
    if (!title) return;
    const p = place(0.5, 0, -(look.depth + l.titleGap(look) + title.depth / 2));
    if (axis.title?.at?.x !== undefined) p.x = axis.title.at.x * l.size.w + l.width(title.lines, title.style) / 2;
    if (axis.title?.at?.y !== undefined) p.y = axis.title.at.y * l.size.h + (title.lines.length * title.style.px * LINE_HEIGHT) / 2;
    l.text(title.lines, p.x, p.y, title.style, 'center', title.rotation);
  }

  // ----------------------------------------------------------------- solids

  /** Where series `i` is along the depth: its middle and half of what it fills. */
  private lane(i: number): { from: number; to: number } {
    const slot = 1 / this.slots;
    const half = slot / (1 + (this.plot.gapDepth ?? 150) / 100) / 2;
    const at = this.slots === 1 ? 0.5 : (i + 0.5) * slot;
    return { from: at - half, to: at + half };
  }

  private clamp(v: number): number {
    const { scale } = this.value;
    return scale.at(Math.max(scale.min, Math.min(scale.max, v)));
  }

  /** Farthest first, by the axes that keep them apart. */
  private sorted<T extends { center: Vec }>(list: T[]): T[] {
    const { eye } = this.camera;
    const keys: ('x' | 'y' | 'z')[] = this.group.flipped ? ['z', 'y', 'x'] : ['z', 'x', 'y'];
    return list.sort((a, b) => {
      for (const k of keys) {
        const d = Math.abs(b.center[k] - eye[k]) - Math.abs(a.center[k] - eye[k]);
        if (Math.abs(d) > 1e-9) return d;
      }
      return 0;
    });
  }

  private bars(): void {
    const { l, plot, group } = this;
    const category = this.category.scale;
    const spans = l.spansOf(plot);
    const n = spans || this.slots > 1 ? 1 : plot.series.length;
    const width = category.slot / (n + (plot.gapWidth ?? 150) / 100);
    const direction = group.category.reversed ? -1 : 1;
    const { min, max } = this.value.scale;
    const base = this.value.scale.log ? min : Math.max(min, Math.min(max, 0));
    const most = largest(plot.series.flatMap((s) => l.looks.get(s)!.values.map((v) => Math.abs(v ?? 0)))) || 1;
    const solids = plot.series.flatMap((s, si) => {
      const look = l.looks.get(s)!;
      const own = pointsOf(s);
      const lane = this.lane(si);
      const shape = s.shape ?? plot.shape ?? 'box';
      return look.values.flatMap((v, i) => {
        if (v === null) return [];
        const [from, to] = spans?.[si].spans[i] ?? [base, v];
        const c = category.at(i) + direction * ((n === 1 ? 0 : si) + 0.5 - n / 2) * width;
        const [a, b] = [this.clamp(from), this.clamp(to)];
        if (![a, b, c].every(Number.isFinite)) return [];
        // A stack tapers as one solid.
        const end = spans ? sum(spans.map((x) => { const p = x.spans[i]; return p && p[1] - p[0] < 0 === to - from < 0 ? Math.abs(p[1] - p[0]) : 0; })) : Math.abs(v);
        const apex = shape.endsWith('ToMax') ? most : end || 1;
        const taper = (x: number) => (shape === 'box' || shape === 'cylinder' ? 1 : Math.max(0, 1 - Math.abs(x - (spans ? 0 : base)) / apex));
        const center = this.at(c, (a + b) / 2, (lane.from + lane.to) / 2);
        return [{ center, draw: () => {
          const foot = { back: b < a, value: Math.abs(to - from) };
          this.solid(shape, { c, half: width / 2, lane, a, b, sa: taper(from), sb: taper(to), foot }, l.pointPaint(plot, look, i, own));
          const labels = l.labelOf(plot, look, own.get(i));
          const block = labels && l.labelBlock(labels, l.labelText(labels, look, i, undefined, group.value.displayUnit));
          if (!labels || !block) return;
          const p = this.px(this.at(c, spans ? (a + b) / 2 : b, (lane.from + lane.to) / 2));
          const off = spans ? { x: 0, y: 0 } : group.flipped ? { x: block.w / 2 + 0.4 * block.style.px, y: 0 } : { x: 0, y: -block.h / 2 };
          l.label(labels, block.lines, block.style, p.x + off.x, p.y + off.y, { series: s.index, point: i });
        } }];
      });
    });
    for (const s of this.sorted(solids)) s.draw();
  }

  /** A box, or what `CT_Shape` puts in its place, between the values `a` and `b`. */
  private solid(
    shape: ChartBarShape,
    o: { c: number; half: number; lane: { from: number; to: number }; a: number; b: number; sa: number; sb: number; foot: { back: boolean; value: number } },
    paint: ChartPaint,
  ): void {
    if (Math.abs(o.a - o.b) < 1e-9) return;
    const round = shape === 'cylinder' || shape.startsWith('cone');
    const [dc, dh] = [(o.lane.from + o.lane.to) / 2, (o.lane.to - o.lane.from) / 2];
    const n = round ? ROUND : 4;
    const ring = (v: number, k: number): Vec[] =>
      Array.from({ length: n }, (_, i) => {
        const t = ((i + 0.5) / n) * 2 * Math.PI;
        const r = round ? 1 : Math.SQRT2;
        return this.at(o.c + Math.cos(t) * r * o.half * k, v, dc + Math.sin(t) * r * dh * k);
      });
    const [low, high] = [ring(o.a, o.sa), ring(o.b, o.sb)];
    const center = middle([...low, ...high]);
    if (round) {
      const outline = hull([...low, ...high].map((p) => this.px(p)));
      if (outline.length > 2) this.l.path(closed(outline), boundsOf(outline), { fill: paint.fill && this.rounded(paint.fill), line: paint.line });
    } else {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const quad = [low[i], low[j], high[j], high[i]];
        // A side that ends in a point is a triangle.
        this.face(o.sb < 1e-6 ? [low[i], low[j], high[0]] : o.sa < 1e-6 ? [high[i], high[j], low[0]] : quad, center, paint, o.foot);
      }
    }
    if (o.sa > 1e-6) this.face(low, center, paint);
    if (o.sb > 1e-6) this.face(high, center, paint);
  }

  /** The light around a round solid, from one side of it to the other. */
  private rounded(fill: Fill): Fill {
    if (fill.kind === 'gradient') return fill;
    const { eye } = this.camera;
    const { flipped } = this.group;
    // Its middle faces the viewer.
    const turned = this.rightAngles ? 0 : flipped ? Math.atan2(eye.y, Math.abs(eye.z)) : Math.atan2(eye.x, Math.abs(eye.z));
    const front = eye.z < 0 ? -1 : 1;
    return aroundOf(fill, (t) => {
      const a = Math.asin(flipped ? -t : t) + turned;
      return this.lightOn(flipped ? { x: 0, y: Math.sin(a), z: front * Math.cos(a) } : { x: Math.sin(a), y: 0, z: front * Math.cos(a) });
    }, flipped, this.l);
  }

  private depthOrder(): number[] {
    return this.sorted(this.plot.series.map((_, i) => {
      const lane = this.lane(i);
      return { i, center: this.vec(0.5, 0.5, (lane.from + lane.to) / 2) };
    })).map((s) => s.i);
  }

  private pointLabels(look: SeriesLook, tops: (Vec | undefined)[]): void {
    const { l, plot } = this;
    const own = pointsOf(look.series);
    tops.forEach((top, i) => {
      if (top) l.pointLabel(plot, look, own.get(i), i, this.px(top), 0.25 * l.em, undefined, this.group.value.displayUnit);
    });
  }

  private drops(tops: (Vec | undefined)[]): void {
    const floor = -this.size.y / 2;
    this.lines(tops.flatMap((t) => (t ? [[t, { ...t, y: floor }]] : [])), this.plot.dropLines);
  }

  private ribbons(): void {
    const { l, plot } = this;
    const stacks = l.spansOf(plot);
    for (const si of this.depthOrder()) {
      const look = l.looks.get(plot.series[si])!;
      const { from, to } = this.lane(si);
      const own = pointsOf(look.series);
      const at = look.values.map((v, i) => {
        const y = v === null ? NaN : this.clamp(stacks?.[si].spans[i]?.[1] ?? v);
        return Number.isFinite(y) ? { x: this.category.scale.at(i), y } : undefined;
      });
      this.drops(at.map((p) => p && this.at(p.x, p.y, (from + to) / 2)));
      const pieces = at.flatMap((b, i) => {
        const a = at[i - 1];
        if (!a || !b) return [];
        const quad = [this.at(a.x, a.y, from), this.at(b.x, b.y, from), this.at(b.x, b.y, to), this.at(a.x, a.y, to)];
        return [{ center: middle(quad), quad, i }];
      });
      for (const { quad, center, i } of this.sorted(pieces)) {
        const n = cross(minus(quad[1], quad[0]), minus(quad[3], quad[0]));
        const up = n.y < 0 ? { x: -n.x, y: -n.y, z: -n.z } : n;
        // From below it is the other side that shows.
        const seen = dot(up, minus(this.camera.eye, center)) > 0 ? up : { x: -up.x, y: -up.y, z: -up.z };
        const { fill, line } = l.pointPaint(plot, look, i, own);
        const color: Fill = fill ?? (line && typeof line.color !== 'string' ? line.color : look.color);
        this.path(quad, { fill: l.lit(color, this.lightOn(seen)) });
      }
      this.pointLabels(look, at.map((p) => p && this.at(p.x, p.y, (from + to) / 2)));
    }
  }

  private areas(): void {
    const { l, plot } = this;
    const stacks = l.spansOf(plot);
    const order = stacks ? plot.series.map((_, i) => i) : this.depthOrder();
    // Each part of a stack hides what is under it, or over it from below.
    if (stacks && this.near('y') === 0) order.reverse();
    const zero = Math.max(this.value.scale.min, Math.min(this.value.scale.max, 0));
    for (const si of order) {
      const look = l.looks.get(plot.series[si])!;
      const { from, to } = this.lane(si);
      const paint = l.pointPaint(plot, look, -1);
      const points = Array.from({ length: this.count }, (_, i) => {
        const span = stacks?.[si].spans[i] ?? [zero, look.values[i] ?? 0];
        return { x: this.category.scale.at(i), base: this.clamp(span[0]), y: this.clamp(span[1]) };
      }).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.base));
      if (points.length === 0) continue;
      const side = (z: number) => [...points.map((p) => this.at(p.x, p.y, z)), ...[...points].reverse().map((p) => this.at(p.x, p.base, z))];
      const strips: { center: Vec; quad: Vec[]; end: number }[] = [];
      /** `end`: which way it faces, of the two that close the ends. */
      const strip = (x0: number, y0: number, x1: number, y1: number, end = 0) => {
        const quad = [this.at(x0, y0, from), this.at(x1, y1, from), this.at(x1, y1, to), this.at(x0, y0, to)];
        strips.push({ center: middle(quad), quad, end });
      };
      const ends = [points[0], points[points.length - 1]];
      for (const p of ends) strip(p.x, p.base, p.x, p.y, p.x < 0.5 ? -1 : 1);
      points.forEach((p, i) => {
        const q = points[i - 1];
        if (q) strip(q.x, q.y, p.x, p.y);
      });
      this.path(side(this.near('z') === 1 ? from : to), { fill: paint.fill && l.lit(paint.fill, 1) });
      for (const { quad, end } of this.sorted(strips)) {
        const n = cross(minus(quad[1], quad[0]), minus(quad[3], quad[0]));
        const up = n.y < 0 ? { x: -n.x, y: -n.y, z: -n.z } : n;
        this.path(quad, { fill: paint.fill && l.lit(paint.fill, this.lightOn(end ? { x: end, y: 0, z: 0 } : up)), line: paint.line });
      }
      this.path(side(this.near('z') === 1 ? to : from), paint);
      this.drops(points.map((p) => this.at(p.x, p.y, (from + to) / 2)));
      this.pointLabels(look, points.map((p) => this.at(p.x, (p.y + p.base) / 2, this.near('z') === 1 ? to : from)));
    }
  }

  // ---------------------------------------------------------------- surface

  private surface(): void {
    const { l, plot, count, slots } = this;
    const { scale } = this.value;
    const bands = surfaceBands(l, plot);
    const looks = plot.series.map((s) => l.looks.get(s)!);
    // Four corners and their middle make a cell; a finer grid is sampled.
    const every = sampled(count, slots, bands.length);
    const steps = (n: number) => {
      const out: number[] = [];
      for (let i = 0; i < n; i += every) out.push(i);
      if (n > 1 && out[out.length - 1] !== n - 1) out.push(n - 1);
      return out;
    };
    const [us, ws] = [steps(count), steps(slots)];
    type Corner = { u: number; w: number; v: number };
    const corner = (i: number, k: number): Corner => {
      const v = looks[k].values[i] ?? 0;
      return { u: this.across(i), w: slots > 1 ? k / (slots - 1) : 0.5, v: Math.max(scale.min, Math.min(scale.max, v)) };
    };
    const reversed = this.group.category.reversed;
    const vec = (p: Corner, flat = this.contour) => this.at(reversed ? 1 - p.u : p.u, flat ? 0 : scale.at(p.v), p.w);
    /** `polygon` where it is on one side of the height `v`. */
    const cut = (polygon: Corner[], v: number, above: boolean): Corner[] => {
      const inside = (p: Corner) => (above ? p.v >= v : p.v <= v);
      return polygon.flatMap((p, i) => {
        const q = polygon[(i + 1) % polygon.length];
        const out = inside(p) ? [p] : [];
        if (inside(p) !== inside(q) && p.v !== q.v) {
          const t = (v - p.v) / (q.v - p.v);
          out.push({ u: p.u + t * (q.u - p.u), w: p.w + t * (q.w - p.w), v });
        }
        return out;
      });
    };
    const cells = ws.slice(1).flatMap((k1, kk) => us.slice(1).map((i1, ii) => {
      const [k0, i0] = [ws[kk], us[ii]];
      const quad = [corner(i0, k0), corner(i1, k0), corner(i1, k1), corner(i0, k1)];
      return { quad, center: vec({ u: (quad[0].u + quad[1].u) / 2, w: (quad[0].w + quad[2].w) / 2, v: scale.min }) };
    }));
    const line = plot.series[0]?.line;
    /** Seen from the top nothing hides anything, so what is of one color is one path. */
    const whole = new Map<string, { path: FreeformCommand[]; paint: ChartPaint }>();
    for (const { quad } of this.sorted(cells)) {
      const [lo, hi] = [quad.reduce((m, p) => Math.min(m, p.v), Infinity), largest(quad.map((p) => p.v), -Infinity)];
      // Folded along the lower of its diagonals.
      const [a, b, c, d] = quad;
      const triangles = (a.v + c.v > b.v + d.v ? [[a, b, d], [c, d, b]] : [[a, b, c], [a, c, d]])
        .map((corners) => {
          const [p, q, r] = corners.map((x) => vec(x, false));
          return { corners, light: Math.round(this.lightOnSurface(p, q, r) * 100) / 100 };
        });
      bands.forEach((band, k) => {
        if (band.to < lo || band.from > hi || (band.to === lo && k < bands.length - 1)) return;
        if (plot.wireframe) {
          // Only the sides of the cell, not how it is cut.
          const sides = quad.flatMap((p, i) => {
            const side = cut(cut([p, quad[(i + 1) % 4]], band.from, true), band.to, false);
            return side.length > 1 ? linePath([side[0], side[1]].map((x) => this.px(vec(x)))) : [];
          });
          this.patch(sides, band.paint);
          return;
        }
        for (const { corners, light } of triangles) {
          const piece = cut(cut(corners, band.from, true), band.to, false);
          if (piece.length < 3) continue;
          const path = closed(piece.map((x) => this.px(vec(x))));
          const { fill } = band.paint;
          const key = `${k} ${light}`;
          const same = whole.get(key);
          const paint = same?.paint ?? { ...band.paint, fill: fill && l.lit(fill, light) };
          if (!this.contour) this.patch(path, paint);
          else if (same) same.path.push(...path);
          if (!same) whole.set(key, { path: this.contour ? path : [], paint });
        }
      });
      if (!this.contour && !plot.wireframe && line) this.lines([quad.map((p) => vec(p)).concat(vec(quad[0]))], line);
    }
    for (const { path, paint } of whole.values()) this.patch(path, paint);
  }

  /** Where point `i` of a surface is along its categories. */
  private across(i: number): number {
    const { count } = this;
    // From the middle of the first category to that of the last, when the file has the points between the ticks.
    if (this.l.env.office && this.group.value.between) return (i + 0.5) / count;
    return count > 1 ? i / (count - 1) : 0.5;
  }

  private patch(path: FreeformCommand[], { fill, line }: ChartPaint): void {
    if (path.length === 0) return;
    // Neighbors share an edge that antialiasing would let the wall through.
    const seam = fill && !line ? { color: representativeColor(fill), width: 0.5 } : line;
    this.l.path(path, boundsOf(path.flatMap((c) => ('x' in c ? [c] : []))), { fill, line: seam });
  }
}

/** `fill` as lit around a round solid: `light` tells it from one side (-1) to the other (1). */
function aroundOf(fill: Fill, light: (t: number) => number, down: boolean, l: ChartLayout): Fill {
  const color = representativeColor(fill);
  return {
    kind: 'gradient', type: 'linear', angle: down ? Math.PI / 2 : 0,
    stops: Array.from({ length: 9 }, (_, i) => ({ pos: i / 8, color: representativeColor(l.lit(color, light(i / 4 - 1))) })),
  };
}


// --------------------------------------------------------------------- pies

export function drawDeepPie(l: ChartLayout, plot: ChartPlot): void {
  const area = l.roundArea();
  l.box(area, l.format.plotArea ?? {});
  const { slices, mx, my, explosion } = l.pieParts(plot, area);
  if (slices.length === 0) return;
  const { s, look, own, shares } = slices[0];
  const view = l.format.view3d;
  const tilt = (Math.max(1, Math.min(90, Math.abs(view?.rotX ?? PIE_TILT))) * Math.PI) / 180;
  const flat = Math.sin(tilt);
  const height = PIE_HEIGHT * ((view?.height ?? 100) / 100) * Math.cos(tilt);
  const fills = l.roundShare(plot);
  const full = Math.max(1, Math.min(area.w / 2 - mx, (area.h - 2 * my) / (2 * flat + height)) * fills);
  const r = full / (1 + explosion);
  const rim = height * r;
  const c = { x: area.x + area.w / 2, y: area.y + area.h / 2 - rim / 2 };
  // The first slice starts where the whole pie is turned to.
  let angle = (((plot.firstAngle ?? 0) + (view?.rotY ?? 0) - 90) * Math.PI) / 180;
  const pieces = shares.map((share, i) => {
    const start = angle;
    const sweep = share * 2 * Math.PI;
    angle += sweep;
    const mid = start + sweep / 2;
    const away = ((own.get(i)?.explosion ?? s.explosion ?? 0) / 100) * r;
    return { i, share, start, sweep, mid, c: { x: c.x + Math.cos(mid) * away, y: c.y + Math.sin(mid) * away * flat }, paint: l.pointPaint(plot, look, i, own) };
  }).filter((p) => p.sweep > 0);
  type Piece = (typeof pieces)[number];
  const on = (p: Piece, a: number, down = 0): Point => ({ x: p.c.x + Math.cos(a) * r, y: p.c.y + Math.sin(a) * r * flat + down });
  const arc = (p: Piece, from: number, by: number, down = 0): FreeformCommand => ({
    c: 'A', cx: p.c.x, cy: p.c.y + down, rx: r, ry: r * flat, start: from, sweep: by,
  });
  const box = (p: Piece): Rect => ({ x: p.c.x - r, y: p.c.y - r * flat, w: 2 * r, h: 2 * r * flat + rim });
  const front = PIE_LIGHT.front * Math.cos(tilt) - PIE_LIGHT.down * Math.sin(tilt);
  const lit = (t: number, ahead: number) => AMBIENT + Math.max(0, front * ahead - PIE_LIGHT.left * t);
  /** All around, as every piece shows its part of one round rim. */
  const rimOf = ({ paint }: Piece): ChartPaint => ({
    ...paint, fill: paint.fill && paint.fill.kind !== 'gradient' ? aroundOf(paint.fill, (t) => lit(t, Math.sqrt(1 - t * t)), false, l) : paint.fill,
  });
  /** A cut, by the way it faces. PowerPoint lights cuts from behind. */
  const cutOf = ({ paint }: Piece, a: number): ChartPaint => ({ ...paint, fill: paint.fill && l.lit(paint.fill, lit(-Math.cos(a), -Math.sin(a))) });
  const walls = (p: Piece) => {
    const end = p.start + p.sweep;
    if (explosion > 0 && p.sweep < 2 * Math.PI - 1e-6) {
      const cutAt = (a: number) => [p.c, on(p, a), on(p, a, rim), { x: p.c.x, y: p.c.y + rim }];
      if (Math.cos(p.start) < 0) l.path(closed(cutAt(p.start)), box(p), cutOf(p, p.start - Math.PI / 2));
      if (Math.cos(end) > 0) l.path(closed(cutAt(end)), box(p), cutOf(p, end + Math.PI / 2));
    }
    // Only the front half of the rim is seen.
    for (let turn = Math.floor(p.start / (2 * Math.PI)); turn * 2 * Math.PI < end; turn++) {
      const from = Math.max(p.start, turn * 2 * Math.PI);
      const to = Math.min(end, turn * 2 * Math.PI + Math.PI);
      if (to - from < 1e-6) continue;
      l.path([{ c: 'M', ...on(p, from) }, arc(p, from, to - from), { c: 'L', ...on(p, to, rim) }, arc(p, to, from - to, rim), { c: 'Z' }], box(p), rimOf(p));
    }
  };
  const labels: (SliceLabel | undefined)[] = [];
  const top = (p: Piece) => {
    const whole = p.sweep > 2 * Math.PI - 1e-6;
    const path: FreeformCommand[] = whole
      ? [{ c: 'M', ...on(p, p.start) }, arc(p, p.start, 2 * Math.PI), { c: 'Z' }]
      : [{ c: 'M', ...p.c }, { c: 'L', ...on(p, p.start) }, arc(p, p.start, p.sweep), { c: 'Z' }];
    l.path(path, box(p), p.paint);
    labels.push(l.sliceLabel(plot, look, own.get(p.i), p.i, p.share, p.c, 0, r, p.mid, false, { flat, rim }));
  };
  if (explosion > 0) {
    // Pieces that stand apart hide each other from the front to the back.
    for (const p of [...pieces].sort((a, b) => Math.sin(a.mid) - Math.sin(b.mid))) {
      walls(p);
      top(p);
    }
  } else {
    pieces.forEach(walls);
    pieces.forEach(top);
  }
  l.sliceLabels(labels);
}
