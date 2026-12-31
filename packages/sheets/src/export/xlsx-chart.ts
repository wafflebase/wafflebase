import type { CellStyle } from '../model/core/types';
import { mixColors, readableOn } from '../model/workbook/chart-colors';
import {
  CHART_OPTION_RULES,
  chartPointKey,
  readChartOptions,
  type ChartAxisOptions,
  type ChartDataLabelOptions,
  type ChartOptions,
  type ChartSeriesStyle,
  type ChartTextOptions,
} from '../model/workbook/chart-options';
import { chartVariants } from '../model/workbook/chart-variants';
import type { SheetChart, Worksheet } from '../model/workbook/worksheet-document';
import { paletteColor } from './xlsx-chart-colors';
import {
  columnName,
  listOf,
  readChartData,
  type ChartData,
  type ChartDataSeries,
} from './xlsx-chart-data';
import {
  cellsRef,
  inheritText,
  line,
  NoLine,
  numFmt,
  solidFill,
  spPr,
  titleXml,
  txPr,
  v,
  valuesRef,
} from './xlsx-chart-xml';
import { OfficeRelationshipNs } from './xlsx-package';
import { numberFormatCode } from './xlsx-style-sheet';
import { XmlHeader } from './xlsx-text';

const ChartNs = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const DrawingNs = 'http://schemas.openxmlformats.org/drawingml/2006/main';

export type XlsxChartSource = {
  /** Name in the file of the sheet that holds the data. */
  sheetName: string;
  worksheet: Worksheet;
  locale?: string;
};

const ChartTypes: readonly string[] = ['bar', 'line', 'area', 'pie', 'scatter'];

// What the editor draws where the chart says nothing.
const TextPt = 9;
const TitlePt = 12;
const SubtitleScale = 0.8;
const LinePx = 2;
const ThinPx = 1.5;
const DotPt = 5;
const GapWidth = 50;
const DonutHole = 55;
const AreaAlpha = 0.2;
const GridColor = '#d9d9d9';

/** Of the primary axes, then of those at the right. */
const AxisIds = [
  { category: 1001, value: 1002 },
  { category: 1003, value: 1004 },
];

type Group = 0 | 1;
type PlotKind = SheetChart['type'];
/** A series of the chart with its look resolved. */
type Series = ChartDataSeries & {
  kind: PlotKind;
  group: Group;
  look: ChartSeriesStyle;
  /** Undefined ⇒ left to Excel. */
  color?: string;
  isLabelled: boolean;
  points: PointLook[];
};
type PointLook = { index: number; color?: string; explode?: number };

const Positions: Record<NonNullable<ChartDataLabelOptions['position']>, string> = {
  center: 'ctr',
  insideEnd: 'inEnd',
  insideBase: 'inBase',
  outsideEnd: 'outEnd',
  above: 't',
  below: 'b',
  left: 'l',
  right: 'r',
};
const LineMarkers: ReadonlySet<string> = new Set(['x', 'plus', 'star']);
const ErrorTypes = {
  fixed: 'fixedVal',
  percent: 'percentage',
  stdDev: 'stdDev',
  stdErr: 'stdErr',
};

/**
 * One chart being written. Every element is in the order of the schema: Excel
 * offers to repair a file with a chart that is not.
 */
class ChartWriter {
  private readonly options: ChartOptions;
  private readonly variants: ReturnType<typeof chartVariants>;
  private readonly series: Series[];
  private readonly showGridlines: boolean;
  private readonly isPie: boolean;
  /** Text that has no color of its own on a chosen background. */
  private readonly text: ChartTextOptions;

  constructor(
    private readonly chart: SheetChart,
    private readonly data: ChartData,
    private readonly source: XlsxChartSource,
  ) {
    this.options = readChartOptions(
      chart,
      Object.keys(CHART_OPTION_RULES) as Array<keyof ChartOptions>,
    );
    const variants = chartVariants(chart);
    const isStacked = ['stacked', 'percent'].includes(variants.stacking);
    this.variants = { ...variants, stacking: isStacked ? variants.stacking : 'none' };
    this.isPie = chart.type === 'pie';
    this.showGridlines = chart.showGridlines !== false;
    const { background, text } = this.options;
    this.text = inheritText(
      { size: TextPt, color: background && readableOn(background) },
      text,
    );
    this.series = this.resolveSeries();
  }

