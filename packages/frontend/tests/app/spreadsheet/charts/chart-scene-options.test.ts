// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import {
  defaultLight,
  layoutChart,
  readChartData,
  type ChartHit,
  type ChartMark,
  type ChartRegion,
} from '@wafflebase/slides';
import {
  chartPointKey,
  createWorksheet,
  writeWorksheetCell,
  type ChartSeriesStyle,
} from '@wafflebase/sheets';
import type { SheetChart, SpreadsheetDocument } from '@/types/worksheet';
import {
  axisFieldOf,
  buildChartScene,
  chartSceneToElement,
  formatOf,
  sceneSeriesSource,
  scenePoint,
} from '@/app/spreadsheet/charts/chart-scene';
import { formatChartTick } from '@/app/spreadsheet/charts/chart-number';

const DATA = [
  ['Month', 'Revenue', 'Cost'],
  ['Jan', '100', '60'],
  ['Feb.', '20000', '90'],
  ['Mar', '150', ''],
  ['Apr', '300', '80'],
];

function makeRoot(data = DATA, currency = false): SpreadsheetDocument {
  const sheet = createWorksheet();
  data.forEach((row, r) =>
    row.forEach((v, c) => {
      if (!v) return;
      const s =
        currency && r > 0 && c === 1
          ? { nf: 'currency' as const, cu: 'EUR' }
          : undefined;
      writeWorksheetCell(sheet, { r: r + 1, c: c + 1 }, { v, ...(s && { s }) });
    }),
  );
  return {
    tabs: { t: { id: 't', name: 'Data', type: 'sheet' } },
    tabOrder: ['t'],
    sheets: { t: sheet },
  };
}

const colors = {
  text: '#111111',
  muted: '#777777',
  grid: '#dddddd',
  background: '#ffffff',
  resolve: (css: string) => (css.startsWith('#') ? css : '#336699'),
};
const TYPES = ['bar', 'line', 'area', 'pie', 'scatter'] as const;

const makeChart = (over: Partial<SheetChart>): SheetChart => ({
  id: 'c',
  type: 'bar',
  sourceTabId: 't',
  sourceRange: 'A1:C5',
  anchor: 'F1',
  offsetX: 0,
  offsetY: 0,
  width: 600,
  height: 400,
  ...over,
});

function lay(over: Partial<SheetChart>, root = makeRoot()) {
  const scene = buildChartScene(root, makeChart(over));
  const { data, format } = chartSceneToElement(scene, colors);
  const hits: ChartHit[] = [];
  const regions: ChartRegion[] = [];
  const marks = layoutChart(
    readChartData(data),
    format,
    { w: 600, h: 400 },
    {
      theme: defaultLight,
      pxPerPt: 4 / 3,
      measure: (t, s) => t.length * s.px * 0.5,
      number: (value, code) => {
        const named = formatOf(scene, code);
        return named && formatChartTick(value, named.format);
      },
      onPoint: (h) => hits.push(h),
      onRegion: (r) => regions.push(r),
    },
  );
  type Text = Extract<ChartMark, { kind: 'text' }>;
  const texts = marks.filter((m): m is Text => m.kind === 'text');
  const textOf = (text: string) => texts.find((t) => t.text === text);
  return { scene, data, format, hits, regions, marks, texts, textOf };
}

const srgb = (value: string) => ({ kind: 'srgb', value });
const styled = (style: ChartSeriesStyle, more: Partial<SheetChart> = {}) => ({
  ...more,
  seriesStyles: { B: style },
});

describe('text and background', () => {
  it("applies the chart's text everywhere and the legend's on top", () => {
    const { textOf } = lay({
      text: { size: 12, color: '#ff0000', font: 'Georgia' },
      legendText: { bold: true },
    });
    expect(textOf('Jan')?.style).toMatchObject({
      px: 16,
      family: 'Georgia',
      color: srgb('#ff0000'),
      bold: false,
    });
    expect(textOf('Revenue')?.style).toMatchObject({
      color: srgb('#ff0000'),
      bold: true,
    });
  });

  it('picks colors that can be read on the background, unless chosen', () => {
    const dark = lay({ background: '#101010', showDataLabels: true });
    expect(dark.textOf('Revenue')?.style.color).toEqual(srgb('#ffffff'));
    expect(dark.format.plots[0].series[0].labels?.fill).toMatchObject(
      srgb('#101010'),
    );
    const pie = lay({ type: 'pie', background: '#101010' });
    expect(pie.format.plots[0].series[0].line?.color).toEqual(srgb('#101010'));
    const own = lay({ background: '#101010', text: { color: '#00ff00' } });
    expect(own.textOf('Revenue')?.style.color).toEqual(srgb('#00ff00'));
  });
});

