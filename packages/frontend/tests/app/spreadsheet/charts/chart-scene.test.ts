// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  defaultLight,
  layoutChart,
  readChartData,
  type ChartHit,
} from "@wafflebase/slides";
import { createWorksheet, writeWorksheetCell } from "@wafflebase/sheets";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import {
  buildChartScene,
  chartSceneToElement,
  isSceneEmpty,
  readableOn,
} from "@/app/spreadsheet/charts/chart-scene";
import { findHover } from "@/app/spreadsheet/charts/chart-hover";
import { formatChartTick } from "@/app/spreadsheet/charts/chart-number";

const DATA = [
  ["Month", "Revenue", "Cost", "Margin"],
  ["Jan", "100", "60", "0.4"],
  ["Feb", "200", "90", "0.55"],
  ["Mar", "150", "", "0.3"],
];

function makeRoot(data = DATA): SpreadsheetDocument {
  const sheet = createWorksheet();
  data.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v) writeWorksheetCell(sheet, { r: r + 1, c: c + 1 }, { v });
    }),
  );
  return {
    tabs: { t: { id: "t", name: "Data", type: "sheet" } },
    tabOrder: ["t"],
    sheets: { t: sheet },
  };
}

const makeChart = (over: Partial<SheetChart>): SheetChart => ({
  id: "c",
  type: "bar",
  sourceTabId: "t",
  sourceRange: "A1:D4",
  anchor: "F1",
  offsetX: 0,
  offsetY: 0,
  width: 400,
  height: 300,
  ...over,
});

const colors = {
  text: "#111111",
  muted: "#777777",
  grid: "#dddddd",
  background: "#ffffff",
  resolve: (css: string) => (css.startsWith("#") ? css : "#336699"),
};

const element = (over: Partial<SheetChart>, root = makeRoot()) =>
  chartSceneToElement(buildChartScene(root, makeChart(over)), colors);

function lay(over: Partial<SheetChart>, root = makeRoot()) {
  const scene = buildChartScene(root, makeChart(over));
  const { data, format } = chartSceneToElement(scene, colors);
  const hits: ChartHit[] = [];
  const marks = layoutChart(readChartData(data), format, { w: 400, h: 300 }, {
    theme: defaultLight,
    pxPerPt: 4 / 3,
    measure: (t, s) => t.length * s.px * 0.5,
    onPoint: (h) => hits.push(h),
  });
  return { scene, hits, marks };
}

describe("buildChartScene", () => {
  it("drops variants that the type does not have", () => {
    const scene = buildChartScene(
      makeRoot(),
      makeChart({
        type: "scatter",
        stacking: "stacked",
        horizontal: true,
        donut: true,
        lineColumns: ["C"],
      }),
    );
    expect(scene).toMatchObject({
      stacking: "none",
      horizontal: false,
      donut: false,
      lines: [],
    });
  });

  it("ignores lines in a horizontal chart and columns that are not plotted", () => {
    const lines = (over: Partial<SheetChart>) =>
      buildChartScene(makeRoot(), makeChart({ lineColumns: ["D"], ...over })).lines;
    expect(lines({})).toEqual(["series_D"]);
    expect(lines({ horizontal: true })).toEqual([]);
    expect(lines({ seriesColumns: ["B", "C"] })).toEqual([]);
  });

  it("uses the left axis when nothing is left on it", () => {
    const right = (over: Partial<SheetChart>) =>
      buildChartScene(makeRoot(), makeChart({ type: "line", ...over })).rightAxis;
    expect(right({ rightAxisColumns: ["D"] })).toEqual(["series_D"]);
    expect(right({ rightAxisColumns: ["B", "C", "D"] })).toEqual([]);
  });

  it("puts lines over 100% bars on the right axis", () => {
    expect(
      buildChartScene(
        makeRoot(),
        makeChart({ stacking: "percent", lineColumns: ["D"] }),
      ).rightAxis,
    ).toEqual(["series_D"]);
  });

  it("gives lines a choice of axis when no 100% bars are left", () => {
    const over = { stacking: "percent", lineColumns: ["B", "C", "D"] } as const;
    const scene = buildChartScene(
      makeRoot(),
      makeChart({ ...over, lineColumns: [...over.lineColumns], rightAxisColumns: ["D"] }),
    );
    expect(scene.rightAxis).toEqual(["series_D"]);
  });

  it("takes column letters as they are written, and once", () => {
    const scene = buildChartScene(
      makeRoot(),
      makeChart({
        stacking: "percent",
        seriesColumns: ["b", "c"],
        lineColumns: ["c", "C "],
      }),
    );
    expect(scene).toMatchObject({ lines: ["series_C"], rightAxis: ["series_C"] });
  });

  it("knows a chart without numbers", () => {
    const root = makeRoot([["a", "b"], ["c", "d"]]);
    for (const type of ["bar", "pie"] as const) {
      expect(
        isSceneEmpty(buildChartScene(root, makeChart({ type, sourceRange: "A1:B2" }))),
      ).toBe(true);
    }
  });
});

