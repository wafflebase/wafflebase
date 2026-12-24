import { autoChartColor, type ChartPaint, type ChartPlot } from '../../model/chart';
import type { ThemeColor } from '../../model/theme';
import { LINE_HEIGHT, MAX_LABELS, slicePath, sum, type ChartLayout, type Rect, type SeriesLook } from './chart-layout';

/** Treemaps and sunbursts: a tree of categories whose leaves have the values. */
interface Node {
  name: string;
  value: number;
  children: Node[];
  /** Row of the first leaf below it, which is what a file's points name. */
  row: number;
  /** The branch it belongs to, which colors it. */
  branch: number;
  depth: number;
}

const BORDER: ThemeColor = { kind: 'role', role: 'background' };
const LABEL: ThemeColor = { kind: 'role', role: 'background' };
/** Office's borders between tiles and rings, in points. */
const BORDER_PT = 1;
/** Slices and tiles past this are thinner than a pixel. */
const MAX_NODES = 5_000;
/** Radius of the empty middle of a sunburst, in rings. */
const MIDDLE = 0.5;

function treeOf(l: ChartLayout, plot: ChartPlot, look: SeriesLook): Node[] {
  const levels = (plot.levels ?? []).map((level) => {
    let [at, name] = [0, ''];
    return (i: number) => {
      while (level[at]?.index <= i) name = level[at++].label;
      return name;
    };
  });
  const root: Node = { name: '', value: 0, children: [], row: 0, branch: 0, depth: -1 };
  const known = new Map<Node, Map<string, Node>>();
  let count = 0;
  look.values.forEach((v, row) => {
    // The outermost level is the last one.
    const path = [...levels.map((name) => name(row)).reverse(), l.data.categories[row] ?? ''];
    if (v === null || !(v > 0)) return;
    while (path.length > 1 && !path[path.length - 1]) path.pop();
    let node = root;
    for (const [depth, name] of path.entries()) {
      const siblings = known.get(node) ?? new Map<string, Node>();
      known.set(node, siblings);
      let next = siblings.get(name);
      if (!next) {
        if (count++ >= MAX_NODES) return;
        next = { name, value: 0, children: [], row, branch: depth === 0 ? node.children.length : node.branch, depth };
        siblings.set(name, next);
        node.children.push(next);
      }
      next.value += v;
      node = next;
    }
  });
  const order = (nodes: Node[]) => {
    nodes.sort((a, b) => b.value - a.value);
    nodes.forEach((n) => order(n.children));
  };
  order(root.children);
  return root.children;
}

function paintOf(l: ChartLayout, look: SeriesLook, tops: Node[], node: Node): ChartPaint {
  const points = look.series.points ?? [];
  const top = tops.find((t) => t.branch === node.branch)!;
  const own = points.find((p) => p.index === node.row) ?? points.find((p) => p.index === top.row);
  return {
    fill: own?.fill !== undefined ? own.fill : (look.series.fill ?? autoChartColor(node.branch)),
    line: own?.line !== undefined ? own.line : l.line(look.series.line, BORDER, BORDER_PT),
  };
}

/** What a tile or slice says: its name, its value, or both. */
function words(l: ChartLayout, plot: ChartPlot, look: SeriesLook, node: Node): { lines: string[]; style: ReturnType<ChartLayout['style']>; w: number; h: number } | undefined {
  const labels = l.labelOf(plot, look, look.series.points?.find((p) => p.index === node.row));
  if (!labels) return undefined;
  const leaf = { ...look, values: [node.value], series: { ...look.series, x: undefined, sizes: undefined } };
  const own = node.children.length > 0 ? { ...labels, value: false, category: true, series: false } : labels;
  const parts = l.labelText({ ...own, category: false }, leaf, 0, undefined);
  const text = [own.category ? node.name : '', parts].filter(Boolean).join(own.separator ?? ', ');
  const block = l.labelBlock({ ...labels, text: { ...labels.text, color: labels.text?.color ?? LABEL } }, text);
  return block;
}

/** `nodes` as rows of rectangles close to squares (Bruls, Huizing, van Wijk: "Squarified Treemaps"). */
export function squarify(values: readonly number[], area: Rect): Rect[] {
  const total = sum(values);
  const out: Rect[] = [];
  let { x, y, w, h } = area;
  const scale = total > 0 ? (w * h) / total : 0;
  const worst = (row: number[], side: number) => {
    const s = sum(row);
    return row.reduce((m, v) => Math.max(m, (side * side * v) / (s * s), (s * s) / (side * side * v)), 0);
  };
  for (let i = 0; i < values.length; ) {
    const side = Math.min(w, h);
    const row = [values[i] * scale];
    let ratio = worst(row, side);
    while (i + row.length < values.length) {
      const longer = [...row, values[i + row.length] * scale];
      const next = worst(longer, side);
      if (next > ratio) break;
      ratio = next;
      row.push(longer[longer.length - 1]);
    }
    const thick = side > 0 ? sum(row) / side : 0;
    let along = 0;
    for (const v of row) {
      const length = thick > 0 ? v / thick : 0;
      out.push(w >= h ? { x, y: y + along, w: thick, h: length } : { x: x + along, y, w: length, h: thick });
      along += length;
    }
    if (w >= h) [x, w] = [x + thick, w - thick];
    else [y, h] = [y + thick, h - thick];
    i += row.length;
  }
  return out;
}