describe('axes', () => {
  it('lets chosen bounds win over the zero baseline', () => {
    const { value } = lay({ valueAxis: { min: 50, max: 400, majorUnit: 50 } })
      .format.axes[0];
    expect(value).toMatchObject({ min: 50, max: 400, majorUnit: 50 });
    // Zero would be above the maximum.
    expect(
      lay({ valueAxis: { max: -5 } }).format.axes[0].value.min,
    ).toBeUndefined();
  });

  it('falls back to automatic for what cannot be drawn', () => {
    const auto = lay({}).marks;
    const same = [
      { min: 10, max: 10 },
      { min: 9, max: 1 },
      { min: Number.NaN, max: Infinity },
      { min: '4' as unknown as number, majorUnit: -3 },
      { majorUnit: 0 },
    ];
    for (const valueAxis of same)
      expect(lay({ valueAxis }).marks).toEqual(auto);
  });

  it('is logarithmic only over positive values', () => {
    expect(lay({ valueAxis: { log: true } }).textOf('1,000')).toBeDefined();
    const logOf = (over: Partial<SheetChart>, root = makeRoot()) =>
      lay({ valueAxis: { log: true }, ...over }, root).format.axes[0].value
        .logBase;
    expect(logOf({ valueAxis: { log: true, min: 0 } })).toBeUndefined();
    expect(logOf({ stacking: 'percent' })).toBeUndefined();
    expect(
      logOf(
        {},
        makeRoot([
          ['k', 'v'],
          ['a', '0'],
          ['b', '5'],
        ]),
      ),
    ).toBeUndefined();
  });

  it('keeps the value axis in its place when categories are reversed', () => {
    const at = (over: Partial<SheetChart>) => {
      const { regions, hits } = lay(over);
      const axis = regions.find(
        (r) => r.part === 'axis' && r.axis?.side === 'value',
      )!;
      return {
        axis: axis.box,
        first: hits.find((h) => h.point === 0)!,
        last: hits.find((h) => h.point === 3)!,
      };
    };
    const reversed = { categoryAxis: { reversed: true } };
    const up = at(reversed);
    expect(up.first.x).toBeGreaterThan(up.last.x);
    expect(up.axis.x).toBeLessThan(up.first.plot.x + 1);
    const lying = at({ horizontal: true, ...reversed });
    expect(lying.first.y).toBeGreaterThan(lying.last.y);
    expect(lying.axis.y).toBeGreaterThan(
      lying.first.plot.y + lying.first.plot.h / 2,
    );
    const scatter = at({ type: 'scatter', ...reversed });
    expect(scatter.first.x).toBeGreaterThan(scatter.last.x);
    expect(scatter.axis.x).toBeLessThan(scatter.first.plot.x + 1);
  });

  it('keeps the right axis right, and its lines with the bars', () => {
    const { regions, hits } = lay({
      lineColumns: ['C'],
      rightAxisColumns: ['C'],
      categoryAxis: { reversed: true },
      rightAxis: { title: 'Costs', max: 500 },
    });
    const right = regions.find(
      (r) => r.part === 'axis' && r.axis?.group === 1,
    )!;
    const { plot } = hits[0];
    expect(right.box.x).toBeGreaterThan(plot.x + plot.w - 1);
    const x = (series: number) =>
      hits.find((h) => h.series === series && h.point === 0)!.x;
    expect(Math.abs(x(0) - x(1))).toBeLessThan(plot.w / 8);
    expect(
      regions.some((r) => r.part === 'axisTitle' && r.axis?.group === 1),
    ).toBe(true);
  });

  it('keeps the categories at the bottom when values are reversed', () => {
    const { hits, textOf } = lay({ valueAxis: { reversed: true } });
    const { plot } = hits[0];
    expect(textOf('Jan')!.y).toBeGreaterThan(plot.y + plot.h);
    const small = hits.find((h) => h.series === 0 && h.point === 0)!;
    expect(small.y).toBeLessThan(plot.y + plot.h / 2);
  });

  it('writes titles, turns labels and hides them', () => {
    const { textOf } = lay({
      categoryAxis: {
        title: 'Month of 2026',
        labelRotation: -90,
        text: { italic: true },
      },
      valueAxis: { title: '  ', hideLabels: true },
    });
    expect(textOf('Month of 2026')?.style.italic).toBe(true);
    expect(textOf('Jan')).toMatchObject({
      rotation: -90,
      style: { italic: true },
    });
    expect(textOf('0')).toBeUndefined();
    const lying = lay({
      horizontal: true,
      valueAxis: { labelRotation: 45 },
      categoryAxis: { labelRotation: 45 },
    });
    expect(lying.textOf('0')?.rotation).toBe(45);
    expect(lying.textOf('Jan')?.rotation).toBeUndefined();
  });

  it('chooses gridlines per axis', () => {
    const grids = (over: Partial<SheetChart>) => {
      const { category, value } = lay(over).format.axes[0];
      return [!!category.gridlines, !!value.gridlines, !!value.minorGridlines];
    };
    expect(
      grids({ showGridlines: false, valueAxis: { gridlines: true } }),
    ).toEqual([false, true, false]);
    expect(
      grids({
        categoryAxis: { gridlines: true },
        valueAxis: { gridlines: false, minorGridlines: true },
      }),
    ).toEqual([true, false, true]);
    expect(
      grids({ type: 'scatter', categoryAxis: { gridlines: false } }),
    ).toEqual([false, true, false]);
  });
});

