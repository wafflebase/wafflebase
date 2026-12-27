import { describe, expect, it } from 'vitest';
import type { ChartFormat, ChartPlot } from '../../../src/model/chart';
import { readChartData, readChartFormat, writeChartFormat } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';
import { layoutChart, type ChartMark } from '../../../src/view/canvas/chart-layout';
import { categoryScale, valueScale } from '../../../src/view/canvas/chart-scale';
import { defaultLight } from '../../../src/themes/default-light';

type Path = Extract<ChartMark, { kind: 'path' }>;
type Text = Extract<ChartMark, { kind: 'text' }>;

const SIZE = { w: 600, h: 400 };
const measured: string[] = [];
const env = { theme: defaultLight, pxPerPt: 2, measure: (t: string, s: { px: number }) => (measured.push(t), t.length * s.px * 0.5) };
const srgb = (value: string) => ({ kind: 'srgb' as const, value });
const RED = srgb('#FF0000');
const BLUE = srgb('#0000FF');

/** Lays out two plain series, red and blue, as `plot` and `axes` say. */
function lay(plot: Partial<ChartPlot>, over: Partial<ChartFormat> = {}, data: Partial<ChartElement['data']> = {}, office = false): ChartMark[] {
  const full: ChartElement['data'] = {
    kind: 'column', categories: ['A', 'B'], legend: 'none',
    series: [{ name: 'r', values: [1, 2], color: RED }, { name: 'b', values: [3, 4], color: BLUE }],
    ...data,
  };
  const format: ChartFormat = {
    plots: [{ type: 'bar', series: full.series.map((_, index) => ({ index })), ...plot }],
    axes: [{ category: { type: 'category' }, value: { type: 'value' } }],
    ...over,
  };
  return layoutChart(readChartData(full), readChartFormat(writeChartFormat(format))!, SIZE, { ...env, office });
}
const filled = (marks: ChartMark[], value: string): Path[] =>
  marks.filter((m): m is Path => m.kind === 'path' && !!m.fill && 'value' in m.fill && m.fill.value === value);
const texts = (marks: ChartMark[]): string[] => marks.filter((m): m is Text => m.kind === 'text').map((m) => m.text);
const textOf = (marks: ChartMark[], text: string): Text => marks.find((m): m is Text => m.kind === 'text' && m.text === text)!;

describe('layoutChart bars', () => {
  it('lays horizontal bars down', () => {
    const [bar] = filled(lay({ horizontal: true }), '#FF0000');
    expect(bar.box.w).toBeGreaterThan(bar.box.h);
    // The first category is at the bottom.
    const [a, b] = filled(lay({ horizontal: true }), '#FF0000');
    expect(a.box.y).toBeGreaterThan(b.box.y);
  });

  it('grows negative bars down from zero', () => {
    const bars = filled(lay({}, {}, { series: [{ values: [2, -2], color: RED }] }), '#FF0000');
    expect(bars[1].box.y).toBeCloseTo(bars[0].box.y + bars[0].box.h);
    expect(bars[1].box.h).toBeCloseTo(bars[0].box.h);
  });

  it('stacks, and fills the axis at 100%', () => {
    const stacked = lay({ grouping: 'stacked', overlap: 100 });
    const [r, b] = [filled(stacked, '#FF0000')[0], filled(stacked, '#0000FF')[0]];
    expect(b.box.x).toBeCloseTo(r.box.x);
    expect(b.box.y + b.box.h).toBeCloseTo(r.box.y);
    const full = lay({ grouping: 'percentStacked', overlap: 100 });
    const heights = [0, 1].map((i) => filled(full, '#FF0000')[i].box.h + filled(full, '#0000FF')[i].box.h);
    expect(heights[0]).toBeCloseTo(heights[1]);
    expect(texts(full)).toContain('100%');
  });

  it('follows gap width and overlap', () => {
    const [wide] = filled(lay({ gapWidth: 0 }), '#FF0000');
    const [narrow] = filled(lay({ gapWidth: 300 }), '#FF0000');
    // Two bars fill a category without a gap, two of five parts with one.
    expect(wide.box.w / narrow.box.w).toBeCloseTo(2.5);
    const apart = lay({ overlap: -100 });
    expect(filled(apart, '#0000FF')[0].box.x - filled(apart, '#FF0000')[0].box.x).toBeCloseTo(2 * filled(apart, '#FF0000')[0].box.w);
  });

  it('colors one point on its own', () => {
    const marks = lay({ series: [{ index: 0, points: [{ index: 1, fill: srgb('#00FF00') }] }] });
    expect(filled(marks, '#FF0000')).toHaveLength(1);
    expect(filled(marks, '#00FF00')).toHaveLength(1);
  });

  it('writes data labels past the bar, or in it, in their own format', () => {
    const out = lay({ labels: { value: true, numberFormat: '0.0' } });
    const bar = filled(out, '#FF0000')[0].box;
    expect(textOf(out, '1.0').y).toBeLessThan(bar.y);
    const inside = lay({ labels: { value: true, numberFormat: '0.0', position: 'ctr' } });
    const at = filled(inside, '#FF0000')[0].box;
    expect(textOf(inside, '1.0').y).toBeCloseTo(at.y + at.h / 2);
  });
});

