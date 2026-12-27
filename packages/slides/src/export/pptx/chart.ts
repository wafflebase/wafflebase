/**
 * `ChartElement` → a `<p:graphicFrame>` and its `ppt/charts/chartN.xml` part.
 * Inverse of `src/import/pptx/chart.ts`.
 *
 * The part holds the values as PowerPoint caches them, which is what it draws
 * from, and refers to a small workbook embedded beside it, which is what its
 * "Edit Data" opens. A chart without `data.format` is written with what is
 * known of it (`plainFormat`), so PowerPoint picks its own defaults for the rest.
 *
 * Every element is in schema order: PowerPoint refuses a chart part that is not.
 */
import JSZip from 'jszip';
import {
  displayUnitName,
  EX_PLOT_TYPES,
  hasAxes,
  inheritText,
  isDeep,
  isStacked,
  plainFormat,
  readChartData,
  readChartFormat,
  type ChartAxis,
  type ChartErrorBars,
  type ChartFormat,
  type ChartLabels,
  type ChartMarker,
  type ChartPaint,
  type ChartPlot,
  type ChartPoint,
  type ChartRect,
  type ChartSeriesFormat,
  type ChartText,
  type ChartTitle,
  type ChartTrendline,
} from '../../model/chart.js';
import type { ChartElement, ChartSeries, Stroke } from '../../model/element.js';
import { readPicture } from '../../model/picture.js';
import { chartExFrameToXml, chartExXml } from './chart-ex.js';
import { solidFillXml } from './color.js';
import { areaFillXml, type MediaSize, type PictureResolver } from './picture.js';
import { lineXml } from './shape.js';
import { pxToEmuX, pxToEmuY } from './units.js';
import { attr, escapeXmlText } from './xml.js';

const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** The frame on the slide; `rId` is its chart part. */
export function chartFrameToXml(el: ChartElement, rId: string): string {
  const { frame, data } = el;
  const kind = exKind(readChartFormat(data.format));
  if (kind) return chartExFrameToXml(el, rId, kind);
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="0"${attr('name', el.id)}${attr('descr', data.alt)}/>` +
    `<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" r:id="${rId}"/></a:graphicData></a:graphic>` +
    `</p:graphicFrame>`
  );
}

/** The kind of a 2014 chart, which goes into a part of its own. */
const exKind = (format: ChartFormat | undefined) => EX_PLOT_TYPES.find((t) => t === format?.plots[0]?.type);

export type Cell = string | number | null;

/** The chart's data as the columns of the one sheet it is edited in. */
class Sheet {
  readonly columns: Cell[][] = [];

  /** Add a column and return the reference to it, without its header. */
  add(header: Cell, cells: Cell[]): { header: string; cells: string } {
    const name = columnName(this.columns.push([header, ...cells]) - 1);
    return {
      header: `Sheet1!$${name}$1`,
      cells: `Sheet1!$${name}$2:$${name}$${Math.max(2, cells.length + 1)}`,
    };
  }
}

function columnName(index: number): string {
  let name = '';
  for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) {
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name;
  }
  return name;
}

// XML 1.0 has no way to write these, and one of them would void the part.
// eslint-disable-next-line no-control-regex
export const words = (s: string): string => escapeXmlText(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''));
const v = (tag: string, value: string | number | boolean | undefined): string =>
  value === undefined ? '' : `<c:${tag}${attr('val', typeof value === 'boolean' ? Number(value) : value)}/>`;

const points = (values: readonly Cell[]): string =>
  `<c:ptCount val="${values.length}"/>` +
  values
    .map((x, i) => (x === null || x === '' ? '' : `<c:pt idx="${i}"><c:v>${typeof x === 'number' ? x : words(x)}</c:v></c:pt>`))
    .join('');
const numRef = (ref: string, values: readonly (number | null)[], code = 'General'): string =>
  `<c:numRef><c:f>${ref}</c:f><c:numCache><c:formatCode>${words(code)}</c:formatCode>${points(values)}</c:numCache></c:numRef>`;
const strRef = (ref: string, values: readonly string[]): string =>
  `<c:strRef><c:f>${ref}</c:f><c:strCache>${points(values)}</c:strCache></c:strRef>`;

function layoutXml(rect: ChartRect | undefined, opts: { inner?: boolean; offset?: boolean } = {}): string {
  if (!rect) return '';
  const { x, y, w, h } = rect;
  const mode = (name: string, value: number | undefined) => (value === undefined || opts.offset ? '' : v(name, 'edge'));
  return (
    `<c:layout><c:manualLayout>${opts.inner ? v('layoutTarget', 'inner') : ''}` +
    mode('xMode', x) + mode('yMode', y) + v('x', x) + v('y', y) + v('w', w) + v('h', h) +
    `</c:manualLayout></c:layout>`
  );
}

