import type { ChartErrorBars, ChartTrendline } from '../../model/chart';
import { formatNumber } from '../../model/chart-number-format';

/** Trend lines and error amounts: arithmetic only, no drawing. */

/** A part of an equation; `up` is an exponent. */
export interface MathRun {
  text: string;
  up?: boolean;
}

export interface Trend {
  at: (x: number) => number;
  /** What the equation and R² say; absent for a moving average. */
  equation?: (code: string | undefined) => MathRun[];
  r2?: number;
}

/** Significant digits of a coefficient without a number format. */
const DIGITS = 5;

const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

/**
 * Least squares of `y` on the columns of `basis` (modified Gram–Schmidt, which
 * stays accurate for the high powers of a polynomial). `undefined` when the
 * columns do not tell the coefficients apart.
 */
function leastSquares(basis: number[][], y: readonly number[]): number[] | undefined {
  const n = basis.length;
  if (y.length < n) return undefined;
  const q = basis.map((c) => [...c]);
  const rest = [...y];
  const r = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  const dot = (u: readonly number[], v: readonly number[]) => u.reduce((s, x, i) => s + x * v[i], 0);
  for (let j = 0; j < n; j++) {
    const before = Math.sqrt(dot(basis[j], basis[j]));
    const size = Math.sqrt(dot(q[j], q[j]));
    if (!(size > before * 1e-10)) return undefined;
    r[j][j] = size;
    q[j] = q[j].map((x) => x / size);
    for (let k = j + 1; k < n; k++) {
      r[j][k] = dot(q[j], q[k]);
      q[k] = q[k].map((x, i) => x - r[j][k] * q[j][i]);
    }
    b[j] = dot(q[j], rest);
    rest.forEach((x, i) => (rest[i] = x - b[j] * q[j][i]));
  }
  for (let j = n - 1; j >= 0; j--) {
    for (let k = j + 1; k < n; k++) b[j] -= r[j][k] * b[k];
    b[j] /= r[j][j];
  }
  return b.every(Number.isFinite) ? b : undefined;
}

/** Share of the variation of `y` that `fitted` explains; from zero when the line is forced. */
function rSquared(y: readonly number[], fitted: readonly number[], forced: boolean): number {
  const m = forced ? 0 : mean(y);
  const total = y.reduce((s, v) => s + (v - m) ** 2, 0);
  const left = y.reduce((s, v, i) => s + (v - fitted[i]) ** 2, 0);
  return total > 0 ? 1 - left / total : 1;
}

const binomial = (n: number, k: number): number => {
  let c = 1;
  for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
  return c;
};

/** The curve through `points`, or `undefined` when they do not define one. */
export function fitTrend(t: ChartTrendline, points: readonly { x: number; y: number }[]): Trend | undefined {
  if (t.type === 'movingAvg') return undefined;
  const logX = t.type === 'log' || t.type === 'power';
  const logY = t.type === 'exp' || t.type === 'power';
  // A logarithm of what is not positive is no point: Office offers no such line either.
  if (points.some((p) => (logX && p.x <= 0) || (logY && p.y <= 0))) return undefined;
  const xs = points.map((p) => (logX ? Math.log(p.x) : p.x));
  const ys = points.map((p) => (logY ? Math.log(p.y) : p.y));
  const order = t.type === 'poly' ? (t.order ?? 2) : 1;
  // Only a curve that crosses x = 0 can be told where.
  const fixed = logX || t.intercept === undefined || (logY && t.intercept <= 0) ? undefined
    : logY ? Math.log(t.intercept) : t.intercept;
  if (xs.length < (fixed === undefined ? order + 1 : order)) return undefined;

  // Dates are large numbers close together: fitted from their middle, in their own scale.
  const middle = fixed === undefined ? mean(xs) : 0;
  const scale = xs.reduce((m, x) => Math.max(m, Math.abs(x - middle)), 0) || 1;
  const us = xs.map((x) => (x - middle) / scale);
  const powers = Array.from({ length: order + 1 }, (_, k) => k).slice(fixed === undefined ? 0 : 1);
  const solved = leastSquares(powers.map((k) => us.map((u) => u ** k)), ys.map((y) => y - (fixed ?? 0)));
  if (!solved) return undefined;
  const c = fixed === undefined ? solved : [fixed, ...solved];
  const line = (x: number) => {
    const u = (x - middle) / scale;
    return c.reduceRight((sum, k) => sum * u + k, 0);
  };
  const r2 = rSquared(ys, xs.map(line), fixed !== undefined);
  // The same polynomial in powers of x itself.
  const own = c.map((_, k) =>
    c.reduce((sum, a, n) => (n < k ? sum : sum + (a / scale ** n) * binomial(n, k) * (-middle) ** (n - k)), 0),
  );
  const at = (x: number) => {
    const y = line(logX ? Math.log(x) : x);
    return logY ? Math.exp(y) : y;
  };
  // The squares of huge values are past what a number holds.
  return { at, ...(Number.isFinite(r2) && { r2 }), equation: (code) => writeEquation(t.type, own, code) };
}

