// @vitest-environment dom-free
import { Document } from "@yorkie-js/sdk";
import { applyChartPatch } from "@wafflebase/sheets";
import { expect, it } from "vitest";
import type { SheetChart } from "@/types/worksheet";
import { duplicateChart } from "./chart-duplicate";
import { chartStylePatch, readChartStyle } from "./chart-style";

const chart = {
  id: "a", type: "bar", title: "Sales", sourceTabId: "t", sourceRange: "A1:C3",
  seriesColumns: ["B", "C"], anchor: "A1", offsetX: 5, offsetY: 5, width: 100, height: 100,
  titleText: { size: 20 },
  seriesStyles: { B: { color: "#112233", points: { "c:x%2Ey": { color: "#000000" } } } },
} as unknown as SheetChart;

it("copies and styles charts of a live document as plain data", () => {
  const doc = new Document<{ charts: Record<string, SheetChart> }>("charts");
  doc.update((root) => {
    root.charts = { a: structuredClone(chart), c: { ...structuredClone(chart), id: "c", titleText: { bold: true } } };
  });
  const copy = duplicateChart(doc.getRoot().charts.a, "b");
  doc.update((root) => {
    root.charts.b = copy;
  });
  doc.update((root) => {
    applyChartPatch(root.charts.b, { seriesStyles: { B: { color: "#ffffff" } } });
    const style = readChartStyle(root.charts.b, ["B"]);
    applyChartPatch(root.charts.c, chartStylePatch(style, root.charts.c, ["B"]));
  });

  const { charts } = JSON.parse(doc.toJSON()) as { charts: Record<string, SheetChart> };
  expect(charts.a).toEqual(chart);
  expect(charts.b).toEqual({
    ...chart, id: "b", offsetX: 21, offsetY: 21,
    seriesStyles: { B: { ...chart.seriesStyles!.B, color: "#ffffff" } },
  });
  expect(charts.c.titleText).toEqual({ size: 20 });
  expect(charts.c.seriesStyles!.B.color).toBe("#ffffff");
});
