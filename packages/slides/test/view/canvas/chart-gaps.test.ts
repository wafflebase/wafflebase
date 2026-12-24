import { describe, expect, it } from 'vitest';
import { readChartData, readChartFormat, writeChartFormat, type ChartFormat, type ChartPlot } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';
import { picturesOf } from '../../../src/model/picture';
import { defaultLight } from '../../../src/themes/default-light';
import { layoutChart, type ChartMark } from '../../../src/view/canvas/chart-layout';
import { reducesDepth } from '../../../src/view/canvas/chart-deep';

type Path = Extract<ChartMark, { kind: 'path' }>;
type Text = Extract<ChartMark, { kind: 'text' }>;

const SIZE = { w: 600, h: 400 };
const env = { theme: defaultLight, pxPerPt: 2, measure: (t: string, s: { px: number }) => t.length * s.px * 0.5 };
const RED = { kind: 'srgb' as const, value: '#FF0000' };
const LINE = { color: { kind: 'srgb' as const, value: '#123456' }, width: 1 };
const AXES = [{ category: { type: 'category' as const }, value: { type: 'value' as const } }];

function lay(format: Partial<ChartFormat>, data: Partial<ChartElement['data']> = {}): ChartMark[] {
  const full: ChartElement['data'] = { kind: 'pie', categories: [], series: [{ values: [1] }], legend: 'none', ...data };
  return layoutChart(readChartData(full), readChartFormat(writeChartFormat({ plots: [], axes: [], ...format }), full.pictures)!, SIZE, env);
}
const paths = (marks: ChartMark[]): Path[] => marks.filter((m): m is Path => m.kind === 'path');
const slices = (marks: ChartMark[]): Path[] => paths(marks).filter((m) => m.fill && m.path.some((c) => c.c === 'A'));
const texts = (marks: ChartMark[]): Text[] => marks.filter((m): m is Text => m.kind === 'text');

describe('a pie of pie', () => {
  const data = { categories: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], series: [{ values: [40, 20, 10, 10, 8, 7, 5] }] };
  const plot = (second: ChartPlot['second'], over: Partial<ChartPlot> = {}): Partial<ChartFormat> =>
    ({ plots: [{ type: 'pie', varyColors: true, labels: { category: true, percent: true, separator: ' ', position: 'ctr' }, series: [{ index: 0 }], second, ...over }] });
  const inSecond = (marks: ChartMark[]) => {
    const all = slices(marks);
    const right = Math.max(...all.map((s) => s.box.x));
    return all.filter((s) => s.box.x === right).length;
  };

  it('moves the last third of the points, rounded up, unless told otherwise', () => {
    const marks = lay(plot({ kind: 'pie' }), data);
    // Four slices and what the three others add up to; then those three.
    expect(slices(marks)).toHaveLength(8);
    expect(inSecond(marks)).toBe(3);
    expect(texts(marks).map((t) => t.text)).toContain('Other 20%');
    // Shares are of the whole, not of the second pie.
    expect(texts(marks).map((t) => t.text)).toContain('G 5%');
  });

  it.each([
    [{ split: 'pos', at: 2 }, 2],
    [{ split: 'val', at: 10 }, 3],
    [{ split: 'percent', at: 8 }, 2],
    [{ split: 'cust', points: [0, 6, 99] }, 2],
  ] as const)('splits by %j', (split, count) => {
    expect(inSecond(lay(plot({ kind: 'pie', ...split, ...('points' in split && { points: [...split.points] }) } as ChartPlot['second']), data))).toBe(count);
  });

  it('leaves room for labels that may go beside a slice', () => {
    const labels = { category: true, percent: true, separator: ' ' };
    for (const second of [{ kind: 'pie' }, { kind: 'bar' }] as const) {
      const marks = lay(plot(second, { labels }), { ...data, categories: data.categories.map((c) => `${c} name`) });
      for (const t of texts(marks)) {
        const half = (t.text.length * t.style.px * 0.5) / 2;
        expect(t.x - half).toBeGreaterThanOrEqual(0);
        expect(t.x + half).toBeLessThanOrEqual(SIZE.w);
      }
    }
  });

  it('sizes the second one, and leaves a gap of their average width between them', () => {
    const all = slices(lay(plot({ kind: 'pie', size: 50 }, { gapWidth: 100, labels: undefined }), data)).map((s) => s.box);
    const first = all.find((b) => b.w === Math.max(...all.map((x) => x.w)))!;
    const second = all.find((b) => b.w === Math.min(...all.map((x) => x.w)))!;
    expect(second.w / first.w).toBeCloseTo(0.5);
    expect(second.x - (first.x + first.w)).toBeCloseTo((first.w + second.w) / 2);
  });

  it('stands a bar instead of the second pie, joined by lines', () => {
    const marks = lay(plot({ kind: 'bar' }, { seriesLines: LINE }), data);
    expect(slices(marks)).toHaveLength(5);
    const lines = paths(marks).filter((m) => m.line && typeof m.line.color === 'object' && 'value' in m.line.color && m.line.color.value === '#123456');
    expect(lines.flatMap((m) => m.path)).toHaveLength(4);
  });

  it('does not list the slice of the others, nor draw a second pie of nothing', () => {
    const marks = lay(plot({ kind: 'pie' }, { labels: undefined }), { ...data, legend: 'right' });
    expect(texts(marks).map((t) => t.text)).toEqual(data.categories);
    expect(slices(lay(plot({ kind: 'pie', split: 'val', at: 0 }), data))).toHaveLength(7);
  });

  it('survives anything stored', () => {
    for (const second of [{ kind: 'pie', split: 'cust' }, { kind: 'bar', size: -1, at: 1e300, split: 'pos' }, { kind: 'nope' }, 7]) {
      expect(() => lay(plot(second as never), data)).not.toThrow();
      expect(() => lay(plot(second as never), { series: [{ values: [] }] })).not.toThrow();
    }
  });
});