describe('layoutChart axes', () => {
  const axes = (value: object, category: object = {}): Partial<ChartFormat> => ({
    axes: [{ category: { type: 'category', ...category }, value: { type: 'value', ...value } }],
  });

  it('takes limits, unit, number format and direction from the axis', () => {
    expect(texts(lay({}, axes({ min: 0, max: 10, majorUnit: 5, numberFormat: '"$"0' })))).toEqual(['$0', '$5', '$10', 'A', 'B']);
    const marks = lay({}, axes({ reversed: true }));
    expect(textOf(marks, '0').y).toBeLessThan(textOf(marks, '4').y);
  });

  it('scales to a hidden axis without drawing it', () => {
    const marks = lay({}, axes({ hidden: true, max: 8 }));
    expect(texts(marks)).toEqual(['A', 'B']);
    const [bar] = filled(marks, '#0000FF').slice(-1);
    // 4 of 8.
    expect(bar.box.y - bar.box.h).toBeLessThan(bar.box.h);
  });

  it('draws gridlines, titles and text only as stated', () => {
    const grid = { color: srgb('#ABCDEF'), width: 1 };
    const has = (marks: ChartMark[]) => marks.some((m) => m.kind === 'path' && JSON.stringify(m).includes('ABCDEF'));
    expect(has(lay({}, axes({ gridlines: grid })))).toBe(true);
    expect(has(lay({}))).toBe(false);
    const marks = lay({}, axes({ title: { content: 'USD' }, text: { size: 8, color: RED } }));
    expect(textOf(marks, 'USD').rotation).toBe(-90);
    expect(textOf(marks, '0').style).toMatchObject({ px: 16, color: RED });
    expect(textOf(marks, 'A').style.px).toBe(20);
  });

  it('gives a second group its own scale on the other side', () => {
    const marks = lay({}, {
      plots: [
        { type: 'bar', series: [{ index: 0 }] },
        { type: 'line', axes: 1, series: [{ index: 1 }] },
      ],
      axes: [
        { category: { type: 'category' }, value: { type: 'value' } },
        { category: { type: 'category', hidden: true }, value: { type: 'value', min: 0, max: 40, numberFormat: '0"x"', crosses: 'max' } },
      ],
    });
    expect(textOf(marks, '40x').x).toBeGreaterThan(filled(marks, '#FF0000')[1].box.x);
    expect(marks.some((m) => m.kind === 'path' && m.line && JSON.stringify(m.line.color) === JSON.stringify(BLUE))).toBe(true);
  });
});

