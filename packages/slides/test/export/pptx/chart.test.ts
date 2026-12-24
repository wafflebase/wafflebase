// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { chartToPart } from '../../../src/export/pptx/chart';
import { exportPptx } from '../../../src/export/pptx/index';
import { importPptx } from '../../../src/import/pptx/index';
import { buildMinimalPptx } from '../../import/pptx/__fixtures__/build-minimal-pptx';
import { readChartFormat, writeChartFormat, type ChartFormat } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';

const srgb = (value: string) => ({ kind: 'srgb' as const, value });
const line = (value: string, width = 4) => ({ color: srgb(value), width });
const frame = { x: 100, y: 200, w: 800, h: 400, rotation: 0 };

const COMBO: ChartFormat = {
  plots: [
    {
      type: 'bar', grouping: 'stacked', gapWidth: 60, overlap: 100,
      labels: { value: true, category: false, series: false, percent: false, size: false, position: 'ctr', numberFormat: '0.0', text: { size: 9, bold: true } },
      series: [
        { index: 0, numberFormat: '#,##0', points: [{ index: 1, fill: srgb('#FF0000') }] },
        { index: 1, fill: null, line: line('#00FF00'), numberFormat: 'General' },
      ],
    },
    {
      type: 'line', axes: 1, grouping: 'standard', markers: true,
      series: [{ index: 2, smooth: true, line: { ...line('#0000FF'), dash: 'dash' }, marker: { symbol: 'circle', size: 7, fill: srgb('#FFFFFF') }, numberFormat: '0%' }],
    },
  ],
  axes: [
    {
      category: { type: 'category', tickMarks: 'none', text: { size: 12, rotation: -45 }, line: line('#CCCCCC', 2) },
      value: { type: 'value', min: 0, max: 100, majorUnit: 25, numberFormat: '"$"0', gridlines: line('#EEEEEE', 1), title: { content: 'USD & more', text: { size: 10, rotation: -90 }, overlay: undefined }, between: true, tickMarks: 'out', line: null },
    },
    { category: { type: 'category', hidden: true, tickMarks: 'out' }, value: { type: 'value', crosses: 'max', reversed: true, between: true, tickMarks: 'cross', numberFormat: '0%' } },
  ],
  text: { size: 11, color: srgb('#333333'), font: { kind: 'family', family: 'Georgia' } },
  title: { text: { size: 20, bold: false }, at: { x: 0.1, y: 0.05 } },
  legend: { corner: true, hidden: [1] },
  area: { fill: srgb('#FAFAFA'), line: null },
  plotArea: { at: { x: 0.1, y: 0.2, w: 0.7, h: 0.6 }, inner: true },
  blanks: 'span',
};
const CHART: ChartElement['data'] = {
  kind: 'column', grouping: 'stacked', title: 'A <b> & c', legend: 'right', showGridlines: true,
  categories: ['Q1', 'Q2'], alt: 'Revenue',
  series: [
    { name: 'Core', values: [10, null], color: srgb('#123456') },
    { name: 'Add "on"', values: [-3, 4] },
    { name: 'Margin', values: [0.1, 0.2], color: srgb('#0000FF') },
  ],
  format: writeChartFormat(COMBO),
};

async function exported(charts: ChartElement['data'][], meta: object = { pxPerPt: 2 }) {
  const { document } = await importPptx(await buildMinimalPptx());
  document.meta = { ...document.meta, ...meta };
  document.slides[0].elements = charts.map((data, i) => ({ id: `c${i}`, type: 'chart' as const, frame, data }));
  const bytes = await exportPptx(document);
  const back = await importPptx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const elements = back.document.slides[0].elements as ChartElement[];
  return { zip: await JSZip.loadAsync(bytes), elements, report: back.report };
}

