import {
  chartPointKey,
  type ChartAxisOptions,
  type ChartSeriesStyle,
} from '@wafflebase/sheets';
import type {
  ChartAxes,
  ChartElement,
  ChartFormat,
  ChartLabels,
  ChartPlot,
  ChartSeriesFormat,
} from '@wafflebase/slides';
import type { SheetChart, SpreadsheetDocument } from '@/types/worksheet';
import {
  buildChartDataset,
  buildPieDataset,
  normalizeColumnName,
  seriesKey,
  type ChartDataset,
  type ChartValueFormat,
  type PieDataset,
} from '../chart-utils';
import { chosenFormat, type ChartNumberFormat } from './chart-number';
import {
  defined,
  engineText,
  mixColors,
  numericScale,
  readableOn,
  readSceneOptions,
  solid,
  type SceneOptions,
} from './chart-scene-options';
import type { ChartAxisField } from './chart-target';

export { readableOn };

/**
 * A sheet chart as the slides chart engine takes it: the charted cells are its
 * `data`, the chart's options its `format`. No DOM here; what depends on the
 * page (colors, fonts) comes in as `ChartColors`.
 */

/** Everything a chart is drawn from, as plain JSON, so it can key a repaint. */
export type ChartScene = {
  type: SheetChart['type'];
  legendPosition: NonNullable<SheetChart['legendPosition']>;
  showGridlines: boolean;
  stacking: NonNullable<SheetChart['stacking']>;
  horizontal: boolean;
  donut: boolean;
  showDataLabels: boolean;
  /** Keys of the series drawn as lines, and of those on the right axis. */
  lines: string[];
  rightAxis: string[];
  dataset: ChartDataset;
  pie: PieDataset;
  /** Name of the series of a pie, when its labels say it. */
  pieName?: string;
  options: SceneOptions;
};

/** Colors as `#rrggbb`, which is what the engine mixes and measures. */
export type ChartColors = {
  text: string;
  muted: string;
  grid: string;
  background: string;
  /** Any CSS color, such as `var(--chart-1)`. */
  resolve: (css: string) => string;
};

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

/**
 * Which of the plotted columns are lines, and which of those are measured on
 * the right axis.
 */
export function chartLines(
  chart: SheetChart,
  plotted: readonly string[],
): { lines: string[]; rightAxis: string[]; isRightForced: boolean } {
  const { canMixLines, stacking } = chartVariants(chart);
  const listed = (columns: readonly string[] | undefined) => {
    const names = new Set(columns?.map(normalizeColumnName));
    return plotted.filter((column) => names.has(column));
  };
  const lines =
    chart.type === 'line'
      ? [...plotted]
      : canMixLines
        ? listed(chart.lineColumns)
        : [];
  // Bars of 100% have an axis of shares, which no other value fits.
  const isRightForced = stacking === 'percent' && lines.length < plotted.length;
  if (isRightForced) return { lines, rightAxis: lines, isRightForced };
  const onRight = listed(chart.rightAxisColumns);
  const rightAxis = lines.filter((column) => onRight.includes(column));
  return {
    lines,
    // With nothing left of it, the right axis is the only one: use the left.
    rightAxis: rightAxis.length === plotted.length ? [] : rightAxis,
    isRightForced,
  };
}

const EMPTY_DATASET: ChartDataset = {
  xKey: 'category',
  rows: [],
  series: [],
  config: {},
};

