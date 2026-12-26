// @vitest-environment dom-free
import { expect, it } from "vitest";
import { applyChartPatch } from "@wafflebase/sheets";
import type { SheetChart } from "@/types/worksheet";
import { chartStylePatch, readChartStyle } from "./chart-style";

const base = {
  id: "a", type: "bar", sourceTabId: "t", sourceRange: "A1:C3",
  anchor: "A1", offsetX: 0, offsetY: 0, width: 100, height: 100,
} as unknown as SheetChart;

it("makes the other chart look the same and leaves its data alone", () => {
  const source: SheetChart = {
    ...base,
    title: "Source",
    colorPalette: "warm",
    titleText: { bold: true },
    valueAxis: { min: 5, title: "USD", gridlines: false, text: { size: 12 } },
    seriesStyles: {
      B: { color: "#112233", lineWidth: 3, colorIndex: 4, trendline: "linear" },
    },
  };
  const target: SheetChart = {
    ...base,
    id: "b",
    title: "Target",
    background: "#ffffff",
    titleText: { size: 20, bold: false },
    valueAxis: { max: 9, hideLabels: true, text: { size: 8, color: "#ff0000" } },
    seriesStyles: {
      D: { dash: "dot", colorIndex: 1, points: { "c:x": { color: "#000000" } } },
      E: { color: "#445566", smooth: true },
    },
  };
  const style = readChartStyle(source, ["B"]);
  applyChartPatch(target, chartStylePatch(style, target, ["D", "E"]));

  expect(target).toEqual({
    ...base,
    id: "b",
    title: "Target",
    colorPalette: "warm",
    titleText: { bold: true },
    valueAxis: { max: 9, gridlines: false, text: { size: 12 } },
    seriesStyles: {
      D: {
        color: "#112233", lineWidth: 3, colorIndex: 1,
        points: { "c:x": { color: "#000000" } },
      },
      E: {},
    },
  });
  // Pasted again, it asks for nothing new.
  const again = structuredClone(target);
  applyChartPatch(again, chartStylePatch(style, target, ["D", "E"]));
  expect(again).toEqual(target);
});

it("copies what the chart looked like then", () => {
  const source: SheetChart = { ...base, titleText: { size: 20 } };
  const style = readChartStyle(source, []);
  source.titleText!.size = 30;
  expect(chartStylePatch(style, base, [])).toEqual({ titleText: { size: 20 } });
});