/** Positions PowerPoint accepts: one it does not know there voids the file. */
function labelPositions({ type, grouping, solid }: ChartPlot): readonly string[] {
  if (solid && type !== 'pie') return [];
  switch (type) {
    case 'bar':
      return grouping === 'stacked' || grouping === 'percentStacked'
        ? ['ctr', 'inEnd', 'inBase']
        : ['ctr', 'inEnd', 'inBase', 'outEnd'];
    case 'pie':
      return ['bestFit', 'ctr', 'inEnd', 'outEnd'];
    case 'line':
    case 'scatter':
    case 'bubble':
      return ['b', 'ctr', 'l', 'r', 't'];
    default:
      return [];
  }
}

/** One chart part being written. `scale` turns the deck's points into the page's. */
export class ChartWriter {
  readonly sheet = new Sheet();
  private readonly usedIdx = new Set<number>();
  private order = 0;
  private categories: string | undefined;
  private readonly deep: boolean;
  /** The pictures it refers to, as `rId2` and on: `rId1` is the workbook. */
  readonly pictures: string[] = [];

  constructor(
    private readonly data: ChartElement['data'],
    private readonly format: ChartFormat,
    private readonly scale: number,
    private readonly sizeOf: PictureSizes,
  ) {
    this.deep = format.plots.some((p) => p.solid || p.type === 'surface');
  }