describe('layoutChart other plots', () => {
  it('stands a stacked area on the one before', () => {
    const marks = lay({ type: 'area', grouping: 'stacked' });
    const ys = (p: Path) => p.path.flatMap((c) => ('y' in c ? [c.y] : []));
    const [r, b] = [ys(filled(marks, '#FF0000')[0]), ys(filled(marks, '#0000FF')[0])];
    // The bottom of the second, right to left, is the top of the first.
    expect(b.slice(2)).toEqual([r[1], r[0]]);
  });

  it('cuts a line at a missing value, or joins it', () => {
    const data = { series: [{ values: [1, 2, null, 3, 4], color: RED }], categories: ['a', 'b', 'c', 'd', 'e'] };
    const lines = (blanks?: 'span' | 'zero') =>
      lay({ type: 'line' }, { blanks }, data).filter((m) => m.kind === 'path' && !!m.clip).length;
    expect(lines()).toBe(2);
    expect(lines('span')).toBe(1);
    expect(lines('zero')).toBe(1);
  });

  it('cuts the stated hole out of a doughnut', () => {
    const marks = lay({ type: 'doughnut', holeSize: 60, varyColors: true, series: [{ index: 0 }] }, { axes: [] });
    const slices = marks.filter((m): m is Path => m.kind === 'path');
    expect(slices).toHaveLength(2);
    const radii = slices[0].path.flatMap((c) => (c.c === 'A' ? [c.rx] : []));
    expect(radii[1] / radii[0]).toBeCloseTo(0.6);
    expect(slices[0].fill).not.toEqual(slices[1].fill);
  });

  it('labels pie slices with their share', () => {
    const marks = lay({ type: 'pie', labels: { percent: true, category: true }, series: [{ index: 0 }] }, { axes: [] }, { series: [{ values: [1, 3] }] });
    expect(texts(marks)).toEqual(['A', '25%', 'B', '75%']);
    const comma = lay({ type: 'pie', labels: { percent: true, category: true, separator: ', ' }, series: [{ index: 0 }] }, { axes: [] }, { series: [{ values: [1, 3] }] });
    expect(texts(comma)).toEqual(['A, 25%', 'B, 75%']);
  });

  describe('labels of slices', () => {
    const at = (plot: Partial<ChartPlot>, values: number[], categories = values.map((_, i) => `c${i}`), office = false) =>
      lay({ varyColors: true, series: [{ index: 0 }], ...plot }, { axes: [] }, { categories, series: [{ values }] }, office);
    const all = (marks: ChartMark[]) => marks.filter((m): m is Text => m.kind === 'text');
    const circle = (marks: ChartMark[]) => marks.find((m): m is Path => m.kind === 'path' && m.path.some((c) => c.c === 'A'))!.box;

    it('moves those outside the pie apart', () => {
      for (const extra of [{}, { solid: true }, { firstAngle: 180 }, { second: { kind: 'bar' as const, split: 'pos' as const, at: 4 } }]) {
        const labels = all(at({ type: 'pie', labels: { category: true }, ...extra }, [900, 5, 5, 5, 5, 5, 5, 5, 5]));
        const boxes = labels.map((l) => ({ x: l.x, y: l.y, w: l.text.length * l.style.px * 0.5, h: l.style.px * 1.1 }));
        expect(boxes.length).toBeGreaterThanOrEqual(9);
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
          expect(Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2).toBe(false);
        }));
      }
    });

    it('rounds shares to whole percents that add up to 100', () => {
      const percents = (values: number[], type: 'pie' | 'doughnut' = 'pie', office = true) =>
        texts(at({ type, labels: { percent: true } }, values, undefined, office));
      expect(percents([1421, 621, 624, 89, 298, 164])).toEqual(['44%', '19%', '20%', '3%', '9%', '5%']);
      expect(percents([1, 1, 1], 'doughnut')).toEqual(['34%', '33%', '33%']);
      expect(percents([0, 0])).toEqual([]);
      // Each by itself in a chart that is not from Office.
      expect(percents([1, 1, 1], 'doughnut', false)).toEqual(['33%', '33%', '33%']);
    });

    it('keeps one outside the pie in the chart', () => {
      const labels = all(at({ type: 'pie', labels: { value: true, category: true, position: 'outEnd' } }, [1, 1, 1, 1], ['a', 'b', 'c', 'd'].map((c) => c.repeat(40))));
      for (const l of labels) expect(Math.abs(l.x - 300) + (l.text.length * l.style.px) / 4).toBeLessThanOrEqual(Math.max(300, (l.text.length * l.style.px) / 4) + 0.01);
    });

    it('leaves room for one that does not fit its slice', () => {
      const marks = at({ type: 'pie', labels: { percent: true } }, [1, 9, 90]);
      const [label] = all(marks);
      expect(label.text).toBe('1%');
      expect(label.y - label.style.px / 2).toBeGreaterThanOrEqual(0);
      expect(circle(marks).y).toBeGreaterThan(label.y);
      // Nothing stands out, nothing is taken.
      expect(circle(at({ type: 'pie', labels: { percent: true } }, [1, 1])).w).toBeGreaterThan(circle(marks).w);
    });

    it('counts a move by hand from outside the pie, whatever would fit', () => {
      const moved = (offset: { x: number; y: number }) =>
        textOf(at({ type: 'pie', series: [{ index: 0, labels: { value: true }, points: [{ index: 0, labels: { value: true, offset } }] }] }, [6, 4]), '6');
      const marks = at({ type: 'pie', labels: { value: true, position: 'outEnd' } }, [6, 4]);
      expect(moved({ x: -0.1, y: 0 }).x).toBeGreaterThan(circle(marks).x + circle(marks).w - 60);
      expect(moved({ x: 0, y: 0 }).x - moved({ x: -0.1, y: 0 }).x).toBeCloseTo(60);
    });

    it('wraps a long one at a fifth of the chart, never through a word', () => {
      const names = ['one two three four', 'Unbreakablelongwordindeed yes'];
      const of = (office: boolean) => texts(at({ type: 'pie', labels: { category: true } }, [1, 1], names, office));
      expect(of(false)).toEqual(names);
      const words = of(true);
      expect(words.length).toBeGreaterThan(3);
      expect(words.join(' ')).toBe('one two three four Unbreakablelongwordindeed yes');
      expect(words).toContain('Unbreakablelongwordindeed');
    });

    it('draws a line to one far outside, if the chart has them', () => {
      const lines = (leaderLines: typeof LEADER | undefined, x: number) =>
        at({ type: 'pie', labels: { value: true, leaderLines }, series: [{ index: 0, points: [{ index: 0, labels: { value: true, offset: { x, y: 0 } } }] }] }, [1, 3])
          .filter((m) => m.kind === 'path' && JSON.stringify(m.line?.color ?? null).includes('#FF0000')).length;
      const LEADER = { color: RED, width: 1 };
      expect([lines(LEADER, 0.2), lines(LEADER, 0), lines(LEADER, -0.2), lines(undefined, 0.2)]).toEqual([1, 0, 0, 0]);
    });

    it('keeps those of a doughnut in the ring', () => {
      const marks = at({ type: 'doughnut', holeSize: 50, labels: { value: true, position: 'bestFit' } }, [1, 2, 3]);
      const { x, y, w } = circle(marks);
      for (const l of all(marks)) expect(Math.hypot(l.x - x - w / 2, l.y - y - w / 2)).toBeCloseTo(w * 0.375);
    });
  });

  it('places scatter points by both values and sizes bubbles by area', () => {
    const axes = [{ category: { type: 'value' as const, min: 0, max: 10 }, value: { type: 'value' as const, min: 0, max: 10 } }];
    const data = { series: [{ values: [5, 5], color: RED }], categories: [] };
    const bubbles = filled(lay({ type: 'bubble', series: [{ index: 0, x: [2, 8], sizes: [1, 4] }] }, { axes }, data), '#FF0000');
    expect(bubbles[1].box.w / bubbles[0].box.w).toBeCloseTo(2);
    const dots = filled(lay({ type: 'scatter', series: [{ index: 0, x: [2, 8], line: null, marker: { symbol: 'circle' } }] }, { axes }, data), '#FF0000');
    expect(dots).toHaveLength(2);
    expect(dots[1].box.x).toBeGreaterThan(dots[0].box.x);
  });

  it('closes radar polygons over every category', () => {
    const data = { categories: ['a', 'b', 'c'], series: [{ values: [1, 2, 3], color: RED }] };
    const marks = lay({ type: 'radar', filled: true }, {}, data);
    const [polygon] = filled(marks, '#FF0000');
    expect(polygon.path).toHaveLength(4);
    expect(texts(marks)).toEqual(expect.arrayContaining(['a', 'b', 'c']));
  });
});