describe('number formats', () => {
  it('gives an axis and the labels a format each', () => {
    const { textOf } = lay({
      showDataLabels: true,
      valueAxis: { numberFormat: 'compact', decimals: 2 },
      dataLabels: { numberFormat: 'currency', currency: 'USD', decimals: 0 },
    });
    expect(textOf('20.00K')).toBeDefined();
    expect(textOf('$20,000')).toBeDefined();
  });

  it('applies decimals and currency to the format of the cells', () => {
    const root = makeRoot(DATA, true);
    const tick = (valueAxis: SheetChart['valueAxis'], code: string) => {
      const scene = buildChartScene(root, makeChart({ valueAxis }));
      return formatChartTick(12_345.678, formatOf(scene, code)?.format);
    };
    expect(tick(undefined, 'series:0')).toBe('€12.3K');
    expect(tick({ decimals: 0 }, 'valueAxis:0')).toBe('€12,346');
    expect(tick({ numberFormat: 'currency' }, 'valueAxis:0')).toBe(
      '€12,345.68',
    );
    expect(tick({ numberFormat: 'plain', decimals: 1 }, 'valueAxis:0')).toBe(
      '12345.7',
    );
    expect(tick({ numberFormat: 'plain' }, 'valueAxis:0')).toBe('12345.678');
    expect(tick({ decimals: 1 }, 'valueAxis:1')).toBe('12,345.7');
    expect(tick({ numberFormat: 'percent', decimals: 0 }, 'valueAxis:0')).toBe(
      '1,234,568%',
    );
  });

  it('keeps shares on the axis of 100% bars', () => {
    const { texts } = lay({
      stacking: 'percent',
      valueAxis: { numberFormat: 'currency', decimals: 1, max: 50 },
    });
    expect(texts.some((t) => t.text === '100.0%')).toBe(true);
  });

  it('formats the numbers along the x of a scatter chart', () => {
    const root = makeRoot([
      ['x', 'y'],
      ['1000', '1'],
      ['2000', '2'],
    ]);
    const { textOf, format } = lay(
      {
        type: 'scatter',
        sourceRange: 'A1:B3',
        categoryAxis: { numberFormat: 'scientific', decimals: 0, min: 1000 },
      },
      root,
    );
    expect(format.axes[0].category.min).toBe(1000);
    expect(textOf('1E+03')).toBeDefined();
  });
});

