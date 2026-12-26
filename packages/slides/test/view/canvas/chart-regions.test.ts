import { describe, expect, it } from 'vitest';
import type { ChartFormat, ChartPlot } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';
import { layoutChart, type ChartMark, type ChartRegion } from '../../../src/view/canvas/chart-layout';
import { defaultLight } from '../../../src/themes/default-light';

type Data = ChartElement['data'];
type Text = Extract<ChartMark, { kind: 'text' }>;

const LINE = { color: { kind: 'role' as const, role: 'text' as const }, width: 1 };
const base: Data = {
  kind: 'column', categories: ['A', 'B'], legend: 'right', title: 'Sales',
  series: [{ name: 'r', values: [1, 2] }, { name: 'b', values: [null, 0] }],
};
const measure = (t: string, s: { px: number }) => t.length * s.px * 0.5;

function lay(plot: Partial<ChartPlot> = {}, over: Partial<ChartFormat> = {}, own: Partial<Data> = {}, sparseLabels = false) {
  const regions: ChartRegion[] = [];
  const data = { ...base, ...own };
  const format: ChartFormat = {
    plots: [{ type: 'bar', series: data.series.map((_, index) => ({ index })), ...plot }],
    axes: [{
      category: { type: 'category', title: { content: 'Month' } },
      value: { type: 'value', title: { content: 'Won' }, gridlines: LINE },
    }],
    ...over,
  };
  const env = { theme: defaultLight, pxPerPt: 1, measure, sparseLabels };
  const size = { w: 600, h: 400 };
  const marks = layoutChart(data, format, size, { ...env, onRegion: (r) => regions.push(r) });
  expect(layoutChart(data, format, size, env)).toEqual(marks);
  const texts = marks.filter((m): m is Text => m.kind === 'text');
  const of = (part: ChartRegion['part']) => regions.filter((r) => r.part === part);
  return { regions, marks, texts, of, text: (t: string) => texts.find((m) => m.text === t)! };
}

/** Whether both ends of a text are in `box`. */
function holds(box: ChartRegion['box'], t: Text): boolean {
  const w = measure(t.text, t.style);
  const from = t.align === 'left' ? 0 : t.align === 'right' ? -w : -w / 2;
  const rad = ((t.rotation ?? 0) * Math.PI) / 180;
  return [from, from + w].every((d) => {
    const [x, y] = [t.x + d * Math.cos(rad), t.y + d * Math.sin(rad)];
    return x >= box.x - 1e-6 && x <= box.x + box.w + 1e-6 && y >= box.y - 1e-6 && y <= box.y + box.h + 1e-6;
  });
}

