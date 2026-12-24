/**
 * The 2014 kinds of chart → `ppt/charts/chartExN.xml` ([MS-ODRAWXML] 5.22) and
 * its frame. Inverse of `src/import/pptx/chart-ex.ts`.
 *
 * Applications that do not know the part draw the `mc:Fallback` beside it.
 */
import {
  axisTitleText,
  displayUnitName,
  titleText,
  type ChartAxis,
  type ChartFormat,
  type ChartLabels,
  type ChartPaint,
  type ChartPlot,
  type ChartPoint,
} from '../../model/chart.js';
import type { ChartElement, Stroke } from '../../model/element.js';
import { byIndex, words, type Cell, type ChartWriter } from './chart.js';
import { pxToEmuX, pxToEmuY } from './units.js';
import { attr } from './xml.js';
import { FALLBACK_NAME } from './slide.js';

const CX_NS = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
/** The version of the format each kind came with, which `Requires` names. */
const CX1 = ['cx1', 'http://schemas.microsoft.com/office/drawing/2015/9/8/chartex'];
const CX2 = ['cx2', 'http://schemas.microsoft.com/office/drawing/2015/10/21/chartex'];

/** Text bodies and paints are the same in both chart parts, but for the prefix. */
const ex = (xml: string): string => xml.replace(/(<\/?)c:/g, '$1cx:');
const paint = (w: ChartWriter, p: ChartPaint): string => ex(w.spPr(p));

export function chartExFrameToXml(el: ChartElement, rId: string, type: ChartPlot['type']): string {
  const { frame, data } = el;
  const [prefix, ns] = type === 'funnel' ? CX2 : CX1;
  const box = `<a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/><a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/>`;
  return (
    `<mc:AlternateContent xmlns:mc="${MC_NS}"><mc:Choice xmlns:${prefix}="${ns}" Requires="${prefix}">` +
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="0"${attr('name', el.id)}${attr('descr', data.alt)}/>` +
    `<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${box}</p:xfrm>` +
    `<a:graphic><a:graphicData uri="${CX_NS}"><cx:chart xmlns:cx="${CX_NS}" r:id="${rId}"/></a:graphicData></a:graphic>` +
    `</p:graphicFrame></mc:Choice><mc:Fallback>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="0"${attr('name', el.id + FALLBACK_NAME)}${attr('descr', data.alt)}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm>${box}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="E6E6E6"/></a:solidFill></p:spPr>` +
    `<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1200"><a:solidFill><a:srgbClr val="404040"/></a:solidFill></a:rPr>` +
    `<a:t>${words(data.title || 'Chart')}: this kind of chart needs a newer application.</a:t></a:r></a:p></p:txBody></p:sp>` +
    `</mc:Fallback></mc:AlternateContent>`
  );
}

const flag = (b: boolean | undefined): number | undefined => (b === undefined ? undefined : Number(b));
const level = (cells: readonly Cell[], code?: string): string =>
  `<cx:lvl ptCount="${cells.length}"${attr('formatCode', code)}>` +
  `${cells.map((x, i) => (x === null || x === '' ? '' : `<cx:pt idx="${i}">${typeof x === 'number' ? x : words(x)}</cx:pt>`)).join('')}</cx:lvl>`;

function labelBody(w: ChartWriter, l: ChartLabels): string {
  return (
    (l.numberFormat ? `<cx:numFmt${attr('formatCode', l.numberFormat)} sourceLinked="0"/>` : '') +
    paint(w, l) + ex(w.txPr(l.text)) +
    `<cx:visibility seriesName="${Number(l.series ?? false)}" categoryName="${Number(l.category ?? false)}" value="${Number(l.value ?? false)}"/>` +
    (l.separator === undefined ? '' : `<cx:separator>${words(l.separator)}</cx:separator>`)
  );
}

function labelsXml(w: ChartWriter, labels: ChartLabels | undefined, points: ChartPoint[]): string {
  const own = points.filter((p) => p.labels);
  if ((!labels || labels.hidden) && own.length === 0) return '';
  const shown = own.filter((p) => !p.labels!.hidden);
  const hidden = own.filter((p) => p.labels!.hidden);
  return (
    `<cx:dataLabels${attr('pos', labels?.position)}>${labelBody(w, labels ?? {})}` +
    shown.map((p) => `<cx:dataLabel idx="${p.index}"${attr('pos', p.labels!.position)}>${labelBody(w, p.labels!)}</cx:dataLabel>`).join('') +
    `${hidden.map((p) => `<cx:dataLabelHidden idx="${p.index}"/>`).join('')}</cx:dataLabels>`
  );
}

