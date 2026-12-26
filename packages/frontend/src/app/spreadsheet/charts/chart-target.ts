/**
 * The part of a chart that is selected: what a click on the chart picks, what
 * is outlined there, and what the editor shows the options of.
 */
export type ChartAxisField = "categoryAxis" | "valueAxis" | "rightAxis";

export type ChartTarget =
  | { part: "chart" }
  | { part: "title" }
  | { part: "legend" }
  | { part: "axis"; axis: ChartAxisField }
  /** `series` is a key of `SheetChart.seriesStyles`. */
  | { part: "series"; series: string }
  /** `point` is a key of its `points`, `label` the category as it is shown. */
  | { part: "point"; series: string; point: string; label: string }
  | { part: "labels" };

export const WHOLE_CHART: ChartTarget = { part: "chart" };