  xml(): string {
    const { data, format } = this;
    const title = data.title
      ? `${this.title(data.title, format.title ?? {}, format.title?.text ?? {})}${v('autoTitleDeleted', false)}`
      : v('autoTitleDeleted', true);
    const side = (['top', 'bottom', 'left', 'right'] as const).find((x) => x === data.legend);
    const legend = side ? this.legend(side) : '';
    const { at, inner, ...plotPaint } = format.plotArea ?? {};
    const axisId = (g: number, value: boolean) => 1000 + 2 * g + Number(value);
    const { view3d: view, table } = format;
    const wall = (tag: string, paint: ChartPaint | undefined) =>
      paint && this.deep ? `<c:${tag}>${v('thickness', 0)}${this.spPr(paint)}${this.pictureOptions(paint)}</c:${tag}>` : '';
    const view3d = view && this.deep
      ? `<c:view3D>${v('rotX', whole(view.rotX))}${v('hPercent', whole(view.height))}${v('rotY', whole(view.rotY))}` +
        `${v('depthPercent', whole(view.depth))}${v('rAngAx', view.rightAngles ?? false)}${v('perspective', whole(view.perspective))}</c:view3D>`
      : '';
    const walls = wall('floor', format.floor) + wall('sideWall', format.sideWall) + wall('backWall', format.backWall);
    const dTable = table
      ? `<c:dTable>${v('showHorzBorder', table.horizontal ?? false)}${v('showVertBorder', table.vertical ?? false)}` +
        `${v('showOutline', table.outline ?? false)}${v('showKeys', table.keys ?? false)}${this.spPr(table)}${this.txPr(table.text)}</c:dTable>`
      : '';
    const plots = format.plots.map((p) => this.plot(p, axisId)).join('');
    const axes = format.axes
      .map((g, i) => {
        const own = format.plots.filter((p) => hasAxes(p.type) && (p.axes ?? 0) === i);
        if (own.length === 0) return '';
        const flipped = own.some((p) => p.horizontal);
        return (
          this.axis(g.category, axisId(i, false), axisId(i, true), flipped ? 'l' : 'b', i) +
          this.axis(g.value, axisId(i, true), axisId(i, false), flipped ? 'b' : 'l', i, own) +
          (own.some(isDeep) ? this.axis(g.depth ?? { type: 'series', hidden: true }, DEPTH_AXIS, axisId(i, false), 'b', i) : '')
        );
      })
      .join('');
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
      ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `${v('date1904', false)}${v('roundedCorners', false)}<c:chart>${title}${view3d}${walls}` +
      `<c:plotArea>${layoutXml(at, { inner }) || '<c:layout/>'}${plots}${axes}${dTable}${this.spPr(plotPaint)}</c:plotArea>` +
      `${legend}${v('plotVisOnly', true)}${v('dispBlanksAs', format.blanks ?? 'gap')}</c:chart>` +
      `${this.spPr(format.area ?? {})}${this.txPr(format.text)}<c:externalData r:id="rId1">${v('autoUpdate', false)}</c:externalData></c:chartSpace>`
    );
  }

  spPr(paint: ChartPaint): string {
    const { fill, line } = paint;
    const body =
      (fill === null ? '<a:noFill/>' : fill ? areaFillXml(fill, this.media) : '') +
      (line === null ? '<a:ln><a:noFill/></a:ln>' : lineXml(line));
    return body && `<c:spPr>${body}</c:spPr>`;
  }

  private readonly media: PictureResolver = (src) => {
    const size = this.sizeOf(src);
    if (size === undefined) return null;
    if (!this.pictures.includes(src)) this.pictures.push(src);
    return { rId: `rId${this.pictures.indexOf(src) + 2}`, size };
  };

  private pictureOptions({ fill, picture }: ChartPaint): string {
    if (!picture || !readPicture(fill)) return '';
    const { stack, unit, front, sides, end } = picture;
    const body =
      v('applyToFront', front) + v('applyToSides', sides) + v('applyToEnd', end) +
      // Office refuses a unit without this format ([MS-OI29500] 21.2.2.138).
      (stack ? v('pictureFormat', stack === 'scale' ? 'stackScale' : 'stack') + (stack === 'scale' ? v('pictureStackUnit', unit) : '') : '');
    return body && `<c:pictureOptions>${body}</c:pictureOptions>`;
  }

  private lines(tag: string, line: Stroke | undefined): string {
    return line ? `<c:${tag}>${this.spPr({ line })}</c:${tag}>` : '';
  }

  // ------------------------------------------------------------------- text

  private runProps(tag: string, text: ChartText): string {
    const size = text.size && Math.round(Math.max(100, Math.min(400_000, text.size * this.scale * 100)));
    const flag = (b: boolean | undefined) => (b === undefined ? undefined : Number(b));
    const face =
      text.font && (text.font.kind === 'family' ? text.font.family : text.font.role === 'heading' ? '+mj-lt' : '+mn-lt');
    return (
      `<a:${tag}${tag === 'rPr' ? ' lang="en-US"' : ''}${attr('sz', size)}${attr('b', flag(text.bold))}${attr('i', flag(text.italic))}>` +
      `${text.color ? solidFillXml(text.color) : ''}${face ? `<a:latin${attr('typeface', face)}/>` : ''}</a:${tag}>`
    );
  }

  private bodyPr({ rotation }: ChartText): string {
    return rotation === undefined ? '<a:bodyPr/>' : `<a:bodyPr rot="${Math.round(rotation * 60_000)}" vert="horz"/>`;
  }

  txPr(text: ChartText | undefined): string {
    if (!text || Object.keys(text).length === 0) return '';
    return (
      `<c:txPr>${this.bodyPr(text)}<a:lstStyle/><a:p><a:pPr>${this.runProps('defRPr', text)}</a:pPr>` +
      `<a:endParaRPr lang="en-US"/></a:p></c:txPr>`
    );
  }

  rich(content: string, text: ChartText): string {
    const lines = content.split('\n').map(
      (line) =>
        `<a:p><a:pPr>${this.runProps('defRPr', text)}</a:pPr>` +
        (line ? `<a:r>${this.runProps('rPr', text)}<a:t>${words(line)}</a:t></a:r>` : '') +
        `</a:p>`,
    );
    return `<c:tx><c:rich>${this.bodyPr(text)}<a:lstStyle/>${lines.join('')}</c:rich></c:tx>`;
  }

  private title(content: string, title: ChartTitle, text: ChartText): string {
    return (
      `<c:title>${this.rich(content, text)}${layoutXml(title.at)}${v('overlay', title.overlay ?? false)}` +
      `${this.spPr(title)}</c:title>`
    );
  }

  private legend(side: 'top' | 'bottom' | 'left' | 'right'): string {
    const legend = this.format.legend ?? {};
    const entries = (legend.hidden ?? [])
      .map((i) => `<c:legendEntry>${v('idx', i)}${v('delete', true)}</c:legendEntry>`)
      .join('');
    return (
      `<c:legend>${v('legendPos', legend.corner ? 'tr' : side[0])}${entries}${layoutXml(legend.at)}` +
      `${v('overlay', legend.overlay ?? false)}${this.spPr(legend)}${this.txPr(legend.text)}</c:legend>`
    );
  }

  // ------------------------------------------------------------------ plots

  private plot(p: ChartPlot, axisId: (g: number, value: boolean) => number): string {
    const group = p.axes ?? 0;
    const ids =
      v('axId', axisId(group, false)) + v('axId', axisId(group, true)) + (isDeep(p) ? v('axId', DEPTH_AXIS) : '');
    const vary = v('varyColors', p.varyColors ?? false);
    const series = p.series.map((s) => this.series(p, s)).join('');
    const labels = this.labels(p, p.labels);
    const grouping = p.grouping === 'clustered' && p.type !== 'bar' ? 'standard' : p.grouping;
    const upDown = p.upDownBars;
    const ranges = this.lines('hiLowLines', p.highLowLines) + (upDown
      ? `<c:upDownBars>${v('gapWidth', whole(upDown.gapWidth))}${upDown.up ? `<c:upBars>${this.spPr(upDown.up)}</c:upBars>` : ''}` +
        `${upDown.down ? `<c:downBars>${this.spPr(upDown.down)}</c:downBars>` : ''}</c:upDownBars>`
      : '');
    const drops = this.lines('dropLines', p.dropLines);
    const gapDepth = v('gapDepth', whole(p.gapDepth));
    switch (p.type) {
      case 'bar':
        if (p.solid) {
          return (
            `<c:bar3DChart>${v('barDir', p.horizontal ? 'bar' : 'col')}${v('grouping', grouping ?? 'clustered')}` +
            `${vary}${series}${labels}${v('gapWidth', whole(p.gapWidth))}${gapDepth}${v('shape', p.shape)}${ids}</c:bar3DChart>`
          );
        }
        return (
          `<c:barChart>${v('barDir', p.horizontal ? 'bar' : 'col')}` +
          v('grouping', grouping === 'standard' ? 'clustered' : (grouping ?? 'clustered')) +
          `${vary}${series}${labels}${v('gapWidth', whole(p.gapWidth))}${v('overlap', whole(p.overlap))}${this.lines('serLines', p.seriesLines)}${ids}</c:barChart>`
        );
      case 'line':
        // The schema wants three or four series in a stock chart.
        if (p.stock && (p.series.length === 3 || p.series.length === 4)) {
          return `<c:stockChart>${series}${labels}${drops}${ranges}${ids}</c:stockChart>`;
        }
        if (p.solid) {
          return `<c:line3DChart>${v('grouping', grouping ?? 'standard')}${vary}${series}${labels}${drops}${gapDepth}${ids}</c:line3DChart>`;
        }
        return `<c:lineChart>${v('grouping', grouping ?? 'standard')}${vary}${series}${labels}${drops}${ranges}${v('marker', p.markers)}${ids}</c:lineChart>`;
      case 'area':
        if (p.solid) {
          return `<c:area3DChart>${v('grouping', grouping ?? 'standard')}${vary}${series}${labels}${drops}${gapDepth}${ids}</c:area3DChart>`;
        }
        return `<c:areaChart>${v('grouping', grouping ?? 'standard')}${vary}${series}${labels}${drops}${ids}</c:areaChart>`;
      case 'pie':
        if (p.second) {
          const { kind, split, at, points: own = [], size } = p.second;
          return (
            `<c:ofPieChart>${v('ofPieType', kind)}${vary}${series}${labels}${v('gapWidth', whole(p.gapWidth))}${v('splitType', split)}` +
            // Of the three types that have one, each has its own range ([MS-OI29500] 21.2.2.195).
            (split === 'pos' ? v('splitPos', Math.max(0, Math.min(32_000, Math.round(at ?? 0)))) : '') +
            (split === 'percent' ? v('splitPos', Math.max(0, Math.min(100, at ?? 0))) : '') + (split === 'val' ? v('splitPos', at ?? 0) : '') +
            (split === 'cust' ? `<c:custSplit>${own.map((i) => v('secondPiePt', i)).join('')}</c:custSplit>` : '') +
            `${v('secondPieSize', whole(size))}${this.lines('serLines', p.seriesLines)}</c:ofPieChart>`
          );
        }
        if (p.solid) return `<c:pie3DChart>${vary}${series}${labels}</c:pie3DChart>`;
        return `<c:pieChart>${vary}${series}${labels}${v('firstSliceAng', whole(p.firstAngle ?? 0))}</c:pieChart>`;
      case 'doughnut':
        return (
          `<c:doughnutChart>${vary}${series}${labels}${v('firstSliceAng', whole(p.firstAngle ?? 0))}` +
          `${v('holeSize', whole(p.holeSize ?? 10))}</c:doughnutChart>`
        );
      case 'scatter':
        return `<c:scatterChart>${v('scatterStyle', p.markers ? 'lineMarker' : 'line')}${vary}${series}${labels}${ids}</c:scatterChart>`;
      case 'bubble':
        return (
          `<c:bubbleChart>${vary}${series}${labels}${v('bubbleScale', whole(p.bubbleScale))}` +
          `${v('showNegBubbles', p.showNegativeBubbles)}${v('sizeRepresents', p.sizeIsWidth ? 'w' : undefined)}${ids}</c:bubbleChart>`
        );
      case 'radar':
        return (
          `<c:radarChart>${v('radarStyle', p.filled ? 'filled' : p.markers ? 'marker' : 'standard')}` +
          `${vary}${series}${labels}${ids}</c:radarChart>`
        );
      case 'surface': {
        const tag = p.solid ? 'surface3DChart' : 'surfaceChart';
        const bands = (p.bands ?? []).map((b) => `<c:bandFmt>${v('idx', b.index)}${this.spPr(b)}</c:bandFmt>`).join('');
        return `<c:${tag}>${v('wireframe', p.wireframe ?? false)}${series}${bands && `<c:bandFmts>${bands}</c:bandFmts>`}${ids}</c:${tag}>`;
      }
      // The kinds of the other chart part, which `chart-ex.ts` writes.
      default:
        return '';
    }
  }

  private series(p: ChartPlot, s: ChartSeriesFormat): string {
    const stored: ChartSeries = this.data.series[s.index] ?? { values: [] };
    let idx = s.autoColor ?? s.index;
    // Two series with one `idx` void the part.
    while (this.usedIdx.has(idx)) idx++;
    this.usedIdx.add(idx);
    const xy = p.type === 'scatter' || p.type === 'bubble';
    const lined = p.type === 'line' || p.type === 'scatter' || p.type === 'radar';
    // The sheet's first column is the categories, whoever asks for them.
    const cat = xy ? '' : this.category();
    const x = xy ? this.sheet.add('X', this.xOf(s, stored)) : undefined;
    const y = this.sheet.add(stored.name ?? '', stored.values);
    const paint: ChartPaint = {
      fill: s.fill !== undefined || lined ? s.fill : stored.color,
      line: s.line === undefined && lined && stored.color ? { color: stored.color, width: SERIES_LINE_PX } : s.line,
    };
    const marker = lined ? this.marker(s.marker) : '';
    const smooth = p.type === 'line' || p.type === 'scatter' ? v('smooth', s.smooth ?? false) : '';
    const values = numRef(y.cells, stored.values, s.numberFormat);
    let body: string;
    if (xy) {
      body = `<c:xVal>${numRef(x!.cells, this.xOf(s, stored))}</c:xVal><c:yVal>${values}</c:yVal>`;
      if (p.type === 'bubble') {
        const sizes = s.sizes ?? stored.values.map(() => 1);
        body += `<c:bubbleSize>${numRef(this.sheet.add('Size', sizes).cells, sizes)}</c:bubbleSize>${v('bubble3D', false)}`;
      }
    } else body = `${cat}<c:val>${values}</c:val>`;
    if (p.type === 'surface') {
      return (
        `<c:ser>${v('idx', idx)}${v('order', this.order++)}` +
        `${stored.name ? `<c:tx>${strRef(y.header, [stored.name])}</c:tx>` : ''}${this.spPr(paint)}${body}</c:ser>`
      );
    }
    // No plot with depth has either; and a stacked one has no trend.
    const trends = p.solid || isRound(p) || p.type === 'radar' || isStacked(p) ? '' : (s.trendlines ?? []).map((t) => this.trendline(t)).join('');
    const both = p.type === 'area' || p.type === 'scatter' || p.type === 'bubble';
    const errors = p.solid || isRound(p) || p.type === 'radar' ? ''
      : (s.errorBars ?? []).slice(0, both ? 2 : 1).map((e) => this.errorBars(e, xy)).join('');
    return (
      `<c:ser>${v('idx', idx)}${v('order', this.order++)}` +
      (stored.name ? `<c:tx>${strRef(y.header, [stored.name])}</c:tx>` : '') +
      this.spPr(paint) +
      (p.type === 'bar' || p.type === 'bubble' ? v('invertIfNegative', s.invertNegative ?? false) : '') +
      (p.type === 'bar' || p.type === 'area' ? this.pictureOptions(s) : '') +
      marker +
      (isRound(p) ? v('explosion', whole(s.explosion)) : '') +
      this.pointStyles(p, s) +
      this.labels(p, s.labels, s.points) +
      `${trends}${errors}${body}${smooth}${p.type === 'bar' ? v('shape', s.shape) : ''}</c:ser>`
    );
  }

  private trendline(t: ChartTrendline): string {
    const { label: l } = t;
    const label = l
      ? `<c:trendlineLbl>${layoutXml(l.offset, { offset: true })}${l.custom === undefined ? '' : this.rich(l.custom, l.text ?? {})}` +
        `${l.numberFormat ? `<c:numFmt${attr('formatCode', l.numberFormat)} sourceLinked="0"/>` : ''}${this.spPr(l)}${l.custom === undefined ? this.txPr(l.text) : ''}</c:trendlineLbl>`
      : '';
    return (
      `<c:trendline>${t.name ? `<c:name>${words(t.name)}</c:name>` : ''}${this.spPr({ line: t.line })}${v('trendlineType', t.type)}` +
      `${t.type === 'poly' ? v('order', t.order ?? 2) : ''}${t.type === 'movingAvg' ? v('period', t.period ?? 2) : ''}` +
      `${v('forward', t.forward)}${v('backward', t.backward)}${v('intercept', t.intercept)}` +
      `${v('dispRSqr', t.rSquared ?? false)}${v('dispEq', t.equation ?? false)}${label}</c:trendline>`
    );
  }

  private errorBars(e: ChartErrorBars, xy: boolean): string {
    const lengths = (tag: string, values: (number | null)[] | undefined) =>
      values && e.amount === 'cust'
        ? `<c:${tag}>${numRef(this.sheet.add(tag === 'plus' ? '+' : '-', values).cells, values)}</c:${tag}>`
        : '';
    return (
      `<c:errBars>${v('errDir', xy ? (e.direction ?? 'y') : e.direction)}${v('errBarType', e.sides ?? 'both')}${v('errValType', e.amount)}` +
      `${v('noEndCap', e.noEndCap ?? false)}${lengths('plus', e.plus)}${lengths('minus', e.minus)}` +
      `${e.amount === 'cust' ? '' : v('val', e.value)}${this.spPr({ line: e.line })}</c:errBars>`
    );
  }

  private xOf(s: ChartSeriesFormat, stored: ChartSeries): (number | null)[] {
    return s.x ?? stored.values.map((_, i) => i + 1);
  }

  private category(): string {
    if (this.categories === undefined) {
      const labels = this.data.categories;
      const axis = this.format.axes[0]?.category;
      const dates = axis?.type === 'date' && axis.dates?.length === labels.length ? axis.dates : undefined;
      const levels = axis?.type === 'category' ? (axis.levels ?? []) : [];
      if (levels.length > 0 && labels.length > 0) {
        const own = levels.map((level) => {
          const at = new Map(level.map((g) => [g.index, g.label]));
          return labels.map((_, i) => at.get(i) ?? null);
        });
        // The sheet has the outermost level first, the cache the innermost.
        const columns = [...[...own].reverse(), labels].map((cells) => this.sheet.add('', cells).cells);
        const ref = `${columns[0].split(':')[0]}:${columns[columns.length - 1].split(':')[1].replace('Sheet1!', '')}`;
        const level = (cells: readonly Cell[]) => `<c:lvl>${points(cells).replace(/^<c:ptCount[^>]*>/, '')}</c:lvl>`;
        this.categories =
          `<c:cat><c:multiLvlStrRef><c:f>${ref}</c:f><c:multiLvlStrCache>${v('ptCount', labels.length)}` +
          `${[labels, ...own].map(level).join('')}</c:multiLvlStrCache></c:multiLvlStrRef></c:cat>`;
        return this.categories;
      }
      const { cells } = this.sheet.add('', dates ?? labels);
      this.categories = labels.length === 0 ? ''
        : `<c:cat>${dates ? numRef(cells, dates, axis?.numberFormat ?? 'm/d/yyyy') : strRef(cells, labels)}</c:cat>`;
    }
    return this.categories;
  }

  private marker(m: ChartMarker | undefined): string {
    if (!m) return '';
    return `<c:marker>${v('symbol', m.symbol)}${m.symbol === 'none' ? '' : v('size', whole(m.size)) + this.spPr(m)}</c:marker>`;
  }

  private pointStyles(p: ChartPlot, s: ChartSeriesFormat): string {
    const lined = p.type === 'line' || p.type === 'scatter' || p.type === 'radar';
    return byIndex(s.points)
      .filter((pt) => pt.fill !== undefined || pt.line !== undefined || pt.marker || pt.explosion !== undefined)
      .map(
        (pt) =>
          `<c:dPt>${v('idx', pt.index)}${p.type === 'bar' || p.type === 'bubble' ? v('invertIfNegative', false) : ''}` +
          `${lined ? this.marker(pt.marker) : ''}${lined ? '' : v('bubble3D', false)}` +
          `${isRound(p) ? v('explosion', whole(pt.explosion)) : ''}${this.spPr(pt)}${this.pictureOptions(pt)}</c:dPt>`,
      )
      .join('');
  }

  private labels(p: ChartPlot, labels: ChartLabels | undefined, own?: ChartPoint[]): string {
    const each = byIndex(own).filter((pt) => pt.labels);
    if (!labels && each.length === 0) return '';
    const single = each
      .map(({ index, labels: l }) =>
        l!.hidden
          ? `<c:dLbl>${v('idx', index)}${v('delete', true)}</c:dLbl>`
          : `<c:dLbl>${v('idx', index)}${layoutXml(l!.offset, { offset: true })}` +
            (l!.custom !== undefined ? this.rich(l!.custom, inheritText(labels?.text, l!.text)) : '') +
            `${this.labelBody(p, l!, l!.custom !== undefined)}</c:dLbl>`,
      )
      .join('');
    return `<c:dLbls>${single}${labels?.hidden ? v('delete', true) : this.labelBody(p, labels ?? {}) + this.leaderLines(p, labels)}</c:dLbls>`;
  }

  private leaderLines(p: ChartPlot, labels: ChartLabels | undefined): string {
    if (!isRound(p) || !labels?.leaderLines) return '';
    return v('showLeaderLines', true) + this.lines('leaderLines', labels.leaderLines);
  }

  private labelBody(p: ChartPlot, l: ChartLabels, custom = false): string {
    const position = labelPositions(p).find((x) => x === l.position);
    return (
      (l.numberFormat ? `<c:numFmt${attr('formatCode', l.numberFormat)} sourceLinked="0"/>` : '') +
      this.spPr(l) +
      (custom ? '' : this.txPr(l.text)) +
      v('dLblPos', position) +
      v('showLegendKey', false) +
      v('showVal', l.value ?? false) +
      v('showCatName', l.category ?? false) +
      v('showSerName', l.series ?? false) +
      v('showPercent', l.percent ?? false) +
      v('showBubbleSize', l.size ?? false) +
      (l.separator === undefined ? '' : `<c:separator>${words(l.separator)}</c:separator>`)
    );
  }

  // ------------------------------------------------------------------- axes

  private axis(a: ChartAxis, id: number, other: number, side: string, group: number, plots?: ChartPlot[]): string {
    const tag = a.type === 'date' && a.dates ? 'dateAx' : a.type === 'value' ? 'valAx' : a.type === 'series' ? 'serAx' : 'catAx';
    const opposite = { l: 'r', b: 't' }[side]!;
    const title = a.title;
    const crosses = typeof a.crosses === 'number' ? v('crossesAt', a.crosses) : v('crosses', a.crosses ?? 'autoZero');
    const head =
      v('axId', id) +
      `<c:scaling>${v('logBase', a.logBase)}${v('orientation', a.reversed ? 'maxMin' : 'minMax')}${v('max', a.max)}${v('min', a.min)}</c:scaling>` +
      v('delete', a.hidden ?? false) +
      v('axPos', group === 1 && a.type === 'value' ? opposite : side) +
      this.lines('majorGridlines', a.gridlines) +
      this.lines('minorGridlines', a.minorGridlines) +
      (title ? this.title(title.content, title, { ...title.text, rotation: title.text?.rotation ?? (side === 'l' ? -90 : 0) }) : '') +
      (a.numberFormat ? `<c:numFmt${attr('formatCode', a.numberFormat)} sourceLinked="0"/>` : '') +
      v('majorTickMark', a.tickMarks ?? 'out') +
      v('minorTickMark', a.minorTickMarks ?? 'none') +
      v('tickLblPos', a.tickLabels ?? 'nextTo') +
      this.spPr({ line: a.line }) +
      this.txPr(a.text) +
      v('crossAx', other) +
      crosses;
    if (tag === 'catAx') {
      return `<c:catAx>${head}${v('auto', true)}${v('lblAlgn', 'ctr')}${v('lblOffset', 100)}${v('tickLblSkip', a.labelInterval)}${v('noMultiLvlLbl', a.flatLevels ?? false)}</c:catAx>`;
    }
    if (tag === 'serAx') return `<c:serAx>${head}${v('tickLblSkip', a.labelInterval)}</c:serAx>`;
    if (tag === 'dateAx') {
      return `<c:dateAx>${head}${v('auto', true)}${v('lblOffset', 100)}${v('baseTimeUnit', a.dateUnit)}</c:dateAx>`;
    }
    const between = a.between ?? !plots?.every((p) => p.type === 'area');
    return (
      `<c:valAx>${head}${v('crossBetween', between ? 'between' : 'midCat')}${v('majorUnit', a.majorUnit)}${v('minorUnit', a.minorUnit)}` +
      `${this.units(a)}</c:valAx>`
    );
  }

  private units({ displayUnit, unitLabel }: ChartAxis): string {
    if (!displayUnit) return '';
    const name = displayUnitName(displayUnit);
    const { content, text = {}, at } = unitLabel ?? {};
    const label = unitLabel
      ? `<c:dispUnitsLbl>${layoutXml(at)}${content ? this.rich(content, text) : ''}${this.spPr(unitLabel)}${content ? '' : this.txPr(unitLabel.text)}</c:dispUnitsLbl>`
      : '';
    return `<c:dispUnits>${name ? v('builtInUnit', name) : v('custUnit', displayUnit)}${label}</c:dispUnits>`;
  }
}

