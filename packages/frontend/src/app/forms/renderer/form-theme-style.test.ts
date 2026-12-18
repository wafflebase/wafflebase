// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  FORM_ACCENTS,
  FORM_THEME_PRESET_IDS,
  resolveFormTheme,
  type FormTheme,
} from "@wafflebase/core/forms";
import { contrastRatio, darkPalette, formThemeStyle } from "./form-theme-style";

const themes: FormTheme[] = FORM_THEME_PRESET_IDS.flatMap((preset) => [
  { preset },
  { preset, background: "tinted" as const },
  ...FORM_ACCENTS.map((accent) => ({ preset, accent })),
]);

describe("darkPalette", () => {
  it.each(themes.map((theme) => [JSON.stringify(theme), theme] as const))(
    "keeps every pairing readable for %s",
    (_, theme) => {
      const p = darkPalette(resolveFormTheme(theme));
      expect(contrastRatio(p.ink, p.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.ink, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.accent, p.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.onHeader, p.header)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.error, p.surface)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("keeps a colored header's hue and darkens a light one", () => {
    expect(darkPalette(resolveFormTheme({ preset: "denim" })).header).toBe("#2F5D8A");
    const plain = darkPalette(resolveFormTheme({ preset: "plain" }));
    expect(contrastRatio(plain.header, "#18181B")).toBeLessThan(3);
    expect(plain.onHeader).toBe("#FAFAFA");
  });
});

describe("formThemeStyle", () => {
  it("pairs each color with its dark variant and inherits the color scheme", () => {
    const style = formThemeStyle({ preset: "maple" }) as Record<string, string>;
    expect(style["--form-surface"]).toBe("light-dark(#FFFFFF, #27272A)");
    expect(style["--form-accent"]).toMatch(/^light-dark\(#9E5614, #[0-9A-F]{6}\)$/);
    expect(style.colorScheme).toBeUndefined();
  });

  it("gives Hangul a serif fallback in the serif stack", () => {
    const style = formThemeStyle({ preset: "maple", fonts: "serif" }) as Record<string, string>;
    expect(style["--form-title-font"]).toContain('"Noto Serif KR"');
    expect(style["--form-title-font"]).not.toContain("Gothic");
  });
});