  xml(): string {
    const { background, blanks, excludeHidden } = this.options;
    const title = this.title();
    return (
      `${XmlHeader}<c:chartSpace xmlns:c="${ChartNs}" xmlns:a="${DrawingNs}" xmlns:r="${OfficeRelationshipNs}">` +
      `${v('date1904', false)}${v('roundedCorners', false)}<c:chart>` +
      `${title}${v('autoTitleDeleted', title === '')}` +
      `<c:plotArea><c:layout/>${this.plots()}${this.axes()}</c:plotArea>` +
      this.legend() +
      v('plotVisOnly', excludeHidden === true) +
      `${v('dispBlanksAs', blanks ?? 'gap')}</c:chart>` +
      `${spPr(background ? solidFill(background) : '')}${txPr(this.text)}</c:chartSpace>`
    );
  }

  private resolveSeries(): Series[] {
    const { chart, data, options } = this;
    const { canMixLines, stacking } = this.variants;
    const sources = data.series.map((s) => s.source);
    const listed = (columns: unknown) => {
      const names = new Set(listOf(columns).map(columnName));
      return new Set(sources.filter((source) => names.has(source)));
    };
    const lines =
      chart.type === 'line'
        ? new Set(sources)
        : canMixLines
          ? listed(chart.lineColumns)
          : new Set<string>();
    // Bars of 100% have an axis of shares, which no other value fits.
    const onRight =
      stacking === 'percent' && lines.size < sources.length
        ? lines
        : listed(chart.rightAxisColumns);
    const right = sources.filter((s) => lines.has(s) && onRight.has(s));
    // With nothing left of it, the right axis is the only one: use the left.
    const isSplit = right.length < sources.length;
    return data.series.map((own): Series => {
      const look = options.seriesStyles?.[own.source] ?? {};
      const kind = lines.has(own.source) ? 'line' : chart.type;
      return {
        ...own,
        kind,
        group: isSplit && right.includes(own.source) ? 1 : 0,
        look,
        color:
          look.color ?? this.automaticColor(look.colorIndex ?? own.place),
        isLabelled: look.showDataLabels ?? chart.showDataLabels === true,
        points: this.pointLooks(own, look),
      };
    });
  }

  private automaticColor(index: number): string | undefined {
    return paletteColor(index, this.chart.colorPalette);
  }

  private pointLooks(own: ChartDataSeries, look: ChartSeriesStyle): PointLook[] {
    const looks: PointLook[] = [];
    if (!this.isPie && !look.points) return looks;
    let slices = 0;
    own.values.forEach((value, index) => {
      if (value === null || (this.isPie && value <= 0)) return;
      const point = this.pointStyle(look, index);
      const slice = slices++;
      const color =
        point?.color ?? (this.isPie ? this.automaticColor(slice) : undefined);
      const explode = this.isPie ? point?.explode : undefined;
      if (color || explode) looks.push({ index, color, explode });
    });
    return looks;
  }

  /** The style of a point, which the editor keeps by the name it shows. */
  private pointStyle(look: ChartSeriesStyle, index: number) {
    const at = this.data.positions[index];
    // Without a name, that is one of these, in the language of the editor.
    for (const name of [this.data.names[index], `Row ${at}`, `${at}행`]) {
      const style = name ? look.points?.[chartPointKey(name)] : undefined;
      if (style) return style;
    }
    return undefined;
  }

  // ----------------------------------------------------------- title, legend

  private title(): string {
    const { subtitle, titleText } = this.options;
    const text = inheritText(
      { ...this.text, size: this.options.text?.size ?? TitlePt, bold: this.text.bold ?? false },
      titleText,
    );
    const lines: Array<{ content: string; text: ChartTextOptions }> = [];
    const { title } = this.chart;
    if (typeof title === 'string' && title.trim()) {
      lines.push({ content: title, text });
    }
    // Excel has no subtitle, so it is the second line of the title.
    if (subtitle?.trim()) {
      const size = (text.size ?? TitlePt) * SubtitleScale;
      lines.push({ content: subtitle, text: { ...text, size, bold: false } });
    }
    return lines.length > 0 ? titleXml(lines) : '';
  }