describe("chartSceneToElement", () => {
  it("splits a combo chart in bars and lines on two axes", () => {
    const { format } = element({ lineColumns: ["D"], rightAxisColumns: ["D"] });
    expect(
      format.plots.map((p) => [p.type, p.axes ?? 0, p.series.map((s) => s.index)]),
    ).toEqual([
      ["bar", 0, [0, 1]],
      ["line", 1, [2]],
    ]);
    expect(format.axes).toHaveLength(2);
    expect(format.axes[1].value.crosses).toBe("max");
  });

  it("keeps missing cells missing", () => {
    expect(element({}).data.series[1].values).toEqual([60, 90, null]);
  });

  it("lists each series of an area chart once", () => {
    const { marks } = lay({ type: "area", stacking: "stacked" });
    const texts = marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));
    expect(texts.filter((t) => t === "Revenue")).toHaveLength(1);
  });

  it("puts a dot on a value that no line leads to", () => {
    const root = makeRoot([["k", "v"], ["a", "5"]]);
    for (const type of ["line", "area"] as const) {
      const single = element({ type, sourceRange: "A1:B2" }, root).format;
      expect(
        single.plots.find((p) => p.type === "line")?.series[0].points,
      ).toMatchObject([{ index: 0, marker: { symbol: "circle" } }]);
    }
    const gap = makeRoot([["k", "v", "w"], ["a", "5", "1"], ["b", "", "1"], ["c", "7", "1"]]);
    const { format } = element({ type: "line", sourceRange: "A1:C4" }, gap);
    expect(format.plots[0].series.map((s) => s.points?.map((p) => p.index))).toEqual([
      [0, 2],
      [],
    ]);
  });

  it("places scatter dots by the number, not by its formatted text", () => {
    const sheet = createWorksheet();
    writeWorksheetCell(sheet, { r: 1, c: 1 }, { v: "Price" });
    writeWorksheetCell(sheet, { r: 1, c: 2 }, { v: "Sold" });
    ["10", "20", "90"].forEach((v, i) => {
      writeWorksheetCell(sheet, { r: i + 2, c: 1 }, { v, s: { nf: "currency", cu: "USD" } });
      writeWorksheetCell(sheet, { r: i + 2, c: 2 }, { v: String(i + 1) });
    });
    const root = { ...makeRoot(), sheets: { t: sheet } };
    const over = { type: "scatter", sourceRange: "A1:B4", xAxisColumn: "A" } as const;
    expect(element(over, root).format.plots[0].series[0].x).toEqual([10, 20, 90]);
    expect(buildChartScene(root, makeChart(over)).dataset.rows[2].category).toBe("$90.00");
  });

  it("starts the axis at zero for values that lie close together", () => {
    const root = makeRoot([["k", "v"], ["a", "98"], ["b", "100"]]);
    const { format } = element({ sourceRange: "A1:B3" }, root);
    expect(format.axes[0].value.min).toBe(0);
  });

  it("leaves an axis open at both ends for mixed signs", () => {
    const root = makeRoot([["k", "v"], ["a", "-5"], ["b", "10"]]);
    const { min, max } = element({ sourceRange: "A1:B3" }, root).format.axes[0].value;
    expect([min, max]).toEqual([undefined, undefined]);
  });

  it("reads horizontal bars from the top", () => {
    const { hits } = lay({ horizontal: true });
    const [jan, feb] = hits;
    expect(jan.y).toBeLessThan(feb.y);
  });

  it("labels only when asked", () => {
    const labelled = (over: Partial<SheetChart>) =>
      element(over).format.plots.some(
        (p) => p.labels || p.series.some((s) => s.labels),
      );
    for (const type of ["bar", "line", "area", "pie", "scatter"] as const) {
      expect(labelled({ type })).toBe(false);
      expect(labelled({ type, showDataLabels: true })).toBe(true);
    }
  });
});

describe("findHover", () => {
  it("answers with every series of the nearest category", () => {
    const { hits, scene } = lay({});
    const feb = hits.find((h) => h.series === 0 && h.point === 1)!;
    const found = findHover(hits, { x: feb.x + 3, y: feb.plot.y + 5 }, scene);
    expect(found.map((h) => [h.series, h.point])).toEqual([[0, 1], [1, 1], [2, 1]]);
  });

  it("answers once per series of an area chart", () => {
    const { hits, scene } = lay({ type: "area" });
    const at = hits.find((h) => h.point === 1)!;
    expect(findHover(hits, at, scene).map((h) => h.series)).toEqual([0, 1, 2]);
  });

  it("finds slices, and nothing in the hole of a donut", () => {
    const { hits, scene } = lay({ type: "pie", donut: true });
    for (const hit of hits) {
      expect(findHover(hits, hit, scene)).toEqual([hit]);
    }
    const { cx, cy } = hits[0].slice!;
    expect(findHover(hits, { x: cx, y: cy }, scene)).toEqual([]);
  });

  it("is empty outside the plot", () => {
    const { hits, scene } = lay({});
    expect(findHover(hits, { x: 0, y: 0 }, scene)).toEqual([]);
  });
});

describe("numbers and colors", () => {
  it("shortens large ticks, in the currency of the column", () => {
    expect(formatChartTick(12_000, undefined)).toBe("12K");
    expect(formatChartTick(12_000, { nf: "currency", cu: "USD" })).toBe("$12K");
    // A stale currency on a percent column is not used.
    expect(formatChartTick(12_000, { nf: "percent", cu: "USD" })).not.toContain("$");
  });

  it("picks the text color that contrasts more", () => {
    expect(readableOn("#264653")).toBe("#ffffff");
    expect(readableOn("#e9c46a")).toBe("#000000");
  });
});
