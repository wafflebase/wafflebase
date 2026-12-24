// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseChartXml } from '../../../src/import/pptx/chart';
import { ImportReport } from '../../../src/import/pptx/report';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { readChartFormat, type ChartFormat } from '../../../src/model/chart';
import { parseXml } from '../../../src/import/pptx/xml';
import type { SlideParseContext } from '../../../src/import/pptx/shape';

const SCALE = emuScale(DEFAULT_WIDESCREEN_EMU);

function ctx(report = new ImportReport()): SlideParseContext {
  return {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale: SCALE,
    report,
    clrMap: new Map(),
  };
}

const CHART_NS =
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

const COLUMN_CLUSTERED = `<c:chartSpace ${CHART_NS}>
  <c:chart><c:plotArea>
    <c:barChart>
      <c:barDir val="col"/>
      <c:grouping val="clustered"/>
      <c:ser>
        <c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Alpha</c:v></c:pt></c:strCache></c:strRef></c:tx>
        <c:spPr><a:solidFill><a:srgbClr val="3366CC"/></a:solidFill></c:spPr>
        <c:cat><c:strRef><c:strCache>
          <c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt>
        </c:strCache></c:strRef></c:cat>
        <c:val><c:numRef><c:numCache>
          <c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt>
        </c:numCache></c:numRef></c:val>
      </c:ser>
    </c:barChart>
  </c:plotArea></c:chart>
</c:chartSpace>`;

describe('parseChartXml — barChart', () => {
  it('maps a clustered column chart with cached values and color', () => {
    const data = parseChartXml(parseXml(COLUMN_CLUSTERED), ctx());
    expect(data).toBeDefined();
    expect(data!.kind).toBe('column');
    expect(data!.grouping).toBe('clustered');
    expect(data!.categories).toEqual(['Q1', 'Q2']);
    expect(data!.series).toHaveLength(1);
    expect(data!.series[0].name).toBe('Alpha');
    expect(data!.series[0].values).toEqual([10, 20]);
    expect(data!.series[0].color).toEqual({ kind: 'srgb', value: '#3366CC' });
  });

  it('maps barDir="bar" to kind "bar"', () => {
    const xml = COLUMN_CLUSTERED.replace('val="col"', 'val="bar"');
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.kind).toBe('bar');
  });

  it('reads grouping="stacked"', () => {
    const xml = COLUMN_CLUSTERED.replace('val="clustered"', 'val="stacked"');
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.grouping).toBe('stacked');
  });
});

const PIE = `<c:chartSpace ${CHART_NS}>
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>Share</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:pieChart>
        <c:ser>
          <c:cat><c:strRef><c:strCache>
            <c:pt idx="0"><c:v>A</c:v></c:pt><c:pt idx="1"><c:v>B</c:v></c:pt>
          </c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache>
            <c:pt idx="0"><c:v>60</c:v></c:pt><c:pt idx="1"><c:v>40</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
      </c:pieChart>
    </c:plotArea>
    <c:legend><c:legendPos val="r"/></c:legend>
  </c:chart>
</c:chartSpace>`;

describe('parseChartXml — line/area/pie + chart chrome', () => {
  it('maps a lineChart', () => {
    const xml = COLUMN_CLUSTERED
      .replace('<c:barChart>', '<c:lineChart>')
      .replace('</c:barChart>', '</c:lineChart>')
      .replace('<c:barDir val="col"/>', '');
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.kind).toBe('line');
    expect(data!.series[0].values).toEqual([10, 20]);
  });

  it('maps an areaChart', () => {
    const xml = COLUMN_CLUSTERED
      .replace('<c:barChart>', '<c:areaChart>')
      .replace('</c:barChart>', '</c:areaChart>')
      .replace('<c:barDir val="col"/>', '');
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.kind).toBe('area');
  });

  it('maps a pieChart with title and legend position', () => {
    const data = parseChartXml(parseXml(PIE), ctx());
    expect(data!.kind).toBe('pie');
    expect(data!.title).toBe('Share');
    expect(data!.legend).toBe('right');
    expect(data!.series[0].values).toEqual([60, 40]);
    expect(data!.categories).toEqual(['A', 'B']);
  });

  it('detects value-axis gridlines', () => {
    const xml = COLUMN_CLUSTERED.replace(
      '</c:plotArea>',
      '<c:valAx><c:majorGridlines/></c:valAx></c:plotArea>',
    );
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.showGridlines).toBe(true);
  });

  it('maps legendPos="tr" (PowerPoint default) to legend "right"', () => {
    const xml = PIE.replace('val="r"', 'val="tr"');
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.legend).toBe('right');
  });

  it('falls back to a literal <c:tx><c:v> series name when there is no strRef/strCache', () => {
    const xml = COLUMN_CLUSTERED.replace(
      '<c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Alpha</c:v></c:pt></c:strCache></c:strRef></c:tx>',
      '<c:tx><c:v>Revenue</c:v></c:tx>',
    );
    const data = parseChartXml(parseXml(xml), ctx());
    expect(data!.series[0].name).toBe('Revenue');
  });
});