describe('onRegion', () => {
  it('tells every part once, from the back to the front', () => {
    const { regions } = lay({ labels: { value: true } });
    expect(regions.map((r) => r.part)).toEqual([
      'title', 'legend', 'legendEntry', 'legendEntry', 'plot', 'bar', 'bar', 'bar',
      'axis', 'axisTitle', 'axis', 'axisTitle', 'label', 'label', 'label',
    ]);
  });

  it('puts a box around what is drawn', () => {
    const { of, text } = lay();
    expect(holds(of('title')[0].box, text('Sales'))).toBe(true);
    const value = of('axis').find((r) => r.axis!.side === 'value')!;
    const category = of('axis').find((r) => r.axis!.side === 'category')!;
    expect(holds(value.box, text('0'))).toBe(true);
    expect(holds(category.box, text('A')) && holds(category.box, text('B'))).toBe(true);
    // Turned upwards, so taller than wide.
    const caption = of('axisTitle').find((r) => r.axis!.side === 'value')!;
    expect(holds(caption.box, text('Won'))).toBe(true);
    expect(caption.box.h).toBeGreaterThan(caption.box.w);
    expect(of('legendEntry').map((r) => r.series)).toEqual([0, 1]);
    expect(holds(of('legendEntry')[1].box, text('b'))).toBe(true);
    expect(holds(of('legend')[0].box, text('b'))).toBe(true);
  });

  it('keeps the side of an axis when bars lie down, and its group', () => {
    const axes = [{ category: { type: 'category' as const }, value: { type: 'value' as const } }];
    const { of, text } = lay({ horizontal: true }, { axes });
    const category = of('axis').find((r) => r.axis!.side === 'category')!;
    expect(holds(category.box, text('A'))).toBe(true);
    expect(category.box.h).toBeGreaterThan(category.box.w);
    const two = lay({}, {
      axes: [axes[0], { category: { type: 'category', hidden: true }, value: { type: 'value', crosses: 'max' } }],
      plots: [{ type: 'bar', series: [{ index: 0 }] }, { type: 'line', axes: 1, series: [{ index: 1 }] }],
    });
    expect(two.of('axis').map((r) => r.axis)).toEqual([
      { group: 0, side: 'value' }, { group: 0, side: 'category' }, { group: 1, side: 'value' },
    ]);
  });

  it('gives bars their rectangle, one of zero included', () => {
    const { of } = lay();
    const bars = of('bar');
    expect(bars.map((r) => [r.series, r.point])).toEqual([[0, 0], [0, 1], [1, 1]]);
    expect(bars[1].box.h).toBeCloseTo(bars[0].box.h * 2);
    expect(bars[2].box.h).toBe(0);
    expect(bars[2].box.w).toBeGreaterThan(0);
  });

  it('tells nothing of what is hidden', () => {
    const { regions } = lay({}, {
      axes: [{ category: { type: 'category', hidden: true, title: { content: 'x' } }, value: { type: 'value', tickLabels: 'none', line: null } }],
      legend: { hidden: [0, 1] },
    }, { title: undefined });
    expect(new Set(regions.map((r) => r.part))).toEqual(new Set(['plot', 'bar']));
  });

  it('leaves the bars between a line and its labels out of the box of the axis', () => {
    const { of, text } = lay({}, {
      axes: [{ category: { type: 'category', tickLabels: 'low' }, value: { type: 'value' } }],
    }, { series: [{ values: [-4, 2] }] });
    const axis = of('axis').find((r) => r.axis!.side === 'category')!;
    const below = of('bar')[0].box;
    expect(holds(axis.box, text('A'))).toBe(true);
    expect(axis.box.y).toBeGreaterThan(below.y + below.h - 1);
  });

  it('tells only the labels that are drawn, turned ones by their turned box', () => {
    const twice = [{ index: 0, x: [1, 1] }, { index: 0, x: [1, 1] }];
    const plot = { type: 'scatter' as const, series: twice, labels: { value: true } };
    expect(lay(plot).of('label')).toHaveLength(4);
    expect(lay(plot, {}, {}, true).of('label').map((r) => r.point)).toEqual([0, 1]);
    const turned = lay({ labels: { value: true, numberFormat: '"a long label "0', text: { rotation: -90 } } });
    for (const { box } of turned.of('label')) expect(box.h).toBeGreaterThan(box.w);
  });

  it('tells the slices of a legend and the labels of a pie', () => {
    const { of } = lay({ type: 'pie', varyColors: true, series: [{ index: 0 }], labels: { percent: true } });
    expect(of('legendEntry').map((r) => [r.series, r.point])).toEqual([[0, 0], [0, 1]]);
    expect(of('label').map((r) => [r.series, r.point])).toEqual([[0, 0], [0, 1]]);
    expect(of('plot')).toHaveLength(1);
    expect(of('axis')).toHaveLength(0);
  });

  it('tells no classes of a histogram as if they were values', () => {
    const { regions } = lay({ type: 'histogram', series: [{ index: 0 }], labels: { value: true } });
    expect(regions.some((r) => r.series !== undefined)).toBe(false);
    expect(regions.some((r) => r.part === 'axis')).toBe(true);
  });
});

describe('turned labels of a horizontal value axis', () => {
  const axes = (rotation?: number, reversed?: boolean): ChartFormat['axes'] =>
    [{ category: { type: 'category' }, value: { type: 'value', reversed, numberFormat: '#,##0" won"', text: { rotation } } }];
  const own = { series: [{ values: [120000, 480000] }], legend: 'none' as const, title: undefined };

  it.each([-90, -45, 30, 90])('turns them by %i degrees and makes room', (rotation) => {
    for (const reversed of [false, true]) {
      const { texts, of } = lay({ horizontal: true }, { axes: axes(rotation, reversed) }, own);
      const turned = texts.filter((t) => t.text.endsWith('won'));
      expect(turned.length).toBeGreaterThan(2);
      expect(turned.every((t) => t.rotation === rotation)).toBe(true);
      const { box } = of('axis').find((r) => r.axis!.side === 'value')!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(600);
      expect(box.y + box.h).toBeLessThanOrEqual(400);
    }
  });

  it('turns those of a scatter plot, and leaves a vertical axis alone', () => {
    const x = { type: 'value' as const, text: { rotation: -45 } };
    const { texts } = lay({ type: 'scatter', series: [{ index: 0, x: [10, 20] }] }, { axes: [{ category: x, value: { ...x } }] }, own);
    expect(texts.some((t) => t.rotation === -45)).toBe(true);
    expect(texts.some((t) => !t.rotation)).toBe(true);
  });
});
