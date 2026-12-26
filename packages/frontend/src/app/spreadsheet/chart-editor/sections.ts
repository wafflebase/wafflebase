import type { ChartAxisField, ChartTarget } from "../charts/chart-target";

/** The collapsible parts of the Customize tab. */
export type SectionName =
  | "chart"
  | "title"
  | "series"
  | "axes"
  | "legend"
  | "labels";

/** The series and axis whose options were shown last. */
export type EditorScope = { series?: string; axis?: ChartAxisField };

/** Where the options of `target` are; none for the chart as a whole. */
export function sectionOf(target: ChartTarget): SectionName | undefined {
  switch (target.part) {
    case "chart":
      return undefined;
    case "axis":
      return "axes";
    case "point":
      return "series";
    default:
      return target.part;
  }
}