describe('parseChartXml — malformed cache idx guard', () => {
  it('ignores a pathological <c:pt idx> instead of allocating a huge array', () => {
    const xml = COLUMN_CLUSTERED.replace(
      '<c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt>',
      '<c:pt idx="0"><c:v>10</c:v></c:pt>' +
        '<c:pt idx="1"><c:v>20</c:v></c:pt>' +
        '<c:pt idx="999999999"><c:v>5</c:v></c:pt>',
    );
    const start = Date.now();
    const data = parseChartXml(parseXml(xml), ctx());
    expect(Date.now() - start).toBeLessThan(1000);
    expect(data!.series[0].values.length).toBeLessThan(4096);
    expect(data!.series[0].values).toEqual([10, 20]);
  });
});

const NUM = (values: (number | string)[], code = 'General') =>
  `<c:numRef><c:numCache><c:formatCode>${code}</c:formatCode><c:ptCount val="${values.length}"/>` +
  values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('') + '</c:numCache></c:numRef>';
const STR = (values: string[]) =>
  `<c:strRef><c:strCache><c:ptCount val="${values.length}"/>` +
  values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('') + '</c:strCache></c:strRef>';
const CAT = `<c:cat>${STR(['Q1', 'Q2'])}</c:cat>`;
const SER = (i: number, name: string, extra = '', values = [1, 2], cat = CAT) =>
  `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${STR([name])}</c:tx>${extra}${cat}<c:val>${NUM(values)}</c:val></c:ser>`;
const IDS = '<c:axId val="1"/><c:axId val="2"/>';
const AXES = (cat = '', val = '', catTag = 'catAx') =>
  `<c:${catTag}><c:axId val="1"/>${cat}<c:crossAx val="2"/></c:${catTag}><c:valAx><c:axId val="2"/>${val}<c:crossAx val="1"/></c:valAx>`;
const BAR = (body: string, dir = 'col') => `<c:barChart><c:barDir val="${dir}"/>${body}${IDS}</c:barChart>`;
const SPACE = (plotArea: string, chart = '', space = '') =>
  `<c:chartSpace ${CHART_NS}><c:chart><c:plotArea>${plotArea}</c:plotArea>${chart}</c:chart>${space}</c:chartSpace>`;

function read(xml: string, report = new ImportReport()) {
  const data = parseChartXml(parseXml(xml), ctx(report))!;
  return { data, format: readChartFormat(data.format) as ChartFormat, report };
}

