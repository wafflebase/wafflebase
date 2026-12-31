// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import {
  createWorksheet,
  makeWorksheetSparse,
  parseRef,
  writeWorksheetCell,
  type Cell,
  type Worksheet,
} from '../../src';
import { paletteColor } from '../../src/export/xlsx-chart-colors';
import { chartPartXml, type XlsxChartSource } from '../../src/export/xlsx-chart';
import { parseXlsxChart, type ParsedChart } from '../../src/import/xlsx-charts';
import { chartPointKey } from '../../src/model/workbook/chart-options';
import { ensureWorksheetExtent } from '../../src/model/workbook/worksheet-grid';
import type { SheetChart } from '../../src/model/workbook/worksheet-document';

type Row = Array<Cell | string | number | null>;

function sheet(rows: Row[], overrides: Partial<Worksheet> = {}): Worksheet {
  const ws = createWorksheet(overrides);
  rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell === null) return;
      const value = typeof cell === 'object' ? cell : { v: String(cell) };
      writeWorksheetCell(ws, { r: r + 1, c: c + 1 }, value);
    }),
  );
  return ws;
}

const DATA: Row[] = [
  ['Month', 'Sales', 'Cost', 'Rate'],
  ['Jan', 10, 4, 1],
  ['Feb.1', 20, 5, 2],
  ['Mar', 30, 6, 3],
];

const PLACE = { id: 'c1', anchor: 'F2', offsetX: 0, offsetY: 0, width: 400, height: 300 };
const chartOf = (own: Partial<SheetChart> = {}): SheetChart => ({
  ...PLACE,
  type: 'bar',
  sourceTabId: 'tab-1',
  sourceRange: 'A1:C4',
  ...own,
});

type Source = Partial<XlsxChartSource>;
function write(own: Partial<SheetChart> = {}, source: Source = {}): string | undefined {
  return chartPartXml(chartOf(own), {
    sheetName: 'Data',
    worksheet: sheet(DATA),
    locale: 'en-US',
    ...source,
  });
}

function parse(xml: string | undefined): Element {
  expect(xml).toBeDefined();
  const dom = new DOMParser().parseFromString(xml!, 'application/xml');
  expect(dom.getElementsByTagName('parsererror')).toHaveLength(0);
  checkOrder(dom.documentElement);
  checkAxes(dom.documentElement);
  return dom.documentElement;
}
const written = (own: Partial<SheetChart> = {}, source: Source = {}) =>
  parse(write(own, source));

/** Elements at a path of local names, from anywhere under `el`. */
function all(el: Element, path: string): Element[] {
  const [first, ...rest] = path.split('/');
  let at = Array.from(el.getElementsByTagName('*')).filter((e) => e.localName === first);
  for (const name of rest) {
    at = at.flatMap((e) => Array.from(e.children).filter((k) => k.localName === name));
  }
  return at;
}
const vals = (el: Element, path: string) => all(el, path).map((e) => e.getAttribute('val'));
const texts = (el: Element, path: string) => all(el, path).map((e) => e.textContent);

function imported(xml: string | undefined, source: Source = {}): ParsedChart {
  parse(xml);
  const chart = parseXlsxChart(
    xml,
    [{ name: source.sheetName ?? 'Data', worksheet: source.worksheet ?? sheet(DATA), rowCount: 4 }],
    new Map(),
  );
  if (typeof chart === 'string') throw new Error(`skipped: ${chart}`);
  return chart;
}
const roundTrip = (own: Partial<SheetChart>, source: Source = {}) =>
  imported(write(own, source), source);

// --- The schema, ECMA-376 Part 1, 21.2 --------------------------------------

const AXIS = `axId scaling delete axPos majorGridlines minorGridlines title numFmt
  majorTickMark minorTickMark tickLblPos spPr txPr crossAx crosses crossesAt`;
const LABEL = `numFmt spPr txPr dLblPos showLegendKey showVal showCatName showSerName
  showPercent showBubbleSize separator`;
