import { resolveFontFamily } from '@wafflebase/docs';
import type { ChartElement, FreeformCommand } from '../../model/element';
import { chartLook, readChartData, type ChartFormat } from '../../model/chart';
import { aliasFontFamily, type FontAliases } from '../../model/deck-fonts';
import { readPicture } from '../../model/picture';
import { DOCS_PX_PER_PT } from '../../model/presentation';
import type { ColorRole, Theme } from '../../model/theme';
import { resolveColor } from '../../model/theme';
import { layoutChart, type ChartEnv, type ChartMark, type TextStyle } from './chart-layout';
import { slidesCanvasMessages } from './messages';
import { paintFill } from './picture-renderer';
import { applyStroke, resetStroke, resolveFillStyle } from './render-context';

export const ACCENT_ROLES: readonly ColorRole[] = [
  'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6',
];

export function seriesColorAt(
  data: ChartElement['data'],
  i: number,
  theme: Theme,
): string {
  const explicit = data.series[i]?.color;
  if (explicit) return resolveColor(explicit, theme);
  return resolveColor(
    { kind: 'role', role: ACCENT_ROLES[i % ACCENT_ROLES.length] },
    theme,
  );
}

/** Round a value-axis max up to a "nice" 1/2/5×10ⁿ step. */
export function niceTicks(max: number, count = 5): { max: number; step: number } {
  if (!(max > 0)) return { max: 1, step: 1 };
  const rough = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = nice * mag;
  return { max: Math.ceil(max / step) * step, step };
}

const PAD = 8;
const MIN_LEFT_MARGIN = 24;
const VALUE_TICK_FONT = '10px sans-serif';
const CATEGORY_LABEL_FONT = '10px sans-serif';