describe('the caption of display units', () => {
  const data = { kind: 'column' as const, categories: ['a'], series: [{ values: [5000] }] };
  const chart = (value: object) => lay({ plots: [{ type: 'bar', series: [{ index: 0 }] }], axes: [{ ...AXES[0], value: { type: 'value', ...value } }] }, data);
  it('names the unit beside the end of its axis', () => {
    const marks = chart({ displayUnit: 1000, unitLabel: {} });
    const caption = texts(marks).find((t) => t.text === 'Thousands')!;
    const ticks = texts(marks).filter((t) => /^\d/.test(t.text));
    expect(caption.rotation).toBe(-90);
    expect(caption.x).toBeLessThan(Math.min(...ticks.map((t) => t.x - t.text.length * 10)));
    expect(caption.y).toBeLessThan(200);
    expect(texts(chart({ displayUnit: 1000 })).map((t) => t.text)).not.toContain('Thousands');
  });
  it('shows a factor without a name, and typed words', () => {
    expect(texts(chart({ displayUnit: 500, unitLabel: {} })).map((t) => t.text)).toContain('x 500');
    expect(texts(chart({ displayUnit: 500, unitLabel: { content: 'boxes' } })).map((t) => t.text)).toContain('boxes');
  });
  it('is there in a chart with depth too', () => {
    const marks = lay({ plots: [{ type: 'bar', solid: true, series: [{ index: 0 }] }], axes: [{ ...AXES[0], value: { type: 'value', displayUnit: 1000, unitLabel: {} } }] }, data);
    expect(texts(marks).map((t) => t.text)).toContain('Thousands');
  });
});

describe('automatic limits of a histogram', () => {
  it('puts what is three deviations from the mean into classes of its own', () => {
    const values = [...Array.from({ length: 50 }, (_, i) => 10 + (i % 5)), 500];
    const marks = lay({ plots: [{ type: 'histogram', bins: { overflow: 'auto', underflow: 'auto' }, series: [{ index: 0 }] }], axes: AXES }, { kind: 'column', series: [{ values }] });
    const names = texts(marks).map((t) => t.text).join('|');
    const m = values.reduce((a, b) => a + b, 0) / values.length;
    const s = Math.sqrt(values.reduce((a, b) => a + (b - m) ** 2, 0) / (values.length - 1));
    expect(names).toContain(`> ${Number((m + 3 * s).toPrecision(6))}`);
    expect(names).toContain(`≤ ${Number((m - 3 * s).toPrecision(6))}`);
  });
});