const SEQUENCES: Record<string, string> = {
  chartSpace: `date1904 lang roundedCorners AlternateContent style clrMapOvr pivotSource
    protection chart spPr txPr externalData printSettings userShapes extLst`,
  chart: `title autoTitleDeleted pivotFmts view3D floor sideWall backWall plotArea legend
    plotVisOnly dispBlanksAs showDLblsOverMax extLst`,
  plotArea: `layout barChart|lineChart|areaChart|pieChart|doughnutChart|scatterChart
    catAx|valAx dTable spPr`,
  title: 'tx layout overlay spPr txPr',
  legend: 'legendPos legendEntry layout overlay spPr txPr',
  barChart: 'barDir grouping varyColors ser dLbls gapWidth overlap serLines axId',
  lineChart: `grouping varyColors ser dLbls dropLines hiLowLines upDownBars marker smooth
    axId`,
  areaChart: 'grouping varyColors ser dLbls dropLines axId',
  pieChart: 'varyColors ser dLbls firstSliceAng',
  doughnutChart: 'varyColors ser dLbls firstSliceAng holeSize',
  scatterChart: 'scatterStyle varyColors ser dLbls axId',
  'barChart/ser': `idx order tx spPr invertIfNegative pictureOptions dPt dLbls trendline
    errBars cat val shape`,
  'lineChart/ser': 'idx order tx spPr marker dPt dLbls trendline errBars cat val smooth',
  'areaChart/ser': 'idx order tx spPr pictureOptions dPt dLbls trendline errBars cat val',
  'pieChart/ser': 'idx order tx spPr explosion dPt dLbls cat val',
  'doughnutChart/ser': 'idx order tx spPr explosion dPt dLbls cat val',
  'scatterChart/ser': `idx order tx spPr marker dPt dLbls trendline errBars xVal yVal
    smooth`,
  dPt: 'idx invertIfNegative marker bubble3D explosion spPr pictureOptions',
  'ser/marker': 'symbol size spPr',
  'dPt/marker': 'symbol size spPr',
  dLbls: `dLbl delete ${LABEL} showLeaderLines leaderLines`,
  dLbl: `idx delete layout tx ${LABEL}`,
  trendline: `name spPr trendlineType order period forward backward intercept dispRSqr
    dispEq trendlineLbl`,
  errBars: 'errDir errBarType errValType noEndCap plus minus val spPr',
  catAx: `${AXIS} auto lblAlgn lblOffset tickLblSkip tickMarkSkip noMultiLvlLbl`,
  valAx: `${AXIS} crossBetween majorUnit minorUnit dispUnits`,
  scaling: 'logBase orientation max min',
  numRef: 'f numCache',
  strRef: 'f strCache',
  numCache: 'formatCode ptCount pt',
  strCache: 'ptCount pt',
  'c:spPr': 'noFill solidFill ln',
  ln: 'noFill solidFill prstDash round',
  txPr: 'bodyPr lstStyle p',
  rich: 'bodyPr lstStyle p',
  defRPr: 'solidFill latin ea',
  rPr: 'solidFill latin ea',
};
/** Elements that may come more than once. */
const REPEATED = /^(?:ser|dPt|dLbl|trendline|pt|axId|p|catAx|valAx|\w+Chart)$/;

function checkOrder(root: Element): void {
  for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    const names = Array.from(el.children).map((child) => child.localName);
    const sequence =
      SEQUENCES[`${el.parentElement?.localName}/${el.localName}`] ??
      SEQUENCES[el.nodeName] ??
      SEQUENCES[el.localName];
    if (!sequence) continue;
    const order = sequence.trim().split(/\s+/).map((name) => name.split('|'));
    const places = names.map((name) => order.findIndex((slot) => slot.includes(name)));
    expect(places, `${el.localName}: ${names.join(' ')}`).not.toContain(-1);
    expect(places, `${el.localName}: ${names.join(' ')}`).toEqual(
      [...places].sort((a, b) => a - b),
    );
    const once = names.filter((name) => !REPEATED.test(name));
    expect(new Set(once).size, `${el.localName}: ${names.join(' ')}`).toBe(once.length);
  }
}

/** Every plot has a pair of axes that exist and name each other. */
function checkAxes(root: Element): void {
  const crossing = new Map(
    [...all(root, 'catAx'), ...all(root, 'valAx')].map((axis) => [
      vals(axis, 'axId')[0],
      vals(axis, 'crossAx')[0],
    ]),
  );
  const used = new Set<string | null>();
  for (const plot of Array.from(all(root, 'plotArea')[0].children)) {
    if (!plot.localName.endsWith('Chart')) continue;
    const ids = Array.from(plot.children)
      .filter((child) => child.localName === 'axId')
      .map((child) => child.getAttribute('val'));
    expect(ids).toHaveLength(/^(?:pie|doughnut)/.test(plot.localName) ? 0 : 2);
    if (ids.length === 0) continue;
    expect(crossing.get(ids[0])).toBe(ids[1]);
    expect(crossing.get(ids[1])).toBe(ids[0]);
    ids.forEach((id) => used.add(id));
  }
  expect(used.size).toBe(crossing.size);
  const indexes = vals(root, 'ser/idx');
  expect(new Set(indexes).size).toBe(indexes.length);
}

