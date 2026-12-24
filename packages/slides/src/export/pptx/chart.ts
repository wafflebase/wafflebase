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
  inheritText,
  plainFormat,
  readChartData,
  readChartFormat,
  type ChartAxis,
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
} from '../../model/chart.js';
import type { ChartElement, ChartSeries } from '../../model/element.js';
import { fillXml, solidFillXml } from './color.js';
import { lineXml } from './shape.js';
import { pxToEmuX, pxToEmuY } from './units.js';
import { attr, escapeXmlText } from './xml.js';

const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** The frame on the slide; `rId` is its chart part. */
export function chartFrameToXml(el: ChartElement, rId: string): string {
  const { frame, data } = el;
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="0"${attr('name', el.id)}${attr('descr', data.alt)}/>` +
    `<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" r:id="${rId}"/></a:graphicData></a:graphic>` +
    `</p:graphicFrame>`
  );
}

type Cell = string | number | null;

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
const words = (s: string): string => escapeXmlText(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''));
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

function spPr({ fill, line }: ChartPaint): string {
  const body =
    (fill === null ? '<a:noFill/>' : fill ? fillXml(fill) : '') +
    (line === null ? '<a:ln><a:noFill/></a:ln>' : lineXml(line));
  return body && `<c:spPr>${body}</c:spPr>`;
}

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
function labelPositions({ type, grouping }: ChartPlot): readonly string[] {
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
class ChartWriter {
  readonly sheet = new Sheet();
  private readonly usedIdx = new Set<number>();
  private order = 0;
  private categories: string | undefined;

  constructor(
    private readonly data: ChartElement['data'],
    private readonly format: ChartFormat,
    private readonly scale: number,
  ) {}

  xml(): string {
    const { data, format } = this;
    const title = data.title
      ? `${this.title(data.title, format.title ?? {}, format.title?.text ?? {})}${v('autoTitleDeleted', false)}`
      : v('autoTitleDeleted', true);
    const side = (['top', 'bottom', 'left', 'right'] as const).find((x) => x === data.legend);
    const legend = side ? this.legend(side) : '';
    const { at, inner, ...plotPaint } = format.plotArea ?? {};
    const axisId = (g: number, value: boolean) => 1000 + 2 * g + Number(value);
    const plots = format.plots.map((p) => this.plot(p, axisId)).join('');
    const axes = format.axes
      .map((g, i) => {
        const own = format.plots.filter((p) => !isRound(p) && (p.axes ?? 0) === i);
        if (own.length === 0) return '';
        const flipped = own.some((p) => p.horizontal);
        return (
          this.axis(g.category, axisId(i, false), axisId(i, true), flipped ? 'l' : 'b', i) +
          this.axis(g.value, axisId(i, true), axisId(i, false), flipped ? 'b' : 'l', i, own)
        );
      })
      .join('');
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
      ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `${v('date1904', false)}${v('roundedCorners', false)}<c:chart>${title}` +
      `<c:plotArea>${layoutXml(at, { inner }) || '<c:layout/>'}${plots}${axes}${spPr(plotPaint)}</c:plotArea>` +
      `${legend}${v('plotVisOnly', true)}${v('dispBlanksAs', format.blanks ?? 'gap')}</c:chart>` +
      `${spPr(format.area ?? {})}${this.txPr(format.text)}<c:externalData r:id="rId1">${v('autoUpdate', false)}</c:externalData></c:chartSpace>`
    );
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

  private txPr(text: ChartText | undefined): string {
    if (!text || Object.keys(text).length === 0) return '';
    return (
      `<c:txPr>${this.bodyPr(text)}<a:lstStyle/><a:p><a:pPr>${this.runProps('defRPr', text)}</a:pPr>` +
      `<a:endParaRPr lang="en-US"/></a:p></c:txPr>`
    );
  }

  private rich(content: string, text: ChartText): string {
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
      `${spPr(title)}</c:title>`
    );
  }

  private legend(side: 'top' | 'bottom' | 'left' | 'right'): string {
    const legend = this.format.legend ?? {};
    const entries = (legend.hidden ?? [])
      .map((i) => `<c:legendEntry>${v('idx', i)}${v('delete', true)}</c:legendEntry>`)
      .join('');
    return (
      `<c:legend>${v('legendPos', legend.corner ? 'tr' : side[0])}${entries}${layoutXml(legend.at)}` +
      `${v('overlay', legend.overlay ?? false)}${spPr(legend)}${this.txPr(legend.text)}</c:legend>`
    );
  }

  // ------------------------------------------------------------------ plots

  private plot(p: ChartPlot, axisId: (g: number, value: boolean) => number): string {
    const group = p.axes ?? 0;
    const ids = v('axId', axisId(group, false)) + v('axId', axisId(group, true));
    const vary = v('varyColors', p.varyColors ?? false);
    const series = p.series.map((s) => this.series(p, s)).join('');
    const labels = this.labels(p, p.labels);
    const grouping = p.grouping === 'clustered' && p.type !== 'bar' ? 'standard' : p.grouping;
    switch (p.type) {
      case 'bar':
        return (
          `<c:barChart>${v('barDir', p.horizontal ? 'bar' : 'col')}` +
          v('grouping', grouping === 'standard' ? 'clustered' : (grouping ?? 'clustered')) +
          `${vary}${series}${labels}${v('gapWidth', whole(p.gapWidth))}${v('overlap', whole(p.overlap))}${ids}</c:barChart>`
        );
      case 'line':
        return `<c:lineChart>${v('grouping', grouping ?? 'standard')}${vary}${series}${labels}${v('marker', p.markers)}${ids}</c:lineChart>`;
      case 'area':
        return `<c:areaChart>${v('grouping', grouping ?? 'standard')}${vary}${series}${labels}${ids}</c:areaChart>`;
      case 'pie':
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
    return (
      `<c:ser>${v('idx', idx)}${v('order', this.order++)}` +
      (stored.name ? `<c:tx>${strRef(y.header, [stored.name])}</c:tx>` : '') +
      spPr(paint) +
      (p.type === 'bar' || p.type === 'bubble' ? v('invertIfNegative', s.invertNegative ?? false) : '') +
      marker +
      (isRound(p) ? v('explosion', whole(s.explosion)) : '') +
      this.pointStyles(p, s) +
      this.labels(p, s.labels, s.points) +
      `${body}${smooth}</c:ser>`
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
      const { cells } = this.sheet.add('', dates ?? labels);
      this.categories = labels.length === 0 ? ''
        : `<c:cat>${dates ? numRef(cells, dates, axis?.numberFormat ?? 'm/d/yyyy') : strRef(cells, labels)}</c:cat>`;
    }
    return this.categories;
  }

  private marker(m: ChartMarker | undefined): string {
    if (!m) return '';
    return `<c:marker>${v('symbol', m.symbol)}${m.symbol === 'none' ? '' : v('size', whole(m.size)) + spPr(m)}</c:marker>`;
  }

  private pointStyles(p: ChartPlot, s: ChartSeriesFormat): string {
    const lined = p.type === 'line' || p.type === 'scatter' || p.type === 'radar';
    return byIndex(s.points)
      .filter((pt) => pt.fill !== undefined || pt.line !== undefined || pt.marker || pt.explosion !== undefined)
      .map(
        (pt) =>
          `<c:dPt>${v('idx', pt.index)}${p.type === 'bar' || p.type === 'bubble' ? v('invertIfNegative', false) : ''}` +
          `${lined ? this.marker(pt.marker) : ''}${lined ? '' : v('bubble3D', false)}` +
          `${isRound(p) ? v('explosion', whole(pt.explosion)) : ''}${spPr(pt)}</c:dPt>`,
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
    return `<c:dLbls>${single}${labels?.hidden ? v('delete', true) : this.labelBody(p, labels ?? {})}</c:dLbls>`;
  }

  private labelBody(p: ChartPlot, l: ChartLabels, custom = false): string {
    const position = labelPositions(p).find((x) => x === l.position);
    return (
      (l.numberFormat ? `<c:numFmt${attr('formatCode', l.numberFormat)} sourceLinked="0"/>` : '') +
      spPr(l) +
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
    const tag = a.type === 'date' && a.dates ? 'dateAx' : a.type === 'value' ? 'valAx' : 'catAx';
    const opposite = { l: 'r', b: 't' }[side]!;
    const title = a.title;
    const crosses = typeof a.crosses === 'number' ? v('crossesAt', a.crosses) : v('crosses', a.crosses ?? 'autoZero');
    const head =
      v('axId', id) +
      `<c:scaling>${v('logBase', a.logBase)}${v('orientation', a.reversed ? 'maxMin' : 'minMax')}${v('max', a.max)}${v('min', a.min)}</c:scaling>` +
      v('delete', a.hidden ?? false) +
      v('axPos', group === 1 && a.type === 'value' ? opposite : side) +
      (a.gridlines ? `<c:majorGridlines>${spPr({ line: a.gridlines })}</c:majorGridlines>` : '') +
      (title ? this.title(title.content, title, { ...title.text, rotation: title.text?.rotation ?? (side === 'l' ? -90 : 0) }) : '') +
      (a.numberFormat ? `<c:numFmt${attr('formatCode', a.numberFormat)} sourceLinked="0"/>` : '') +
      v('majorTickMark', a.tickMarks ?? 'out') +
      v('minorTickMark', 'none') +
      v('tickLblPos', a.tickLabels ?? 'nextTo') +
      spPr({ line: a.line }) +
      this.txPr(a.text) +
      v('crossAx', other) +
      crosses;
    if (tag === 'catAx') {
      return `<c:catAx>${head}${v('auto', true)}${v('lblAlgn', 'ctr')}${v('lblOffset', 100)}${v('tickLblSkip', a.labelInterval)}${v('noMultiLvlLbl', false)}</c:catAx>`;
    }
    if (tag === 'dateAx') {
      return `<c:dateAx>${head}${v('auto', true)}${v('lblOffset', 100)}${v('baseTimeUnit', a.dateUnit)}</c:dateAx>`;
    }
    const between = a.between ?? !plots?.every((p) => p.type === 'area');
    return (
      `<c:valAx>${head}${v('crossBetween', between ? 'between' : 'midCat')}${v('majorUnit', a.majorUnit)}` +
      `${a.displayUnit ? `<c:dispUnits>${v('custUnit', a.displayUnit)}</c:dispUnits>` : ''}</c:valAx>`
    );
  }
}

/** 2.25 pt, what the canvas draws a line series of a plain color with. */
const SERIES_LINE_PX = 4.5;

const whole = (n: number | undefined): number | undefined => (n === undefined ? undefined : Math.round(n));
const isRound = (p: ChartPlot): boolean => p.type === 'pie' || p.type === 'doughnut';

/** One entry per index, in order. */
const byIndex = (own: ChartPoint[] | undefined): ChartPoint[] =>
  [...new Map((own ?? []).map((p) => [p.index, p])).values()].sort((a, b) => a.index - b.index);

export interface ChartPart {
  xml: string;
  /** Builds the workbook its "Edit Data" opens. */
  workbook: () => Promise<Uint8Array>;
}

/** The chart part of `data`, or `null` when there is nothing to chart. */
export function chartToPart(raw: ChartElement['data'], textScale = 1): ChartPart | null {
  const data = readChartData(raw);
  if (data.series.length === 0) return null;
  const writer = new ChartWriter(data, readChartFormat(data.format) ?? plainFormat(data), textScale);
  const xml = writer.xml();
  return { xml, workbook: () => workbookBytes(writer.sheet.columns) };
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
