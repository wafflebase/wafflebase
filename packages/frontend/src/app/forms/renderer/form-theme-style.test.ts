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

  it("sets the pairing's bundled stacks and tracks Pretendard headings in", () => {
    const modern = formThemeStyle({ preset: "maple" }) as Record<string, string>;
    expect(modern["--form-title-font"]).toMatch(/^"Pretendard Variable"/);
    expect(modern["--form-title-tracking"]).toBe("-0.01em");
    expect(modern["--form-label-tracking"]).toBe("-0.01em");

    // The legacy all-serif pairing reads as Editorial: serif titles only.
    const editorial = formThemeStyle({ preset: "maple", fonts: "serif" }) as Record<string, string>;
    expect(editorial["--form-title-font"]).toMatch(/^"Newsreader Variable", "Gowun Batang"/);
    expect(editorial["--form-body-font"]).toMatch(/^"Pretendard Variable"/);
    expect(editorial["--form-title-tracking"]).toBe("0em");
    expect(editorial["--form-label-tracking"]).toBe("-0.01em");

    const friendly = formThemeStyle({ preset: "maple", fonts: "rounded" }) as Record<string, string>;
    expect(friendly["--form-body-font"]).toMatch(/^"Nunito Variable", "Gowun Dodum"/);
    expect(friendly["--form-label-tracking"]).toBe("0em");
  });
});
