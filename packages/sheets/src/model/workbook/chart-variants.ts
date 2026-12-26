import type { SheetChart } from './worksheet-document';

/**
 * Which options apply to which chart. The editor offers, the canvas draws and
 * the MCP tools accept by the same answers.
 */

/** The variants of a type that apply to `chart` as it is now. */
export function chartVariants(chart: SheetChart): {
  stacking: NonNullable<SheetChart['stacking']>;
  horizontal: boolean;
  donut: boolean;
  /** Its series can be drawn as lines over the bars. */
  canMixLines: boolean;
} {
  const horizontal = chart.type === 'bar' && chart.horizontal === true;
  return {
    stacking:
      chart.type === 'bar' || chart.type === 'area'
        ? (chart.stacking ?? 'none')
        : 'none',
    horizontal,
    donut: chart.type === 'pie' && chart.donut === true,
    // Lines run along an upright category axis only.
    canMixLines: chart.type === 'bar' && !horizontal,
  };
}

/** Whether empty cells can be drawn in more than one way. */
export function chartHasBlanks(chart: SheetChart, hasLines: boolean): boolean {
  // A missing bar or dot looks like nothing, whatever stands for it.
  return hasLines || chart.type === 'area';
}

/** The styles that apply to a series, which is drawn as a line or is not. */
export function chartSeriesStyles(chart: SheetChart, isLine: boolean) {
  const { type } = chart;
  const { stacking } = chartVariants(chart);
  const isPie = type === 'pie';
  return {
    line: isLine || type === 'area',
    // The surface under an area has straight edges.
    smooth: isLine,
    markers: isLine || type === 'area' || type === 'scatter',
    trendline: !isPie && (isLine || stacking === 'none'),
    // An amount is no share.
    errorBars: !isPie && (isLine || stacking !== 'percent'),
  };
}