/** 2.25 pt, what the canvas draws a line series of a plain color with. */
const SERIES_LINE_PX = 4.5;

const whole = (n: number | undefined): number | undefined => (n === undefined ? undefined : Math.round(n));
const DEPTH_AXIS = 1999;
const isRound = (p: ChartPlot): boolean => p.type === 'pie' || p.type === 'doughnut';

/** One entry per index, in order. */
export const byIndex = (own: ChartPoint[] | undefined): ChartPoint[] =>
  [...new Map((own ?? []).map((p) => [p.index, p])).values()].sort((a, b) => a.index - b.index);

export interface ChartPart {
  xml: string;
  /** Of a 2014 chart. */
  ex?: boolean;
  /** `src` of what the part names `rId2`, `rId3`, … */
  pictures: string[];
  /** Builds the workbook its "Edit Data" opens. */
  workbook: () => Promise<Uint8Array>;
}

/** Size of the picture at `src`: `null` when unreadable, `undefined` when it is not in the file. */
export type PictureSizes = (src: string) => MediaSize | null | undefined;

/** The chart part of `data`, or `null` when there is nothing to chart. */
export function chartToPart(raw: ChartElement['data'], textScale = 1, sizeOf: PictureSizes = () => undefined): ChartPart | null {
  const data = readChartData(raw);
  if (data.series.length === 0) return null;
  const format = readChartFormat(data.format, data.pictures) ?? plainFormat(data);
  const writer = new ChartWriter(data, format, textScale, sizeOf);
  const ex = !!exKind(format);
  const xml = ex ? chartExXml(writer, data, format) : writer.xml();
  return { xml, ex, pictures: writer.pictures, workbook: () => workbookBytes(writer.sheet.columns) };
}