describe('data labels', () => {
  it('takes only the positions a plot has', () => {
    const position = (
      over: Partial<SheetChart>,
      at: NonNullable<SheetChart['dataLabels']>['position'],
    ) => {
      const { plots } = lay({
        showDataLabels: true,
        ...over,
        dataLabels: { position: at },
      }).format;
      return plots
        .map((p) => p.labels?.position ?? p.series[0].labels?.position)
        .find(Boolean);
    };
    expect(position({}, 'insideBase')).toBe('inBase');
    expect(position({}, 'left')).toBe('outEnd');
    expect(position({ stacking: 'stacked' }, 'outsideEnd')).toBe('ctr');
    expect(position({ type: 'line' }, 'below')).toBe('b');
    expect(position({ type: 'line' }, 'insideEnd')).toBe('t');
    expect(position({ type: 'area' }, 'right')).toBe('r');
    expect(position({ type: 'area', stacking: 'stacked' }, 'right')).toBe(
      'ctr',
    );
    expect(position({ type: 'pie' }, 'insideEnd')).toBe('inEnd');
    expect(position({ type: 'pie' }, 'above')).toBe('outEnd');
  });

  it('writes what is asked for', () => {
    const bars = lay({
      showDataLabels: true,
      dataLabels: { content: ['category', 'series', 'value', 'percent'] },
    });
    expect(bars.textOf('Revenue, Jan, 100')).toBeDefined();
    expect(
      lay({
        showDataLabels: true,
        dataLabels: { content: ['percent'] },
      }).textOf('20K'),
    ).toBeDefined();
    const pie = lay({
      type: 'pie',
      showDataLabels: true,
      dataLabels: { content: ['series', 'category', 'value'] },
    });
    expect(pie.textOf('Revenue, Jan, 100')).toBeDefined();
    const shares = lay({
      type: 'pie',
      showDataLabels: true,
      dataLabels: { decimals: 1 },
    });
    expect(shares.textOf('97.3%')).toBeDefined();
  });

  it('lets a series differ from the chart', () => {
    const labelled = (over: Partial<SheetChart>) =>
      lay(over).format.plots.flatMap((p) => p.series.map((s) => !!s.labels));
    expect(
      labelled(styled({ showDataLabels: false }, { showDataLabels: true })),
    ).toEqual([false, true]);
    expect(labelled(styled({ showDataLabels: true }))).toEqual([true, false]);
    expect(
      lay(styled({ showDataLabels: true }, { type: 'pie' })).textOf('97%'),
    ).toBeDefined();
  });

  it('can be read on what they stand on, unless a color is chosen', () => {
    const over = {
      showDataLabels: true,
      dataLabels: { position: 'center' as const },
      ...styled({
        color: '#ffff00',
        points: { [chartPointKey('Feb.')]: { color: '#000080' } },
      }),
    };
    // The labels are drawn after the axis, which has some of the same numbers.
    const colorOf = (over: Partial<SheetChart>, text: string) =>
      lay(over).texts.findLast((t) => t.text === text)?.style.color;
    expect(colorOf(over, '100')).toEqual(srgb('#000000'));
    expect(colorOf(over, '20K')).toEqual(srgb('#ffffff'));
    const own = {
      ...over,
      dataLabels: { ...over.dataLabels, text: { color: '#ff0000' } },
    };
    expect(colorOf(own, '100')).toEqual(srgb('#ff0000'));
    expect(colorOf(own, '20K')).toEqual(srgb('#ff0000'));
  });
});

