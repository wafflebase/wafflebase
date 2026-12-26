import {
  safeWorksheetRecordEntries,
  pinSeriesColors,
  type ChartPatch,
  type ChartSeriesStyle,
} from "@wafflebase/sheets";
import type { ChartHit, ChartRegion } from "@wafflebase/slides";
import type { SheetChart } from "@/types/worksheet";
import { findHover } from "./chart-hover";
import {
  axisFieldOf,
  scenePoint,
  sceneSeriesSource,
  type ChartScene,
} from "./chart-scene";
import { WHOLE_CHART, type ChartTarget } from "./chart-target";

/**
 * Which part of a painted chart a click means, and where to outline it. No
 * DOM here: everything is told by what the engine reported while painting.
 */

type Point = { x: number; y: number };
export type Box = ChartRegion["box"];
export type Slice = NonNullable<ChartHit["slice"]>;

/** What was drawn where, in px of the canvas. */
export type PaintedChart = {
  hits: readonly ChartHit[];
  /** From the back to the front. */
  regions: readonly ChartRegion[];
};

/** How far from a line or a dot a click still means it, in px. */
export const MOUSE_REACH = 8;
export const TOUCH_REACH = 20;
/** Room around a box, for bars and labels that are thin. */
const BOX_SLACK = 3;
/** More handles than this hide the series they mark. */
const MAX_HANDLES = 200;

const TEXT_PARTS = new Set<ChartRegion["part"]>([
  "title", "legend", "legendEntry", "axis", "axisTitle", "label",
]);

/**
 * The part at `at`. A member of the series that is selected already stands
 * for itself, as with PowerPoint's second click.
 */
export function pickChartTarget(
  { hits, regions }: PaintedChart,
  at: Point,
  scene: ChartScene,
  current: ChartTarget,
  reach = MOUSE_REACH,
): ChartTarget {
  const member = (series: number, point: number | undefined): ChartTarget => {
    const source = sceneSeriesSource(scene, series);
    const isChosen =
      (current.part === "series" || current.part === "point") &&
      current.series === source;
    return isChosen && point !== undefined
      ? pointTarget(scene, source, point)
      : { part: "series", series: source };
  };

  const text = frontmost(regions, at, (part) => TEXT_PARTS.has(part));
  if (text) {
    switch (text.part) {
      case "title":
        return { part: "title" };
      case "label":
        return { part: "labels" };
      case "axis":
      case "axisTitle":
        if (text.axis) return { part: "axis", axis: axisFieldOf(scene, text.axis) };
        break;
      case "legendEntry":
        // An entry of a pie is a slice, and there is but one series.
        if (scene.type === "pie" && text.point !== undefined) {
          return pointTarget(scene, sceneSeriesSource(scene, 0), text.point);
        }
        if (text.series !== undefined) return member(text.series, undefined);
        break;
    }
    return { part: "legend" };
  }

  if (scene.type === "pie") {
    const [hit] = findHover(hits, at, scene);
    return hit ? member(hit.series, hit.point) : WHOLE_CHART;
  }

  // Lines are drawn over bars.
  const line = nearestLine(hits, at, scene, reach);
  if (line) return member(line.series, line.point);
  const bar = frontmost(regions, at, (part) => part === "bar");
  if (bar?.series !== undefined) return member(bar.series, bar.point);
  const area = scene.type === "area" ? areaAt(hits, at, scene) : undefined;
  return area ? member(area.series, area.point) : WHOLE_CHART;
}

function pointTarget(scene: ChartScene, series: string, point: number): ChartTarget {
  const { key, label } = scenePoint(scene, point);
  return { part: "point", series, point: key, label };
}

function frontmost(
  regions: readonly ChartRegion[],
  { x, y }: Point,
  wants: (part: ChartRegion["part"]) => boolean,
): ChartRegion | undefined {
  // Exactly under the pointer first, so that slack does not favor a neighbor.
  for (const slack of [0, BOX_SLACK]) {
    for (let i = regions.length - 1; i >= 0; i--) {
      const { part, box } = regions[i];
      if (
        wants(part) &&
        x >= box.x - slack &&
        x <= box.x + box.w + slack &&
        y >= box.y - slack &&
        y <= box.y + box.h + slack
      ) {
        return regions[i];
      }
    }
  }
  return undefined;
}

/** The points of each series drawn as a line or as dots, in order. */
function linesOf(hits: readonly ChartHit[], scene: ChartScene): ChartHit[][] {
  const bySeries = new Map<number, Map<number, ChartHit>>();
  for (const hit of hits) {
    if (scene.type === "bar") {
      const key = scene.dataset.series[hit.series]?.key;
      if (!scene.lines.includes(key)) continue;
    }
    const points = bySeries.get(hit.series) ?? new Map<number, ChartHit>();
    // An area is drawn twice, as a surface and as its edge.
    points.set(hit.point, hit);
    bySeries.set(hit.series, points);
  }
  return [...bySeries.values()].map((points) =>
    [...points.values()].sort((a, b) => a.point - b.point),
  );
}

function nearestLine(
  hits: readonly ChartHit[],
  at: Point,
  scene: ChartScene,
  reach: number,
): ChartHit | undefined {
  const canSkip = scene.options.blanks === "span";
  let best: ChartHit | undefined;
  let least = reach;
  for (const points of linesOf(hits, scene)) {
    let nearest = points[0];
    let distance = Infinity;
    let toPoint = Infinity;
    points.forEach((point, i) => {
      const own = Math.hypot(point.x - at.x, point.y - at.y);
      if (own < toPoint) [toPoint, nearest] = [own, point];
      distance = Math.min(distance, own);
      const next = points[i + 1];
      if (
        scene.type !== "scatter" &&
        next &&
        (canSkip || next.point === point.point + 1)
      ) {
        distance = Math.min(distance, toSegment(at, point, next));
      }
    });
    // Of two that are as near, the later one is on top.
    if (distance <= least) [least, best] = [distance, nearest];
  }
  return best;
}