export function buildChartScene(
  root: SpreadsheetDocument,
  chart: SheetChart,
): ChartScene {
  const isPie = chart.type === 'pie';
  const { stacking, horizontal, donut } = chartVariants(chart);
  const dataset = isPie
    ? EMPTY_DATASET
    : buildChartDataset(root, chart, chart.colorPalette);
  const { lines, rightAxis } = chartLines(
    chart,
    dataset.series.map((s) => s.source),
  );
  const pie: PieDataset = isPie
    ? buildPieDataset(root, chart, chart.colorPalette)
    : { entries: [] };
  const options = readSceneOptions(
    chart,
    isPie ? [pie.source ?? ''] : dataset.series.map((s) => s.source),
  );
  const pieName =
    isPie && options.dataLabels?.content?.includes('series')
      ? buildChartDataset(root, chart).series.find(
          (s) => s.source === pie.source,
        )?.label
      : undefined;

  return {
    type: chart.type,
    legendPosition: chart.legendPosition ?? (isPie ? 'right' : 'bottom'),
    showGridlines: chart.showGridlines ?? true,
    showDataLabels: chart.showDataLabels ?? false,
    stacking,
    horizontal,
    donut,
    lines: lines.map(seriesKey),
    rightAxis: rightAxis.map(seriesKey),
    dataset,
    pie,
    ...(pieName !== undefined && { pieName }),
    options,
  };
}

export function isSceneEmpty(scene: ChartScene): boolean {
  return scene.type === 'pie'
    ? scene.pie.entries.length === 0
    : scene.dataset.rows.length === 0 || scene.dataset.series.length === 0;
}

/** The key in `SheetChart.seriesStyles` of a series, by its index. */
export function sceneSeriesSource(scene: ChartScene, index: number): string {
  return (
    (scene.type === 'pie'
      ? scene.pie.source
      : scene.dataset.series[index]?.source) ?? ''
  );
}

/** The key among the `points` of a series, and the name, of a value of it. */
export function scenePoint(
  scene: ChartScene,
  point: number,
): { key: string; label: string } {
  if (scene.type === 'pie') {
    const entry = scene.pie.entries[point];
    return { key: entry?.pointKey ?? '', label: entry?.name ?? '' };
  }
  const { rows, xKey } = scene.dataset;
  const label = String(rows[point]?.[xKey] ?? '');
  return { key: chartPointKey(label), label };
}

/** The options an axis of the drawn chart goes by; group 1 is the right one. */
export function axisFieldOf(
  _scene: ChartScene,
  { group, side }: { group: number; side: 'category' | 'value' },
): ChartAxisField {
  if (side === 'category') return 'categoryAxis';
  return group === 1 ? 'rightAxis' : 'valueAxis';
}

/**
 * Format code of the ticks and labels of a series, `series:2` for the third,
 * for `formatOf` to map to the number format of its cells. Those with a format
 * of their own have the name of its options in place of `series`.
 */
const formatCode = (
  series: number,
  own: ChartAxisField | 'dataLabels' | 'series' = 'series',
) => `${own}:${series}`;

/** What a code of this scene stands for; `undefined` for any other code. */
export function formatOf(
  scene: ChartScene,
  code: string | undefined,
): { format?: ChartNumberFormat } | undefined {
  const [, own, index] =
    /^(series|dataLabels|categoryAxis|valueAxis|rightAxis):(\d+)$/.exec(
      code ?? '',
    ) ?? [];
  if (own === undefined) return undefined;
  const cells = seriesFormat(scene, Number(index));
  // The numbers along both axes of a scatter chart are plain unless chosen.
  const source = scene.type === 'scatter' ? undefined : cells;
  if (own === 'series') return { format: source };
  const chosen = scene.options[own as ChartAxisField | 'dataLabels'] ?? {};
  // The x of a scatter chart is in no currency that is known of.
  const currency = own === 'categoryAxis' ? undefined : cells?.cu;
  return { format: chosenFormat(source, chosen, currency) };
}

/** Whether an axis or the labels have a number format of their own. */
const hasOwnFormat = (
  options: Pick<ChartAxisOptions, 'numberFormat' | 'decimals'> | undefined,
) => options?.numberFormat !== undefined || options?.decimals !== undefined;

/** The engine's own format of shares. */
const shareCode = (decimals: number | undefined) =>
  decimals ? `0.${'0'.repeat(decimals)}%` : '0%';

export function seriesFormat(
  scene: ChartScene,
  series: number,
): ChartValueFormat | undefined {
  return scene.type === 'pie'
    ? scene.pie.valueFormat
    : scene.dataset.valueFormats?.[scene.dataset.series[series]?.key];
}