// ----------------------------------------------------------------------------

/** Every option at once, whether it applies to the type or not. */
const FULL: Partial<SheetChart> = {
  title: 'Sales & <Cost>',
  subtitle: 'by month',
  background: '#202020',
  text: { size: 11, bold: true, italic: true, color: '#eeeeee', font: 'Noto Sans KR' },
  titleText: { size: 20 },
  legendText: { size: 8 },
  showDataLabels: true,
  dataLabels: {
    position: 'center',
    content: ['value', 'category', 'series', 'percent'],
    numberFormat: 'number',
    decimals: 1,
    text: { size: 7 },
  },
  categoryAxis: {
    title: 'Month', min: 1, max: 9, majorUnit: 2, log: true, reversed: true,
    gridlines: true, minorGridlines: true, labelRotation: 45, numberFormat: 'number',
    text: { italic: true },
  },
  valueAxis: {
    title: 'Won', min: 1, max: 100, majorUnit: 10, log: true, reversed: true,
    gridlines: true, minorGridlines: true, labelRotation: -45, numberFormat: 'currency',
    currency: 'USD', decimals: 0, text: { bold: false },
  },
  rightAxis: { title: 'Rate', gridlines: true, minorGridlines: true, numberFormat: 'percent' },
  seriesStyles: Object.fromEntries(
    ['B', 'C', '2', '3'].map((key) => [
      key,
      {
        color: '#112233', lineWidth: 3, dash: 'dash', marker: 'diamond', markerSize: 9,
        smooth: true, trendline: 'poly', trendlineOrder: 3, trendlineEquation: true,
        trendlineRSquared: true, errorBars: 'percent', errorValue: 5,
        points: { [chartPointKey('Jan')]: { color: '#445566', explode: 10 } },
      },
    ]),
  ),
  gapWidth: 80,
  holeSize: 40,
  firstAngle: 90,
};

const KINDS: Array<[string, Partial<SheetChart>]> = [
  ['bars', { type: 'bar' }],
  ['bars that lie down', { type: 'bar', horizontal: true }],
  ['stacked bars', { type: 'bar', stacking: 'stacked' }],
  ['bars of 100%', { type: 'bar', stacking: 'percent', horizontal: true }],
  ['bars and lines', { type: 'bar', lineColumns: ['C'] }],
  ['bars, and lines at the right', { type: 'bar', lineColumns: ['C'], rightAxisColumns: ['C'] }],
  ['lines', { type: 'line' }],
  ['lines on two axes', { type: 'line', rightAxisColumns: ['C'] }],
  ['areas', { type: 'area' }],
  ['stacked areas', { type: 'area', stacking: 'stacked' }],
  ['a pie', { type: 'pie' }],
  ['a donut', { type: 'pie', donut: true }],
  ['a scatter chart', { type: 'scatter', sourceRange: 'B1:D4' }],
];

describe('XLSX chart export: schema', () => {
  it.each(KINDS)('writes %s in the order of the schema', (_, own) => {
    written(own);
    written({ ...own, ...FULL });
    written({ ...own, ...FULL, seriesInRows: true });
  });

  it.each(KINDS)('brings %s back', (_, own) => {
    const chart = roundTrip({ headerRow: true, ...own });
    const isPie = own.type === 'pie';
    const isScatter = own.type === 'scatter';
    expect(chart).toMatchObject({
      sourceTabId: 'tab-1',
      headerRow: true,
      sourceRange: isPie ? 'A1:B4' : isScatter ? 'B1:D4' : 'A1:C4',
      xAxisColumn: isScatter ? 'B' : 'A',
      seriesColumns: isPie ? ['B'] : isScatter ? ['C', 'D'] : ['B', 'C'],
      ...own,
    });
  });

  it('has only label positions that the kind of chart takes', () => {
    const positions = ['center', 'insideEnd', 'insideBase', 'outsideEnd', 'above', 'below', 'left', 'right'] as const;
    const allowed: Record<string, string[]> = {
      barChart: ['ctr', 'inEnd', 'inBase', 'outEnd'],
      lineChart: ['ctr', 't', 'b', 'l', 'r'],
      scatterChart: ['ctr', 't', 'b', 'l', 'r'],
      areaChart: [],
      pieChart: ['ctr', 'inEnd', 'outEnd', 'bestFit'],
      doughnutChart: [],
    };
    for (const [, own] of KINDS) {
      for (const position of positions) {
        const root = written({ ...own, showDataLabels: true, dataLabels: { position } });
        for (const [plot, known] of Object.entries(allowed)) {
          for (const place of vals(root, `${plot}/ser/dLbls/dLblPos`)) {
            expect(known).toContain(place);
            if (own.stacking && plot === 'barChart') expect(place).not.toBe('outEnd');
          }
        }
      }
    }
  });
});

