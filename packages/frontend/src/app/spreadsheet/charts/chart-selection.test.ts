// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { SheetChart } from "@/types/worksheet";
import { chartPointKey } from "@wafflebase/sheets";
import {
  defaultLight,
  layoutChart,
  readChartData,
  type ChartHit,
  type ChartRegion,
} from "@wafflebase/slides";
import { chartSceneToElement, type ChartScene } from "./chart-scene";
import {
  outlineChartTarget,
  pickChartTarget,
  removeChartPart,
  stepOut,
  type PaintedChart,
} from "./chart-selection";
import { WHOLE_CHART, type ChartTarget } from "./chart-target";

const plot = { x: 40, y: 0, w: 300, h: 200 };
const hit = (series: number, point: number, x: number, y: number) => ({
  series, point, x, y, plot,
});

function sceneOf(over: Partial<ChartScene> = {}): ChartScene {
  return {
    type: "line",
    lines: [],
    rightAxis: [],
    horizontal: false,
    dataset: {
      xKey: "category",
      rows: ["Jan", "Feb", "Mar"].map((category) => ({ category })),
      series: [
        { key: "series_B", label: "Sales", source: "B" },
        { key: "series_C", label: "Cost", source: "C" },
      ],
      config: {},
    },
    pie: { entries: [] },
    options: {},
    ...over,
  } as unknown as ChartScene;
}

const seriesB: ChartTarget = { part: "series", series: "B" };
const feb = (series: string): ChartTarget => ({
  part: "point", series, point: chartPointKey("Feb"), label: "Feb",
});

describe("picking a part of a line chart", () => {
  const painted: PaintedChart = {
    hits: [
      hit(0, 0, 50, 100), hit(0, 1, 150, 100), hit(0, 2, 250, 100),
      hit(1, 0, 50, 20), hit(1, 2, 250, 20),
    ],
    regions: [
      { part: "plot", box: plot },
      { part: "axis", box: { x: 0, y: 0, w: 38, h: 200 }, axis: { group: 0, side: "value" } },
      { part: "legend", box: { x: 100, y: 240, w: 200, h: 20 } },
      { part: "legendEntry", box: { x: 110, y: 242, w: 60, h: 16 }, series: 1 },
      { part: "label", box: { x: 140, y: 80, w: 20, h: 12 }, series: 0, point: 1 },
    ],
  };
  const pick = (x: number, y: number, current: ChartTarget = WHOLE_CHART) =>
    pickChartTarget(painted, { x, y }, sceneOf(), current);

  it("finds the parts of text", () => {
    expect(pick(10, 50)).toEqual({ part: "axis", axis: "valueAxis" });
    expect(pick(280, 250)).toEqual({ part: "legend" });
    expect(pick(120, 250)).toEqual({ part: "series", series: "C" });
    expect(pick(150, 85)).toEqual({ part: "labels" });
  });

  it("finds a series by its line, then one point of it", () => {
    expect(pick(110, 104)).toEqual(seriesB);
    expect(pick(110, 104, seriesB)).toEqual(feb("B"));
    // From a point to another of the same series, and on to another series.
    expect(pick(52, 101, feb("B"))).toMatchObject({ part: "point", label: "Jan" });
    expect(pick(50, 20, feb("B"))).toEqual({ part: "series", series: "C" });
  });

  it("means the whole chart away from everything, also across a gap", () => {
    expect(pick(150, 160, seriesB)).toEqual(WHOLE_CHART);
    expect(pick(150, 20)).toEqual(WHOLE_CHART);
  });

  it("reaches further for a finger", () => {
    const at = { x: 200, y: 115 };
    expect(pickChartTarget(painted, at, sceneOf(), WHOLE_CHART)).toEqual(WHOLE_CHART);
    expect(pickChartTarget(painted, at, sceneOf(), WHOLE_CHART, 20)).toEqual(seriesB);
  });

  it("outlines what is picked, and nothing that is gone", () => {
    const outline = (target: ChartTarget) =>
      outlineChartTarget(painted, sceneOf(), target);
    expect(outline(seriesB).dots).toHaveLength(3);
    expect(outline(feb("B")).dots).toEqual([{ x: 150, y: 100 }]);
    expect(outline({ part: "legend" }).boxes).toHaveLength(1);
    expect(outline({ part: "axis", axis: "valueAxis" }).boxes).toHaveLength(1);
    expect(outline({ part: "series", series: "Z" })).toEqual({
      boxes: [], dots: [], slices: [],
    });
  });
});