/** Text of the charts: 12px, at the engine's 4/3 px per point. */
const TEXT_PT = 9;
const LINE_PX = 2;
const DOT_PT = 5;
/** Percent of a bar's width between two groups of bars. */
const GAP_WIDTH = 50;
const DONUT_HOLE = 55;
const AREA_ALPHA = 0.2;
const LABEL_ALPHA = 0.7;
const MINOR_GRID_ALPHA = 0.5;
/** Crosses and stars are lines alone. */
const LINE_MARKERS: ReadonlySet<string> = new Set(['x', 'plus', 'star']);
const THIN_PX = 1.5;

type Position = NonNullable<
  NonNullable<SceneOptions['dataLabels']>['position']
>;
type Positions = Partial<Record<Position, ChartLabels['position']>>;
/** The label positions each kind of plot has; any other counts as automatic. */
const BAR_POSITIONS: Positions = {
  center: 'ctr',
  insideEnd: 'inEnd',
  insideBase: 'inBase',
};
const LINE_POSITIONS: Positions = {
  center: 'ctr',
  above: 't',
  below: 'b',
  left: 'l',
  right: 'r',
};
const PIE_POSITIONS: Positions = {
  center: 'ctr',
  insideEnd: 'inEnd',
  insideBase: 'ctr',
};

/** The page's colors, or those that suit the chart's own background. */
export function chartColorsOn(
  colors: ChartColors,
  background: string | undefined,
): ChartColors {
  if (background === undefined) return colors;
  const text = readableOn(background);
  return {
    ...colors,
    background,
    text,
    muted: mixColors(background, text, 0.7),
    grid: mixColors(background, text, 0.15),
  };
}

type Element = { data: ChartElement['data']; format: ChartFormat };
type Base = Pick<ChartFormat, 'text' | 'legend'>;

export function chartSceneToElement(
  scene: ChartScene,
  pageColors: ChartColors,
): Element {
  const { background, text, legendText } = scene.options;
  const colors = chartColorsOn(pageColors, background);
  // A color chosen for all text is also that of what is darker by default.
  const own = { ...colors, text: text?.color ?? colors.text };
  const base: Base = {
    text: { size: TEXT_PT, color: solid(colors.muted), ...engineText(text) },
    legend: { text: { color: solid(own.text), ...engineText(legendText) } },
  };
  return scene.type === 'pie'
    ? pieElement(scene, own, base)
    : cartesianElement(scene, own, base);
}

const lineStroke = (
  color: string,
  { lineWidth, dash }: Pick<ChartSeriesStyle, 'lineWidth' | 'dash'>,
) => ({
  color: solid(color),
  width: lineWidth ?? LINE_PX,
  ...(dash && dash !== 'solid' && { dash }),
});

