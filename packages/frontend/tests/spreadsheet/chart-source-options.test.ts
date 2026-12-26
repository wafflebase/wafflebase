// @vitest-environment dom-free
import { Document } from "@yorkie-js/sdk";
import { describe, expect, test } from "vitest";
import {
  applyWorksheetShift,
  chartPointKey,
  createWorksheet,
  shiftCrossTabDataRanges,
  writeWorksheetCell,
} from "@wafflebase/sheets";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import {
  buildChartDataset,
  buildPieDataset,
  chartPlottedPoints,
  chartPlottedSeries,
  getSeriesColor,
  resolveChartColumns,
} from "../../src/app/spreadsheet/chart-utils";

const TABLE = [
  ["Region", "Q1", "Q2", "Q3"],
  ["East", "10", "20", "30"],
  ["West", "11", "21", "31"],
  ["East", "12", "22", "32"],
];

function makeRoot(data = TABLE): SpreadsheetDocument {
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

const makeChart = (own: Partial<SheetChart> = {}): SheetChart => ({
  id: "c",
  type: "bar",
  sourceTabId: "t",
  sourceRange: "A1:D4",
  anchor: "F1",
  offsetX: 0,
  offsetY: 0,
  width: 400,
  height: 300,
  ...own,
});

/** Deletes in a real document, as the editor and the REST API do. */
function deleteFrom(
  own: Partial<SheetChart>,
  axis: "row" | "column",
  index: number,
  count = 1,
) {
  const doc = new Document<SpreadsheetDocument>("chart-source");
  doc.update((root) => {
    Object.assign(root, makeRoot());
    root.sheets.t.charts = { c: makeChart(own) };
  });
  doc.update((root) => {
    applyWorksheetShift({
      ws: root.sheets.t,
      axis,
      index,
      count: -count,
      normalizeCell: (cell) => cell,
    });
    shiftCrossTabDataRanges(root.sheets, "t", axis, index, -count);
  });
  const root = JSON.parse(doc.toJSON()) as SpreadsheetDocument;
  return { root, chart: root.sheets.t.charts!.c };
}

const values = (dataset: ReturnType<typeof buildChartDataset>) =>
  dataset.series.map((s) => dataset.rows.map((row) => row[s.key]));

describe("a chart whose source is deleted", () => {
  test.each([
    ["chosen", { xAxisColumn: "A", seriesColumns: ["B", "C", "D"] }],
    ["automatic", {}],
  ])("keeps every series without its label column (%s)", (_, own) => {
    const { root, chart } = deleteFrom(own, "column", 1);
    const dataset = buildChartDataset(root, chart);
    expect(dataset.series.map((s) => s.source)).toEqual(["A", "B", "C"]);
    expect(dataset.rows).toHaveLength(3);
  });

  test("still plots a single series that was beside it", () => {
    const own = { sourceRange: "A1:B4", headerRow: true };
    const { root, chart } = deleteFrom(own, "column", 1);
    expect(values(buildChartDataset(root, chart))).toEqual([[10, 11, 12]]);
  });

  test.each(["row", "column"] as const)("is empty without its %ss", (axis) => {
    const { root, chart } = deleteFrom({}, axis, 1, 4);
    expect(buildChartDataset(root, chart).rows).toEqual([]);
    expect(buildPieDataset(root, chart)).toEqual({ entries: [] });
    expect(resolveChartColumns(root, chart).columns).toEqual([]);
  });

  test("moves styles whole, and keeps the colors", () => {
    const points = { [chartPointKey("v1.5")]: { color: "#112233" } };
    const { root, chart } = deleteFrom(
      { xAxisColumn: "A", seriesStyles: { C: { dash: "dot", points } } },
      "column",
      2,
    );
    expect(chart.seriesStyles).toEqual({
      B: { dash: "dot", points, colorIndex: 1 },
      C: { colorIndex: 2 },
    });
    expect(chartPlottedSeries(root, chart).map((s) => s.color)).toEqual([
      getSeriesColor(1),
      getSeriesColor(2),
    ]);
  });
});

test("nothing throws for a tab that is gone", () => {
  const root = makeRoot();
  const chart = makeChart({ sourceTabId: "gone" });
  expect(chartPlottedSeries(root, chart)).toEqual([]);
  expect(chartPlottedPoints(root, chart, "B")).toEqual([]);
  expect(buildPieDataset(root, chart)).toEqual({ entries: [] });
});

describe("headerRow", () => {
  test("takes the first row as names, or as data, whatever it holds", () => {
    const root = makeRoot([
      ["2024", "2025"],
      ["10", "20"],
      ["11", "21"],
    ]);
    const own = { sourceRange: "A1:B3", xAxisColumn: "" };
    const labels = (headerRow?: boolean) =>
      buildChartDataset(root, makeChart({ ...own, headerRow })).series.map(
        (s) => s.label,
      );
    expect(labels()).toEqual(["Column A", "Column B"]);
    expect(labels(true)).toEqual(["2024", "2025"]);

    const asData = makeChart({ headerRow: false });
    expect(buildChartDataset(makeRoot(), asData).series[0].label).toBe("Column B");
    expect(resolveChartColumns(makeRoot(), asData).columns[1].label).toBe("Column B");
  });
});

describe("seriesInRows", () => {
  test("plots each row, named by the label column, over the headers", () => {
    const chart = makeChart({ seriesInRows: true });
    const dataset = buildChartDataset(makeRoot(), chart);
    expect(dataset.series).toEqual([
      { key: "series_2", source: "2", label: "East" },
      { key: "series_3", source: "3", label: "West" },
      { key: "series_4", source: "4", label: "East" },
    ]);
    expect(dataset.rows.map((row) => row.category)).toEqual(["Q1", "Q2", "Q3"]);
    expect(values(dataset)[1]).toEqual([11, 21, 31]);
  });

  test("takes the selected columns, and x of a scatter from the headers", () => {
    const dataset = buildChartDataset(
      makeRoot([["", "2024", "2025", "2026"], ...TABLE.slice(1)]),
      makeChart({
        type: "scatter",
        headerRow: true,
        seriesInRows: true,
        xAxisColumn: "",
        seriesColumns: ["D", "B"],
      }),
    );
    expect(dataset.xValues).toEqual([2026, 2024]);
    expect(dataset.series[0].label).toBe("Row 1");
  });

  test("slices the first row in a pie", () => {
    const chart = makeChart({
      type: "pie",
      seriesInRows: true,
      seriesStyles: { "2": { points: { "c:Q2": { color: "#112233" } } } },
    });
    expect(buildPieDataset(makeRoot(), chart)).toEqual({
      source: "2",
      entries: [
        { name: "Q1", pointKey: "c:Q1", value: 10, color: getSeriesColor(0) },
        { name: "Q2", pointKey: "c:Q2", value: 20, color: "#112233" },
        { name: "Q3", pointKey: "c:Q3", value: 30, color: getSeriesColor(2) },
      ],
    });
  });

  test("stops at 50 series", () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`r${i}`, String(i)]);
    const chart = makeChart({ sourceRange: "A1:B81", seriesInRows: true });
    const root = makeRoot([["Name", "Value"], ...rows]);
    expect(buildChartDataset(root, chart).series).toHaveLength(50);
  });
});

