import {
  safeWorksheetRecordEntries,
  readChartOptions,
  type ChartAxisOptions,
  type ChartOptions,
  type ChartTextOptions,
} from '@wafflebase/sheets';
export { mixColors, readableOn } from '@wafflebase/sheets';
import type { ChartFormat } from '@wafflebase/slides';
import type { SheetChart } from '@/types/worksheet';

/** How the stored options of a chart become those of the slides chart engine. */

type EngineAxis = ChartFormat['axes'][number]['value'];
type EngineText = NonNullable<ChartFormat['text']>;

const SCENE_FIELDS = [
  'blanks',
  'background',
  'text',
  'legendText',
  'categoryAxis',
  'valueAxis',
  'rightAxis',
  'dataLabels',
  'gapWidth',
  'holeSize',
  'firstAngle',
] as const satisfies readonly (keyof ChartOptions)[];

/** The options the canvas draws. The others are data, or text around it. */
export type SceneOptions = Pick<
  ChartOptions,
  (typeof SCENE_FIELDS)[number] | 'seriesStyles'
>;

/**
 * The options of `chart` as a plain copy, with styles only of the series with
 * a key in `sources`. A value no editor writes, which the document can hold
 * all the same, is left out, so it counts as automatic.
 */
export function readSceneOptions(
  chart: SheetChart,
  sources: readonly string[],
): SceneOptions {
  const seriesStyles = Object.fromEntries(
    safeWorksheetRecordEntries(chart.seriesStyles).filter(([key]) =>
      sources.includes(key),
    ),
  );
  return {
    ...readChartOptions(chart, SCENE_FIELDS),
    ...readChartOptions({ seriesStyles }, ["seriesStyles"]),
  };
}

/** `fields` without those that are `undefined`. */
export function defined<T extends object>(fields: T): T {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as T;
}

export const solid = (value: string) => ({ kind: 'srgb' as const, value });

export function engineText(text: ChartTextOptions | undefined): EngineText {
  const { size, bold, italic, color, font } = text ?? {};
  return defined({
    size,
    bold,
    italic,
    color: color === undefined ? undefined : solid(color),
    font: font?.trim() ? { kind: 'family' as const, family: font } : undefined,
  });
}

/**
 * Limits, steps and kind of an axis of numbers. What cannot be drawn, such as
 * a minimum above the maximum, is left to the engine as if it were not set.
 */
export function numericScale(
  options: ChartAxisOptions | undefined,
  values: readonly (number | null)[],
  { shares = false, canLog = true } = {},
): Pick<EngineAxis, 'min' | 'max' | 'majorUnit' | 'logBase'> {
  // An axis of shares goes from -1 to 1 at most.
  const fits = (v: number | undefined) =>
    v !== undefined && (!shares || Math.abs(v) <= 1) ? v : undefined;
  let [min, max] = [fits(options?.min), fits(options?.max)];
  if (min !== undefined && max !== undefined && min >= max) {
    min = max = undefined;
  }
  const log =
    options?.log === true &&
    canLog &&
    !shares &&
    (min ?? 1) > 0 &&
    (max ?? 1) > 0 &&
    values.every((v) => v === null || v > 0);

  const zero = log ? {} : fromZero(values);
  const majorUnit = fits(options?.majorUnit);
  return defined({
    min: min ?? ((max ?? 1) > 0 ? zero.min : undefined),
    max: max ?? ((min ?? -1) < 0 ? zero.max : undefined),
    majorUnit: majorUnit && majorUnit > 0 ? majorUnit : undefined,
    logBase: log ? 10 : undefined,
  });
}

/** Axes start at zero unless values lie on both sides of it. */
function fromZero(values: readonly (number | null)[]): {
  min?: number;
  max?: number;
} {
  let [low, high] = [Infinity, -Infinity];
  for (const v of values) {
    if (v === null) continue;
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  if (low >= 0 && low !== Infinity) return { min: 0 };
  return high <= 0 && high !== -Infinity ? { max: 0 } : {};
}
