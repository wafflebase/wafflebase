import { describe, expect, it } from 'vitest';
import { autoChartColor, readChartData, readChartFormat, writeChartFormat, type ChartFormat, type ChartPlot } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';
import { resolveColor } from '../../../src/model/theme';
import { defaultLight } from '../../../src/themes/default-light';
import { layoutChart, OFFICE, type ChartMark } from '../../../src/view/canvas/chart-layout';

type Path = Extract<ChartMark, { kind: 'path' }>;
type Text = Extract<ChartMark, { kind: 'text' }>;

// One px is one point, and a letter half an em.
const ENV = { theme: defaultLight, pxPerPt: 1, measure: (t: string, s: { px: number }) => t.length * s.px * 0.5 };
const RED = { kind: 'srgb' as const, value: '#FF0000' };
const LINE = { color: { kind: 'srgb' as const, value: '#00FF00' }, width: 1 };

function lay(plot: Partial<ChartPlot>, over: Partial<ChartFormat> = {}, data: Partial<ChartElement['data']> = {}, office = true, size = { w: 300, h: 235 }): ChartMark[] {
  const full: ChartElement['data'] = {
    kind: 'column', categories: ['A', 'B'], legend: 'none', series: [{ name: 'r', values: [1, 5], color: RED }], ...data,
  };
  const format: ChartFormat = {
    plots: [{ type: 'bar', series: full.series.map((_, index) => ({ index })), ...plot }],
    axes: [{ category: { type: 'category' }, value: { type: 'value', gridlines: LINE } }],
    text: { size: 10 },
    ...over,
  };
  return layoutChart(readChartData(full), readChartFormat(writeChartFormat(format))!, size, { ...ENV, office });
}
const texts = (marks: ChartMark[]) => marks.filter((m): m is Text => m.kind === 'text').map((m) => m.text);
const numbers = (marks: ChartMark[]) => texts(marks).filter((t) => /^[\d.]+$/.test(t)).map(Number);
const paths = (marks: ChartMark[]) => marks.filter((m): m is Path => m.kind === 'path');
const grid = (marks: ChartMark[]) => paths(marks).filter((m) => JSON.stringify(m.line?.color)?.includes('#00FF00'));

describe('the automatic layout of PowerPoint', () => {
  it('leaves the same points around the plot at any size', () => {
    for (const size of [{ w: 300, h: 235 }, { w: 900, h: 500 }]) {
      const boxes = grid(lay({}, {}, {}, true, size)).map((m) => m.box);
      expect(Math.max(...boxes.map((b) => b.x + b.w))).toBeCloseTo(size.w - OFFICE.edge, 0);
    }
  });

  it('steps the numbers no closer than a line and a quarter, and at most ten times', () => {
    const steps = (h: number) => numbers(lay({}, {}, {}, true, { w: 300, h })).length - 1;
    expect(steps(500)).toBeLessThanOrEqual(10);
    expect(steps(235)).toBeGreaterThan(steps(90));
  });

  it('ends at the data where the kind of chart has no room above it', () => {
    const top = (type: ChartPlot['type'], solid = false) => Math.max(...numbers(lay({ type, ...(solid && { solid }) })));
    expect(top('bar')).toBeGreaterThan(5);
    expect(top('bar', true)).toBe(5);
    expect(top('radar')).toBe(5);
  });

  it('starts a logarithmic axis at 1 when the data is far from it', () => {
    const axes = [{ category: { type: 'category' as const }, value: { type: 'value' as const, logBase: 10 } }];
    const series = [{ values: [12, 900], color: RED }];
    expect(Math.min(...numbers(lay({}, { axes }, { series })))).toBe(1);
    expect(Math.min(...numbers(lay({}, { axes }, { series }, false)))).toBe(10);
  });

  it('is not what a sheet gets', () => {
    expect(lay({}, {}, {}, false)).not.toEqual(lay({}));
  });
});

describe('light on solid charts', () => {
  const VIEW = { rotX: 15, rotY: 20, rightAngles: true };
  it('is full in front, less on the sides', () => {
    const colors = new Set(paths(lay({ solid: true }, { view3d: VIEW })).flatMap((m) => (m.fill && 'value' in m.fill ? [m.fill.value.toLowerCase()] : [])));
    expect(colors).toContain('#ff0000');
    // Two more faces, both darker.
    expect(colors.size).toBe(3);
    for (const c of colors) expect(c.slice(3)).toBe('0000');
  });

  it('shades the pieces of a surface one by one, and lights none of them past white', () => {
    const series = [[0, 4, 1], [2, 6, 0], [5, 1, 3]].map((values) => ({ values }));
    const marks = lay({ type: 'surface', solid: true, bands: [{ index: 0, fill: RED }] }, { view3d: { rotX: 25, rotY: 30 } }, { categories: ['A', 'B', 'C'], series });
    const reds = paths(marks).flatMap((m) => (m.fill && 'value' in m.fill && /^#..0000$/i.test(m.fill.value) ? [m.fill.value] : []));
    expect(new Set(reds).size).toBeGreaterThan(1);
    expect(marks.every((m) => m.kind !== 'path' || !m.fill || !('value' in m.fill) || /^#[0-9a-f]{6}$/i.test(m.fill.value))).toBe(true);
  });
});

describe('autoChartColor without a palette', () => {
  const office = { ...defaultLight, colors: { ...defaultLight.colors, accent1: '#4472C4', accent2: '#ED7D31' } };
  const hex = (i: number, of?: number) => resolveColor(autoChartColor(i, of), office).toUpperCase();
  it('goes from shades to tints of the accents', () => {
    expect(hex(0, 5)).toBe('#4472C4');
    expect([hex(0, 8), hex(1, 8), hex(6, 8), hex(7, 8)]).toEqual(['#3B65AE', '#D36E2A', '#90A2D4', '#F1A88B']);
    // The middle of three rounds is plain.
    expect(hex(6, 12)).toBe('#4472C4');
  });

  it('is for charts that say so', () => {
    const data = { categories: [...'ABCDEFGH'], series: [{ values: [1, 1, 1, 1, 1, 1, 1, 1] }] };
    const slice = (shades?: true) => JSON.stringify(paths(lay({ type: 'pie', varyColors: true }, { shades }, data))[1].fill);
    expect(slice()).not.toContain('shade');
    expect(slice(true)).toContain('shade 76667');
  });
});