describe("excludeHidden", () => {
  const root = makeRoot();
  root.sheets.t.hiddenColumns = [1, 2];
  root.sheets.t.hiddenRows = [2];
  root.sheets.t.filter = {
    startRow: 1,
    endRow: 4,
    startCol: 1,
    endCol: 4,
    columns: {},
    hiddenRows: [4],
  };

  test("leaves out hidden rows and columns only when set", () => {
    expect(values(buildChartDataset(root, makeChart()))).toHaveLength(3);
    const dataset = buildChartDataset(root, makeChart({ excludeHidden: true }));
    expect(values(dataset)).toEqual([[21], [31]]);
    // The hidden label column still names what is shown.
    expect(dataset.rows[0].category).toBe("West");
    // The others keep their colors.
    expect(dataset.config.series_C.color).toBe(getSeriesColor(1));
  });

  test("applies to series in rows as well", () => {
    const chart = makeChart({ excludeHidden: true, seriesInRows: true });
    const dataset = buildChartDataset(root, chart);
    expect(dataset.series.map((s) => s.source)).toEqual(["3"]);
    expect(values(dataset)).toEqual([[21, 31]]);
  });
});

describe("colors and keys", () => {
  test("a series has its own color, or the palette color it is pinned to", () => {
    const chart = makeChart({
      colorPalette: "cool",
      seriesStyles: { B: { color: "#112233", colorIndex: 4 }, D: { colorIndex: 0 } },
    });
    expect(chartPlottedSeries(makeRoot(), chart)).toEqual([
      { source: "B", label: "Q1", color: "#112233" },
      { source: "C", label: "Q2", color: getSeriesColor(1, "cool") },
      { source: "D", label: "Q3", color: getSeriesColor(0, "cool") },
    ]);
  });

  test("points are the distinct categories", () => {
    const chart = makeChart({
      seriesStyles: { B: { points: { "c:West": { color: "#112233" } } } },
    });
    expect(chartPlottedPoints(makeRoot(), chart, "B")).toEqual([
      { key: "c:East", label: "East" },
      { key: "c:West", label: "West", color: "#112233" },
    ]);
  });

  test("a category can be any text", () => {
    const root = makeRoot([
      ["Name", "Value"],
      ["__proto__", "1"],
      ["v1.5", "2"],
    ]);
    const chart = makeChart({ sourceRange: "A1:B3", type: "pie" });
    expect(chartPlottedPoints(root, chart, "B").map((p) => p.key)).toEqual([
      "c:__proto__",
      "c:v1%2E5",
    ]);
  });
});