it("prefers a line over the bars behind it, and the bar under the pointer", () => {
  const scene = sceneOf({ type: "bar", lines: ["series_C"] });
  const painted: PaintedChart = {
    hits: [hit(0, 0, 50, 50), hit(0, 1, 150, 50), hit(1, 0, 50, 120), hit(1, 1, 150, 120)],
    regions: [
      { part: "bar", box: { x: 30, y: 50, w: 40, h: 150 }, series: 0, point: 0 },
      { part: "bar", box: { x: 130, y: 50, w: 40, h: 150 }, series: 0, point: 1 },
    ],
  };
  const pick = (x: number, y: number, current: ChartTarget = WHOLE_CHART) =>
    pickChartTarget(painted, { x, y }, scene, current);
  expect(pick(50, 122)).toEqual({ part: "series", series: "C" });
  expect(pick(150, 180)).toEqual(seriesB);
  expect(pick(150, 180, seriesB)).toEqual(feb("B"));
  expect(pick(100, 50)).toEqual(WHOLE_CHART);
  expect(outlineChartTarget(painted, scene, seriesB).boxes).toHaveLength(2);
  expect(outlineChartTarget(painted, scene, feb("B")).boxes).toHaveLength(1);
});

describe("through the real engine", () => {
  const paint = (over: Partial<ChartScene>) => {
    const base = sceneOf(over);
    const scene = {
      ...base,
      legendPosition: "bottom",
      showGridlines: true,
      stacking: "none",
      showDataLabels: false,
      dataset: {
        ...base.dataset,
        rows: ["Jan", "Feb", "Mar"].map((category, i) => ({
          category, series_B: 10 + i, series_C: 4,
        })),
        config: {
          series_B: { label: "Sales", color: "#112233" },
          series_C: { label: "Cost", color: "#445566" },
        },
      },
    } as unknown as ChartScene;
    const { data, format } = chartSceneToElement(scene, {
      text: "#000000", muted: "#666666", grid: "#cccccc", background: "#ffffff",
      resolve: (css) => css,
    });
    const hits: ChartHit[] = [];
    const regions: ChartRegion[] = [];
    layoutChart(readChartData(data), format, { w: 400, h: 300 }, {
      theme: defaultLight,
      pxPerPt: 4 / 3,
      measure: (text, style) => text.length * style.px * 0.5,
      onPoint: (h) => hits.push(h),
      onRegion: (r) => regions.push(r),
    });
    const middle = (wants: (r: ChartRegion) => boolean) => {
      const { box } = regions.find(wants)!;
      return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    };
    return { scene, painted: { hits, regions }, middle };
  };

  it.each([false, true])("picks bars, axes and the legend (horizontal: %s)", (horizontal) => {
    const { scene, painted, middle } = paint({ type: "bar", horizontal });
    const pick = (wants: (r: ChartRegion) => boolean, current: ChartTarget = WHOLE_CHART) =>
      pickChartTarget(painted, middle(wants), scene, current);
    const bar = (r: ChartRegion) => r.part === "bar" && r.series === 0 && r.point === 1;
    expect(pick(bar)).toEqual(seriesB);
    expect(pick(bar, seriesB)).toEqual(feb("B"));
    expect(pick((r) => r.part === "legendEntry" && r.series === 1)).toEqual({
      part: "series", series: "C",
    });
    for (const [side, axis] of [
      ["category", "categoryAxis"], ["value", "valueAxis"],
    ] as const) {
      expect(pick((r) => r.part === "axis" && r.axis?.side === side)).toEqual({
        part: "axis", axis,
      });
    }
    expect(outlineChartTarget(painted, scene, seriesB).boxes).toHaveLength(3);
  });

  it.each(["line", "area"] as const)("picks between two points (%s)", (type) => {
    const lines = type === "line" ? ["series_B", "series_C"] : [];
    const { scene, painted } = paint({ type, lines });
    const [a, b] = painted.hits.filter((h) => h.series === 0);
    const between = { x: (a.x * 2 + b.x) / 3, y: (a.y * 2 + b.y) / 3 };
    expect(pickChartTarget(painted, between, scene, WHOLE_CHART)).toEqual(seriesB);
    expect(pickChartTarget(painted, between, scene, seriesB)).toMatchObject({
      part: "point", label: "Jan",
    });
    expect(outlineChartTarget(painted, scene, seriesB).dots).toHaveLength(3);
  });
});