/** Format a value-axis tick as a clean string (no floating-point noise). */
function formatTick(v: number, isPercent: boolean): string {
  const n = Math.round(v * 1e6) / 1e6; // squash fp noise before display
  if (isPercent) return `${Math.round(n * 100)}%`;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/**
 * Measure the widest value-axis tick label so the left plot margin can
 * fit it. Returns the reserved left margin in px (min `MIN_LEFT_MARGIN`).
 */
function measureLeftMargin(
  ctx: CanvasRenderingContext2D,
  domainMax: number,
  isPercent: boolean,
): number {
  const { step } = niceTicks(domainMax);
  ctx.font = VALUE_TICK_FONT;
  let widest = 0;
  for (let v = 0; v <= domainMax + 1e-9; v += step) {
    const label = formatTick(v, isPercent);
    widest = Math.max(widest, ctx.measureText(label).width);
  }
  return Math.max(MIN_LEFT_MARGIN, widest + 12);
}

/**
 * Draw a chart element into element-local coordinates (top-left at
 * 0,0). Mirrors `drawTable` — the frame transform belongs to the
 * element-renderer; this function only knows about `(w, h)` and the
 * chart data.
 *
 * A chart that says how it looks (`data.format`) is laid out by
 * `layoutChart`, and so are horizontal bars. Any other is painted as it always
 * was, by {@link drawPlainChart}.
 */
export function drawChart(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  stored: ChartElement['data'],
  theme: Theme,
  opts?: { fontScale?: number; fonts?: FontAliases },
): void {
  const data = readChartData(stored);
  const format = chartLook(data);
  if (!format) return drawPlainChart(ctx, size, data, theme, opts);
  const pxPerPt = (opts?.fontScale ?? 1) * DOCS_PX_PER_PT;
  paintChart(ctx, size, data, format, { theme, pxPerPt, fonts: opts?.fonts, office: data.format !== undefined });
}

/**
 * Lay `data` out as `format` says and paint it at 0,0. For hosts that build
 * the format themselves; `data` has been through `readChartData`, which bounds
 * how much there is to draw.
 */
export function paintChart(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  data: ChartElement['data'],
  format: ChartFormat,
  { fonts, ...env }: Omit<ChartEnv, 'measure'> & { fonts?: FontAliases },
): void {
  const { theme } = env;
  const setFont = ({ px, bold, italic, family }: TextStyle) => {
    const drawn = resolveFontFamily(aliasFontFamily(family, fonts));
    ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${px}px ${drawn}`;
  };
  const measure = (text: string, style: TextStyle) => {
    setFont(style);
    return ctx.measureText(text).width;
  };
  for (const mark of layoutChart(data, format, size, { ...env, measure })) {
    if (mark.kind === 'path') {
      drawPath(ctx, mark, theme);
      continue;
    }
    setFont(mark.style);
    ctx.fillStyle = resolveColor(mark.style.color, theme);
    ctx.textAlign = mark.align;
    ctx.textBaseline = 'middle';
    if (mark.rotation) {
      ctx.save();
      ctx.translate(mark.x, mark.y);
      ctx.rotate((mark.rotation * Math.PI) / 180);
      ctx.fillText(mark.text, 0, 0);
      ctx.restore();
    } else ctx.fillText(mark.text, mark.x, mark.y);
  }
}

function drawPath(
  ctx: CanvasRenderingContext2D,
  { path, fill, line, box, clip, matrix }: Extract<ChartMark, { kind: 'path' }>,
  theme: Theme,
): void {
  if (clip || matrix) ctx.save();
  if (clip) {
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
  }
  if (matrix) ctx.transform(...matrix);
  if (readPicture(fill)) {
    const outline = new Path2D();
    trace(outline, path);
    paintFill(ctx, fill!, theme, box, outline);
  }
  ctx.beginPath();
  trace(ctx, path);
  if (fill && !readPicture(fill)) {
    ctx.fillStyle = resolveFillStyle(ctx, fill, theme, box.w, box.h, box.x, box.y);
    ctx.fill();
  }
  if (line) {
    applyStroke(ctx, line, theme, box, 'round');
    ctx.stroke();
    resetStroke(ctx);
  }
  if (clip || matrix) ctx.restore();
}

function trace(to: CanvasRenderingContext2D | Path2D, path: readonly FreeformCommand[]): void {
  for (const c of path) {
    if (c.c === 'M') to.moveTo(c.x, c.y);
    else if (c.c === 'L') to.lineTo(c.x, c.y);
    else if (c.c === 'C') to.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
    else if (c.c === 'A') to.ellipse(c.cx, c.cy, c.rx, c.ry, 0, c.start, c.start + c.sweep, c.sweep < 0);
    else if (c.c === 'Z') to.closePath();
  }
}

/** A chart without `data.format`: only its kind, values and plain colors are known. */
function drawPlainChart(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  data: ChartElement['data'],
  theme: Theme,
  opts?: { fontScale?: number },
): void {
  const axisColor = resolveColor({ kind: 'role', role: 'textSecondary' }, theme);
  const gridColor = resolveColor({ kind: 'role', role: 'backgroundAlt' }, theme);

  const showLegend =
    data.legend !== undefined
      ? data.legend !== 'none'
      : data.series.length > 1;
  const showTitle = Boolean(data.title);

  // A value axis (and its tick labels) exists for every kind except pie.
  const hasValueAxis =
    data.kind === 'column' ||
    data.kind === 'line' || data.kind === 'area';
  const { domainMax, isPercent } = hasValueAxis
    ? chartDomainMax(data)
    : { domainMax: 1, isPercent: false };
  const hasCategoryAxis = hasValueAxis && data.categories.length > 0;

  // Plot rectangle (leave room for value labels on the left, categories
  // below, a title band on top, and a legend band on the bottom). The
  // left margin is measured to fit the widest value-axis tick label.
  const left = hasValueAxis ? measureLeftMargin(ctx, domainMax, isPercent) : 36;
  const top = PAD + (showTitle ? 18 : 0);
  const bottom = 20 + (hasCategoryAxis ? 14 : 0) + (showLegend ? 20 : 0);
  const plot = {
    x: left,
    y: top,
    w: Math.max(0, size.w - left - PAD),
    h: Math.max(0, size.h - top - bottom),
  };
  if (plot.w <= 0 || plot.h <= 0 || data.series.length === 0) return;

  if (data.kind === 'column') {
    drawBars(ctx, plot, data, theme, { axisColor, gridColor }, domainMax);
  } else if (data.kind === 'line' || data.kind === 'area') {
    drawLines(ctx, plot, data, theme, { axisColor, gridColor }, domainMax);
  } else if (data.kind === 'pie') {
    drawPie(ctx, plot, data, theme);
  }

  if (hasValueAxis) {
    drawValueAxisTicks(ctx, plot, domainMax, isPercent, axisColor);
  }
  if (hasCategoryAxis) {
    drawCategoryLabels(ctx, plot, data, axisColor);
  }

  if (showTitle) drawTitle(ctx, size, data.title!, theme, opts?.fontScale);
  if (showLegend) drawLegend(ctx, size, data, theme);
}

/** Compute the value-axis domain max (and whether it's percent-normalized)
 * for the value-axis chart kinds (`column`/`bar`/`line`/`area`). */
function chartDomainMax(
  data: ChartElement['data'],
): { domainMax: number; isPercent: boolean } {
  const isPercent = data.grouping === 'percentStacked';
  if (data.kind === 'column') {
    return { domainMax: isPercent ? 1 : (niceTicks(seriesMax(data)).max || 1), isPercent };
  }
  // line/area: grouping (stacking) is not yet implemented for these kinds,
  // matching the pre-existing `drawLines` behavior.
  return { domainMax: niceTicks(seriesMax({ ...data, grouping: undefined })).max || 1, isPercent: false };
}

function seriesMax(data: ChartElement['data']): number {
  const stacked =
    data.grouping === 'stacked' || data.grouping === 'percentStacked';
  const n = data.categories.length || Math.max(...data.series.map((s) => s.values.length), 0);
  let max = 0;
  for (let c = 0; c < n; c++) {
    if (stacked) {
      let sum = 0;
      for (const s of data.series) sum += Math.max(0, s.values[c] ?? 0);
      max = Math.max(max, sum);
    } else {
      for (const s of data.series) max = Math.max(max, s.values[c] ?? 0);
    }
  }
  return max;
}

/**
 * Paint the upright bars of `column` charts. See `docs/design/slides/slides-charts.md`.
 */
function drawBars(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  data: ChartElement['data'],
  theme: Theme,
  colors: { axisColor: string; gridColor: string },
  domainMax: number,
): void {
  const isPercent = data.grouping === 'percentStacked';
  const isStacked = data.grouping === 'stacked' || isPercent;
  const cats = data.categories.length
    ? data.categories.length
    : Math.max(...data.series.map((s) => s.values.length), 1);

  if (data.showGridlines) drawGridlines(ctx, plot, domainMax, colors.gridColor);

  // Axis line.
  ctx.strokeStyle = colors.axisColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plot.x, plot.y);
  ctx.lineTo(plot.x, plot.y + plot.h);
  ctx.lineTo(plot.x + plot.w, plot.y + plot.h);
  ctx.stroke();

  const slot = plot.w / cats;
  const groupPad = slot * 0.15;
  const yOf = (v: number) => plot.y + plot.h - (v / domainMax) * plot.h;

  for (let c = 0; c < cats; c++) {
    const x0 = plot.x + c * slot + groupPad;
    const groupW = slot - groupPad * 2;
    if (isStacked) {
      let acc = 0;
      const total = isPercent
        ? data.series.reduce((sum, s) => sum + Math.max(0, s.values[c] ?? 0), 0) || 1
        : 1;
      for (let s = 0; s < data.series.length; s++) {
        const raw = Math.max(0, data.series[s].values[c] ?? 0);
        const v = isPercent ? raw / total : raw;
        const yTop = yOf(acc + v);
        const yBot = yOf(acc);
        ctx.fillStyle = seriesColorAt(data, s, theme);
        ctx.fillRect(x0, yTop, groupW, yBot - yTop);
        acc += v;
      }
    } else {
      const barW = groupW / data.series.length;
      for (let s = 0; s < data.series.length; s++) {
        const v = Math.max(0, data.series[s].values[c] ?? 0);
        const yTop = yOf(v);
        ctx.fillStyle = seriesColorAt(data, s, theme);
        ctx.fillRect(x0 + s * barW, yTop, barW, plot.y + plot.h - yTop);
      }
    }
  }
}

type PlotRect = { x: number; y: number; w: number; h: number };

/** Draw horizontal value-axis gridlines at each `niceTicks` step. */
function drawGridlines(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  domainMax: number,
  color: string,
): void {
  const { step } = niceTicks(domainMax);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  for (let v = step; v <= domainMax + 1e-9; v += step) {
    const y = plot.y + plot.h - (v / domainMax) * plot.h;
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
  }
}

/**
 * Draw numeric value-axis tick labels to the left of the plot, one per
 * `niceTicks` step from 0..domainMax. Independent of `showGridlines` —
 * PowerPoint always shows axis numbers even without gridlines.
 */
function drawValueAxisTicks(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  domainMax: number,
  isPercent: boolean,
  color: string,
): void {
  const { step } = niceTicks(domainMax);
  ctx.fillStyle = color;
  ctx.font = VALUE_TICK_FONT;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= domainMax + 1e-9; v += step) {
    const y = plot.y + plot.h - (v / domainMax) * plot.h;
    ctx.fillText(formatTick(v, isPercent), plot.x - 6, y);
  }
}

/**
 * Draw category-axis labels centered under each bar-group slot
 * (column/bar) or data point (line/area), just below the plot's bottom
 * edge. Only draws labels present in `data.categories`; skips a label
 * that would visibly overflow into its neighbor's slot.
 */
function drawCategoryLabels(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  data: ChartElement['data'],
  color: string,
): void {
  const cats = data.categories.length;
  if (cats === 0) return;
  ctx.fillStyle = color;
  ctx.font = CATEGORY_LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const y = plot.y + plot.h + 4;
  const isPointBased = data.kind === 'line' || data.kind === 'area';
  const slot = plot.w / cats;
  for (let c = 0; c < cats; c++) {
    const label = data.categories[c];
    const x = isPointBased
      ? plot.x + (cats <= 1 ? plot.w / 2 : (c / (cats - 1)) * plot.w)
      : plot.x + c * slot + slot / 2;
    if (ctx.measureText(label).width > slot - 2) continue;
    ctx.fillText(label, x, y);
  }
}

/**
 * Paint `line`/`area` charts: one polyline per series. `area` additionally
 * fills the region under the line (translucent) before stroking it.
 */
function drawLines(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  data: ChartElement['data'],
  theme: Theme,
  colors: { axisColor: string; gridColor: string },
  domainMax: number,
): void {
  const cats = data.categories.length
    ? data.categories.length
    : Math.max(...data.series.map((s) => s.values.length), 1);
  if (data.showGridlines) drawGridlines(ctx, plot, domainMax, colors.gridColor);

  // Axis line.
  ctx.strokeStyle = colors.axisColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plot.x, plot.y);
  ctx.lineTo(plot.x, plot.y + plot.h);
  ctx.lineTo(plot.x + plot.w, plot.y + plot.h);
  ctx.stroke();

  const xOf = (c: number) =>
    plot.x + (cats <= 1 ? plot.w / 2 : (c / (cats - 1)) * plot.w);
  const yOf = (v: number) => plot.y + plot.h - (v / domainMax) * plot.h;

  for (let s = 0; s < data.series.length; s++) {
    const col = seriesColorAt(data, s, theme);
    const vals = data.series[s].values;

    if (data.kind === 'area') {
      ctx.beginPath();
      for (let c = 0; c < cats; c++) {
        const x = xOf(c);
        const y = yOf(Math.max(0, vals[c] ?? 0));
        if (c === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(xOf(cats - 1), plot.y + plot.h);
      ctx.lineTo(xOf(0), plot.y + plot.h);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.beginPath();
    for (let c = 0; c < cats; c++) {
      const x = xOf(c);
      const y = yOf(Math.max(0, vals[c] ?? 0));
      if (c === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

/** Paint a `pie` chart from the first series only, skipping axis/gridlines. */
function drawPie(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  data: ChartElement['data'],
  theme: Theme,
): void {
  const vals = (data.series[0]?.values ?? []).map((v) => Math.max(0, v ?? 0));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  const cx = plot.x + plot.w / 2;
  const cy = plot.y + plot.h / 2;
  const r = Math.min(plot.w, plot.h) / 2;
  let a0 = -Math.PI / 2;
  for (let i = 0; i < vals.length; i++) {
    const a1 = a0 + (vals[i] / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a0, a1);
    ctx.closePath();
    ctx.fillStyle = seriesColorAt(data, i, theme);
    ctx.fill();
    a0 = a1;
  }
}

/** Draw a centered chart title in the reserved top band. */
function drawTitle(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  title: string,
  theme: Theme,
  fontScale?: number,
): void {
  ctx.fillStyle = resolveColor({ kind: 'role', role: 'text' }, theme);
  ctx.font = `${14 * (fontScale ?? 1)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(title, size.w / 2, 2);
}

/**
 * Draw a left-aligned swatch + label legend in the reserved bottom band.
 *
 * Swatches are small filled squares (`fillRect`), matching PowerPoint/
 * Google Sheets legend styling. A pie has one (usually unnamed) series, so
 * its legend lists the *categories* (one per slice) instead of the series.
 */
function drawLegend(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  data: ChartElement['data'],
  theme: Theme,
): void {
  const t = slidesCanvasMessages();
  const items = data.kind === 'pie'
    ? data.categories.map((label, i) => ({ label: label || t.slice(i + 1), i }))
    : data.series.map((s, i) => ({ label: s.name ?? t.series(i + 1), i }));
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let x = 40;
  const y = size.h - 8;
  const swatch = 10;
  for (const it of items) {
    ctx.fillStyle = seriesColorAt(data, it.i, theme);
    ctx.fillRect(x, y - 5, swatch, swatch);
    ctx.fillStyle = resolveColor({ kind: 'role', role: 'text' }, theme);
    ctx.fillText(it.label, x + swatch + 4, y);
    x += swatch + 4 + ctx.measureText(it.label).width + 16;
  }
}
