import { afterEach, expect, it, vi } from "vitest";
import type { SheetChart } from "@/types/worksheet";
import { chartFonts, loadChartFonts } from "./chart-fonts";

const ensureFontLink = vi.hoisted(() => vi.fn<(family: string) => Promise<void>>(async () => {}));
vi.mock("@/components/text-formatting/font-catalog", () => ({ ensureFontLink }));

afterEach(() => {
  Reflect.deleteProperty(document, "fonts");
});

it("finds the font of every text, once", () => {
  expect(
    chartFonts({
      text: { font: "Lato" },
      titleText: { size: 12 },
      valueAxis: { text: { font: "Roboto" } },
      dataLabels: { text: { font: "Lato" } },
      legendText: { font: " " },
    } as SheetChart),
  ).toEqual(["Lato", "Roboto"]);
});

it("loads each font once and has the charts painted again", async () => {
  const fonts = new EventTarget();
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
  const repaint = vi.fn();
  fonts.addEventListener("loadingdone", repaint);
  await loadChartFonts(["Lato", "Roboto"]);
  await loadChartFonts(["Lato"]);
  expect(ensureFontLink.mock.calls.map(([family]) => family)).toEqual(["Lato", "Roboto"]);
  expect(repaint).toHaveBeenCalledTimes(1);
});
