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