describe('chart export', () => {
  it('comes back equal after an import', async () => {
    const { elements: [chart], report } = await exported([CHART]);
    expect(report.unsupportedCharts).toBe(0);
    expect(chart.frame).toMatchObject({ x: 100, y: 200, w: 800, h: 400 });
    const { format, ...data } = chart.data;
    const { format: _, ...before } = CHART;
    expect(data).toEqual(before);
    expect(readChartFormat(format)).toEqual(JSON.parse(JSON.stringify(COMBO)));
  });

  it.each([
    ['doughnut', { type: 'doughnut', varyColors: true, holeSize: 55, firstAngle: 90, series: [{ index: 0, explosion: 5 }] }],
    ['pie', { type: 'pie', firstAngle: 0, varyColors: true, series: [{ index: 0 }] }],
    ['area', { type: 'area', grouping: 'percentStacked', series: [{ index: 0 }] }],
    ['scatter', { type: 'scatter', markers: true, series: [{ index: 0, x: [1, 7] }] }],
    ['bubble', { type: 'bubble', bubbleScale: 50, sizeIsWidth: true, series: [{ index: 0, x: [1, 7], sizes: [2, 3] }] }],
    ['radar', { type: 'radar', filled: true, series: [{ index: 0 }] }],
    ['horizontal bars', { type: 'bar', horizontal: true, grouping: 'clustered', series: [{ index: 0 }] }],
  ] as [string, ChartFormat['plots'][number]][])('keeps %s', async (_name, plot) => {
    const round = plot.type === 'pie' || plot.type === 'doughnut';
    const xy = plot.type === 'scatter' || plot.type === 'bubble';
    const format: ChartFormat = { plots: [plot], axes: round ? [] : [{ category: { type: xy ? 'value' : 'category' }, value: { type: 'value' } }] };
    const data: ChartElement['data'] = { kind: 'column', categories: xy ? [] : ['a', 'b'], series: [{ name: 's', values: [1, 2] }], format: writeChartFormat(format) };
    const { elements: [chart] } = await exported([data]);
    expect(chart.data.series).toEqual(data.series);
    expect(readChartFormat(chart.data.format)!.plots[0]).toMatchObject(JSON.parse(JSON.stringify(plot)));
  });

  const thin = line('#808080', 1);
  const axes = (value: object = {}, category: object = {}, depth?: object): ChartFormat['axes'] =>
    [{ category: { type: 'category', ...category }, value: { type: 'value', ...value }, ...(depth && { depth: { type: 'series', ...depth } }) }];
  const three = [{ index: 0 }, { index: 1 }, { index: 2 }];
  it.each([
    ['a stock chart', { plots: [{ type: 'line', stock: true, highLowLines: thin, upDownBars: { gapWidth: 120, up: { fill: srgb('#00FF00') }, down: { fill: srgb('#FF0000') } }, series: three }], axes: axes() }],
    ['trend lines and error bars', { plots: [{ type: 'scatter', series: [{
      index: 0, x: [1, 2],
      trendlines: [
        { type: 'poly', order: 4, forward: 1, backward: 0.5, intercept: 3, name: 'Fit', equation: true, rSquared: true, line: thin },
        { type: 'movingAvg', period: 3 },
      ],
      errorBars: [{ direction: 'x', amount: 'cust', plus: [1, 2], minus: [3, 4], noEndCap: true }, { direction: 'y', sides: 'minus', amount: 'percentage', value: 5, line: thin }],
    }] }], axes: [{ category: { type: 'value' }, value: { type: 'value' } }] }],
    ['a table, minor lines and levels', {
      plots: [{ type: 'line', dropLines: thin, series: [{ index: 0 }] }],
      axes: axes({ minorUnit: 0.5, minorGridlines: thin, minorTickMarks: 'out' }, { levels: [[{ index: 0, label: '2026' }]], flatLevels: true }),
      table: { horizontal: true, outline: true, keys: true, text: { size: 9 } },
    }],
    ['3-D columns', {
      plots: [{ type: 'bar', solid: true, grouping: 'standard', gapWidth: 80, gapDepth: 60, shape: 'cylinder', series: [{ index: 0, shape: 'coneToMax' }, { index: 1 }] }],
      axes: axes({}, {}, { tickMarks: 'out' }), view3d: { rotX: 20, rotY: 30, perspective: 40, depth: 150, height: 70 },
      floor: { fill: srgb('#EEEEEE') }, sideWall: { fill: null }, backWall: { line: thin },
    }],
    ['a 3-D area', { plots: [{ type: 'area', solid: true, grouping: 'stacked', series: [{ index: 0 }] }], axes: axes(), view3d: { rotX: 15, rotY: 20, rightAngles: true } }],
    ['a 3-D pie', { plots: [{ type: 'pie', solid: true, varyColors: true, series: [{ index: 0 }] }], axes: [], view3d: { rotX: 30, rotY: 90 } }],
    ['a surface', { plots: [{ type: 'surface', solid: true, wireframe: true, bands: [{ index: 1, line: thin }], series: three }], axes: axes({}, {}, {}) }],
    ['a contour', { plots: [{ type: 'surface', series: three }], axes: axes({}, {}, {}) }],
    ['a waterfall', { plots: [{ type: 'waterfall', totals: [0, 1], connectors: false, gapWidth: 50, series: [{ index: 0, labels: { value: true, position: 'outEnd' }, points: [{ index: 1, fill: srgb('#FF0000') }] }] }], axes: axes({ gridlines: thin, min: 1, majorUnit: 2, displayUnit: 1000 }) }],
    ['a funnel', { plots: [{ type: 'funnel', gapWidth: 6, series: [{ index: 0 }] }], axes: axes({ hidden: true }) }],
    ['a treemap', { plots: [{ type: 'treemap', levels: [[{ index: 0, label: 'X' }, { index: 1, label: 'Y' }]], parentLabels: 'banner', series: [{ index: 0 }] }], axes: [] }],
    ['a sunburst', { plots: [{ type: 'sunburst', levels: [[{ index: 0, label: 'X' }], [{ index: 0, label: 'Z' }]], series: [{ index: 0 }] }], axes: [] }],
    ['box and whisker', { plots: [{ type: 'boxWhisker', inclusive: true, meanLine: true, meanMarker: false, outliers: true, innerPoints: false, gapWidth: 100, series: [{ index: 0 }, { index: 1 }] }], axes: axes() }],
    ['a histogram', { plots: [{ type: 'histogram', bins: { size: 2.5, underflow: 1, overflow: 9, closedLeft: true }, series: [{ index: 0 }] }], axes: axes() }],
    ['a Pareto chart', { plots: [{ type: 'histogram', byCategory: true, pareto: { line: thin }, series: [{ index: 0 }] }], axes: [...axes(), { category: { type: 'category', hidden: true }, value: { type: 'value', min: 0, max: 1, numberFormat: '0%' } }] }],
  ] as [string, ChartFormat][])('keeps %s', async (_name, format) => {
    const xy = format.plots[0].type === 'scatter';
    const data: ChartElement['data'] = {
      kind: 'column', title: 'T', categories: xy ? ['1', '2'] : ['a', 'b'], legend: 'right',
      series: [{ name: 's', values: [1, 2] }, { name: 't', values: [2, 3] }, { name: 'u', values: [4, 1] }].slice(0, format.plots[0].series.length), format: writeChartFormat(format),
    };
    const { elements: [chart], report } = await exported([data]);
    expect(report).toMatchObject({ importedCharts: 1, unsupportedCharts: 0, chartsSimplified: 0 });
    expect(chart.data.categories).toEqual(data.categories);
    expect(chart.data.series).toMatchObject(data.series);
    expect(readChartFormat(chart.data.format)).toMatchObject(JSON.parse(JSON.stringify(format)));
  });

  it('puts a 2014 chart in a part of its own, with a shape for applications that do not know it', async () => {
    const format: ChartFormat = { plots: [{ type: 'funnel', series: [{ index: 0 }] }], axes: axes() };
    const { zip } = await exported([{ kind: 'bar', title: '<T>', categories: ['a'], series: [{ values: [1] }], format: writeChartFormat(format) }]);
    const slide = await zip.file('ppt/slides/slide1.xml')!.async('string');
    expect(slide).toMatch(/<mc:Choice [^>]*Requires="cx2"><p:graphicFrame>.*<\/mc:Choice><mc:Fallback><p:sp>/);
    // To an animation the shape is the chart: 1 is the tree, 2 both of them.
    expect([...slide.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1])).toEqual(['1', '2', '2']);
    expect(await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string')).toContain('office/2014/relationships/chartEx" Target="../charts/chartEx1.xml"');
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain('application/vnd.ms-office.chartex+xml');
    const part = await zip.file('ppt/charts/chartEx1.xml')!.async('string');
    expect(part).toContain('<cx:externalData r:id="rId1"/>');
    expect(part).not.toContain('<c:');
  });

  it('writes a workbook with the data beside each chart', async () => {
    const { zip } = await exported([CHART, CHART]);
    expect(await zip.file('ppt/charts/_rels/chart2.xml.rels')!.async('string')).toContain('../embeddings/Microsoft_Excel_Sheet2.xlsx');
    expect(await zip.file('ppt/charts/chart2.xml')!.async('string')).toContain('<c:externalData r:id="rId1">');
    const types = await zip.file('[Content_Types].xml')!.async('string');
    expect(types).toContain('/ppt/charts/chart1.xml');
    expect(types).toContain('Extension="xlsx"');
    const book = await JSZip.loadAsync(await zip.file('ppt/embeddings/Microsoft_Excel_Sheet1.xlsx')!.async('uint8array'));
    const sheet = await book.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet).toContain('<c r="B1" t="inlineStr"><is><t>Core</t></is></c>');
    expect(sheet).toContain('<c r="C2"><v>-3</v></c>');
    // The missing value stays empty.
    expect(sheet).not.toContain('r="B3"');
    // References point at those cells.
    expect(await zip.file('ppt/charts/chart1.xml')!.async('string')).toContain('<c:f>Sheet1!$B$2:$B$3</c:f>');
  });

  it('exports a chart that does not say how it looks', async () => {
    const { elements: [chart] } = await exported([{ kind: 'bar', categories: ['a'], series: [{ values: [3] }], legend: 'bottom' }]);
    expect(chart.data).toMatchObject({ kind: 'bar', categories: ['a'], series: [{ values: [3] }], legend: 'bottom' });
  });

  it('keeps the painted size of text in a deck of our own', () => {
    expect(chartToPart(CHART, 2 / 3)!.xml).toContain('sz="1333"');
  });

  it('has nothing to write without a series, and survives any stored value', async () => {
    expect(chartToPart({ kind: 'bar', categories: [], series: [] })).toBeNull();
    const hostile = {
      kind: 'x', title: 'bad\u0000\uffff', categories: ['\u0001'], legend: 'nowhere', series: [null, { name: 3, values: [1e308, 'x'] }],
      format: JSON.stringify({ plots: [{ type: 'bar', series: [{ index: 200 }, { index: 1, autoColor: 7 }, { index: 0, autoColor: 7 }] }], axes: [{ value: { logBase: -3 } }] }),
    } as never;
    const { xml, workbook } = chartToPart(hostile)!;
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
    expect(xml).not.toContain('<c:legend>');
    // Two series with one `idx` would make PowerPoint refuse the part.
    const ids = [...xml.matchAll(/<c:ser><c:idx val="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect((await workbook()).length).toBeGreaterThan(0);
  });
});

describe('stored axes', () => {
  it('lose what no file can hold', () => {
    const axis = { type: 'category', min: 10, max: 2, majorUnit: 0 };
    const { axes } = readChartFormat(JSON.stringify({ plots: [COMBO.plots[0]], axes: [{ category: axis, value: axis }] }))!;
    expect(axes![0]).toEqual({ category: { type: 'category' }, value: { type: 'value' } });
  });
});