describe('series and points', () => {
  it('styles lines, and the edge of an area', () => {
    const style = {
      lineWidth: 5,
      dash: 'dashDot',
      marker: 'square',
      markerSize: 9,
      smooth: true,
    } as const;
    const line = lay(styled(style, { type: 'line' })).format.plots[0].series[0];
    expect(line).toMatchObject({
      line: { width: 5, dash: 'dashDot' },
      marker: { symbol: 'square', size: 9 },
      smooth: true,
    });
    const [surface, edge] = lay(styled(style, { type: 'area' })).format.plots;
    expect(surface.series[0].line).toBeUndefined();
    expect(edge.series[0].line).toMatchObject({ width: 5 });
    expect(edge.series[0].smooth).toBeUndefined();
  });

  it('outlines markers that have no surface', () => {
    const { marker } = lay(styled({ marker: 'x' }, { type: 'line' })).format
      .plots[0].series[0];
    expect(marker?.line).toMatchObject({ width: 1.5 });
  });

  it('does not make a scatter chart disappear', () => {
    const symbol = (style: ChartSeriesStyle) =>
      lay(styled(style, { type: 'scatter' })).format.plots[0].series[0].marker
        ?.symbol;
    expect(symbol({ marker: 'none' })).toBe('circle');
    expect(symbol({ marker: 'none', trendline: 'linear' })).toBe('none');
  });

  it('colors one bar, dot or point of a line by its category', () => {
    const points = { [chartPointKey('Feb.')]: { color: '#abcdef' } };
    const pointsOf = (type: SheetChart['type']) =>
      lay(styled({ points }, { type })).format.plots.at(-1)!.series[0].points;
    expect(pointsOf('bar')).toEqual([{ index: 1, fill: srgb('#abcdef') }]);
    for (const type of ['line', 'area', 'scatter'] as const) {
      expect(pointsOf(type)).toMatchObject([
        { index: 1, marker: { fill: srgb('#abcdef') } },
      ]);
    }
  });

  it('pulls out one slice', () => {
    const { format } = lay(
      styled(
        { points: { [chartPointKey('Feb.')]: { explode: 30 } } },
        { type: 'pie' },
      ),
    );
    expect(format.plots[0].series[0].points?.map((p) => p.explosion)).toEqual([
      undefined,
      30,
      undefined,
      undefined,
    ]);
  });

  it('draws trend lines once, named after their series, and not on stacks', () => {
    for (const type of ['bar', 'line', 'area', 'scatter'] as const) {
      const { texts, textOf } = lay(
        styled(
          {
            trendline: 'linear',
            trendlineEquation: true,
            trendlineRSquared: true,
          },
          { type },
        ),
      );
      expect(texts.filter((t) => t.text === 'Linear (Revenue)')).toHaveLength(
        1,
      );
      expect(texts.filter((t) => t.text === 'Revenue')).toHaveLength(1);
      expect(texts.some((t) => t.text.startsWith('R² = '))).toBe(true);
      expect(textOf('Cost')).toBeDefined();
    }
    for (const type of ['bar', 'area'] as const) {
      const { textOf } = lay(
        styled(
          { trendline: 'linear' },
          { type, stacking: 'stacked', legendPosition: 'right' },
        ),
      );
      expect(textOf('Linear (Revenue)')).toBeUndefined();
    }
  });

  it('lists no trend line that cannot be drawn', () => {
    const root = makeRoot([
      ['k', 'v'],
      ['a', '-1'],
      ['b', '5'],
      ['c', '7'],
    ]);
    const drawn = (style: ChartSeriesStyle) =>
      !!lay({ sourceRange: 'A1:B4', ...styled(style) }, root).format.plots[0]
        .series[0].trendlines;
    expect(drawn({ trendline: 'exp' })).toBe(false);
    expect(drawn({ trendline: 'poly', trendlineOrder: 6 })).toBe(false);
    expect(drawn({ trendline: 'movingAvg', trendlinePeriod: 200 })).toBe(false);
    expect(drawn({ trendline: 'movingAvg' })).toBe(true);
    expect(drawn({ trendline: 'log' })).toBe(true);
  });

  it('draws error bars once, of a sensible amount', () => {
    const bars = (style: ChartSeriesStyle, more: Partial<SheetChart> = {}) =>
      lay(styled(style, more)).format.plots.flatMap((p) =>
        p.series.flatMap((s) => s.errorBars ?? []),
      );
    expect(bars({ errorBars: 'percent' })).toMatchObject([
      { amount: 'percentage', value: 10 },
    ]);
    expect(
      bars({ errorBars: 'fixed', errorValue: 7 }, { type: 'area' }),
    ).toMatchObject([{ amount: 'fixedVal', value: 7 }]);
    expect(bars({ errorBars: 'stdDev' })).toMatchObject([
      { amount: 'stdDev', value: 1 },
    ]);
    expect(bars({ errorBars: 'fixed' }, { stacking: 'percent' })).toEqual([]);
  });
});

describe('shape of the plot', () => {
  it('takes gap, hole and angle', () => {
    expect(lay({ gapWidth: 0 }).format.plots[0].gapWidth).toBe(0);
    expect(
      lay({ type: 'pie', donut: true, holeSize: 80, firstAngle: 90 }).format
        .plots[0],
    ).toMatchObject({
      holeSize: 80,
      firstAngle: 90,
    });
  });

  it('joins or drops a line over an empty cell', () => {
    const cost = (
      blanks: SheetChart['blanks'],
      type: SheetChart['type'] = 'line',
    ) => {
      const { format } = lay({ type, blanks });
      return [
        format.blanks,
        format.plots.at(-1)!.series[1].points?.map((p) => p.index),
      ];
    };
    expect(cost(undefined)).toEqual([undefined, [3]]);
    expect(cost('gap')).toEqual([undefined, [3]]);
    expect(cost('span')).toEqual(['span', []]);
    expect(cost('zero')).toEqual(['zero', []]);
    // Its surface goes down to zero there.
    expect(cost('span', 'area')).toEqual([undefined, [3]]);
  });
});

