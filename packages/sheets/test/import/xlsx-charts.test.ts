// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importXlsxWorkbook } from '../../src/import/xlsx-importer';
import {
  chartPointKey,
  parseChartOptions,
} from '../../src/model/workbook/chart-options';
import type { SheetChart } from '../../src/model/workbook/worksheet-document';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const CHARTEX = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
const EMU = 9525;

type Cell = string | number | null;

/** Month, Sales, Cost, then a column of numbers without a name. */
const DATA: Cell[][] = [
  ['Month', 'Sales', 'Cost', null],
  ['Jan', 10, 4, 1],
  ['Feb.1', 20, 5, 2],
  ['Mar', 30, 6, 3],
];

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function sheetXml(rows: Cell[][], drawing: boolean): string {
  const body = rows
    .map((row, r) => {
      const cells = row.map((cell, c) => {
        if (cell === null) return '';
        const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
        return typeof cell === 'number'
          ? `<c r="${ref}"><v>${cell}</v></c>`
          : `<c r="${ref}" t="inlineStr"><is><t>${escape(cell)}</t></is></c>`;
      });
      return `<row r="${r + 1}">${cells.join('')}</row>`;
    })
    .join('');
  return `<worksheet xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheetData>${body}</sheetData>${drawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

const rels = (entries: string[]) =>
  `<Relationships xmlns="${PACKAGE}">${entries.join('')}</Relationships>`;
const rel = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`;

const frame = (id: string, uri = C) =>
  `<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart ${id}" descr="Sales by month"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="${uri}"><c:chart xmlns:c="${C}" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
// B2 +10/+5 px, 300 x 200.
const anchored = (object: string) =>
  `<xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>${10 * EMU}</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>${5 * EMU}</xdr:rowOff></xdr:from><xdr:ext cx="${300 * EMU}" cy="${200 * EMU}"/>${object}<xdr:clientData/></xdr:oneCellAnchor>`;

type Book = {
  /** The first sheet holds the drawing. */
  sheets?: Array<{ name: string; rows: Cell[][] }>;
  drawing?: string;
};

async function importBook(chartXml: string | null, book: Book = {}) {
  const sheets = book.sheets ?? [{ name: 'Data', rows: DATA }];
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${sheets
      .map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    rels([
      ...sheets.map((_, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)),
      rel('rIdTheme', 'theme', 'theme/theme1.xml'),
    ]),
  );
  zip.file(
    'xl/theme/theme1.xml',
    `<a:theme xmlns:a="${A}"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme></a:themeElements></a:theme>`,
  );
  sheets.forEach((s, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows, i === 0));
  });
  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    rels([rel('rId1', 'drawing', '../drawings/drawing1.xml')]),
  );
  zip.file(
    'xl/drawings/drawing1.xml',
    `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}" xmlns:r="${OFFICE}">${book.drawing ?? anchored(frame('rId1'))}</xdr:wsDr>`,
  );
  zip.file(
    'xl/drawings/_rels/drawing1.xml.rels',
    rels([rel('rId1', 'chart', '../charts/chart1.xml')]),
  );
  if (chartXml !== null) zip.file('xl/charts/chart1.xml', chartXml);
  return importXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
}

async function importChart(chartXml: string, book?: Book): Promise<SheetChart> {
  const [first] = await importBook(chartXml, book);
  expect(first.skippedCharts).toBeUndefined();
  const charts = Object.values(first.worksheet.charts ?? {});
  expect(charts).toHaveLength(1);
  // What is stored is what the document takes.
  const checked = parseChartOptions(charts[0] as unknown as Record<string, unknown>);
  expect(charts[0]).toMatchObject(checked);
  return charts[0];
}

async function skipReason(chartXml: string | null, book?: Book): Promise<string> {
  const [first] = await importBook(chartXml, book);
  expect(first.worksheet.charts).toEqual({});
  expect(first.skippedCharts).toHaveLength(1);
  return first.skippedCharts![0].reason;
}

const space = (plotArea: string, rest = '') =>
  `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${OFFICE}"><c:chart><c:plotArea><c:layout/>${plotArea}</c:plotArea>${rest}</c:chart></c:chartSpace>`;
const v = (name: string, value: string | number) => `<c:${name} val="${value}"/>`;
const f = (formula: string) => `<c:f>${escape(formula)}</c:f>`;