function pieElement(
  scene: ChartScene,
  colors: ChartColors,
  base: Base,
): Element {
  const { pie, donut, options } = scene;
  const { dataLabels, holeSize, firstAngle } = options;
  const style = options.seriesStyles?.[pie.source ?? ''] ?? {};
  const isLabelled = style.showDataLabels ?? scene.showDataLabels;
  const position =
    PIE_POSITIONS[dataLabels?.position ?? 'outsideEnd'] ?? 'outEnd';
  const content = dataLabels?.content ?? ['percent'];
  const labels: ChartLabels = {
    ...(content.includes('percent') && { percent: true }),
    ...(content.includes('category') && { category: true }),
    ...(content.includes('series') && { series: true }),
    ...(content.includes('value')
      ? {
          value: true,
          numberFormat: formatCode(
            0,
            hasOwnFormat(dataLabels) ? 'dataLabels' : 'series',
          ),
        }
      : dataLabels?.decimals !== undefined && {
          numberFormat: shareCode(dataLabels.decimals),
        }),
    position,
    ...(dataLabels?.text && { text: engineText(dataLabels.text) }),
  };
  // Labels stand on the ring of a donut, and by default outside a pie.
  const isInside = donut || (isLabelled && position !== 'outEnd');
  const points = pie.entries.map((entry, index) => {
    const fill = colors.resolve(entry.color);
    const explosion = style.points?.[entry.pointKey]?.explode;
    return {
      index,
      fill: solid(fill),
      ...(explosion !== undefined && { explosion }),
      ...(isInside &&
        !dataLabels?.text?.color && {
          labels: { text: { color: solid(readableOn(fill)) } },
        }),
    };
  });
  return {
    data: {
      kind: 'pie',
      legend: scene.legendPosition,
      categories: pie.entries.map((entry) => entry.name),
      series: [
        {
          ...(scene.pieName !== undefined && { name: scene.pieName }),
          values: pie.entries.map((entry) => entry.value),
        },
      ],
    },
    format: {
      ...base,
      axes: [],
      plots: [
        {
          type: donut ? 'doughnut' : 'pie',
          varyColors: true,
          ...(donut && { holeSize: holeSize ?? DONUT_HOLE }),
          ...(firstAngle !== undefined && { firstAngle }),
          ...(isLabelled && { labels }),
          series: [
            {
              index: 0,
              line: { color: solid(colors.background), width: 1 },
              points,
            },
          ],
        },
      ],
    },
  };
}