function layoutXml(p: ChartPlot): string {
  const visibility = {
    connectorLines: flag(p.connectors), meanLine: flag(p.meanLine), meanMarker: flag(p.meanMarker),
    nonoutliers: flag(p.innerPoints), outliers: flag(p.outliers),
  };
  const shown = Object.entries(visibility).map(([k, v]) => attr(k, v)).join('');
  const { bins } = p;
  const body =
    (p.parentLabels ? `<cx:parentLabelLayout val="${p.parentLabels}"/>` : '') +
    (shown ? `<cx:visibility${shown}/>` : '') +
    (p.type !== 'histogram' ? '' : p.byCategory ? '<cx:aggregation/>'
      : `<cx:binning intervalClosed="${bins?.closedLeft ? 'l' : 'r'}"${attr('underflow', bins?.underflow)}${attr('overflow', bins?.overflow)}>` +
        // The schema has these as text; Office, like its other values, as an attribute.
        `${bins?.size !== undefined ? `<cx:binSize val="${bins.size}"/>` : bins?.count !== undefined ? `<cx:binCount val="${bins.count}"/>` : ''}</cx:binning>`) +
    (p.type === 'boxWhisker' ? `<cx:statistics quartileMethod="${p.inclusive ? 'inclusive' : 'exclusive'}"/>` : '') +
    (p.totals?.length ? `<cx:subtotals>${p.totals.map((i) => `<cx:idx val="${i}"/>`).join('')}</cx:subtotals>` : '');
  return body && `<cx:layoutPr>${body}</cx:layoutPr>`;
}

function axisXml(w: ChartWriter, a: ChartAxis, id: number, chart: ChartFormat, gapWidth?: number): string {
  const lines = (tag: string, line: Stroke | undefined) => (line ? `<cx:${tag}>${paint(w, { line })}</cx:${tag}>` : '');
  const { title } = a;
  const units = a.numberFormat === '0%' && id === 2 ? '<cx:units unit="percentage"/>' : unitsXml(w, a, chart);
  return (
    `<cx:axis id="${id}"${a.hidden ? ' hidden="1"' : ''}>` +
    (a.type === 'value'
      ? `<cx:valScaling${attr('max', a.max)}${attr('min', a.min)}${attr('majorUnit', a.majorUnit)}${attr('minorUnit', a.minorUnit)}/>`
      : `<cx:catScaling${attr('gapWidth', gapWidth === undefined ? undefined : gapWidth / 100)}/>`) +
    (title ? `<cx:title>${ex(w.rich(title.content, axisTitleText(chart.text, title.text)))}${paint(w, title)}</cx:title>` : '') +
    units + lines('majorGridlines', a.gridlines) + lines('minorGridlines', a.minorGridlines) +
    (a.tickMarks && a.tickMarks !== 'none' ? `<cx:majorTickMarks type="${a.tickMarks}"/>` : '') +
    (a.minorTickMarks ? `<cx:minorTickMarks type="${a.minorTickMarks}"/>` : '') +
    (a.tickLabels === 'none' ? '' : '<cx:tickLabels/>') +
    (a.numberFormat ? `<cx:numFmt${attr('formatCode', a.numberFormat)} sourceLinked="0"/>` : '') +
    `${paint(w, { line: a.line })}${ex(w.txPr(a.text))}</cx:axis>`
  );
}

function unitsXml(w: ChartWriter, { displayUnit, unitLabel }: ChartAxis, chart: ChartFormat): string {
  const unit = displayUnitName(displayUnit);
  if (!unit) return '';
  const label = unitLabel
    ? `<cx:unitsLabel>${unitLabel.content ? ex(w.rich(unitLabel.content, axisTitleText(chart.text, unitLabel.text))) : ''}${paint(w, unitLabel)}` +
      `${unitLabel.content ? '' : ex(w.txPr(unitLabel.text))}</cx:unitsLabel>`
    : '';
  return `<cx:units unit="${unit}">${label}</cx:units>`;
}