  private legend(): string {
    const position =
      this.chart.legendPosition ?? (this.isPie ? 'right' : 'bottom');
    if (!['top', 'bottom', 'left', 'right'].includes(position)) return '';
    return (
      `<c:legend>${v('legendPos', position[0])}${v('overlay', false)}` +
      `${txPr(this.options.legendText)}</c:legend>`
    );
  }

  // ------------------------------------------------------------------- plots

  private plots(): string {
    const { chart, options, series } = this;
    const { stacking, horizontal, donut } = this.variants;
    const grouping =
      stacking === 'stacked'
        ? 'stacked'
        : stacking === 'percent'
          ? 'percentStacked'
          : undefined;
    const ids = (group: Group) =>
      v('axId', AxisIds[group].category) + v('axId', AxisIds[group].value);
    const vary = v('varyColors', this.isPie);

    if (this.isPie) {
      const tag = donut ? 'doughnutChart' : 'pieChart';
      const hole = donut
        ? v('holeSize', Math.round(options.holeSize ?? DonutHole))
        : '';
      return (
        `<c:${tag}>${vary}${series.map((s) => this.pieSeries(s)).join('')}` +
        `${v('firstSliceAng', Math.round(options.firstAngle ?? 0))}${hole}</c:${tag}>`
      );
    }
    if (chart.type === 'scatter') {
      return (
        `<c:scatterChart>${v('scatterStyle', 'lineMarker')}${vary}` +
        `${series.map((s) => this.xySeries(s)).join('')}${ids(0)}</c:scatterChart>`
      );
    }
    if (chart.type === 'area') {
      return (
        `<c:areaChart>${v('grouping', grouping ?? 'standard')}${vary}` +
        `${series.map((s) => this.areaSeries(s)).join('')}${ids(0)}</c:areaChart>`
      );
    }
    const bars = series.filter((s) => s.kind === 'bar');
    let xml = '';
    if (bars.length > 0) {
      xml +=
        `<c:barChart>${v('barDir', horizontal ? 'bar' : 'col')}` +
        `${v('grouping', grouping ?? 'clustered')}${vary}` +
        bars.map((s) => this.barSeries(s)).join('') +
        v('gapWidth', Math.round(options.gapWidth ?? GapWidth)) +
        `${grouping ? v('overlap', 100) : ''}${ids(0)}</c:barChart>`;
    }
    for (const group of [0, 1] as const) {
      const lines = series.filter((s) => s.kind === 'line' && s.group === group);
      if (lines.length === 0) continue;
      xml +=
        `<c:lineChart>${v('grouping', 'standard')}${vary}` +
        lines.map((s) => this.lineSeries(s)).join('') +
        `${v('marker', true)}${ids(group)}</c:lineChart>`;
    }
    return xml;
  }

  private seriesHead(s: Series): string {
    const index = this.series.indexOf(s);
    const name = s.name ? `<c:tx>${cellsRef(s.name)}</c:tx>` : '';
    return `${v('idx', index)}${v('order', index)}${name}`;
  }

  private values(s: Series, tag = 'val'): string {
    const values = this.data.isCached ? s.values : undefined;
    return `<c:${tag}>${valuesRef(s.formula, values, s.code)}</c:${tag}>`;
  }

  private categories(s: Series, tag = 'cat'): string {
    const { categories } = this.data;
    if (!categories) return '';
    // A hidden series has no points, so its categories have none either.
    const own = s.isHidden ? { ...categories, cache: categories.cache && [] } : categories;
    return `<c:${tag}>${cellsRef(own)}</c:${tag}>`;
  }

  private barSeries(s: Series): string {
    const points = s.points
      .map(
        ({ index, color }) =>
          `<c:dPt>${v('idx', index)}${v('invertIfNegative', false)}${v('bubble3D', false)}` +
          `${spPr(color ? solidFill(color) : '')}</c:dPt>`,
      )
      .join('');
    return (
      `<c:ser>${this.seriesHead(s)}${spPr(s.color ? solidFill(s.color) : '')}` +
      `${v('invertIfNegative', false)}${points}${this.labels(s)}` +
      `${this.trendline(s)}${this.errorBars(s)}` +
      `${this.categories(s)}${this.values(s)}</c:ser>`
    );
  }