describe('XLSX chart export: data', () => {
  it('refers to the cells and caches what they hold', () => {
    const root = written();
    expect(texts(root, 'ser/tx/strRef/f')).toEqual(["'Data'!$B$1", "'Data'!$C$1"]);
    expect(texts(root, 'ser/tx/strRef/strCache/pt/v')).toEqual(['Sales', 'Cost']);
    expect(texts(root, 'cat/strRef/f')).toEqual(["'Data'!$A$2:$A$4", "'Data'!$A$2:$A$4"]);
    expect(texts(all(root, 'cat')[0], 'pt/v')).toEqual(['Jan', 'Feb.1', 'Mar']);
    expect(texts(root, 'val/numRef/f')).toEqual(["'Data'!$B$2:$B$4", "'Data'!$C$2:$C$4"]);
    expect(texts(all(root, 'val')[0], 'pt/v')).toEqual(['10', '20', '30']);
  });

  it('quotes and escapes the name of the sheet', () => {
    const source = { sheetName: `Q1 & Bob's` };
    const xml = write({}, source);
    expect(xml).toContain(`<c:f>'Q1 &amp; Bob''s'!$B$2:$B$4</c:f>`);
    expect(imported(xml, source).sourceRange).toBe('A1:C4');
  });

  it('writes dates as serials that stay categories', () => {
    const worksheet = sheet([['Day', 'Sales'], ['2024-01-01', 1], ['2024-01-02', 2]]);
    const root = written({ sourceRange: 'A1:B3' }, { worksheet });
    expect(texts(root, 'cat/numRef/numCache/pt/v')).toEqual(['45292', '45293']);
    expect(texts(root, 'cat/numRef/numCache/formatCode')).toEqual(['yyyy\\-mm\\-dd']);
    expect(vals(root, 'catAx/auto')).toEqual(['0']);
  });

  it('formats categories as the cells do, and keeps mixed ones as text', () => {
    const worksheet = sheet([
      ['Share', 'Sales'],
      [{ v: '0.5', s: { nf: 'percent', dp: 0 } }, 1],
      ['rest', 2],
    ]);
    const root = written({ sourceRange: 'A1:B3' }, { worksheet });
    expect(texts(root, 'cat/strRef/strCache/pt/v')).toEqual(['50%', 'rest']);
  });

  it('leaves blanks out of the cache and keeps their place', () => {
    const worksheet = sheet([['M', 'S'], ['a', 1], ['b', null], ['c', '1,234'], ['d', 'n/a'], ['e', 5]]);
    const root = written({ sourceRange: 'A1:B6' }, { worksheet });
    const cache = all(root, 'val/numRef/numCache')[0];
    expect(vals(cache, 'ptCount')).toEqual(['5']);
    expect(all(cache, 'pt').map((pt) => [pt.getAttribute('idx'), pt.textContent])).toEqual([
      ['0', '1'], ['2', '1234'], ['4', '5'],
    ]);
  });

  it('detects a header row and a label column as the editor does', () => {
    const numbers = { worksheet: sheet([[1, 2], [3, 4]]) };
    const plain = written({ sourceRange: 'A1:B2' }, numbers);
    expect(texts(plain, 'val/numRef/f')).toEqual(["'Data'!$A$1:$A$2", "'Data'!$B$1:$B$2"]);
    expect(all(plain, 'ser/tx')).toHaveLength(0);
    expect(all(plain, 'cat')).toHaveLength(0);
    expect(roundTrip({ sourceRange: 'A1:B2' }, numbers)).toMatchObject({
      sourceRange: 'A1:B2', headerRow: false, xAxisColumn: '', seriesColumns: ['A', 'B'],
    });
    const chosen = written({ sourceRange: 'A1:B2', headerRow: true }, numbers);
    expect(texts(chosen, 'val/numRef/f')).toEqual(["'Data'!$B$2"]);
  });

  it('takes the series in the order of the chart, and only those', () => {
    const own = { sourceRange: 'A1:D4', headerRow: true, seriesColumns: ['D', 'b', 'D', 'Z', 'A'] };
    expect(texts(written(own), 'val/numRef/f')).toEqual(["'Data'!$D$2:$D$4", "'Data'!$B$2:$B$4"]);
    expect(roundTrip(own).seriesColumns).toEqual(['D', 'B']);
    expect(write({ seriesColumns: [] })).toBeUndefined();
  });

  it('writes series in rows', () => {
    const own = { seriesInRows: true, headerRow: true };
    const root = written(own);
    expect(texts(root, 'ser/tx/strRef/f')).toEqual(["'Data'!$A$2", "'Data'!$A$3", "'Data'!$A$4"]);
    expect(texts(root, 'cat/strRef/f')[0]).toBe("'Data'!$B$1:$C$1");
    expect(texts(root, 'val/numRef/f')[0]).toBe("'Data'!$B$2:$C$2");
    expect(roundTrip(own)).toMatchObject({
      seriesInRows: true, headerRow: true, sourceRange: 'A1:C4', xAxisColumn: 'A', seriesColumns: ['B', 'C'],
    });
    // Columns that are not side by side are a union.
    const apart = written({ ...own, sourceRange: 'A1:D4', seriesColumns: ['B', 'D'] });
    expect(texts(apart, 'val/numRef/f')[0]).toBe("('Data'!$B$2,'Data'!$D$2)");
  });

  it('keeps a chart whose series are mostly hidden rows', () => {
    const rows: Row[] = [['', 'a', 'b']];
    const hiddenRows: number[] = [];
    for (let r = 2; r <= 300; r++) {
      rows.push([`s${r}`, r, r + 1]);
      if (r < 299) hiddenRows.push(r);
    }
    const root = written(
      { seriesInRows: true, headerRow: true, excludeHidden: true, sourceRange: 'A1:C300' },
      { worksheet: sheet(rows, { hiddenRows }) },
    );
    expect(texts(root, 'ser/tx/strRef/f')).toEqual(["'Data'!$A$299", "'Data'!$A$300"]);
  });

  it('keeps a chart whose series are mostly hidden columns', () => {
    const wide = [['', ...Array.from({ length: 299 }, (_, i) => `s${i}`)], ['a', ...Array(299).fill(1)]];
    const hiddenColumns = Array.from({ length: 297 }, (_, i) => i + 2);
    const root = written(
      { excludeHidden: true, sourceRange: 'A1:KN2' },
      { worksheet: sheet(wide, { hiddenColumns }) },
    );
    expect(texts(root, 'ser/tx/strRef/f')).toEqual(["'Data'!$KM$1", "'Data'!$KN$1"]);
  });

  it('caches only what is shown when hidden cells are left out', () => {
    const worksheet = sheet(DATA, { hiddenRows: [3], hiddenColumns: [3] });
    const root = written({ excludeHidden: true }, { worksheet });
    expect(vals(root, 'plotVisOnly')).toEqual(['1']);
    expect(texts(root, 'val/numRef/f')).toEqual(["'Data'!$B$2:$B$4", "'Data'!$C$2:$C$4"]);
    expect(texts(all(root, 'val')[0], 'pt/v')).toEqual(['10', '30']);
    expect(texts(all(root, 'cat')[0], 'pt/v')).toEqual(['Jan', 'Mar']);
    expect(all(all(root, 'val')[1], 'pt')).toHaveLength(0);
    const shown = written({}, { worksheet });
    expect(vals(shown, 'plotVisOnly')).toEqual(['0']);
    expect(texts(all(shown, 'val')[0], 'pt/v')).toEqual(['10', '20', '30']);
  });

  it.each([false, true])('ends a whole-column range at the last number (sparse: %s)', (isSparse) => {
    const worksheet = sheet([...DATA, ['Total']]);
    if (isSparse) makeWorksheetSparse(worksheet);
    const root = written({ sourceRange: 'A1:C1048576' }, { worksheet });
    expect(texts(root, 'val/numRef/f')[0]).toBe("'Data'!$B$2:$B$4");
  });

  it('leaves the cache of a very long range to Excel', () => {
    const worksheet = sheet([['a', 'b']]);
    // Once up front: growing row by row scans the rows each time.
    ensureWorksheetExtent(worksheet, { r: 110_001, c: 2 });
    for (let r = 2; r <= 110_001; r++) writeWorksheetCell(worksheet, { r, c: 2 }, { v: '1' });
    const xml = write({ sourceRange: 'A1:B110001' }, { worksheet })!;
    expect(xml.length).toBeLessThan(10_000);
    expect(texts(parse(xml), 'val/numRef/f')).toEqual(["'Data'!$B$2:$B$110001"]);
  });

  it('plots formulas that are not calculated yet', () => {
    const worksheet = sheet([['a', 'b'], ['x', { f: '=1+1' }]]);
    expect(texts(written({ sourceRange: 'A1:B2' }, { worksheet }), 'val/numRef/f')).toEqual(["'Data'!$B$2"]);
  });

  it.each([
    ['a deleted range', { sourceRange: '#REF!' }],
    ['a range with a sheet name', { sourceRange: 'Data!A1:B4' }],
    ['no range', { sourceRange: undefined }],
    ['one cell', { sourceRange: 'A1' }],
    ['a range without numbers', { sourceRange: 'F1:G9' }],
    ['one column of labels', { sourceRange: 'B1:B4' }],
    ['an unknown type', { type: 'radar' }],
    ['no type', { type: undefined }],
  ])('does not write %s', (_, own) => {
    expect(write(own as Partial<SheetChart>)).toBeUndefined();
  });

  it('does not write cells past the grid of Excel', () => {
    const worksheet = createWorksheet();
    const far = parseRef('XFE2');
    writeWorksheetCell(worksheet, far, { v: '1' });
    writeWorksheetCell(worksheet, { r: 2, c: 1 }, { v: '1' });
    makeWorksheetSparse(worksheet);
    expect(write({ sourceRange: 'A1:XFE2', seriesColumns: ['XFE'] }, { worksheet })).toBeUndefined();
  });

  it('writes a chart of the document that lacks most fields', () => {
    const chart = { type: 'bar', sourceRange: 'A1:B4' } as SheetChart;
    parse(chartPartXml(chart, { sheetName: 'Data', worksheet: sheet(DATA) }));
    const broken = { ...chart, stacking: 'x', seriesStyles: { B: null }, dataLabels: 3, valueAxis: { min: 'a' } };
    parse(chartPartXml(broken as unknown as SheetChart, { sheetName: 'Data', worksheet: sheet(DATA) }));
  });
});