describe('layoutChart legend and title', () => {
  it('puts the legend where the file says and none when it says none', () => {
    expect(texts(lay({}))).not.toContain('r');
    expect(textOf(lay({}, {}, { legend: 'left' }), 'r').x).toBeLessThan(100);
    expect(textOf(lay({}, {}, { legend: 'bottom' }), 'r').y).toBeGreaterThan(350);
    expect(textOf(lay({}, { legend: { corner: true } }, { legend: 'right' }), 'r').y).toBeLessThan(50);
    expect(texts(lay({}, { legend: { hidden: [0] } }, { legend: 'right' }))).not.toContain('r');
  });

  it('writes the title above the plot in its own style', () => {
    const title = textOf(lay({}, { title: { text: { size: 24, bold: false } } }, { title: 'Sales' }), 'Sales');
    expect(title).toMatchObject({ x: 300, style: { px: 48, bold: false } });
  });
});

describe('layoutChart bounds', () => {
  it('stays finite and small for the worst stored chart', () => {
    measured.length = 0;
    const name = 'w '.repeat(500);
    const marks = lay(
      { type: 'line', labels: { value: true, category: true } },
      { axes: [{ category: { type: 'category', labelInterval: 1 }, value: { type: 'value', majorUnit: 1e-9, min: -1e300, max: 1e300 } }] },
      { categories: new Array(40_000).fill(name), series: [{ values: new Array(40_000).fill(1e300) }], legend: 'right', title: name },
    );
    expect(marks.length).toBeLessThan(80_000);
    expect(measured.length).toBeLessThan(500_000);
    for (const m of marks) if (m.kind === 'text') expect(Number.isFinite(m.x + m.y)).toBe(true);
  });

  it('draws nothing in an empty frame, and survives no data', () => {
    expect(layoutChart(readChartData({} as never), readChartFormat('{"plots":[{"type":"pie"}]}')!, { w: 0, h: 5 }, env)).toEqual([]);
    for (const type of ['bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'bubble', 'radar'] as const) {
      expect(() => lay({ type }, {}, { categories: [], series: [] })).not.toThrow();
      expect(() => lay({ type }, {}, { categories: [], series: [{ values: [null] }] })).not.toThrow();
    }
  });
});

describe('valueScale', () => {
  const scale = (lo: number, hi: number, axis = {}, maxSteps = 10) => valueScale(lo, hi, axis, { maxSteps });
  it('starts at zero unless the values lie close together', () => {
    expect(scale(20, 95).min).toBe(0);
    expect(scale(20, 95)).toMatchObject({ max: 100 });
    expect(scale(95, 100).min).toBeGreaterThan(0);
    expect(scale(-5, 10).ticks).toContain(0);
  });
  it('spaces powers evenly on a logarithmic axis', () => {
    const log = scale(12, 2400, { logBase: 10 });
    expect(log.ticks).toEqual([10, 100, 1000, 10_000]);
    expect(log.at(100)).toBeCloseTo(1 / 3);
    expect(log.at(-1)).toBeNaN();
  });
  it('bounds the ticks of any unit', () => {
    expect(scale(0, 1e9, { majorUnit: 1e-9 }).ticks.length).toBeLessThan(20);
    expect(scale(0, 1, { min: 5 }).max).toBeGreaterThan(5);
  });
});

it('stands dates where they are', () => {
  // January, February and April 2021.
  const scale = categoryScale(3, { type: 'date', dates: [44197, 44228, 44287] }, true);
  expect(scale.at(2) - scale.at(1)).toBeCloseTo(2 * (scale.at(1) - scale.at(0)));
});
