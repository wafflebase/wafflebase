import type { CHART_BLANKS, CHART_LABEL_POSITIONS } from "@wafflebase/sheets";
import type { SheetChart } from "@/types/worksheet";
import type { ChartAxisField } from "../charts/chart-target";
import { chartLines, chartVariants } from "../charts/chart-scene";

type LabelPosition = (typeof CHART_LABEL_POSITIONS)[number];

export type AxisControls = {
  axis: ChartAxisField;
  /** Where it is seen, which bars that lie down swap. */
  side: "horizontal" | "vertical" | "right";
  /** It measures numbers, so it has bounds, a scale and a format. */
  numeric: boolean;
  /** It counts the shares of 100% stacking. */
  shares: boolean;
  canLog: boolean;
  /** Whether it has gridlines while that is automatic. */
  gridlines: boolean;
};

export type SeriesControls = {
  /** It is drawn as a line now. */
  isLine: boolean;
  isRight: boolean;
  /** It can be drawn as bars or as a line. */
  canSwitch: boolean;
  /** `forced`: 100% bars leave lines no other axis; `last`: it is the only one on the left. */
  rightAxis: "offered" | "last" | "forced" | "none";
  line: boolean;
  smooth: boolean;
  markers: boolean;
  trendline: boolean;
  errorBars: boolean;
};

/** Which options apply to `chart` as it is now. */
export function chartControls(chart: SheetChart, plotted: readonly string[]) {
  const { type } = chart;
  const { stacking, horizontal, donut, canMixLines } = chartVariants(chart);
  const isPie = type === "pie";
  // Rows have no letters for `lineColumns` and `rightAxisColumns` to name.
  const inRows = chart.seriesInRows === true;
  const { lines, rightAxis, isRightForced } =
    inRows && type !== "line"
      ? { lines: [], rightAxis: [], isRightForced: false }
      : chartLines(chart, plotted);
  const hasBars = type === "bar" && lines.length < plotted.length;
  const isStacked = stacking !== "none";

  const showGridlines = chart.showGridlines ?? true;
  const axes: AxisControls[] = [];
  if (!isPie) {
    axes.push(
      {
        axis: "categoryAxis",
        side: horizontal ? "vertical" : "horizontal",
        numeric: type === "scatter",
        shares: false,
        canLog: true,
        gridlines: type === "scatter" && showGridlines,
      },
      {
        axis: "valueAxis",
        side: horizontal ? "horizontal" : "vertical",
        numeric: true,
        shares: stacking === "percent",
        // A stack of areas starts at zero, which has no logarithm.
        canLog: stacking !== "percent" && !(type === "area" && isStacked),
        gridlines: showGridlines,
      },
    );
    if (!inRows && rightAxis.length > 0) {
      axes.push({
        axis: "rightAxis",
        side: "right",
        numeric: true,
        shares: false,
        canLog: true,
        gridlines: false,
      });
    }
  }

  const ofLines: LabelPosition[] = ["above", "below", "left", "right", "center"];
  const labelPositions = new Set<LabelPosition>();
  if (isPie) {
    // A ring has no outside of its own: labels stand on it.
    if (!donut) {
      for (const p of ["center", "insideEnd", "outsideEnd"] as const) {
        labelPositions.add(p);
      }
    }
  } else {
    if (hasBars) {
      for (const p of ["center", "insideEnd", "insideBase"] as const) {
        labelPositions.add(p);
      }
      if (!isStacked) labelPositions.add("outsideEnd");
    }
    if (lines.length > 0 || type === "scatter" || (type === "area" && !isStacked)) {
      for (const p of ofLines) labelPositions.add(p);
    }
  }

  const series = (source: string): SeriesControls => {
    const isLine = lines.includes(source);
    const isRight = rightAxis.includes(source);
    return {
      isLine,
      isRight,
      canSwitch: canMixLines && !inRows,
      rightAxis:
        !isLine || inRows
          ? "none"
          : isRightForced
            ? "forced"
            : !isRight && rightAxis.length + 1 >= plotted.length
              ? "last"
              : "offered",
      line: isLine || type === "area",
      // The surface under an area has straight edges.
      smooth: isLine,
      markers: isLine || type === "area" || type === "scatter",
      trendline: !isPie && (isLine || !isStacked),
      // An amount is no share.
      errorBars: !isPie && (isLine || stacking !== "percent"),
    };
  };

  // A missing bar or dot looks like nothing, whatever stands for it.
  const blanks: (typeof CHART_BLANKS)[number][] =
    lines.length > 0
      ? ["gap", "zero", "span"]
      : type === "area"
        ? ["gap", "zero"]
        : [];

  return {
    isPie,
    donut,
    inRows,
    lines,
    rightAxis,
    /** Bars are drawn, so the gap between them counts. */
    hasBars,
    axes,
    blanks,
    labelPositions: [...labelPositions],
    labelContents: isPie
      ? (["value", "percent", "category", "series"] as const)
      : (["value", "category", "series"] as const),
    series,
  };
}

export type ChartControls = ReturnType<typeof chartControls>;