describe('pictures in a chart', () => {
  const pictures = [{ src: '/a.png' }];
  const FILL = { ...RED, paint: { kind: 'picture', at: 0 } } as never;
  const chart = (series: object, over: Partial<ChartFormat> = {}) =>
    lay({ plots: [{ type: 'bar', series: [{ index: 0, ...series }] }], axes: AXES, ...over }, { kind: 'column', categories: ['a'], series: [{ values: [4] }], pictures });
  const pictured = (marks: ChartMark[]) => paths(marks).filter((m) => (m.fill as { paint?: { src?: string } })?.paint?.src === '/a.png');

  it('fills a bar with one, stretched or stacked', () => {
    const [bar] = pictured(chart({ fill: FILL }));
    expect((bar.fill as { paint: object }).paint).toEqual({ kind: 'picture', src: '/a.png' });
    const [stacked] = pictured(chart({ fill: FILL, picture: { stack: 'stack', w: 20, h: 10 } }));
    const { tile } = (stacked.fill as { paint: { tile: { w: number; h: number; align: string } } }).paint;
    expect(tile.w).toBeCloseTo(stacked.box.w);
    expect(tile.h).toBeCloseTo(stacked.box.w / 2);
    expect(tile.align).toBe('bl');
    const [scaled] = pictured(chart({ fill: FILL, picture: { stack: 'scale', unit: 2, w: 20, h: 10 } }));
    expect((scaled.fill as { paint: { tile: { h: number } } }).paint.tile.h).toBeCloseTo(scaled.box.h / 2);
  });

  it('draws a marker as one, at its own size', () => {
    const marks = lay({ plots: [{ type: 'line', series: [{ index: 0, marker: { symbol: 'picture', fill: FILL, line: null, picture: { w: 30, h: 20 } } }] }], axes: AXES },
      { kind: 'line', categories: ['a'], series: [{ values: [4] }], pictures });
    expect(pictured(marks)[0].box).toMatchObject({ w: 30, h: 20 });
    // Its key in the legend is no taller than the text.
    const keyed = lay({ plots: [{ type: 'line', series: [{ index: 0, marker: { symbol: 'picture', fill: FILL, line: null, picture: { w: 300, h: 200 } } }] }], axes: AXES, legend: {} },
      { kind: 'line', categories: ['a'], series: [{ name: 'S', values: [4] }], pictures, legend: 'bottom' });
    const [key] = pictured(keyed).map((m) => m.box).sort((a, b) => a.w - b.w);
    expect(key.h).toBeLessThanOrEqual(texts(keyed).find((t) => t.text === 'S')!.style.px);
    expect(key.w / key.h).toBeCloseTo(1.5);
  });

  it('lays it on the faces of a solid that ask for it', () => {
    const view3d = { rotX: 15, rotY: 20, rightAngles: true };
    const solid = (picture?: object) => lay(
      { plots: [{ type: 'bar', solid: true, series: [{ index: 0, fill: FILL, picture } as never] }], axes: AXES, view3d },
      { kind: 'column', categories: ['a'], series: [{ values: [4] }], pictures });
    expect(pictured(solid())).toHaveLength(3);
    expect(pictured(solid({ sides: false, end: false }))).toHaveLength(1);
  });

  it('paints the color for one that is not there, and lists those that are', () => {
    for (const paint of [{ kind: 'picture', at: 7 }, { kind: 'picture', at: '__proto__' }, { kind: 'picture' }]) {
      const marks = lay({ plots: [{ type: 'bar', series: [{ index: 0, fill: { ...RED, paint } as never }] }], axes: AXES }, { kind: 'column', series: [{ values: [4] }], pictures });
      expect(pictured(marks)).toHaveLength(0);
    }
    const el = (data: object) => ({ id: 'c', type: 'chart', frame: {}, data } as never);
    expect(picturesOf([el({ pictures })])).toEqual(pictures);
    expect(picturesOf([el({ pictures })])[0]).toBe(pictures[0]);
    expect(picturesOf([el({ pictures: 'x' }), el({ pictures: [null, { src: 3 }] }), el({})])).toEqual([]);
  });
});

describe('charts too large for their depth', () => {
  const data = (n: number) => ({ kind: 'column' as const, categories: [], series: [{ values: Array.from({ length: n }, () => 1) }] });
  it('are told apart from those drawn whole', () => {
    const solid: ChartFormat = { plots: [{ type: 'bar', solid: true, series: [{ index: 0 }] }], axes: AXES };
    expect(reducesDepth(data(5000), solid)).toBe(false);
    expect(reducesDepth(data(5001), solid)).toBe(true);
    expect(reducesDepth(data(5001), { ...solid, plots: [{ ...solid.plots[0], solid: undefined }] })).toBe(false);
    const surface = (n: number) => ({ plots: [{ type: 'surface' as const, series: Array.from({ length: n }, (_, index) => ({ index })) }], axes: AXES });
    const grid = (n: number) => ({ ...data(0), series: Array.from({ length: n }, () => ({ values: Array.from({ length: n }, (_, i) => i) })) });
    expect(reducesDepth(grid(20), surface(20))).toBe(false);
    expect(reducesDepth(grid(150), surface(150))).toBe(true);
  });
});