describe('parts of a scene', () => {
  it('names series, points and axes as the options do', () => {
    const { scene } = lay({});
    expect(sceneSeriesSource(scene, 1)).toBe('C');
    expect(sceneSeriesSource(scene, 9)).toBe('');
    expect(scenePoint(scene, 1)).toEqual({
      key: chartPointKey('Feb.'),
      label: 'Feb.',
    });
    const pie = lay({ type: 'pie' }).scene;
    expect(sceneSeriesSource(pie, 0)).toBe('B');
    expect(scenePoint(pie, 1)).toEqual({
      key: chartPointKey('Feb.'),
      label: 'Feb.',
    });
    expect(axisFieldOf(scene, { group: 0, side: 'value' })).toBe('valueAxis');
    expect(axisFieldOf(scene, { group: 1, side: 'value' })).toBe('rightAxis');
    expect(axisFieldOf(scene, { group: 1, side: 'category' })).toBe(
      'categoryAxis',
    );
  });

  it('follows the row of a series in rows', () => {
    const { scene, format } = lay({
      seriesInRows: true,
      type: 'line',
      seriesStyles: { '3': { lineWidth: 7 } },
    });
    expect(sceneSeriesSource(scene, 1)).toBe('3');
    expect(format.plots[0].series[1].line?.width).toBe(7);
  });

  it('holds nothing of what is drawn around the canvas', () => {
    const plain = lay({}).scene;
    expect(
      lay({ subtitle: 's', altText: 'a', titleText: { bold: true } }).scene,
    ).toEqual(plain);
  });

  it('draws through any nonsense the document may hold', () => {
    const junk: unknown[] = [
      null,
      'x',
      -1,
      1e308,
      Number.NaN,
      true,
      [],
      ['x'],
      {},
      { a: 1 },
    ];
    for (const type of TYPES) {
      for (const value of junk) {
        const field = {
          title: value,
          min: value,
          max: value,
          majorUnit: value,
          log: value,
          reversed: value,
          labelRotation: value,
          numberFormat: value,
          decimals: value,
          currency: value,
          text: value,
        };
        const over = {
          type,
          showDataLabels: true,
          blanks: value,
          background: value,
          text: { size: value, color: value, font: value },
          legendText: value,
          categoryAxis: field,
          valueAxis: field,
          rightAxis: value,
          dataLabels: { ...field, position: value, content: value },
          seriesStyles: {
            B: {
              lineWidth: value,
              dash: value,
              marker: value,
              markerSize: value,
              trendline: value,
              errorBars: value,
              errorValue: value,
              points: value,
            },
            C: value,
          },
          gapWidth: value,
          holeSize: value,
          firstAngle: value,
        } as unknown as Partial<SheetChart>;
        const { hits, marks } = lay(over);
        expect(hits.length).toBeGreaterThan(0);
        for (const mark of marks) {
          const at =
            mark.kind === 'text'
              ? [mark.x, mark.y]
              : [mark.box.x, mark.box.y, mark.box.w];
          expect(at.every(Number.isFinite)).toBe(true);
        }
      }
    }
  });
});

/** What two people leave who create the same key at once: `ownKeys` throws. */
function unlistable<T extends object>(value: T): T {
  return new Proxy({ ...value, toJSON: () => JSON.stringify(value) }, {
    ownKeys() {
      throw new TypeError("'ownKeys' on proxy: trap returned duplicate entries");
    },
  });
}

it('draws a chart whose styles were created by two people at once', () => {
  const points = { [chartPointKey('Jan')]: { color: '#ff0000' } };
  const styles = { B: unlistable({ color: '#00ff00', points }) };
  const chart = {
    id: 'c',
    type: 'bar',
    sourceTabId: 't',
    sourceRange: 'A1:C5',
    seriesStyles: unlistable({ B: { color: '#00ff00', points } }),
  } as unknown as SheetChart;
  const read = (seriesStyles: unknown) =>
    buildChartScene(makeRoot(), { ...chart, seriesStyles } as SheetChart).options
      .seriesStyles;
  const expected = { B: { color: '#00ff00', points } };
  expect(read(chart.seriesStyles)).toEqual(expected);
  expect(read(styles)).toEqual(expected);
});