const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** The smallest workbook Excel opens: one sheet of plain cells. */
async function workbookBytes(columns: readonly Cell[][]): Promise<Uint8Array> {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rows: string[] = [];
  const count = columns.reduce((n, c) => Math.max(n, c.length), 0);
  for (let r = 0; r < count; r++) {
    const cells = columns.map((column, c) => {
      const x = column[r];
      if (x === undefined || x === null || x === '') return '';
      const ref = `${columnName(c)}${r + 1}`;
      return typeof x === 'number'
        ? `<c r="${ref}"><v>${x}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t${x.trim() === x ? '' : ' xml:space="preserve"'}>${words(x)}</t></is></c>`;
    });
    rows.push(`<row r="${r + 1}">${cells.join('')}</row>`);
  }
  const rel = (type: string, target: string) =>
    `${head}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${DOC_RELS}/${type}" Target="${target}"/></Relationships>`;
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `${head}<Types xmlns="${PACKAGE}/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/></Types>`,
  );
  zip.file('_rels/.rels', rel('officeDocument', 'xl/workbook.xml'));
  zip.file(
    'xl/workbook.xml',
    `${head}<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${DOC_RELS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file('xl/_rels/workbook.xml.rels', rel('worksheet', 'worksheets/sheet1.xml'));
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${head}<worksheet xmlns="${SPREADSHEET_NS}"><sheetData>${rows.join('')}</sheetData></worksheet>`,
  );
  return new Uint8Array(await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }));
}
