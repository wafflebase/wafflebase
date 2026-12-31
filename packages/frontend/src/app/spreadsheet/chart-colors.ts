import { CHART_FIXED_PALETTES, chartPaletteStep } from "@wafflebase/sheets";

export const COLOR_PALETTES: Record<string, readonly string[]> = {
  // The design system's categorical series (DESIGN.md `chart-1`…`chart-5`):
  // syrup, denim, teal, rose, olive gold, each with a lifted dark-mode stop
  // and ≥3:1 on the background. The default used to be five tints of the one
  // syrup accent, which read as orange / brick / salmon and could not be told
  // apart in a legend.
  default: [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
  ],
  ...CHART_FIXED_PALETTES,
};

/**
 * The color at `index` of a palette. Mixed by the browser, since a theme color
 * has another value in dark mode.
 */
export function getSeriesColor(index: number, palette?: string): string {
  const colors = COLOR_PALETTES[palette ?? "default"] ?? COLOR_PALETTES.default;
  const { slot, share, mix } = chartPaletteStep(index, colors.length);
  if (!mix) return colors[slot];
  return `color-mix(in oklab, ${colors[slot]} ${Math.round(share * 100)}%, ${mix})`;
}