/** The `chartEx` part of a chart whose one plot is of a 2014 kind. */
export function chartExXml(w: ChartWriter, data: ChartElement['data'], format: ChartFormat): string {
  const [plot] = format.plots;
  const { sheet } = w;
  // The sheet has the outermost level first, the part the innermost.
  const outer = (plot.levels ?? []).map((starts) => {
    let [at, name] = [0, ''];
    return data.categories.map((_, i) => {
      while (starts[at]?.index <= i) name = starts[at++].label;
      return name;
    });
  });
  const columns = [...[...outer].reverse(), data.categories].map((cells) => sheet.add('', cells).cells);
  const names = `${columns[0].split(':')[0]}:${columns[columns.length - 1].split(':')[1]}`;
  const tree = plot.type === 'treemap' || plot.type === 'sunburst';
  const parts = plot.series.map((s, i) => {
    const stored = data.series[s.index] ?? { values: [] };
    const y = sheet.add(stored.name ?? '', stored.values);
    const points = byIndex(s.points);
    return {
      data:
        `<cx:data id="${i}">` +
        (data.categories.length > 0
          ? `<cx:strDim type="cat"><cx:f>${names}</cx:f>${[data.categories, ...outer].map((l) => level(l)).join('')}</cx:strDim>`
          : '') +
        `<cx:numDim type="${tree ? 'size' : 'val'}"><cx:f>${y.cells}</cx:f>${level(stored.values, s.numberFormat ?? 'General')}</cx:numDim></cx:data>`,
      series:
        `<cx:series layoutId="${plot.type === 'histogram' ? 'clusteredColumn' : plot.type}" uniqueId="${uniqueId(i)}">` +
        (stored.name ? `<cx:tx><cx:txData><cx:f>${y.header}</cx:f><cx:v>${words(stored.name)}</cx:v></cx:txData></cx:tx>` : '') +
        paint(w, { fill: s.fill !== undefined ? s.fill : stored.color, line: s.line }) +
        points.filter((p) => p.fill !== undefined || p.line !== undefined).map((p) => `<cx:dataPt idx="${p.index}">${paint(w, p)}</cx:dataPt>`).join('') +
        `${labelsXml(w, s.labels ?? plot.labels, points)}<cx:dataId val="${i}"/>${layoutXml(plot)}` +
        `${plot.pareto ? '<cx:axisId val="1"/>' : ''}</cx:series>`,
    };
  });
  const pareto = plot.pareto
    ? `<cx:series layoutId="paretoLine" ownerIdx="0" uniqueId="${uniqueId(parts.length)}">${paint(w, { line: plot.pareto.line })}<cx:axisId val="2"/></cx:series>`
    : '';
  const [first, second] = format.axes;
  // A funnel has no value axis, a tree none at all.
  const axes = tree || !first ? ''
    : axisXml(w, first.category, plot.type === 'funnel' ? 1 : 0, format, plot.gapWidth) +
      (plot.type === 'funnel' ? '' : axisXml(w, first.value, 1, format)) +
      (plot.pareto ? axisXml(w, { max: 1, min: 0, numberFormat: '0%', ...second?.value, type: 'value' }, 2, format) : '');
  const side = (['top', 'bottom', 'left', 'right'] as const).find((x) => x === data.legend);
  const legend = format.legend ?? {};
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<cx:chartSpace xmlns:cx="${CX_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<cx:chartData><cx:externalData r:id="rId1"/>${parts.map((p) => p.data).join('')}</cx:chartData><cx:chart>` +
    (data.title
      ? `<cx:title pos="t" align="ctr" overlay="${Number(format.title?.overlay ?? false)}">` +
        `${ex(w.rich(data.title, titleText(format.text, format.title?.text)))}${paint(w, format.title ?? {})}</cx:title>`
      : '') +
    `<cx:plotArea><cx:plotAreaRegion>${format.plotArea ? `<cx:plotSurface>${paint(w, format.plotArea)}</cx:plotSurface>` : ''}` +
    `${parts.map((p) => p.series).join('')}${pareto}</cx:plotAreaRegion>${axes}</cx:plotArea>` +
    (side
      ? `<cx:legend pos="${side[0]}" align="${legend.corner ? 'min' : 'ctr'}" overlay="${Number(legend.overlay ?? false)}">${paint(w, legend)}${ex(w.txPr(legend.text))}</cx:legend>`
      : '') +
    `</cx:chart>${paint(w, format.area ?? {})}${ex(w.txPr(format.text))}</cx:chartSpace>`
  );
}

/** Only has to differ within the part. */
const uniqueId = (i: number): string => `{00000000-0000-4000-8000-${(i + 1).toString(16).toUpperCase().padStart(12, '0')}}`;
