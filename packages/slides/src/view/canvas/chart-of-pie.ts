import type { ChartPaint, ChartPlot, ChartSecondPie } from '../../model/chart';
import {
  largest, linePath, LABEL_GAP, pointsOf, slicePath, sum,
  type ChartLayout, type Point, type Rect, type SliceLabel,
} from './chart-layout';

/** `ST_SecondPieSize` and `ST_GapAmount` when a file states none, percent. */
const SECOND_SIZE = 75;
const GAP = 150;
/** Width of the bar beside a pie, as a share of its height. */
const BAR_WIDTH = 0.5;

/**
 * A pie whose last slice is spread out in a smaller pie, or a bar, beside it.
 * `chart-lower.ts` has chosen the points of that one and added the slice they
 * make up, which faces it.
 */
export function drawOfPie(l: ChartLayout, plot: ChartPlot, { kind, points = [], size = SECOND_SIZE }: ChartSecondPie): void {
  const area = l.roundArea();
  l.box(area, l.format.plotArea ?? {});
  l.env.onRegion?.({ part: 'plot', box: area });
  const s = plot.series[0];
  const look = l.looks.get(s)!;
  const own = pointsOf(s);
  const amounts = look.values.map((v) => Math.abs(v ?? 0));
  const other = amounts.length - 1;
  const second = new Set(points);
  const total = sum(amounts.slice(0, other)) || 1;
  const main = amounts.flatMap((v, i) => (v > 0 && !second.has(i) && i !== other ? [i] : []));

  // In radii of the first pie. The gap is a share of their mean width ([MS-XLS] 2.4.25, `pcGap`).
  const height = (2 * size) / 100;
  const width = kind === 'pie' ? height : height * BAR_WIDTH;
  const gap = (((plot.gapWidth ?? GAP) / 100) * (2 + width)) / 2;
  const { mx, my, explosion } = l.pieParts(plot, area);
  const full = Math.max(1, Math.min((area.w - 2 * mx) / (2 + gap + width), (area.h - 2 * my) / largest([2, height])));
  const r = full / (1 + explosion);
  const cy = area.y + area.h / 2;
  const left = area.x + (area.w - full * (2 + gap + width)) / 2;
  const c1 = { x: left + full, y: cy };
  const box2: Rect = { x: left + full * (2 + gap), y: cy - (height * full) / 2, w: width * full, h: height * full };

  const half = (amounts[other] / total) * Math.PI;
  if (plot.seriesLines) {
    // From the corners of the slice, or the top and foot of the pie when it is more than half of it.
    const a = Math.min(half, Math.PI / 2);
    const from = (dir: 1 | -1) => ({ x: c1.x + r * Math.cos(a), y: cy + dir * r * Math.sin(a) });
    const x = kind === 'pie' ? box2.x + box2.w / 2 : box2.x;
    l.path(
      [...linePath([from(-1), { x, y: box2.y }]), ...linePath([from(1), { x, y: box2.y + box2.h }])],
      area, { line: plot.seriesLines },
    );
  }

  const paint = (i: number): ChartPaint => l.pointPaint(plot, look, i, own);
  const pie = (center: Point, radius: number, start: number, list: readonly number[], whole: number) => {
    let angle = start;
    const labels: (SliceLabel | undefined)[] = [];
    for (const i of list) {
      const part = amounts[i] / whole;
      const sweep = part * 2 * Math.PI;
      const mid = angle + sweep / 2;
      const away = ((own.get(i)?.explosion ?? s.explosion ?? 0) / 100) * radius;
      const c = { x: center.x + Math.cos(mid) * away, y: center.y + Math.sin(mid) * away };
      l.path(slicePath(c, 0, radius, angle, sweep), { x: c.x - radius, y: c.y - radius, w: 2 * radius, h: 2 * radius }, paint(i));
      labels.push(l.sliceLabel(plot, look, own.get(i), i, amounts[i] / total, c, 0, radius, mid, false, undefined, part));
      angle += sweep;
    }
    l.sliceLabels(labels);
  };
  pie(c1, r, half, [...main, other], total);
  if (kind === 'pie') return pie({ x: box2.x + box2.w / 2, y: cy }, r * (height / 2), -Math.PI / 2, points, amounts[other]);

  let y = box2.y;
  for (const i of points) {
    const bar = { ...box2, y, h: (amounts[i] / amounts[other]) * box2.h };
    y += bar.h;
    l.box(bar, paint(i));
    const labels = l.labelOf(plot, look, own.get(i));
    const block = labels && l.sliceBlock(labels, look, i, amounts[i] / total);
    if (!labels || !block) continue;
    const beside = labels.position === 'outEnd' || ((labels.position ?? 'bestFit') === 'bestFit' && (block.w > bar.w || block.h > bar.h));
    l.label(labels, block.lines, block.style, beside ? bar.x + bar.w + block.w / 2 + LABEL_GAP * block.style.px : bar.x + bar.w / 2, bar.y + bar.h / 2, { series: s.index, point: i });
  }
}