function cartesianElement(
  scene: ChartScene,
  colors: ChartColors,
  base: Base,
): Element {
  const { dataset, type, stacking, horizontal, options } = scene;
  const { rows, series } = dataset;
  const { dataLabels, categoryAxis } = options;
  const numberAt = (row: ChartDataset['rows'][number], key: string) => {
    const value = row[key];
    return typeof value === 'number' ? value : null;
  };
  const values = series.map((s) => rows.map((row) => numberAt(row, s.key)));
  const paints = series.map((s) => colors.resolve(dataset.config[s.key].color));
  const styles = series.map(
    (_, index): ChartSeriesStyle =>
      options.seriesStyles?.[sceneSeriesSource(scene, index)] ?? {},
  );
  // The colors of single values, by their index.
  const pointPaints = styles.map(({ points }, index) => {
    const paints = new Map<number, string>();
    if (points) {
      rows.forEach((_, point) => {
        const color = points[scenePoint(scene, point).key]?.color;
        if (color && values[index][point] !== null) {
          paints.set(point, colors.resolve(color));
        }
      });
    }
    return paints;
  });
  const grouping =
    stacking === 'stacked'
      ? 'stacked'
      : stacking === 'percent'
        ? 'percentStacked'
        : undefined;
  // The surface of an area runs through zero where a value is missing, so its
  // edge cannot go on past it.
  const blanks =
    options.blanks === 'gap' || (type === 'area' && options.blanks === 'span')
      ? undefined
      : options.blanks;

  // Labels beside their point can lie over bars and lines of other series.
  const backing = { ...solid(colors.background), alpha: LABEL_ALPHA };
  const beside = { fill: backing, text: { color: solid(colors.text) } };
  const ownLabelText = engineText(dataLabels?.text);
  const isLabelled = (index: number) =>
    styles[index].showDataLabels ?? scene.showDataLabels;
  // Shares are of a pie.
  const parts = dataLabels?.content?.filter((part) => part !== 'percent') ?? [];
  const content = parts.length > 0 ? parts : ['value'];
  const labels = (
    index: number,
    own: ChartLabels,
  ): ChartSeriesFormat['labels'] =>
    isLabelled(index)
      ? {
          ...(content.includes('value') && { value: true }),
          ...(content.includes('category') && { category: true }),
          ...(content.includes('series') && { series: true }),
          numberFormat: formatCode(
            index,
            hasOwnFormat(dataLabels) ? 'dataLabels' : 'series',
          ),
          ...own,
          text: { ...own.text, ...ownLabelText },
        }
      : undefined;
  const linePosition =
    LINE_POSITIONS[dataLabels?.position ?? 'above'] ?? ('t' as const);

  const xs = type === 'scatter' ? (dataset.xValues ?? []) : [];
  /** What is drawn over a series that stands on its own, or only its bars. */
  const extras = (index: number): Partial<ChartSeriesFormat> => {
    const { trendline, errorBars, errorValue } = styles[index];
    const isBar = type === 'bar' && !scene.lines.includes(series[index].key);
    const isStacked = grouping !== undefined && (isBar || type === 'area');
    // Without a number among them, dots stand at 1, 2, 3 ….
    const hasXs = xs.some((x) => x !== null);
    const xOf = (point: number) => (hasXs ? xs[point] : point + 1);
    const line = {
      color: solid(isBar ? colors.text : paints[index]),
      width: 1,
    };
    return defined<Partial<ChartSeriesFormat>>({
      trendlines:
        trendline && !isStacked && hasTrend(styles[index], values[index], xOf)
          ? [
              defined({
                type: trendline,
                order:
                  trendline === 'poly'
                    ? styles[index].trendlineOrder
                    : undefined,
                period:
                  trendline === 'movingAvg'
                    ? styles[index].trendlinePeriod
                    : undefined,
                equation: styles[index].trendlineEquation,
                rSquared: styles[index].trendlineRSquared,
                line: {
                  color: solid(paints[index]),
                  width: THIN_PX,
                  dash: 'dash' as const,
                },
                label: beside,
              }),
            ]
          : undefined,
      // An amount is no share.
      errorBars:
        errorBars && !(isStacked && grouping === 'percentStacked')
          ? [
              errorBars === 'stdErr'
                ? { amount: 'stdErr', line }
                : errorBars === 'percent'
                  ? { amount: 'percentage', value: errorValue ?? 10, line }
                  : {
                      amount: errorBars === 'stdDev' ? 'stdDev' : 'fixedVal',
                      value: errorValue ?? 1,
                      line,
                    },
            ]
          : undefined,
    });
  };

  const barPosition: ChartLabels['position'] =
    BAR_POSITIONS[dataLabels?.position ?? 'outsideEnd'] ??
    // Past its end, a label would lie on the next bar of the stack.
    (grouping ? 'ctr' : 'outEnd');
  const barSeries = (index: number): ChartSeriesFormat => {
    const isInside = barPosition !== 'outEnd';
    const points = [...pointPaints[index]].map(([point, color]) => ({
      index: point,
      fill: solid(color),
      ...(isInside &&
        isLabelled(index) &&
        !dataLabels?.text?.color && {
          labels: { text: { color: solid(readableOn(color)) } },
        }),
    }));
    return {
      index,
      labels: labels(
        index,
        isInside
          ? {
              position: barPosition,
              text: { color: solid(readableOn(paints[index])) },
            }
          : { position: barPosition, ...beside },
      ),
      ...(points.length > 0 && { points }),
      ...extras(index),
    };
  };
  /** The marker of a series, or of one of its points in its own color. */
  const markerOf = (index: number, color = paints[index]) => {
    const { marker, markerSize } = styles[index];
    const symbol = marker && marker !== 'none' ? marker : ('circle' as const);
    const isLines = LINE_MARKERS.has(symbol);
    return {
      symbol,
      size: markerSize ?? DOT_PT,
      fill: isLines ? null : solid(color),
      line: isLines ? { color: solid(color), width: THIN_PX } : null,
    };
  };
  const hasMarkers = (index: number) =>
    (styles[index].marker ?? 'none') !== 'none';
  const lineSeries = (index: number, labelled = true): ChartSeriesFormat => {
    // Without a dot, a value no line leads to and one with a color of its own
    // would not be seen.
    const dots = new Map(
      hasMarkers(index)
        ? []
        : loneValues(values[index], blanks).map((point) => [
            point,
            paints[index],
          ]),
    );
    pointPaints[index].forEach((color, point) => dots.set(point, color));
    return {
      index,
      line: lineStroke(paints[index], styles[index]),
      // The surface under an area has straight edges.
      ...(styles[index].smooth && type !== 'area' && { smooth: true }),
      ...(hasMarkers(index) && { marker: markerOf(index) }),
      points: [...dots].map(([point, color]) => ({
        index: point,
        marker: markerOf(index, color),
      })),
      labels: labelled
        ? labels(index, { position: linePosition, ...beside })
        : undefined,
      ...extras(index),
    };
  };

  const all = series.map((_, index) => index);
  const isLine = (index: number) => scene.lines.includes(series[index].key);
  const isRight = (index: number) =>
    scene.rightAxis.includes(series[index].key);
  const plots: ChartPlot[] = [];
  let hidden: number[] = [];
  if (type === 'scatter') {
    plots.push({
      type: 'scatter',
      series: all.map((index) => {
        const own = extras(index);
        // Dots can go only where a trend line stays.
        const isHidden = styles[index].marker === 'none' && !!own.trendlines;
        const points = isHidden
          ? []
          : [...pointPaints[index]].map(([point, color]) => ({
              index: point,
              marker: markerOf(index, color),
            }));
        return {
          index,
          x: xs,
          line: null,
          marker: isHidden ? { symbol: 'none' as const } : markerOf(index),
          labels: labels(index, { position: linePosition, ...beside }),
          ...(points.length > 0 && { points }),
          ...own,
        };
      }),
    });
  } else if (type === 'area') {
    plots.push(
      {
        type: 'area',
        grouping,
        series: all.map((index) => ({
          index,
          fill: { ...solid(paints[index]), alpha: AREA_ALPHA },
          labels: grouping
            ? labels(index, { position: 'ctr', ...beside })
            : undefined,
        })),
      },
      // The upper edge alone is outlined, so it is a line of its own.
      {
        type: 'line',
        grouping,
        series: all.map((index) => lineSeries(index, !grouping)),
      },
    );
    // Listed once in the legend, by its line.
    hidden = all;
  } else {
    const bars = all.filter((index) => type === 'bar' && !isLine(index));
    if (bars.length > 0) {
      plots.push({
        type: 'bar',
        horizontal,
        grouping,
        gapWidth: options.gapWidth ?? GAP_WIDTH,
        ...(grouping && { overlap: 100 }),
        series: bars.map(barSeries),
      });
    }
    for (const right of [false, true]) {
      const lines = all.filter((i) => isLine(i) && isRight(i) === right);
      if (lines.length === 0) continue;
      plots.push({
        type: 'line',
        axes: right ? 1 : 0,
        series: lines.map((index) => lineSeries(index)),
      });
    }
  }

  const grid = { color: solid(colors.grid), width: 1 };
  const minorGrid = {
    color: { ...solid(colors.grid), alpha: MINOR_GRID_ALPHA },
    width: 1,
  };
  /** What an axis of either kind can say. `lying` ⇒ along the bottom. */
  const look = (own: ChartAxisOptions | undefined, lying: boolean) => {
    const text = {
      ...engineText(own?.text),
      ...(lying &&
        own?.labelRotation !== undefined && { rotation: own.labelRotation }),
    };
    return {
      ...(Object.keys(text).length > 0 && { text }),
      ...(own?.hideLabels && { tickLabels: 'none' as const }),
      ...(own?.minorGridlines && { minorGridlines: minorGrid }),
      ...(own?.title?.trim() && {
        title: {
          content: own.title,
          text: { color: solid(colors.text), ...engineText(own.text) },
        },
      }),
    };
  };
  const axisCode = (field: ChartAxisField, index: number) =>
    formatCode(index, hasOwnFormat(options[field]) ? field : 'series');

  // Bars that lie down are read from the top.
  const isReversed = horizontal !== (categoryAxis?.reversed ?? false);
  const axesOf = (right: boolean): ChartAxes => {
    const own = all.filter((index) => isRight(index) === right);
    const field = right ? 'rightAxis' : 'valueAxis';
    const valueAxis = options[field];
    const shares =
      !right && plots.some((p) => p.grouping === 'percentStacked' && !p.axes);
    const hasGrid = valueAxis?.gridlines ?? (scene.showGridlines && !right);
    const hasCategoryGrid =
      !right &&
      (categoryAxis?.gridlines ?? (type === 'scatter' && scene.showGridlines));
    return {
      category: {
        type: type === 'scatter' ? 'value' : 'category',
        hidden: right,
        // At the edge of the plot, also where values are negative or run down.
        tickLabels: valueAxis?.reversed ? 'high' : 'low',
        tickMarks: 'none',
        line: grid,
        reversed: isReversed,
        ...(type === 'scatter' && {
          ...numericScale(categoryAxis, xs),
          numberFormat: axisCode('categoryAxis', 0),
        }),
        ...(hasCategoryGrid && { gridlines: grid }),
        ...(!right && look(categoryAxis, !horizontal)),
      },
      value: {
        type: 'value',
        tickMarks: 'none',
        line: null,
        ...numericScale(
          valueAxis,
          own.flatMap((index) => values[index]),
          // A stack of areas starts at zero, which has no logarithm.
          { shares, canLog: !(type === 'area' && grouping) },
        ),
        ...(!shares
          ? { numberFormat: axisCode(field, own[0] ?? 0) }
          : valueAxis?.decimals !== undefined && {
              numberFormat: shareCode(valueAxis.decimals),
            }),
        ...(valueAxis?.reversed && { reversed: true }),
        // The far end of the categories: the right edge, unless they run the
        // other way, which must not take the axis along.
        ...(right !== isReversed && { crosses: 'max' as const }),
        // Areas reach the edges, unless a label would then lie on the axis.
        ...(type === 'area' && { between: all.some(isLabelled) }),
        ...(hasGrid && { gridlines: grid }),
        ...look(valueAxis, horizontal),
      },
    };
  };

  return {
    data: {
      kind: type === 'bar' ? 'column' : type === 'area' ? 'area' : 'line',
      legend: scene.legendPosition,
      categories:
        type === 'scatter' ? [] : rows.map((row) => String(row[dataset.xKey])),
      series: series.map((s, index) => ({
        name: s.label,
        values: values[index],
        color: solid(paints[index]),
      })),
    },
    format: {
      ...base,
      ...(hidden.length > 0 && { legend: { ...base.legend, hidden } }),
      ...(blanks && { blanks }),
      plots,
      axes: [
        axesOf(false),
        ...(scene.rightAxis.length > 0 ? [axesOf(true)] : []),
      ],
    },
  };
}