it("follows a line across an empty cell only where one is drawn", () => {
  const painted = { hits: [hit(0, 0, 50, 100), hit(0, 2, 250, 100)], regions: [] };
  const pick = (options: ChartScene["options"]) =>
    pickChartTarget(painted, { x: 150, y: 100 }, sceneOf({ options }), WHOLE_CHART);
  expect(pick({})).toEqual(WHOLE_CHART);
  expect(pick({ blanks: "span" })).toEqual(seriesB);
});

it("finds an area by its surface", () => {
  const edges = [
    hit(0, 0, 50, 100), hit(0, 1, 150, 100),
    hit(1, 0, 50, 40), hit(1, 1, 150, 40),
  ];
  const painted = { hits: [...edges, ...edges], regions: [] };
  const pick = (y: number) =>
    pickChartTarget(painted, { x: 100, y }, sceneOf({ type: "area" }), WHOLE_CHART);
  expect(pick(160)).toEqual(seriesB);
  expect(pick(70)).toEqual({ part: "series", series: "C" });
  expect(pick(10)).toEqual(WHOLE_CHART);
  const reversed = sceneOf({
    type: "area", options: { valueAxis: { reversed: true } },
  });
  expect(pickChartTarget(painted, { x: 100, y: 70 }, reversed, WHOLE_CHART)).toEqual(seriesB);
});

it("selects a pie as a whole, then a slice, or a slice by its legend entry", () => {
  const scene = sceneOf({
    type: "pie",
    pie: {
      source: "B",
      entries: ["Jan", "Feb"].map((name) => ({
        name, value: 1, color: "#000000", pointKey: chartPointKey(name),
      })),
    } as ChartScene["pie"],
  });
  const slice = (start: number) => ({
    cx: 100, cy: 100, inner: 0, outer: 80, start, sweep: Math.PI,
  });
  const painted: PaintedChart = {
    hits: [
      { ...hit(0, 0, 0, 0), slice: slice(0) },
      { ...hit(0, 1, 0, 0), slice: slice(Math.PI) },
    ],
    regions: [
      { part: "legendEntry", box: { x: 200, y: 0, w: 50, h: 10 }, series: 0, point: 1 },
    ],
  };
  const pick = (x: number, y: number, current: ChartTarget = WHOLE_CHART) =>
    pickChartTarget(painted, { x, y }, scene, current);
  expect(pick(100, 60)).toEqual(seriesB);
  expect(pick(100, 60, seriesB)).toEqual(feb("B"));
  expect(pick(210, 5)).toEqual(feb("B"));
  expect(outlineChartTarget(painted, scene, seriesB).slices).toHaveLength(2);
  expect(outlineChartTarget(painted, scene, feb("B")).slices).toHaveLength(1);
});

it("steps out from a point to its series, the chart, and nothing", () => {
  expect(stepOut(feb("B"))).toEqual(seriesB);
  expect(stepOut(seriesB)).toEqual(WHOLE_CHART);
  expect(stepOut({ part: "legend" })).toEqual(WHOLE_CHART);
  expect(stepOut(WHOLE_CHART)).toBeNull();
});

describe("removing a part", () => {
  const chart = {
    title: "Sales",
    seriesColumns: ["B", "C", "D"],
    valueAxis: { title: "USD" },
  } as SheetChart;
  const remove = (target: ChartTarget, over: Partial<SheetChart> = {}, plotted = ["B", "C", "D"]) =>
    removeChartPart({ ...chart, ...over }, target, plotted);

  it("takes the part away, and never more", () => {
    expect(remove({ part: "title" })).toEqual({ title: null });
    expect(remove({ part: "title" }, { title: "" })).toBeNull();
    expect(remove({ part: "legend" })).toEqual({ legendPosition: "none" });
    const axis: ChartTarget = { part: "axis", axis: "valueAxis" };
    expect(remove(axis)).toEqual({ valueAxis: { title: null } });
    expect(remove(axis, { valueAxis: {} })).toEqual({ valueAxis: { hideLabels: true } });
    expect(
      remove({ part: "labels" }, { seriesStyles: { B: { showDataLabels: true }, C: {} } }),
    ).toEqual({ showDataLabels: null, seriesStyles: { B: { showDataLabels: null } } });
    expect(remove(feb("B"))).toBeNull();
  });

  it("hides a series and keeps the colors of the others", () => {
    expect(remove({ part: "series", series: "B" })).toEqual({
      seriesColumns: ["C", "D"],
      seriesStyles: { C: { colorIndex: 1 }, D: { colorIndex: 2 } },
    });
    expect(remove(seriesB, {}, ["B"])).toBeNull();
    expect(remove(seriesB, { seriesInRows: true })).toBeNull();
  });
});