type Ser = {
  i?: number;
  name?: string | null;
  text?: string;
  cat?: string | null;
  val: string;
  extra?: string;
};
function ser({ i = 0, name = null, text, cat = 'Data!$A$2:$A$4', val, extra = '' }: Ser) {
  const tx = name
    ? `<c:tx><c:strRef>${f(name)}</c:strRef></c:tx>`
    : text
      ? `<c:tx><c:v>${text}</c:v></c:tx>`
      : '';
  return `<c:ser>${v('idx', i)}${v('order', i)}${tx}${extra}${cat ? `<c:cat><c:strRef>${f(cat)}</c:strRef></c:cat>` : ''}<c:val><c:numRef>${f(val)}</c:numRef></c:val></c:ser>`;
}
const SALES: Ser = { name: 'Data!$B$1', val: 'Data!$B$2:$B$4' };
const COST: Ser = { i: 1, name: 'Data!$C$1', val: 'Data!$C$2:$C$4' };
const ids = (a: number, b: number) => v('axId', a) + v('axId', b);
const axes = (category = '', value = '', [a, b] = [1, 2], position = 'l') =>
  `<c:catAx>${v('axId', a)}${category}${v('axPos', 'b')}</c:catAx><c:valAx>${v('axId', b)}${value}${v('axPos', position)}</c:valAx>`;
const plot = (type: string, body: string, pair = ids(1, 2)) =>
  `<c:${type}>${body}${pair}</c:${type}>`;
