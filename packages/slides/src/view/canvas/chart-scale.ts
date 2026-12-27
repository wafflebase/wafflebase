import type { ChartAxis } from '../../model/chart';

/** Maps values to `0..1` along an axis, left to right or bottom to top. */
export interface Scale {
  /** `NaN` for what a logarithmic axis cannot show. */
  at: (value: number) => number;
  min: number;
  max: number;
  ticks: number[];
  /** Share of the axis one category takes; 0 on a value axis. */
  slot: number;
  /** Logarithmic, which an axis that asks for it is only over positive values. */
  log?: boolean;
}

/** More ticks than any axis has pixels for; bounds a stored `majorUnit`. */
const MAX_TICKS = 500;
/** Limits past this are cut to it: what is between them must stay finite. */
const MAX_LIMIT = 1e300;

const niceStep = (rough: number): number => {
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  return (norm <= 1.000001 ? 1 : norm <= 2.000001 ? 2 : norm <= 5.000001 ? 5 : 10) * mag;
};

/**
 * Scale of a value axis over data from `lo` to `hi`. Automatic limits follow
 * "How chart axis limits are determined" (Microsoft KB 214075): 5% of the
 * range above the largest value, and zero as the minimum unless the values lie
 * within a sixth of the largest one. The step is 1, 2 or 5 times a power of
 * ten, the smallest that makes at most `maxSteps` of them. With `tight` the
 * limits go no further than the data, as in radar and 3-D charts. `fromOne`
 * starts a logarithmic axis at 1 where a linear one would start at 0.
 */
export function valueScale(
  lo: number,
  hi: number,
  axis: Pick<ChartAxis, 'min' | 'max' | 'majorUnit' | 'logBase' | 'reversed'>,
  opts: { percent?: boolean; maxSteps: number; tight?: boolean; fromOne?: boolean },
): Scale {
  const bound = (v: number | undefined) =>
    v === undefined || Number.isNaN(v) ? undefined : Math.max(-MAX_LIMIT, Math.min(MAX_LIMIT, v));
  if (!(lo <= hi)) [lo, hi] = [0, 1];
  [lo, hi] = [bound(lo)!, bound(hi)!];
  axis = { ...axis, min: bound(axis.min), max: bound(axis.max) };
  if (axis.logBase && axis.logBase > 1) {
    const log = logScale(lo, hi, axis, axis.logBase, opts.fromOne);
    if (log) return log;
  }
  let [bottom, top] = autoLimits(lo, hi, opts.tight ? 0 : 1 / 20);
  if (opts.percent) [bottom, top] = [lo < 0 ? -1 : 0, hi > 0 ? 1 : 0];
  bottom = axis.min ?? bottom;
  top = axis.max ?? top;
  // One limit was set past the other end of the data, or both are the same.
  if (!(top - bottom > 1 / MAX_LIMIT)) {
    if (axis.max === undefined) top = bottom + Math.max(1, Math.abs(bottom));
    else bottom = top - Math.max(1, Math.abs(top));
  }
  const maxSteps = Math.max(1, opts.maxSteps);
  let step = axis.majorUnit !== undefined && axis.majorUnit > 0 ? axis.majorUnit : 0;
  if (!(step > 0) || (top - bottom) / step > MAX_TICKS) {
    step = niceStep((top - bottom) / maxSteps);
    // Rounding the limits out to whole steps can add one too many.
    const steps = () =>
      (axis.max === undefined ? Math.ceil(top / step - 1e-9) : top / step) -
      (axis.min === undefined ? Math.floor(bottom / step + 1e-9) : bottom / step);
    for (let i = 0; i < 4 && steps() > maxSteps + 1e-9; i++) step = niceStep(step * 1.01);
  }
  const min = axis.min === undefined ? Math.floor(bottom / step + 1e-9) * step : bottom;
  let max = axis.max === undefined ? Math.ceil(top / step - 1e-9) * step : top;
  // Next to a step this large the data rounds to nothing.
  if (!(max > min)) max = min + step;
  const ticks: number[] = [];
  for (let i = 0; i <= MAX_TICKS; i++) {
    const v = min + i * step;
    if (v > max + step * 1e-6) break;
    // Drop the noise of adding fractions, or zero comes out as 5e-17.
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  }
  const span = max - min || 1;
  return { min, max, ticks, slot: 0, at: directed(axis, (v) => (v - min) / span) };
}

/** Whether the steps of `scale` are those `axis` states, rather than the automatic ones. */
export const keepsUnit = ({ ticks, log }: Scale, { majorUnit }: ChartAxis): boolean =>
  !!majorUnit && majorUnit > 0 && !log && (ticks.length < 2 || Math.abs(ticks[1] - ticks[0] - majorUnit) <= majorUnit * 1e-6);

const directed = (axis: Pick<ChartAxis, 'reversed'>, at: (v: number) => number) =>
  axis.reversed ? (v: number) => 1 - at(v) : at;

/** `past`: how far beyond the data the limits are, as a share of its range. */
function autoLimits(lo: number, hi: number, past: number): [number, number] {
  if (lo === 0 && hi === 0) return [0, 1];
  if (hi <= 0) {
    const [bottom, top] = autoLimits(-hi, -lo, past);
    return [-top, -bottom];
  }
  if (lo < 0) return [lo - (hi - lo) * past, hi + (hi - lo) * past];
  const fromZero = hi === lo || (hi - lo) / hi > 1 / 6;
  const bottom = fromZero ? 0 : lo - (hi - lo) / 2;
  return [bottom, hi + (hi - (fromZero ? 0 : lo)) * past];
}