describe('XLSX chart export: look', () => {
  it('brings back every option an import can read', () => {
    const own: Partial<SheetChart> = {
      type: 'bar',
      title: 'Sales & <Cost>',
      sourceRange: 'A1:D4',
      xAxisColumn: 'A',
      seriesColumns: ['B', 'C', 'D'],
      legendPosition: 'top',
      headerRow: true,
      excludeHidden: true,
      blanks: 'span',
      lineColumns: ['C', 'D'],
      rightAxisColumns: ['D'],
      gapWidth: 120,
      categoryAxis: { title: 'Month', reversed: true, gridlines: true, minorGridlines: true, labelRotation: -30, hideLabels: true },
      valueAxis: {
        title: 'Won', min: 1, max: 100, majorUnit: 10, log: true, gridlines: true,
        minorGridlines: true, numberFormat: 'currency', currency: 'KRW', decimals: 0,
      },
      rightAxis: { title: 'Rate', reversed: true, gridlines: true, numberFormat: 'percent', decimals: 1 },
      dataLabels: { position: 'insideEnd', content: ['category', 'value'], numberFormat: 'number', decimals: 2 },
      seriesStyles: {
        B: {
          color: '#112233', showDataLabels: true, trendline: 'movingAvg', trendlinePeriod: 3,
          errorBars: 'stdErr', points: { [chartPointKey('Feb.1')]: { color: '#ff0000' } },
        },
        C: {
          color: '#445566', lineWidth: 3.5, dash: 'lgDash', marker: 'square', markerSize: 9, smooth: true,
          trendline: 'poly', trendlineOrder: 3, trendlineEquation: true, trendlineRSquared: true,
          points: { [chartPointKey('Jan')]: { color: '#00ff00' } },
        },
        D: { color: '#778899', lineWidth: 2, marker: 'none', errorBars: 'fixed', errorValue: 2 },
      },
    };
    expect(roundTrip(own)).toEqual({ ...own, sourceTabId: 'tab-1' });
  });

  it('brings back the options of a donut and of a scatter chart', () => {
    const donut: Partial<SheetChart> = {
      type: 'pie', donut: true, sourceRange: 'A1:B4', xAxisColumn: 'A', seriesColumns: ['B'],
      headerRow: true, excludeHidden: true, legendPosition: 'left', showDataLabels: true,
      dataLabels: { content: ['category', 'percent'] }, holeSize: 70, firstAngle: 45,
      seriesStyles: {
        B: {
          points: {
            [chartPointKey('Jan')]: { color: '#111111', explode: 12 },
            [chartPointKey('Feb.1')]: { color: '#222222' },
            [chartPointKey('Mar')]: { color: '#333333' },
          },
        },
      },
    };
    expect(roundTrip(donut)).toEqual({ ...donut, sourceTabId: 'tab-1' });
    const scatter: Partial<SheetChart> = {
      type: 'scatter', sourceRange: 'B1:C4', xAxisColumn: 'B', seriesColumns: ['C'],
      headerRow: true, excludeHidden: true, legendPosition: 'none',
      categoryAxis: { min: 0, max: 50, majorUnit: 5, gridlines: true, numberFormat: 'scientific', decimals: 1 },
      valueAxis: { gridlines: false },
      seriesStyles: { C: { color: '#123456', marker: 'triangle', markerSize: 7, trendline: 'linear' } },
    };
    expect(roundTrip(scatter)).toEqual({ ...scatter, sourceTabId: 'tab-1' });
  });

  it('gives series the colors of the editor', () => {
    const colors = (own: Partial<SheetChart>, source?: Source) =>
      vals(written(own, source), 'ser/spPr/solidFill/srgbClr');
    expect(colors({})).toEqual(['B8651A', '2266A4']);
    expect(colors({ seriesStyles: { B: { colorIndex: 2 }, C: { color: '#abcdef' } } })).toEqual(['0D8D82', 'ABCDEF']);
    expect(colors({ colorPalette: 'warm' })).toEqual(['E76F51', 'F4A261']);
    expect(vals(written({ type: 'pie' }), 'dPt/spPr/solidFill/srgbClr')).toEqual(['B8651A', '2266A4', '0D8D82']);
    // The sixth is a lighter first.
    expect(paletteColor(5)).not.toBe(paletteColor(0));
  });

  it('skips the slices that the editor does when it colors them', () => {
    const worksheet = sheet([['a', 'b'], ['x', 1], ['y', 0], ['z', 2]]);
    const root = written({ type: 'pie', sourceRange: 'A1:B4' }, { worksheet });
    expect(vals(root, 'dPt/idx')).toEqual(['0', '2']);
    expect(vals(root, 'dPt/spPr/solidFill/srgbClr')).toEqual(['B8651A', '2266A4']);
  });

  it('keeps the colors of points in a chart too large to cache', () => {
    const worksheet = sheet([['', 'v'], ['a', 1], ['b', 2]]);
    ensureWorksheetExtent(worksheet, { r: 210_000, c: 2 });
    writeWorksheetCell(worksheet, { r: 210_000, c: 2 }, { v: '3' });
    const root = written({ type: 'pie', sourceRange: 'A1:B210000' }, { worksheet });
    expect(vals(root, 'dPt/idx')).toEqual(['0', '1']);
    expect(all(root, 'numCache')).toHaveLength(0);
  });

  it('finds the styles of points without a name', () => {
    const worksheet = sheet([['', 'v'], [null, 1], ['b', 2]]);
    const seriesStyles = { B: { points: { [chartPointKey('1행')]: { color: '#112233' } } } };
    const own = { type: 'pie' as const, sourceRange: 'A1:B3', seriesStyles };
    // The next slice keeps its place in the palette.
    const colors = (root: Element) => vals(root, 'dPt/spPr/solidFill/srgbClr');
    expect(colors(written(own, { worksheet }))).toEqual(['112233', '2266A4']);
    seriesStyles.B.points = { [chartPointKey('Row 1')]: { color: '#445566' } };
    expect(colors(written(own, { worksheet }))[0]).toBe('445566');
    // One with a name does not go by its place.
    seriesStyles.B.points = { [chartPointKey('Row 2')]: { color: '#445566' } };
    expect(colors(written(own, { worksheet }))[1]).toBe('2266A4');
  });

  it('finds the styles of columns without a header', () => {
    const worksheet = sheet([['', null, 'b'], ['s', 1, 2]]);
    const seriesStyles = { '2': { points: {
      [chartPointKey('Column B')]: { color: '#112233' },
      [chartPointKey('Row 2')]: { color: '#445566' },
    } } };
    const root = written(
      { type: 'pie', seriesInRows: true, headerRow: true, sourceRange: 'A1:C2', seriesStyles },
      { worksheet },
    );
    expect(vals(root, 'dPt/spPr/solidFill/srgbClr')).toEqual(['112233', '2266A4']);
  });

  it('gives a value that no line leads to a dot', () => {
    const worksheet = sheet([['', 'v'], ['a', 1], ['b', null], ['c', 2], ['d', 3]]);
    const own = { type: 'line' as const, sourceRange: 'A1:B5' };
    expect(vals(written(own, { worksheet }), 'dPt/idx')).toEqual(['0']);
    const spanned = written({ ...own, blanks: 'span' }, { worksheet });
    expect(all(spanned, 'dPt')).toHaveLength(0);
  });

  it('has no logarithm of a value past the cache', () => {
    const worksheet = sheet([['', 'v'], ['a', 1]]);
    ensureWorksheetExtent(worksheet, { r: 210_000, c: 2 });
    const own = { sourceRange: 'A1:B210000', valueAxis: { log: true } };
    writeWorksheetCell(worksheet, { r: 210_000, c: 2 }, { v: '3' });
    expect(vals(written(own, { worksheet }), 'valAx/scaling/logBase')).toEqual(['10']);
    writeWorksheetCell(worksheet, { r: 210_000, c: 2 }, { v: '-3' });
    expect(all(written(own, { worksheet }), 'logBase')).toHaveLength(0);
  });

  it('draws lines without markers and straight unless told to', () => {
    const root = written({ type: 'line' });
    expect(vals(root, 'ser/marker/symbol')).toEqual(['none', 'none']);
    expect(vals(root, 'ser/smooth')).toEqual(['0', '0']);
  });

  it('puts the first lying bar at the top and the values at the bottom', () => {
    const root = written({ horizontal: true });
    expect(vals(root, 'catAx/scaling/orientation')).toEqual(['maxMin']);
    expect(vals(root, 'valAx/crosses')).toEqual(['max']);
    expect(vals(root, 'valAx/axPos')).toEqual(['b']);
  });

  it('measures lines over bars of 100% at the right', () => {
    const root = written({ stacking: 'percent', lineColumns: ['C'] });
    expect(vals(root, 'valAx/axPos')).toEqual(['l', 'r']);
    expect(vals(root, 'catAx/delete')).toEqual(['0', '1']);
  });

  it('uses the left axis when every series is at the right', () => {
    const root = written({ type: 'line', rightAxisColumns: ['B', 'C'] });
    expect(vals(root, 'valAx/axPos')).toEqual(['l']);
  });

  it('takes the number format of the cells, or the one chosen', () => {
    const money = (n: number): Cell => ({ v: String(n), s: { nf: 'currency', cu: 'USD', dp: 0 } });
    const worksheet = sheet([['a', 'b'], ['x', money(1)], ['y', money(2)]]);
    const format = (own: Partial<SheetChart>) => {
      const [el] = all(written({ sourceRange: 'A1:B3', ...own }, { worksheet }), 'valAx/numFmt');
      return [el.getAttribute('formatCode'), el.getAttribute('sourceLinked')];
    };
    expect(format({})).toEqual(['[$$-409]#,##0', '1']);
    expect(format({ valueAxis: { decimals: 1 } })).toEqual(['[$$-409]#,##0.0', '0']);
    expect(format({ valueAxis: { numberFormat: 'compact' } })[0]).toBe('[>=1000000]0.0,,"M";[>=1000]0.0,"K";General');
    expect(format({ stacking: 'percent' })).toEqual(['0%', '0']);
  });

  it('drops limits that Excel cannot draw', () => {
    const root = written({ valueAxis: { min: 5, max: 5, majorUnit: 0, log: true } }, {
      worksheet: sheet([['a', 'b', 'c'], ['x', 0, 1]]),
    });
    for (const name of ['min', 'max', 'logBase']) expect(all(root, `valAx/scaling/${name}`)).toHaveLength(0);
    expect(all(root, 'valAx/majorUnit')).toHaveLength(0);
  });

  it('writes the subtitle as a second line of the title', () => {
    const root = written({ title: 'Sales', subtitle: 'by month' });
    expect(texts(root, 'title/tx/rich/p')).toEqual(['Sales', 'by month']);
    expect(vals(root, 'autoTitleDeleted')).toEqual(['0']);
    expect(vals(written(), 'autoTitleDeleted')).toEqual(['1']);
  });
});