const bars = (body: string, dir = 'col') => plot('barChart', v('barDir', dir) + body);
const fill = (hex: string) =>
  `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;

const SCATTER = (x: string | null, ys: string[]) =>
  plot(
    'scatterChart',
    ys
      .map(
        (y, i) =>
          `<c:ser>${v('idx', i)}${v('order', i)}<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>${x ? `<c:xVal><c:numRef>${f(x)}</c:numRef></c:xVal>` : ''}<c:yVal><c:numRef>${f(y)}</c:numRef></c:yVal></c:ser>`,
      )
      .join(''),
  );

describe('XLSX chart import: data', () => {
  it('imports a column chart with its place and binding', async () => {
    const chart = await importChart(
      space(bars(v('grouping', 'clustered') + ser(SALES) + ser(COST) + v('gapWidth', 219)) + axes('', '<c:majorGridlines/>'), `<c:legend>${v('legendPos', 't')}</c:legend>${v('plotVisOnly', 1)}${v('dispBlanksAs', 'gap')}`),
    );
    expect(chart).toEqual({
      id: chart.id,
      type: 'bar',
      sourceTabId: 'tab-1',
      sourceRange: 'A1:C4',
      xAxisColumn: 'A',
      seriesColumns: ['B', 'C'],
      headerRow: true,
      excludeHidden: true,
      legendPosition: 'top',
      valueAxis: { gridlines: true },
      gapWidth: 219,
      altText: 'Sales by month',
      anchor: 'B2',
      offsetX: 10,
      offsetY: 5,
      width: 300,
      height: 200,
    });
  });

  it.each([
    ['bars that lie down', bars(ser(SALES), 'bar'), { type: 'bar', horizontal: true }],
    ['stacked bars', bars(v('grouping', 'stacked') + ser(SALES)), { type: 'bar', stacking: 'stacked' }],
    ['3-D bars', plot('bar3DChart', v('barDir', 'col') + v('grouping', 'standard') + ser(SALES)), { type: 'bar' }],
    ['a line', plot('lineChart', v('grouping', 'standard') + ser(SALES)), { type: 'line' }],
    ['a 3-D line', plot('line3DChart', ser(SALES)), { type: 'line' }],
    ['an area', plot('areaChart', v('grouping', 'percentStacked') + ser(SALES)), { type: 'area', stacking: 'percent' }],
    ['a pie', plot('pieChart', ser(SALES) + v('firstSliceAng', 90), ''), { type: 'pie', firstAngle: 90 }],
    ['a 3-D pie', plot('pie3DChart', ser(SALES), ''), { type: 'pie' }],
    ['a doughnut', plot('doughnutChart', ser(SALES) + v('holeSize', 95), ''), { type: 'pie', donut: true, holeSize: 90 }],
  ])('imports %s', async (_, plotXml, expected) => {
    const chart = await importChart(space(plotXml + axes()));
    expect(chart).toMatchObject({ sourceRange: 'A1:B4', seriesColumns: ['B'], ...expected });
  });

  it('imports a scatter chart', async () => {
    const chart = await importChart(
      space(SCATTER('Data!$B$2:$B$4', ['Data!$C$2:$C$4', 'Data!$D$2:$D$4'])),
      { sheets: [{ name: 'Data', rows: DATA }] },
    );
    expect(chart).toMatchObject({
      type: 'scatter',
      headerRow: false,
      sourceRange: 'B2:D4',
      xAxisColumn: 'B',
      seriesColumns: ['C', 'D'],
      categoryAxis: { gridlines: false },
    });
    // No line, no marker and no color of its own.
    expect(chart.seriesStyles).toBeUndefined();
  });

  it('draws the lines of a combo on the right axis', async () => {
    const chart = await importChart(
      space(
        bars(ser(SALES)) +
          plot('lineChart', ser(COST), ids(3, 4)) +
          axes('', '<c:title><c:tx><c:rich><a:p><a:r><a:t>Left</a:t></a:r></a:p></c:rich></c:tx></c:title>') +
          axes(v('delete', 1), `<c:scaling>${v('max', 9)}</c:scaling>`, [3, 4], 'r'),
      ),
    );
    expect(chart).toMatchObject({
      type: 'bar',
      seriesColumns: ['B', 'C'],
      lineColumns: ['C'],
      rightAxisColumns: ['C'],
      valueAxis: { title: 'Left' },
      rightAxis: { max: 9 },
    });
    expect(chart.categoryAxis?.hideLabels).toBeUndefined();
  });

  it('keeps bars on the left when Excel measures them on the right', async () => {
    const chart = await importChart(
      space(
        plot('lineChart', ser(COST)) +
          plot('barChart', v('barDir', 'col') + ser(SALES), ids(3, 4)) +
          axes('', `<c:scaling>${v('max', 5)}</c:scaling>`) +
          axes('', `<c:scaling>${v('max', 50)}</c:scaling>`, [3, 4], 'r'),
      ),
    );
    expect(chart).toMatchObject({
      rightAxisColumns: ['C'],
      valueAxis: { max: 50 },
      rightAxis: { max: 5 },
    });
  });

  it('reads another sheet, whose name is quoted', async () => {
    const name = `Q1 'net', a!b (1)`;
    const quoted = `'Q1 ''net'', a!b (1)'`;
    const chart = await importChart(
      space(bars(ser({ name: `${quoted}!$B$1`, cat: `${quoted}!$A$2:$A$4`, val: `${quoted}!$B$2:$B$4` }))),
      { sheets: [{ name: 'Charts', rows: [['x']] }, { name, rows: DATA }] },
    );
    expect(chart).toMatchObject({ sourceTabId: 'tab-2', sourceRange: 'A1:B4' });
  });

  it('keeps the order of the series, and lists only those plotted', async () => {
    const chart = await importChart(
      space(bars(ser({ ...SALES, i: 1 }) + ser({ ...COST, i: 0 }))),
    );
    expect(chart.seriesColumns).toEqual(['C', 'B']);
    const one = await importChart(space(bars(ser(COST))));
    expect(one).toMatchObject({ sourceRange: 'A1:C4', seriesColumns: ['C'] });
  });

  it('plots a column with neither name nor categories', async () => {
    const chart = await importChart(space(bars(ser({ cat: null, val: 'Data!$D$2:$D$4' }))));
    expect(chart).toMatchObject({
      sourceRange: 'D2:D4', xAxisColumn: '', seriesColumns: ['D'], headerRow: false,
    });
  });

  it('takes a typed name that the cell above also says', async () => {
    const chart = await importChart(space(bars(ser({ text: 'Sales', val: SALES.val }))));
    expect(chart).toMatchObject({ sourceRange: 'A1:B4', headerRow: true });
  });

  it('reads series from rows', async () => {
    const rows: Cell[][] = [
      [null, 'Q1', 'Q2', 'Q3'],
      ['North', 1, 2, 3],
      ['South', 4, 5, 6],
    ];
    const row = (n: number) =>
      ser({
        i: n, name: `Data!$A$${n}`, cat: 'Data!$B$1:$D$1', val: `Data!$B$${n}:$D$${n}`,
        extra: `<c:spPr>${fill(`00000${n}`)}</c:spPr><c:dPt>${v('idx', 1)}<c:spPr>${fill('FF0000')}</c:spPr></c:dPt>`,
      });
    const chart = await importChart(space(bars(row(2) + row(3))), {
      sheets: [{ name: 'Data', rows }],
    });
    expect(chart).toMatchObject({
      sourceRange: 'A1:D3',
      seriesInRows: true,
      headerRow: true,
      xAxisColumn: 'A',
      seriesColumns: ['B', 'C', 'D'],
      seriesStyles: {
        2: { color: '#000002', points: { 'c:Q2': { color: '#ff0000' } } },
        3: { color: '#000003' },
      },
    });
  });

  it('stops a range far below the data', async () => {
    const chart = await importChart(
      space(bars(ser({ name: 'Data!$B$1', cat: 'Data!$A$2:$A$1048576', val: 'Data!$B$2:$B$1048576' }))),
    );
    expect(chart.sourceRange).toBe('A1:B4');
  });
});

describe('XLSX chart import: options', () => {
  it('reads titles from text and from cells', async () => {
    const rich = `<c:title><c:tx><c:rich><a:p><a:r><a:t>Sales </a:t></a:r><a:r><a:t>2026</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
    expect((await importChart(space(bars(ser(SALES)), rich))).title).toBe('Sales 2026');
    const linked = `<c:title><c:tx><c:strRef>${f('Data!$A$1')}</c:strRef></c:tx></c:title>`;
    expect((await importChart(space(bars(ser(SALES)), linked))).title).toBe('Month');
    expect((await importChart(space(bars(ser(SALES)), '<c:title/>'))).title).toBe('Sales');
    expect((await importChart(space(bars(ser(SALES))))).title).toBeUndefined();
  });

  it('reads the axes', async () => {
    const chart = await importChart(
      space(
        bars(ser(SALES)) +
          axes(
            `<c:scaling>${v('orientation', 'maxMin')}</c:scaling>${v('tickLblPos', 'none')}<c:txPr><a:bodyPr rot="-2700000"/></c:txPr>`,
            `<c:scaling>${v('logBase', 10)}${v('max', 1000)}${v('min', 1)}</c:scaling><c:minorGridlines/><c:numFmt formatCode="&quot;$&quot;#,##0.00" sourceLinked="0"/>${v('majorUnit', 5)}`,
          ),
      ),
    );
    expect(chart).toMatchObject({
      legendPosition: 'none',
      showGridlines: false,
      categoryAxis: { reversed: true, hideLabels: true, labelRotation: -45 },
      valueAxis: {
        min: 1, max: 1000, majorUnit: 5, log: true,
        gridlines: false, minorGridlines: true,
        numberFormat: 'currency', currency: 'USD', decimals: 2,
      },
    });
  });

  it('drops scales that make no sense', async () => {
    const chart = await importChart(
      space(bars(ser(SALES)) + axes('', `<c:scaling>${v('max', 1)}${v('min', 5)}</c:scaling>${v('majorUnit', -1)}`)),
    );
    expect(chart.valueAxis).toEqual({ gridlines: false });
  });

  it.each([
    ['0.0%', { numberFormat: 'percent', decimals: 1 }],
    ['#,##0', { numberFormat: 'number', decimals: 0 }],
    ['0.00E+00', { numberFormat: 'scientific', decimals: 2 }],
    ['#,##0,"K"', {}],
    ['General', {}],
    ['yyyy-mm-dd', {}],
  ])('maps the number format %s', async (code, expected) => {
    const chart = await importChart(
      space(bars(ser(SALES)) + axes('', `<c:numFmt formatCode="${escape(code)}" sourceLinked="0"/>`)),
    );
    expect(chart.valueAxis).toEqual({ gridlines: false, ...expected });
  });

  it('turns bars that lie down the way Excel lists them', async () => {
    const lying = (orientation: string) =>
      importChart(
        space(bars(ser(SALES), 'bar') + axes(`<c:scaling>${v('orientation', orientation)}</c:scaling>`)),
      );
    expect((await lying('minMax')).categoryAxis?.reversed).toBe(true);
    expect((await lying('maxMin')).categoryAxis?.reversed).toBeUndefined();
  });

  it('reads the look of lines', async () => {
    const chart = await importChart(
      space(
        plot(
          'lineChart',
          ser({
            ...SALES,
            extra: `<c:spPr><a:ln w="28575">${fill('4472C4')}<a:prstDash val="sysDash"/></a:ln></c:spPr><c:marker>${v('symbol', 'diamond')}${v('size', 7)}</c:marker><c:trendline>${v('trendlineType', 'poly')}${v('order', 9)}${v('dispRSqr', 1)}${v('dispEq', 0)}</c:trendline><c:errBars>${v('errDir', 'y')}${v('errBarType', 'both')}${v('errValType', 'percentage')}${v('val', 5)}</c:errBars>`,
          }) +
            ser({
              ...COST,
              extra: `<c:spPr><a:ln><a:solidFill><a:schemeClr val="accent2"><a:lumMod val="50000"/></a:schemeClr></a:solidFill></a:ln></c:spPr>`,
            }).replace('</c:ser>', `${v('smooth', 1)}</c:ser>`) +
            v('marker', 1),
        ),
        v('dispBlanksAs', 'span'),
      ),
    );
    expect(chart.blanks).toBe('span');
    expect(chart.seriesStyles).toEqual({
      B: {
        color: '#4472c4', lineWidth: 3, dash: 'dash', marker: 'diamond', markerSize: 7,
        trendline: 'poly', trendlineOrder: 6, trendlineRSquared: true,
        errorBars: 'percent', errorValue: 5,
      },
      C: { color: '#843c0b', marker: 'circle', smooth: true },
    });
  });

  it('keys the colors of points by their category', async () => {
    const point = (i: number, hex: string, more = '') =>
      `<c:dPt>${v('idx', i)}${more}<c:spPr>${fill(hex)}</c:spPr></c:dPt>`;
    const chart = await importChart(
      space(plot('pieChart', ser({ ...SALES, extra: point(1, '00FF00', v('explosion', 400)) + point(7, '0000FF') }), '')),
    );
    expect(chart.seriesStyles).toEqual({
      B: { points: { [chartPointKey('Feb.1')]: { color: '#00ff00', explode: 100 } } },
    });
  });

  it('gives no color to points that share a name', async () => {
    const rows: Cell[][] = [['k', 'v'], ['__proto__', 1], ['same', 2], ['same', 3]];
    const extra = [0, 1]
      .map((i) => `<c:dPt>${v('idx', i)}<c:spPr>${fill('00FF00')}</c:spPr></c:dPt>`)
      .join('');
    const chart = await importChart(space(plot('pieChart', ser({ ...SALES, extra }), '')), {
      sheets: [{ name: 'Data', rows }],
    });
    expect(Object.keys(chart.seriesStyles!.B.points!)).toEqual([chartPointKey('__proto__')]);
  });

  it('reads data labels of a chart and of a series', async () => {
    const labels = (body: string) => `<c:dLbls>${body}</c:dLbls>`;
    const all = await importChart(
      space(bars(ser(SALES) + ser(COST) + labels(v('dLblPos', 'inEnd') + v('showVal', 1) + v('showCatName', 1)))),
    );
    expect(all).toMatchObject({
      showDataLabels: true,
      dataLabels: { position: 'insideEnd', content: ['category', 'value'] },
    });
    const one = await importChart(
      space(bars(ser(SALES) + ser({ ...COST, extra: labels(v('showVal', 1)) }))),
    );
    expect(one.showDataLabels).toBeUndefined();
    expect(one.dataLabels).toBeUndefined();
    expect(one.seriesStyles).toEqual({ C: { showDataLabels: true } });
    const off = await importChart(space(bars(ser(SALES) + labels(v('showVal', 0)))));
    expect(off.showDataLabels).toBeUndefined();
  });
});