function logScale(
  lo: number,
  hi: number,
  axis: Pick<ChartAxis, 'min' | 'max' | 'reversed'>,
  base: number,
  fromOne = false,
): Scale | undefined {
  if (!(hi > 0)) return undefined;
  const log = (v: number) => Math.log(v) / Math.log(base);
  // The rule of `autoLimits` for powers, whose zero is 1.
  const far = fromOne && lo > 1 && log(hi) - log(lo) > log(hi) / 6;
  const smallest = lo > 0 && !far ? lo : Math.min(1, hi);
  const min = axis.min !== undefined && axis.min > 0 ? axis.min : base ** Math.floor(log(smallest) + 1e-9);
  let max = axis.max !== undefined && axis.max > min ? axis.max : base ** Math.ceil(log(hi) - 1e-9);
  if (!(max > min)) max = min * base;
  if (!Number.isFinite(max) || !(min > 0)) return undefined;
  const span = log(max) - log(min);
  const every = Math.max(1, Math.ceil(span / 20));
  const ticks: number[] = [];
  // In two steps, as the power alone can be too large for a number.
  const power = (e: number) => min * base ** Math.floor(e / 2) * base ** Math.ceil(e / 2);
  for (let e = 0; e <= span + 1e-6 && ticks.length <= MAX_TICKS; e += every) {
    ticks.push(Number(power(e).toPrecision(12)));
  }
  return {
    min, max, ticks, slot: 0, log: true,
    at: directed(axis, (v) => (v > 0 ? (log(v) - log(min)) / span : NaN)),
  };
}

/** Slots a date axis may have; more and its categories are spaced evenly. */
const MAX_DATE_SLOTS = 40_000;

/**
 * Scale of a category axis: `at(i)` is the middle of category `i`. `between`
 * leaves half a slot at both ends, as bars need. On a date axis a category
 * stands where its date is.
 */
export function categoryScale(count: number, axis: ChartAxis, between: boolean): Scale {
  const slots = axis.type === 'date' ? dateSlots(axis, count) : undefined;
  const n = Math.max(1, slots ? slots.reduce((a, b) => Math.max(a, b), 0) + 1 : count);
  const width = between ? 1 / n : n > 1 ? 1 / (n - 1) : 1;
  const middle = (slot: number) => (between ? (slot + 0.5) * width : n > 1 ? slot * width : 0.5);
  return {
    min: 0,
    max: count - 1,
    ticks: Array.from({ length: count }, (_, i) => i),
    slot: width,
    at: directed(axis, (i) => middle(slots?.[i] ?? i)),
  };
}

function dateSlots(axis: ChartAxis, count: number): number[] | undefined {
  const dates = axis.dates?.slice(0, count);
  if (!dates || dates.length < count || count === 0) return undefined;
  const days = dates.map(Math.floor);
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  let gap = Infinity;
  for (let i = 1; i < sorted.length; i++) gap = Math.min(gap, sorted[i] - sorted[i - 1]);
  // The largest unit that keeps the dates apart, when the file names none.
  const unit = axis.dateUnit ?? (gap >= 365 ? 'years' : gap >= 28 ? 'months' : 'days');
  const units = days.map((d) => {
    if (unit === 'days') return d;
    const at = new Date((d - 25569) * 86_400_000);
    return at.getUTCFullYear() * (unit === 'years' ? 1 : 12) + (unit === 'years' ? 0 : at.getUTCMonth());
  });
  let first = Infinity;
  let last = -Infinity;
  for (const u of units) {
    first = Math.min(first, u);
    last = Math.max(last, u);
  }
  if (!(last - first < MAX_DATE_SLOTS)) return undefined;
  return units.map((u) => u - first);
}

/**
 * Places between the major ticks, as shares of the axis. Without a minor unit
 * there are five steps to a major one, and on a logarithmic axis the whole
 * multiples of each power; between two categories, their middles.
 */
export function minorTicks(scale: Scale, axis: ChartAxis): number[] {
  const within = (at: number[]) => at.filter((t) => t >= -1e-6 && t <= 1 + 1e-6);
  const { ticks, min, max } = scale;
  if (scale.slot > 0) {
    const n = Math.min(2_000, Math.round(1 / scale.slot));
    return within(Array.from({ length: n }, (_, i) => (i + 0.5) * scale.slot));
  }
  if (axis.logBase && scale.log) {
    const base = Math.min(axis.logBase, 20);
    return within(ticks.flatMap((v) => Array.from({ length: Math.max(0, Math.ceil(base) - 2) }, (_, i) => scale.at(v * (i + 2)))));
  }
  if (ticks.length < 2) return [];
  const major = ticks[1] - ticks[0];
  const step = axis.minorUnit !== undefined && axis.minorUnit < major ? axis.minorUnit : major / 5;
  if ((max - min) / step > 4 * MAX_TICKS) return [];
  const out: number[] = [];
  for (let i = 1; min + i * step < max; i++) {
    const share = (i * step) / major;
    if (Math.abs(share - Math.round(share)) > 1e-6) out.push(scale.at(min + i * step));
  }
  return within(out);
}
