import { describe, expect, it } from 'vitest';
import type { ChartFormat, ChartPlot } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';
import { layoutChart, type ChartHit } from '../../../src/view/canvas/chart-layout';
import { defaultLight } from '../../../src/themes/default-light';

const data: ChartElement['data'] = {
  kind: 'column', categories: ['A', 'B'], legend: 'none',
  series: [{ name: 'r', values: [1, 2] }, { name: 'b', values: [null, 4] }],
};

function lay(plot: Partial<ChartPlot>, code?: string, sparseLabels = false) {
  const hits: ChartHit[] = [];
  const format: ChartFormat = {
    plots: [{ type: 'bar', series: [{ index: 0 }, { index: 1 }], ...plot }],
    axes: [{ category: { type: 'category' }, value: { type: 'value', numberFormat: code } }],
  };
  const marks = layoutChart(data, format, { w: 600, h: 400 }, {
    theme: defaultLight, pxPerPt: 1, measure: (t, s) => t.length * s.px * 0.5,
    number: (v, c) => (c === 'mine' ? `<${v}>` : undefined),
    onPoint: (hit) => hits.push(hit),
    sparseLabels,
  });
  return { hits, texts: marks.flatMap((m) => (m.kind === 'text' ? [m.text] : [])) };
}

describe('what a host of the chart engine can hook into', () => {
  it('formats the values whose code it knows, and leaves the others', () => {
    expect(lay({}, 'mine').texts).toContain('<0>');
    expect(lay({}, '0.0').texts).toContain('0.0');
  });

  it.each(['bar', 'line', 'scatter'] as const)('tells where the values of a %s plot are', (type) => {
    const { hits } = lay({ type });
    expect(hits.map((h) => [h.series, h.point])).toEqual([[0, 0], [0, 1], [1, 1]]);
    for (const h of hits) {
      expect(h.x).toBeGreaterThanOrEqual(h.plot.x);
      expect(h.x).toBeLessThanOrEqual(h.plot.x + h.plot.w);
    }
    // 2 is above 1.
    expect(hits[1].y).toBeLessThan(hits[0].y);
  });

  it('gives bars of one category the same place along its axis', () => {
    const upright = lay({}).hits;
    expect(upright[1].x).toBeCloseTo(upright[2].x);
    const lying = lay({ horizontal: true }).hits;
    expect(lying[1].y).toBeCloseTo(lying[2].y);
    expect(lying[1].x).toBeGreaterThan(lying[0].x);
  });

  it('leaves out labels that would cover others, if asked to', () => {
    // The same two points twice.
    const twice = [{ index: 0, x: [1, 1] }, { index: 0, x: [1, 1] }];
    const labels = (sparse: boolean) =>
      lay({ type: 'scatter', labels: { value: true, numberFormat: '"v"0' }, series: twice }, undefined, sparse).texts.filter((t) => t.startsWith('v'));
    expect(labels(false)).toHaveLength(4);
    expect(labels(true)).toEqual(['v1', 'v2']);
  });

  it('gives slices their angles', () => {
    const { hits } = lay({ type: 'doughnut', holeSize: 50, series: [{ index: 0 }] });
    expect(hits).toHaveLength(2);
    expect(hits[0].slice!.sweep + hits[1].slice!.sweep).toBeCloseTo(Math.PI * 2);
    expect(hits[1].slice!.start).toBeCloseTo(hits[0].slice!.start + hits[0].slice!.sweep);
    expect(hits[0].slice!.inner).toBeCloseTo(hits[0].slice!.outer / 2);
  });
});