describe('XLSX chart import: skipped', () => {
  it.each([
    ['type', 'a radar chart', plot('radarChart', ser(SALES))],
    ['type', 'a stock chart', plot('stockChart', ser(SALES))],
    ['type', 'a bubble chart', plot('bubbleChart', ser(SALES))],
    ['type', 'stacked lines', plot('lineChart', v('grouping', 'stacked') + ser(SALES))],
    ['type', 'lines over lying bars', bars(ser(SALES), 'bar') + plot('lineChart', ser(COST))],
    ['type', 'an area with bars', plot('areaChart', ser(SALES)) + bars(ser(COST))],
    ['type', 'bars on two axes', bars(ser(SALES)) + plot('barChart', ser(COST), ids(3, 4))],
    ['data', 'no series', bars('')],
    ['data', 'a union', bars(ser({ val: '(Data!$B$2,Data!$B$4)' }))],
    ['data', 'a defined name', bars(ser({ val: 'Data!Sales' }))],
    ['data', 'another workbook', bars(ser({ val: '[1]Data!$B$2:$B$4' }))],
    ['data', 'an unknown sheet', bars(ser({ val: 'Gone!$B$2:$B$4' }))],
    ['data', 'literal values', bars(`<c:ser><c:val><c:numLit><c:pt idx="0"><c:v>1</c:v></c:pt></c:numLit></c:val></c:ser>`)],
    ['data', 'literal categories', bars(`<c:ser><c:cat><c:strLit/></c:cat><c:val><c:numRef>${f('Data!$B$2:$B$4')}</c:numRef></c:val></c:ser>`)],
    ['layout', 'series of different rows', bars(ser(SALES) + ser({ ...COST, val: 'Data!$C$2:$C$3' }))],
    ['layout', 'categories of other rows', bars(ser({ ...SALES, cat: 'Data!$A$1:$A$3' }))],
    ['layout', 'multi-level categories', bars(ser({ val: 'Data!$D$2:$D$4', cat: 'Data!$A$2:$B$4' }))],
    ['layout', 'a block as one series', bars(ser({ val: 'Data!$B$2:$C$4' }))],
    ['layout', 'one column twice', bars(ser(SALES) + ser({ ...SALES, i: 1 }))],
    ['layout', 'two rings', plot('doughnutChart', ser(SALES) + ser(COST), '')],
    ['layout', 'x values that differ', SCATTER('Data!$B$2:$B$4', ['Data!$C$2:$C$4']).replace('</c:scatterChart>', '') + SCATTER('Data!$D$2:$D$4', ['Data!$B$2:$B$4']).replace('<c:scatterChart>', '')],
    ['names', 'a typed name', bars(ser({ text: 'Forecast', val: SALES.val }))],
    ['names', 'a name from elsewhere', bars(ser({ name: 'Data!$A$1', val: SALES.val }))],
  ])('%s: %s', async (reason, _, plotXml) => {
    expect(await skipReason(space(plotXml + axes()))).toBe(reason);
  });

  it('layout: series of two sheets', async () => {
    const sheets = ['Data', 'More'].map((name) => ({ name, rows: DATA }));
    const xml = space(bars(ser(SALES) + ser({ i: 1, cat: null, val: 'More!$C$2:$C$4' })));
    expect(await skipReason(xml, { sheets })).toBe('layout');
  });

  it('unreadable: a part that is missing, malformed or not a chart', async () => {
    expect(await skipReason(null)).toBe('unreadable');
    expect(await skipReason('<c:chartSpace')).toBe('unreadable');
    expect(await skipReason('<other/>')).toBe('unreadable');
  });

  it('type: the chart types of Excel 2016', async () => {
    expect(await skipReason(null, { drawing: anchored(frame('rId1', CHARTEX)) })).toBe('type');
  });

  it('grouped: a chart in a group of shapes', async () => {
    const group = `<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="1" name="Group"/></xdr:nvGrpSpPr><xdr:grpSpPr/>${frame('rId1')}</xdr:grpSp>`;
    const xml = space(bars(ser(SALES)));
    expect(await skipReason(xml, { drawing: anchored(group) })).toBe('grouped');
  });

  it('names the chart, and imports the others', async () => {
    const [sheet] = await importBook(space(bars(ser(SALES))), {
      drawing: anchored(frame('rId1')) + anchored(frame('rId9')),
    });
    expect(Object.keys(sheet.worksheet.charts ?? {})).toHaveLength(1);
    expect(sheet.skippedCharts).toEqual([{ name: 'Chart rId9', reason: 'unreadable' }]);
  });
});