  private lineSeries(s: Series): string {
    const { lineWidth, dash, marker, smooth } = s.look;
    return (
      `<c:ser>${this.seriesHead(s)}${spPr(line(s.color, lineWidth ?? LinePx, dash))}` +
      // Said for lines without one too: Excel's own default is to draw them.
      this.marker(s, marker === undefined || marker === 'none') +
      `${this.dots(s)}${this.labels(s)}${this.trendline(s)}${this.errorBars(s)}` +
      `${this.categories(s)}${this.values(s)}` +
      // Absent, it would be on.
      `${v('smooth', smooth === true)}</c:ser>`
    );
  }

  private areaSeries(s: Series): string {
    const { lineWidth, dash } = s.look;
    const fill = s.color ? solidFill(s.color, AreaAlpha) : '';
    return (
      `<c:ser>${this.seriesHead(s)}${spPr(fill + line(s.color, lineWidth ?? LinePx, dash))}` +
      `${this.labels(s)}${this.trendline(s)}${this.errorBars(s)}` +
      `${this.categories(s)}${this.values(s)}</c:ser>`
    );
  }

  private xySeries(s: Series): string {
    const { marker, trendline } = s.look;
    // Dots can go only where a trend line stays.
    const isBare = marker === 'none' && trendline !== undefined;
    return (
      `<c:ser>${this.seriesHead(s)}${spPr(NoLine)}` +
      `${this.marker(s, isBare)}${isBare ? '' : this.dots(s)}` +
      `${this.labels(s)}${this.trendline(s)}${this.errorBars(s)}` +
      `${this.categories(s, 'xVal')}${this.values(s, 'yVal')}` +
      `${v('smooth', false)}</c:ser>`
    );
  }

  private pieSeries(s: Series): string {
    const border = line(this.options.background ?? '#ffffff', 1);
    const points = s.points
      .map(
        ({ index, color, explode }) =>
          `<c:dPt>${v('idx', index)}${v('bubble3D', false)}` +
          `${v('explosion', explode === undefined ? undefined : Math.round(explode))}` +
          `${spPr((color ? solidFill(color) : '') + border)}</c:dPt>`,
      )
      .join('');
    return (
      `<c:ser>${this.seriesHead(s)}${spPr(border)}${points}${this.labels(s)}` +
      `${this.categories(s)}${this.values(s)}</c:ser>`
    );
  }

  private marker(s: Series, isNone: boolean, color = s.color): string {
    if (isNone) return `<c:marker>${v('symbol', 'none')}</c:marker>`;
    const { marker, markerSize } = s.look;
    const symbol = marker && marker !== 'none' ? marker : 'circle';
    const paint = !color
      ? ''
      : LineMarkers.has(symbol)
        ? // Excel paints the box behind these, not the lines they are.
          `<a:noFill/>${line(color, ThinPx)}`
        : solidFill(color) + NoLine;
    return (
      `<c:marker>${v('symbol', symbol)}${v('size', Math.round(markerSize ?? DotPt))}` +
      `${spPr(paint)}</c:marker>`
    );
  }

  /** Points of a line or a scatter chart in a color of their own. */
  private dots(s: Series): string {
    const points = new Map(s.points.map((point) => [point.index, point]));
    if (s.kind === 'line' && (s.look.marker ?? 'none') === 'none') {
      for (const index of this.loneValues(s)) {
        if (!points.has(index)) points.set(index, { index, color: s.color });
      }
    }
    return [...points.values()]
      .sort((a, b) => a.index - b.index)
      .map(
        ({ index, color }) =>
          `<c:dPt>${v('idx', index)}${this.marker(s, false, color)}${v('bubble3D', false)}</c:dPt>`,
      )
      .join('');
  }

  /** Values no line leads to, which would not be seen without a dot. */
  private loneValues({ values }: Series): number[] {
    if (!this.data.isCached) return [];
    const { blanks } = this.options;
    const known = values.flatMap((value, i) => (value !== null ? [i] : []));
    if (blanks === 'span') return known.length === 1 ? known : [];
    if (blanks === 'zero') return values.length === 1 ? known : [];
    return known.filter((i) => values[i - 1] == null && values[i + 1] == null);
  }

  private isStacked(s: Series): boolean {
    return this.variants.stacking !== 'none' && s.kind !== 'line';
  }