export function drawTreemap(l: ChartLayout, plot: ChartPlot): void {
  const look = l.looks.get(plot.series[0]);
  const area = l.roundArea();
  l.box(area, l.format.plotArea ?? {});
  if (!look || !(area.w > 0) || !(area.h > 0)) return;
  const tops = treeOf(l, plot, look);
  const layout = plot.parentLabels ?? 'overlapping';
  const place = (nodes: Node[], rect: Rect) => {
    const rects = squarify(nodes.map((n) => n.value), rect);
    nodes.forEach((node, i) => {
      const at = rects[i];
      if (node.children.length === 0) {
        l.box(at, paintOf(l, look, tops, node));
        const text = words(l, plot, look, node);
        if (!text || text.w > at.w - 0.4 * text.style.px || text.h > at.h) return;
        // At the foot of the tile, clear of the name of its branch.
        const y = layout === 'overlapping' && (plot.levels?.length ?? 0) > 0 ? at.y + at.h - text.h / 2 : at.y + text.h / 2;
        l.text(text.lines, at.x + 0.3 * text.style.px, y, text.style, 'left', 0, l.labelMarks);
        return;
      }
      const text = node.depth === 0 && layout !== 'none' ? words(l, plot, look, node) : undefined;
      const fits = text && text.w < at.w - 0.4 * text.style.px;
      const banner = text && layout === 'banner' ? Math.min(at.h, text.style.px * LINE_HEIGHT * 1.2) : 0;
      if (banner) l.box({ ...at, h: banner }, paintOf(l, look, tops, node));
      place(node.children, { ...at, y: at.y + banner, h: at.h - banner });
      if (text && fits && text.h < at.h) {
        l.text(text.lines, at.x + 0.3 * text.style.px, at.y + Math.max(banner, text.h) / 2, text.style, 'left', 0, l.labelMarks);
      }
    });
  };
  place(tops, area);
}

export function drawSunburst(l: ChartLayout, plot: ChartPlot): void {
  const look = l.looks.get(plot.series[0]);
  const area = l.roundArea();
  l.box(area, l.format.plotArea ?? {});
  if (!look || !(area.w > 0) || !(area.h > 0)) return;
  const tops = treeOf(l, plot, look);
  const rings = (plot.levels?.length ?? 0) + 1;
  const outer = Math.min(area.w, area.h) / 2;
  const thick = outer / (rings + MIDDLE);
  const c = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
  const turn = (nodes: Node[], start: number, sweep: number) => {
    const total = sum(nodes.map((n) => n.value)) || 1;
    let angle = start;
    for (const node of nodes) {
      const own = (node.value / total) * sweep;
      const r0 = (node.depth + MIDDLE) * thick;
      const r1 = r0 + thick;
      l.path(slicePath(c, r0, r1, angle, own), { x: c.x - outer, y: c.y - outer, w: 2 * outer, h: 2 * outer }, paintOf(l, look, tops, node));
      const text = words(l, plot, look, node);
      const mid = angle + own / 2;
      const r = (r0 + r1) / 2;
      // Along the radius, readable from the bottom, where the slice is wide enough.
      if (text && text.w < thick * 0.95 && text.h < 2 * r0 * Math.sin(Math.min(Math.PI, own) / 2)) {
        const degrees = (mid * 180) / Math.PI;
        const upright = Math.cos(mid) < 0 ? degrees - 180 : degrees;
        l.text(text.lines, c.x + Math.cos(mid) * r, c.y + Math.sin(mid) * r, text.style, 'center', upright || 0, l.labelMarks);
      }
      turn(node.children, angle, own);
      angle += own;
    }
  };
  turn(tops, -Math.PI / 2, Math.PI * 2);
}

/** Legend entries of the outermost branches, which are what the colors tell apart. */
export function branchEntries(l: ChartLayout, plot: ChartPlot): { label: string; paint: (at: Rect) => void; wide: boolean }[] {
  const look = l.looks.get(plot.series[0]);
  const tops = look ? treeOf(l, plot, look) : [];
  return tops.slice(0, MAX_LABELS).sort((a, b) => a.branch - b.branch).map((node) => ({
    label: node.name, wide: false, paint: (at) => l.box(at, paintOf(l, look!, tops, node)),
  }));
}
