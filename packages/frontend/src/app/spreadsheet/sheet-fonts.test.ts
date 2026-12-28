import { afterEach, expect, it, vi } from "vitest";
import type { CellFontResolver } from "@wafflebase/sheets";

const engine = vi.hoisted(() => ({
  setCellFontResolver: vi.fn<(resolve: CellFontResolver) => void>(),
}));
const ensureFontLink = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@wafflebase/sheets", () => engine);
vi.mock("@wafflebase/docs", () => ({
  resolveFontFamily: (family: string) => `'${family}', 'Twin'`,
}));
vi.mock("@/components/text-formatting/font-catalog", () => ({
  ensureFontLink,
  isCatalogWebFont: (family: string) => family === "Lato",
}));

import { sheetFontsLoaded } from "./sheet-fonts";

afterEach(() => {
  Reflect.deleteProperty(document, "fonts");
});

it("loads the fonts of docs with the first one used, and repaints", async () => {
  const fonts = new EventTarget();
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
  const repaint = vi.fn();
  fonts.addEventListener("loadingdone", repaint);
  const resolver = () => engine.setCellFontResolver.mock.lastCall![0];
  expect(await sheetFontsLoaded()).toBe(false);

  expect(resolver()("Lato")).toBe('"Lato", Arial, sans-serif');
  expect(await sheetFontsLoaded()).toBe(true);
  expect(repaint).toHaveBeenCalledTimes(1);

  expect(resolver()("Lato")).toBe("'Lato', 'Twin'");
  resolver()("Secret Brand Font");
  expect(await sheetFontsLoaded()).toBe(true);
  expect(repaint).toHaveBeenCalledTimes(2);
  // Only fonts we serve are asked for by name.
  expect(ensureFontLink.mock.calls).toEqual([["Lato"]]);
});