const coefficient = (v: number, code: string | undefined): string =>
  code && code !== 'General' ? formatNumber(v, code) : formatNumber(Number(v.toPrecision(DIGITS)), undefined);

function writeEquation(type: ChartTrendline['type'], c: readonly number[], code: string | undefined): MathRun[] {
  const show = (v: number) => coefficient(v, code);
  const plus = (v: number): string => (v < 0 ? ` - ${show(-v)}` : ` + ${show(v)}`);
  switch (type) {
    case 'log':
      return [{ text: `y = ${show(c[1])}ln(x)${plus(c[0])}` }];
    case 'exp':
      return [{ text: `y = ${show(Math.exp(c[0]))}e` }, { text: `${show(c[1])}x`, up: true }];
    case 'power':
      return [{ text: `y = ${show(Math.exp(c[0]))}x` }, { text: show(c[1]), up: true }];
    default: {
      const out: MathRun[] = [{ text: 'y =' }];
      for (let k = c.length - 1; k >= 0; k--) {
        if (k === 0 && c[0] === 0) continue;
        const text = k === c.length - 1 ? ` ${show(c[k])}` : plus(c[k]);
        out.push({ text: k > 0 ? `${text}x` : text });
        if (k > 1) out.push({ text: String(k), up: true });
      }
      return out;
    }
  }
}

/** Means of each `period` values, standing at the last of them. */
export function movingAverage(values: readonly (number | null)[], period: number): (number | null)[] {
  let [sum, missing] = [0, 0];
  return values.map((v, i) => {
    sum += v ?? 0;
    missing += v === null ? 1 : 0;
    const gone = values[i - period];
    if (i >= period) {
      sum -= gone ?? 0;
      missing -= gone === null ? 1 : 0;
    }
    return i >= period - 1 && missing < period ? sum / (period - missing) : null;
  });
}

/**
 * What the error bar of point `i` spans. Amounts follow "Equations for
 * calculating error amounts" (Microsoft Support): deviations are those of a
 * sample, and bars of a standard deviation stand around the mean of the series.
 */
export function errorSpans(e: ChartErrorBars, values: readonly (number | null)[]): ((i: number, at?: number) => [number, number] | undefined) {
  const known = values.filter((v): v is number => v !== null);
  const m = known.length ? mean(known) : 0;
  const deviation = known.length > 1 ? Math.sqrt(known.reduce((s, v) => s + (v - m) ** 2, 0) / (known.length - 1)) : 0;
  // `CT_ErrBars` leaves `val` out where the type needs none; Office then means one of them.
  const amount = e.value ?? 1;
  return (i, at) => {
    const v = values[i];
    if (v == null) return undefined;
    const size =
      e.amount === 'percentage' ? (Math.abs(v) * amount) / 100
      : e.amount === 'stdDev' ? deviation * amount
      : e.amount === 'stdErr' ? deviation / Math.sqrt(known.length || 1)
      : amount;
    // One literal stands for every point.
    const own = (list: (number | null)[] | undefined) => (list?.length === 1 ? list[0] : list?.[i]) ?? 0;
    const [up, down] = e.amount === 'cust' ? [own(e.plus), own(e.minus)] : [size, size];
    const from = e.amount === 'stdDev' ? m : (at ?? v);
    return [e.sides === 'plus' ? from : from - down, e.sides === 'minus' ? from : from + up];
  };
}