describe('parseChartXml — format', () => {
  it('keeps the direction, gap, overlap and negative values of bars', () => {
    const { data, format } = read(SPACE(BAR(`<c:grouping val="clustered"/>${SER(0, 'a', '', [1, -2])}<c:gapWidth val="60"/><c:overlap val="-15"/>`, 'bar') + AXES()));
    expect(data.series[0].values).toEqual([1, -2]);
    expect(format.plots[0]).toMatchObject({ type: 'bar', horizontal: true, gapWidth: 60, overlap: -15 });
  });

  it('keeps every plot of a combo chart, with its secondary axis', () => {
    const line = `<c:lineChart>${SER(1, 'margin')}<c:marker val="1"/><c:axId val="3"/><c:axId val="4"/></c:lineChart>`;
    const second = '<c:valAx><c:axId val="4"/><c:crossAx val="3"/><c:crosses val="max"/></c:valAx><c:catAx><c:axId val="3"/><c:delete val="1"/><c:crossAx val="4"/></c:catAx>';
    const { data, format } = read(SPACE(line + BAR(SER(0, 'revenue')) + AXES() + second));
    // Older clients draw every series as the bars.
    expect(data.kind).toBe('column');
    expect(data.series.map((s) => s.name)).toEqual(['margin', 'revenue']);
    expect(format.plots.map((p) => [p.type, p.axes ?? 0, p.series[0].index])).toEqual([['line', 0, 0], ['bar', 1, 1]]);
    expect(format.axes[0]).toMatchObject({ category: { hidden: true }, value: { crosses: 'max' } });
  });

  it('shows date categories as dates and remembers where they stand', () => {
    const cat = `<c:cat>${NUM([44197, 44228], 'mmm\\-yy')}</c:cat>`;
    const area = `<c:areaChart><c:grouping val="stacked"/>${SER(0, 'a', '', [1, 2], cat)}${IDS}</c:areaChart>`;
    const { data, format } = read(SPACE(area + AXES('<c:baseTimeUnit val="months"/>', '', 'dateAx')));
    expect(data.categories).toEqual(['Jan-21', 'Feb-21']);
    expect(format.plots[0].grouping).toBe('stacked');
    expect(format.axes[0].category).toMatchObject({ type: 'date', dates: [44197, 44228], dateUnit: 'months' });
    const mac = read(SPACE(area + AXES('', '', 'dateAx')).replace('<c:chart>', '<c:date1904 val="1"/><c:chart>'));
    expect(mac.data.categories[0]).toBe('Jan-25');
  });

  it('says that a chart without a legend has none', () => {
    expect(read(SPACE(BAR(SER(0, 'a')) + AXES())).data.legend).toBe('none');
    const { data, format } = read(SPACE(BAR(SER(0, 'a')) + AXES(), '<c:legend><c:legendPos val="tr"/><c:legendEntry><c:idx val="0"/><c:delete val="1"/></c:legendEntry></c:legend>'));
    expect(data.legend).toBe('right');
    expect(format.legend).toMatchObject({ corner: true, hidden: [0] });
  });

  it('reads theme colors, point colors and no fill', () => {
    const sp = (fill: string) => `<c:spPr>${fill}</c:spPr>`;
    const theme = '<a:solidFill><a:schemeClr val="accent3"/></a:solidFill>';
    const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
    const { data, format } = read(SPACE(BAR(
      SER(0, 'a', `${sp(theme)}<c:dPt><c:idx val="1"/>${sp(red)}</c:dPt>`) + SER(1, 'b', sp('<a:noFill/>')),
    ) + AXES()));
    expect(data.series[0].color).toMatchObject({ kind: 'role', role: 'accent3' });
    expect(format.plots[0].series[0].points).toEqual([{ index: 1, fill: { kind: 'srgb', value: '#FF0000' } }]);
    expect(format.plots[0].series[1].fill).toBeNull();
  });

  it('reads data labels, those of one point included', () => {
    const labels = '<c:dLbls><c:dLbl><c:idx val="0"/><c:delete val="1"/></c:dLbl>' +
      '<c:dLbl><c:idx val="1"/><c:tx><c:rich><a:p><a:r><a:t>Peak </a:t></a:r><a:fld type="VALUE"><a:t>[VALUE]</a:t></a:fld></a:p></c:rich></c:tx><c:showVal val="1"/></c:dLbl>' +
      '<c:numFmt formatCode="0.0" sourceLinked="0"/><c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr sz="900" b="1"/></a:pPr></a:p></c:txPr><c:dLblPos val="outEnd"/><c:showVal val="1"/></c:dLbls>';
    const { format } = read(SPACE(BAR(SER(0, 'a', labels)) + AXES()));
    const series = format.plots[0].series[0];
    expect(series.labels).toMatchObject({ value: true, position: 'outEnd', numberFormat: '0.0', text: { size: 9, bold: true } });
    expect(series.points![0].labels).toEqual({ hidden: true });
    expect(series.points![1].labels!.custom).toBe('Peak 2');
  });

  it('reads the scale, look and title of an axis', () => {
    const val = '<c:scaling><c:logBase val="10"/><c:orientation val="maxMin"/><c:max val="100"/><c:min val="1"/></c:scaling>' +
      '<c:majorGridlines/><c:title><c:tx><c:rich><a:p><a:r><a:t>USD</a:t></a:r></a:p></c:rich></c:tx></c:title>' +
      '<c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:tickLblPos val="low"/>' +
      '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr rot="-2700000"/><a:p><a:pPr><a:defRPr sz="1200"/></a:pPr></a:p></c:txPr>';
    const { data, format } = read(SPACE(BAR(SER(0, 'a')) + AXES('<c:delete val="1"/>', val + '<c:majorUnit val="20"/>')));
    expect(data.showGridlines).toBe(true);
    expect(format.axes[0].category.hidden).toBe(true);
    expect(format.axes[0].value).toMatchObject({
      logBase: 10, reversed: true, min: 1, max: 100, majorUnit: 20, numberFormat: '#,##0', tickMarks: 'none',
      tickLabels: 'low', line: null, text: { size: 12, rotation: -45 }, title: { content: 'USD' },
    });
    expect(format.axes[0].value.gridlines).toBeDefined();
  });

  it('names a chart after its only series unless its title was deleted', () => {
    const plot = BAR(SER(0, 'Sales')) + AXES();
    expect(read(SPACE(plot).replace('<c:plotArea>', '<c:autoTitleDeleted val="0"/><c:plotArea>')).data.title).toBe('Sales');
    expect(read(SPACE(plot).replace('<c:plotArea>', '<c:autoTitleDeleted val="1"/><c:plotArea>')).data.title).toBeUndefined();
  });

  it.each([
    ['doughnutChart', '<c:holeSize val="60"/>', 'pie', { type: 'doughnut', holeSize: 60 }],
    ['radarChart', '', 'line', { type: 'radar' }],
    ['bar3DChart', '<c:gapDepth val="80"/><c:shape val="cylinder"/>', 'column', { type: 'bar', solid: true, gapDepth: 80, shape: 'cylinder' }],
    ['pie3DChart', '', 'pie', { type: 'pie', varyColors: true, solid: true }],
    ['line3DChart', '<c:grouping val="standard"/>', 'line', { type: 'line', solid: true }],
    ['area3DChart', '<c:grouping val="stacked"/>', 'area', { type: 'area', solid: true, grouping: 'stacked' }],
    ['surfaceChart', '<c:wireframe val="1"/>', 'line', { type: 'surface', wireframe: true }],
    ['surface3DChart', '<c:bandFmts><c:bandFmt><c:idx val="1"/><c:spPr><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></c:spPr></c:bandFmt></c:bandFmts>', 'line',
      { type: 'surface', solid: true, bands: [{ index: 1, fill: { kind: 'srgb', value: '#FF0000' } }] }],
    ['stockChart', '<c:hiLowLines/><c:upDownBars><c:gapWidth val="120"/><c:upBars/><c:downBars/></c:upDownBars>', 'line',
      { type: 'line', stock: true, highLowLines: {}, upDownBars: { gapWidth: 120 } }],
  ])('imports a %s', (tag, extra, kind, plot) => {
    const { data, format, report } = read(SPACE(`<c:${tag}>${SER(0, 'a')}${extra}</c:${tag}>${AXES()}`));
    expect(data.kind).toBe(kind);
    expect(format.plots[0]).toMatchObject(plot);
    expect(report.chartsSimplified).toBe(0);
  });

  it('reads the x values and sizes of scatter and bubble charts', () => {
    const ser = `<c:ser><c:idx val="0"/><c:xVal>${NUM([1, 5])}</c:xVal><c:yVal>${NUM([3, 4])}</c:yVal><c:bubbleSize>${NUM([9, 16])}</c:bubbleSize></c:ser>`;
    const axes = '<c:valAx><c:axId val="1"/><c:axPos val="b"/></c:valAx><c:valAx><c:axId val="2"/><c:axPos val="l"/><c:scaling><c:min val="2"/></c:scaling></c:valAx>';
    const bubble = read(SPACE(`<c:bubbleChart>${ser}${IDS}</c:bubbleChart>${axes}`));
    expect(bubble.data.series[0].values).toEqual([3, 4]);
    expect(bubble.format.plots[0].series[0]).toMatchObject({ x: [1, 5], sizes: [9, 16] });
    expect(bubble.format.axes[0].value.min).toBe(2);
  });

  it('reads trend lines and error bars', () => {
    const { format, report } = read(SPACE(BAR(SER(0, 'a',
      '<c:trendline><c:name>Fit</c:name><c:trendlineType val="poly"/><c:order val="3"/><c:forward val="1"/><c:backward val="0.5"/><c:intercept val="2"/><c:dispRSqr val="1"/><c:dispEq val="1"/></c:trendline>' +
      '<c:trendline><c:trendlineType val="movingAvg"/><c:period val="4"/></c:trendline>' +
      `<c:errBars><c:errBarType val="plus"/><c:errValType val="cust"/><c:noEndCap val="1"/><c:plus>${NUM([1, 2])}</c:plus><c:minus>${NUM([3])}</c:minus></c:errBars>` +
      '<c:errBars><c:errDir val="x"/><c:errBarType val="both"/><c:errValType val="stdDev"/><c:val val="2"/></c:errBars>')) + AXES()));
    const [s] = format.plots[0].series;
    expect(s.trendlines).toMatchObject([
      { type: 'poly', order: 3, forward: 1, backward: 0.5, intercept: 2, name: 'Fit', equation: true, rSquared: true }, { type: 'movingAvg', period: 4 },
    ]);
    expect(s.errorBars).toMatchObject([{ sides: 'plus', amount: 'cust', plus: [1, 2], minus: [3], noEndCap: true }, { direction: 'x', amount: 'stdDev', value: 2 }]);
    expect(report.chartsSimplified).toBe(0);
  });

  it('reads the view, the walls, the data table and the levels of the categories', () => {
    const levels = '<c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="2"/>' +
      '<c:lvl><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt></c:lvl>' +
      '<c:lvl><c:pt idx="0"><c:v>2026</c:v></c:pt></c:lvl></c:multiLvlStrCache></c:multiLvlStrRef></c:cat>';
    const xml = SPACE(BAR(`<c:ser><c:idx val="0"/>${levels}<c:val>${NUM([1, 2])}</c:val></c:ser>`).replace(/barChart/g, 'bar3DChart') + AXES('', '<c:minorGridlines/><c:minorUnit val="0.5"/>') +
      '<c:dTable><c:showHorzBorder val="1"/><c:showKeys val="1"/></c:dTable>').replace('<c:plotArea>',
      '<c:view3D><c:rotX val="20"/><c:hPercent val="60"/><c:rotY val="30"/><c:depthPercent val="150"/><c:rAngAx val="0"/><c:perspective val="40"/></c:view3D>' +
      '<c:floor><c:spPr><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></c:spPr></c:floor><c:plotArea>');
    const { data, format, report } = read(xml);
    expect(data.categories).toEqual(['Q1', 'Q2']);
    expect(format.axes[0].category.levels).toEqual([[{ index: 0, label: '2026' }]]);
    expect(format.view3d).toMatchObject({ rotX: 20, rotY: 30, height: 60, depth: 150, perspective: 40 });
    expect(format.floor!.fill).toEqual({ kind: 'srgb', value: '#00FF00' });
    expect(format.table).toMatchObject({ keys: true });
    expect(format.axes[0].value).toMatchObject({ minorUnit: 0.5 });
    expect(format.axes[0].value.minorGridlines).toBeDefined();
    expect(report.chartsSimplified).toBe(0);
  });

  it('does not draw half of a chart it knows only in part, and counts lost details', () => {
    expect(parseChartXml(parseXml(SPACE(BAR(SER(0, 'a')) + '<c:futureChart/>' + AXES())), ctx())).toBeUndefined();
    for (const [fill, color] of [
      ['<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="100000"><a:srgbClr val="00FF00"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>', '#FF0000'],
      ['<a:pattFill prst="pct50"><a:fgClr><a:srgbClr val="0000FF"/></a:fgClr></a:pattFill>', '#0000FF'],
    ]) {
      const { report, ...rest } = read(SPACE(BAR(SER(0, 'a')) + AXES('', `<c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr>${fill}</a:defRPr></a:pPr></a:p></c:txPr>`)));
      expect(report.textApproximated).toBe(1);
      expect(JSON.stringify(rest)).toContain(color);
    }
    // The points of a cache need not be there: `ptCount` says how many there are.
    const empty = (n: number) => `<c:ser><c:val><c:numRef><c:numCache><c:ptCount val="${n}"/></c:numCache></c:numRef></c:val></c:ser>`;
    const flat = (n: number) => read(SPACE(BAR(empty(2500) + empty(n - 2500)).replace(/barChart/g, 'bar3DChart') + AXES()));
    expect(flat(5000).report.chartsSimplified).toBe(0);
    expect(flat(5001).report.chartsSimplified).toBe(1);
    expect(read(SPACE(BAR(SER(0, 'a')) + AXES())).report.chartsSimplified).toBe(0);
  });
});
