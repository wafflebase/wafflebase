import type { SheetChart } from "@/types/worksheet";

/** The fonts the text of a chart asks for, each once. */
export function chartFonts(chart: SheetChart): string[] {
  const texts = [
    chart.text,
    chart.titleText,
    chart.legendText,
    chart.categoryAxis?.text,
    chart.valueAxis?.text,
    chart.rightAxis?.text,
    chart.dataLabels?.text,
  ];
  return [
    ...new Set(
      texts.flatMap((text) => {
        const font = text?.font;
        return typeof font === "string" && font.trim() ? [font] : [];
      }),
    ),
  ];
}

const requested = new Set<string>();
/** Each is a stylesheet from another site, named by the document. */
const MAX_FONTS = 50;

/**
 * Loads the stylesheets of `families` that were not asked for before. The
 * catalog comes on demand, since it brings the docs engine along.
 */
export async function loadChartFonts(families: readonly string[]): Promise<void> {
  const missing = [...new Set(families)]
    .filter((family) => !requested.has(family))
    .slice(0, MAX_FONTS - requested.size);
  if (missing.length === 0) return;
  missing.forEach((family) => requested.add(family));
  try {
    const { ensureFontLink } = await import(
      "@/components/text-formatting/font-catalog"
    );
    await Promise.all(missing.map((family) => ensureFontLink(family)));
    // A canvas asks for a font only when it is painted with the stylesheet
    // there, so have the charts paint again. They do once more when it is in.
    document.fonts?.dispatchEvent(new Event("loadingdone"));
  } catch (error) {
    // Off line, say: the charts stay in the fallback font.
    missing.forEach((family) => requested.delete(family));
    console.warn("Failed to load the fonts of a chart", error);
  }
}