  private trendline(s: Series): string {
    const {
      trendline,
      trendlineOrder,
      trendlinePeriod,
      trendlineEquation,
      trendlineRSquared,
    } = s.look;
    if (!trendline || this.isStacked(s)) return '';
    return (
      `<c:trendline>${spPr(line(s.color, ThinPx, 'dash'))}${v('trendlineType', trendline)}` +
      (trendline === 'poly' ? v('order', trendlineOrder ?? 2) : '') +
      (trendline === 'movingAvg' ? v('period', trendlinePeriod ?? 2) : '') +
      `${v('dispRSqr', trendlineRSquared === true)}${v('dispEq', trendlineEquation === true)}</c:trendline>`
    );
  }

  private errorBars(s: Series): string {
    const { errorBars, errorValue } = s.look;
    // An amount is no share.
    if (!errorBars || (this.isStacked(s) && this.variants.stacking === 'percent')) {
      return '';
    }
    const amount =
      errorBars === 'stdErr'
        ? undefined
        : (errorValue ?? (errorBars === 'percent' ? 10 : 1));
    return (
      `<c:errBars>${s.kind === 'scatter' ? v('errDir', 'y') : ''}${v('errBarType', 'both')}` +
      `${v('errValType', ErrorTypes[errorBars])}${v('noEndCap', false)}${v('val', amount)}` +
      `${spPr(line(s.kind === 'bar' ? this.text.color : s.color, 1))}</c:errBars>`
    );
  }

  // ------------------------------------------------------------------ labels

  /** Undefined where Excel's automatic place is that of the editor. */
  private labelPosition(s: Series): string | undefined {
    const { position } = this.options.dataLabels ?? {};
    const chosen = position && Positions[position];
    // Excel refuses a file with a place that the kind of chart does not have.
    const pick = (allowed: readonly string[], automatic?: string) =>
      chosen && allowed.includes(chosen) ? chosen : automatic;
    switch (s.kind) {
      case 'bar':
        return pick(
          this.isStacked(s)
            ? ['ctr', 'inEnd', 'inBase']
            : ['ctr', 'inEnd', 'inBase', 'outEnd'],
        );
      case 'line':
      case 'scatter':
        return pick(['ctr', 't', 'b', 'l', 'r'], 't');
      case 'pie':
        if (this.variants.donut) return undefined;
        return chosen === 'inBase' ? 'ctr' : pick(['ctr', 'inEnd'], 'outEnd');
      default:
        return undefined;
    }
  }

  private labels(s: Series): string {
    if (!s.isLabelled) return '';
    const own = this.options.dataLabels ?? {};
    const listed = own.content?.filter((part) => this.isPie || part !== 'percent');
    const content = listed?.length ? listed : [this.isPie ? 'percent' : 'value'];
    const position = this.labelPosition(s);
    const code = this.chosenCode(own, s);
    let format = '';
    if (content.includes('value')) {
      format = code ? numFmt(code) : s.code ? numFmt(s.code, true) : '';
    } else if (this.isPie && own.decimals !== undefined) {
      format = numFmt(shareCode(own.decimals));
    }
    const shows = (part: (typeof content)[number]) => content.includes(part);
    const body = (text: ChartTextOptions | undefined) =>
      `${format}${txPr(text)}${v('dLblPos', position)}${v('showLegendKey', false)}` +
      `${v('showVal', shows('value'))}${v('showCatName', shows('category'))}` +
      `${v('showSerName', shows('series'))}${v('showPercent', shows('percent'))}` +
      `${v('showBubbleSize', false)}` +
      (content.length > 1 ? '<c:separator>, </c:separator>' : '');

    // Labels on a bar or a slice have to be read on its color.
    const isInside =
      s.kind === 'bar'
        ? this.isStacked(s) || (position !== undefined && position !== 'outEnd')
        : this.isPie && position !== 'outEnd';
    const textOn = (color: string | undefined) =>
      isInside && color && !own.text?.color
        ? inheritText(own.text, { color: readableOn(color) })
        : own.text;
    const single = isInside && !own.text?.color
      ? s.points
          .filter(({ color }) => color)
          .map(({ index, color }) => `<c:dLbl>${v('idx', index)}${body(textOn(color))}</c:dLbl>`)
          .join('')
      : '';
    return (
      `<c:dLbls>${single}${body(this.isPie ? own.text : textOn(s.color))}` +
      `${this.isPie ? v('showLeaderLines', true) : ''}</c:dLbls>`
    );
  }

  // -------------------------------------------------------------------- axes