/**
 * Whether the values define the trend line `style` asks for. The engine draws
 * none otherwise, but would list it in the legend.
 */
function hasTrend(
  { trendline, trendlineOrder, trendlinePeriod }: ChartSeriesStyle,
  values: readonly (number | null)[],
  xOf: (point: number) => number | null | undefined,
): boolean {
  const xs = new Set<number>();
  for (const [point, y] of values.entries()) {
    const x = xOf(point);
    if (y === null || x == null) continue;
    if ((trendline === 'exp' || trendline === 'power') && y <= 0) return false;
    if ((trendline === 'log' || trendline === 'power') && x <= 0) return false;
    xs.add(x);
  }
  if (trendline === 'movingAvg') {
    return xs.size > 1 && values.length > (trendlinePeriod ?? 2);
  }
  return xs.size > (trendline === 'poly' ? (trendlineOrder ?? 2) : 1);
}

/** Values with none on either side: no line leads to them, so they get a dot. */
function loneValues(
  values: readonly (number | null)[],
  blanks: 'zero' | 'span' | undefined,
): number[] {
  const known = values.flatMap((value, i) => (value !== null ? [i] : []));
  if (blanks === 'span') return known.length === 1 ? known : [];
  if (blanks === 'zero') return values.length === 1 ? known : [];
  return known.filter((i) => values[i - 1] == null && values[i + 1] == null);
}