function toSegment({ x, y }: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = dx * dx + dy * dy;
  const along =
    length === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length));
  return Math.hypot(a.x + along * dx - x, a.y + along * dy - y);
}

/** The surface at a point inside the plot: that of the nearest edge past it. */
function areaAt(
  hits: readonly ChartHit[],
  at: Point,
  scene: ChartScene,
): ChartHit | undefined {
  const plot = hits[0]?.plot;
  if (!plot || at.y < plot.y || at.y > plot.y + plot.h) return undefined;
  let best: ChartHit | undefined;
  let least = Infinity;
  // Surfaces hang from the top when the axis is reversed.
  const down = scene.options.valueAxis?.reversed ? -1 : 1;
  const bySeries = new Map<number, ChartHit[]>();
  for (const hit of hits) {
    const points = bySeries.get(hit.series) ?? [];
    points.push(hit);
    bySeries.set(hit.series, points);
  }
  for (const points of bySeries.values()) {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      // The surface and the edge of an area follow each other in one list.
      if (b.point !== a.point + 1) continue;
      const [low, high] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      if (at.x < low || at.x > high || low === high) continue;
      const y = a.y + ((at.x - a.x) / (b.x - a.x)) * (b.y - a.y);
      const depth = (at.y - y) * down;
      if (depth < 0 || depth > least) continue;
      least = depth;
      best = Math.abs(at.x - a.x) < Math.abs(at.x - b.x) ? a : b;
    }
  }
  return best;
}

/** Where to outline `target`; nothing where it is not drawn. */
export type ChartOutline = { boxes: Box[]; dots: Point[]; slices: Slice[] };

export function outlineChartTarget(
  { hits, regions }: PaintedChart,
  scene: ChartScene,
  target: ChartTarget,
): ChartOutline {
  const boxesOf = (wants: (region: ChartRegion) => boolean): ChartOutline => ({
    boxes: thinOut(regions.filter(wants).map(({ box }) => box)),
    dots: [],
    slices: [],
  });
  switch (target.part) {
    case "chart":
      return boxesOf(() => false);
    case "title":
    case "legend":
      return boxesOf(({ part }) => part === target.part);
    case "labels":
      return boxesOf(({ part }) => part === "label");
    case "axis":
      return boxesOf(
        ({ part, axis }) =>
          (part === "axis" || part === "axisTitle") &&
          axis !== undefined &&
          axisFieldOf(scene, axis) === target.axis,
      );
  }

  const isMember = (series: number | undefined, point: number | undefined) =>
    series !== undefined &&
    point !== undefined &&
    sceneSeriesSource(scene, series) === target.series &&
    (target.part === "series" || scenePoint(scene, point).key === target.point);
  const own = hits.filter(({ series, point }) => isMember(series, point));
  if (scene.type === "pie") {
    return {
      boxes: [],
      dots: [],
      slices: own.flatMap(({ slice }) => (slice ? [slice] : [])),
    };
  }
  const bars = boxesOf(
    ({ part, series, point }) => part === "bar" && isMember(series, point),
  );
  if (bars.boxes.length > 0) return bars;
  const dots = new Map(own.map((hit) => [hit.point, { x: hit.x, y: hit.y }]));
  return { ...bars, dots: thinOut([...dots.values()]) };
}

function thinOut<T>(items: T[]): T[] {
  const step = Math.ceil(items.length / MAX_HANDLES);
  return step <= 1 ? items : items.filter((_, i) => i % step === 0);
}

/** What Escape leaves selected. `null` ⇒ not even the chart. */
export function stepOut(target: ChartTarget): ChartTarget | null {
  if (target.part === "chart") return null;
  return target.part === "point"
    ? { part: "series", series: target.series }
    : WHOLE_CHART;
}

/**
 * What Delete changes with a part selected; `null` ⇒ nothing. `plotted` are
 * the columns of the series. Of data, only that a series is shown is undone.
 */
export function removeChartPart(
  chart: SheetChart,
  target: ChartTarget,
  plotted: readonly string[],
): ChartPatch | null {
  switch (target.part) {
    case "title":
      return chart.title ? { title: null } : null;
    case "legend":
      return chart.legendPosition === "none" ? null : { legendPosition: "none" };
    case "axis": {
      const axis = chart[target.axis];
      if (axis?.title) return { [target.axis]: { title: null } };
      return axis?.hideLabels ? null : { [target.axis]: { hideLabels: true } };
    }
    case "labels": {
      const seriesStyles: Record<string, ChartPatch<ChartSeriesStyle>> = {};
      for (const [key, style] of safeWorksheetRecordEntries(chart.seriesStyles)) {
        if (style.showDataLabels) seriesStyles[key] = { showDataLabels: null };
      }
      if (!chart.showDataLabels && Object.keys(seriesStyles).length === 0) {
        return null;
      }
      return { showDataLabels: null, seriesStyles };
    }
    case "series": {
      const next = plotted.filter((column) => column !== target.series);
      // With the series in rows, `seriesColumns` are its categories.
      if (chart.seriesInRows || next.length === 0 || next.length === plotted.length) {
        return null;
      }
      return {
        seriesColumns: next,
        seriesStyles: pinSeriesColors(chart, plotted, next),
      };
    }
    default:
      return null;
  }
}