  private axes(): string {
    if (this.isPie) return '';
    const groups: Group[] = this.series.some((s) => s.group === 1) ? [0, 1] : [0];
    return groups
      .map((group) => this.categoryAxis(group) + this.valueAxis(group))
      .join('');
  }

  private gridlines(tag: string, isShown: boolean): string {
    if (!isShown) return '';
    const { background } = this.options;
    const color = background
      ? mixColors(background, readableOn(background), 0.15)
      : GridColor;
    return `<c:${tag}>${spPr(line(color, 1))}</c:${tag}>`;
  }

  private axisTitle(own: ChartAxisOptions, isLying: boolean): string {
    if (!own.title?.trim()) return '';
    const base = { ...this.text, bold: this.text.bold ?? false };
    const text = inheritText(base, own.text);
    return titleXml([{ content: own.title, text }], isLying ? 0 : -90);
  }

  /** Bars that lie down are read from the top. */
  private get isCategoryReversed(): boolean {
    return (
      this.variants.horizontal !== (this.options.categoryAxis?.reversed ?? false)
    );
  }

  private categoryAxis(group: Group): string {
    const { horizontal } = this.variants;
    const isScatter = this.chart.type === 'scatter';
    const isHidden = group === 1;
    const own = this.options.categoryAxis ?? {};
    const value = this.options[isHidden ? 'rightAxis' : 'valueAxis'] ?? {};
    const xs = isScatter
      ? (this.data.categories?.cache ?? []).map((cell) =>
          this.data.categories?.isNumeric && cell ? Number(cell.text) : null,
        )
      : [];
    const scale = isScatter ? numericScale(own, xs) : {};
    const hasGrid =
      !isHidden && (own.gridlines ?? (isScatter && this.showGridlines));
    const chosen = isScatter ? this.chosenCode(own) : undefined;
    const labels = own.hideLabels
      ? 'none'
      : // At the edge of the plot, also where values are negative or run down.
        value.reversed
        ? 'high'
        : 'low';
    const tag = isScatter ? 'valAx' : 'catAx';
    const ids = AxisIds[group];
    return (
      `<c:${tag}>${v('axId', ids.category)}${scaling(scale, this.isCategoryReversed)}` +
      `${v('delete', isHidden)}${v('axPos', horizontal ? 'l' : 'b')}` +
      this.gridlines('majorGridlines', hasGrid) +
      this.gridlines('minorGridlines', !isHidden && own.minorGridlines === true) +
      (isHidden ? '' : this.axisTitle(own, !horizontal)) +
      `${chosen ? numFmt(chosen) : numFmt('General', true)}` +
      `${v('majorTickMark', 'none')}${v('minorTickMark', 'none')}${v('tickLblPos', labels)}` +
      `${spPr(line(GridColor, 1))}${txPr(own.text, horizontal ? undefined : own.labelRotation)}` +
      `${v('crossAx', ids.value)}${v('crosses', 'autoZero')}` +
      (isScatter
        ? `${v('crossBetween', 'midCat')}${v('majorUnit', scale.majorUnit)}`
        : // Else a column of dates would become an axis of time, in its order.
          `${v('auto', false)}${v('lblAlgn', 'ctr')}${v('lblOffset', 100)}${v('noMultiLvlLbl', false)}`) +
      `</c:${tag}>`
    );
  }

  private valueAxis(group: Group): string {
    const { horizontal, stacking } = this.variants;
    const { type } = this.chart;
    const isRight = group === 1;
    const own = this.options[isRight ? 'rightAxis' : 'valueAxis'] ?? {};
    const series = this.series.filter((s) => s.group === group);
    const isShares =
      stacking === 'percent' && series.some((s) => s.kind !== 'line');
    const scale = numericScale(
      own,
      own.log === true && !series.every((s) => s.isPositive()) ? [0] : [],
      // A stack of areas starts at zero, which has no logarithm.
      { isShares, canLog: !(type === 'area' && stacking !== 'none') },
    );
    const chosen = isShares
      ? shareCode(own.decimals)
      : this.chosenCode(own, series[0]);
    const linked = (type !== 'scatter' && series[0]?.code) || 'General';
    const hasGrid = own.gridlines ?? (this.showGridlines && !isRight);
    const ids = AxisIds[group];
    return (
      `<c:valAx>${v('axId', ids.value)}${scaling(scale, own.reversed === true)}` +
      `${v('delete', false)}${v('axPos', horizontal ? 'b' : isRight ? 'r' : 'l')}` +
      this.gridlines('majorGridlines', hasGrid) +
      this.gridlines('minorGridlines', own.minorGridlines === true) +
      this.axisTitle(own, horizontal) +
      (chosen ? numFmt(chosen) : numFmt(linked, true)) +
      `${v('majorTickMark', 'none')}${v('minorTickMark', 'none')}` +
      v('tickLblPos', own.hideLabels ? 'none' : 'nextTo') +
      `${spPr(NoLine)}${txPr(own.text, horizontal ? own.labelRotation : undefined)}` +
      v('crossAx', ids.category) +
      // The far end of the categories: the right edge, unless they run the
      // other way, which must not take the axis along.
      v('crosses', isRight !== this.isCategoryReversed ? 'max' : 'autoZero') +
      v(
        'crossBetween',
        type === 'scatter' || (type === 'area' && !series.some((s) => s.isLabelled))
          ? 'midCat'
          : 'between',
      ) +
      `${v('majorUnit', scale.majorUnit)}</c:valAx>`
    );
  }

  /** The code of a format chosen for a part, whose cells are those of `s`. */
  private chosenCode(
    own: Pick<ChartAxisOptions, 'numberFormat' | 'decimals' | 'currency'>,
    s?: Series,
  ): string | undefined {
    const { numberFormat, decimals, currency } = own;
    if (numberFormat === undefined && decimals === undefined) return undefined;
    const cells: CellStyle = s && this.chart.type !== 'scatter' ? s.style : {};
    if (numberFormat === 'compact') return compactCode(decimals ?? 1);
    if (numberFormat === 'plain') return fixedCode(decimals ?? 0, 'General');
    // Cells of another format, such as a date, are drawn as plain numbers.
    const cellFormat =
      cells.nf === 'currency' || cells.nf === 'percent' ? cells.nf : 'number';
    const style: CellStyle = {
      nf: numberFormat ?? cellFormat,
      cu: currency ?? s?.style.cu,
      dp: decimals,
    };
    return numberFormatCode(style, 'number', this.source.locale);
  }
}

const fixedCode = (decimals: number, none = '0') =>
  decimals > 0 ? `0.${'0'.repeat(decimals)}` : none;
const shareCode = (decimals = 0) => `${fixedCode(decimals)}%`;
/** Excel takes two conditions in a code, so billions are written in millions. */
const compactCode = (decimals: number) => {
  const digits = fixedCode(decimals);
  return `[>=1000000]${digits},,"M";[>=1000]${digits},"K";General`;
};

type Scale = { min?: number; max?: number; majorUnit?: number; isLog?: boolean };

/** Limits and steps of an axis of numbers, without what cannot be drawn. */
function numericScale(
  own: ChartAxisOptions,
  values: readonly (number | null)[],
  { isShares = false, canLog = true } = {},
): Scale {
  // An axis of shares goes from -1 to 1 at most.
  const fits = (n: number | undefined) =>
    n !== undefined && (!isShares || Math.abs(n) <= 1) ? n : undefined;
  let [min, max] = [fits(own.min), fits(own.max)];
  if (min !== undefined && max !== undefined && min >= max) {
    min = max = undefined;
  }
  const isLog =
    own.log === true &&
    canLog &&
    !isShares &&
    (min ?? 1) > 0 &&
    (max ?? 1) > 0 &&
    values.every((n) => n === null || n > 0);
  const unit = fits(own.majorUnit);
  return { min, max, isLog, majorUnit: unit && unit > 0 ? unit : undefined };
}

const scaling = ({ min, max, isLog }: Scale, isReversed: boolean): string =>
  `<c:scaling>${v('logBase', isLog ? 10 : undefined)}` +
  `${v('orientation', isReversed ? 'maxMin' : 'minMax')}${v('max', max)}${v('min', min)}</c:scaling>`;

/**
 * The `xl/charts/chartN.xml` part of a chart, or undefined when it cannot be
 * written: its type is not known, or it plots no cells that Excel has.
 */
export function chartPartXml(
  chart: SheetChart,
  source: XlsxChartSource,
): string | undefined {
  if (!ChartTypes.includes(chart.type)) return undefined;
  const data = readChartData(chart, source);
  return data && new ChartWriter(chart, data, source).xml();
}
