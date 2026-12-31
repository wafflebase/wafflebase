import type { SheetChart } from './worksheet-document';
import { safeWorksheetRecordEntries } from './worksheet-record';

/**
 * The options of a chart beyond its data and place: their types, one table
 * that says which values are valid, and the way a change is written.
 *
 * The table is what the REST API, the MCP tools and the editor check against,
 * so an option is added in one place. Every option is optional, and absent
 * means automatic: a client that does not know one draws the chart without it.
 *
 * Options are nodes of their own in the document, rather than one JSON string
 * as slides keep them, so that two people who edit different ones both win.
 */

/** Of a chart: each is a node of the document, with one for each style. */
export const MAX_SERIES_STYLES = 100;

export const CHART_DASHES = ['solid', 'dot', 'dash', 'lgDash', 'dashDot'] as const;
export const CHART_MARKERS = [
  'none', 'circle', 'square', 'diamond', 'triangle', 'x', 'plus', 'star',
] as const;
export const CHART_TRENDLINES = [
  'linear', 'exp', 'log', 'power', 'poly', 'movingAvg',
] as const;
export const CHART_ERROR_BARS = ['fixed', 'percent', 'stdDev', 'stdErr'] as const;
/** `compact` is `12K`; the others are those of cells. */
export const CHART_NUMBER_FORMATS = [
  'plain', 'number', 'compact', 'currency', 'percent', 'scientific',
] as const;
export const CHART_LABEL_POSITIONS = [
  'center', 'insideEnd', 'insideBase', 'outsideEnd', 'above', 'below', 'left', 'right',
] as const;
export const CHART_LABEL_CONTENTS = ['value', 'percent', 'category', 'series'] as const;
export const CHART_BLANKS = ['gap', 'zero', 'span'] as const;
export const CHART_PALETTES = ['default', 'warm', 'cool'] as const;
/** Palettes with the same colors in every theme. The default follows the theme. */
export const CHART_FIXED_PALETTES: Readonly<
  Record<Exclude<(typeof CHART_PALETTES)[number], 'default'>, readonly string[]>
> = {
  warm: ['#e76f51', '#f4a261', '#e9c46a', '#d4a373', '#c97c5d'],
  cool: ['#264653', '#2a9d8f', '#457b9d', '#6a8caf', '#84a9c4'],
};

/** Absent ⇒ inherited: of the chart for its parts, of the page for the chart. */
export type ChartTextOptions = {
  /** Points. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  /** `#rrggbb`. */
  color?: string;
  font?: string;
};

export type ChartAxisOptions = {
  title?: string;
  /** Bounds and steps apply to axes of numbers. Absent ⇒ from the data. */
  min?: number;
  max?: number;
  majorUnit?: number;
  /** Base 10. Ignored while a bound or a value is not above zero. */
  log?: boolean;
  reversed?: boolean;
  gridlines?: boolean;
  minorGridlines?: boolean;
  /** Without its labels. */
  hideLabels?: boolean;
  /** Degrees clockwise, of the labels of a horizontal axis. */
  labelRotation?: number;
  /** Absent ⇒ the format of the source cells. */
  numberFormat?: (typeof CHART_NUMBER_FORMATS)[number];
  decimals?: number;
  /** ISO 4217, for `currency`. */
  currency?: string;
  text?: ChartTextOptions;
};

export type ChartDataLabelOptions = {
  position?: (typeof CHART_LABEL_POSITIONS)[number];
  /** What is written, joined by commas. Absent ⇒ values; of a pie, shares. */
  content?: (typeof CHART_LABEL_CONTENTS)[number][];
  numberFormat?: (typeof CHART_NUMBER_FORMATS)[number];
  decimals?: number;
  currency?: string;
  text?: ChartTextOptions;
};

export type ChartPointStyle = {
  color?: string;
  /** Pie: how far the slice stands off, in percent of the radius. */
  explode?: number;
};

export type ChartSeriesStyle = {
  color?: string;
  /**
   * Which color of the palette it takes. Absent ⇒ by its place among the
   * plotted series, which changes with them; so it is written down when
   * series are added, removed or reordered (`pinSeriesColors`).
   */
  colorIndex?: number;
  /** Px. */
  lineWidth?: number;
  dash?: (typeof CHART_DASHES)[number];
  marker?: (typeof CHART_MARKERS)[number];
  /** Points. */
  markerSize?: number;
  smooth?: boolean;
  /** Absent ⇒ as `showDataLabels` of the chart. */
  showDataLabels?: boolean;
  trendline?: (typeof CHART_TRENDLINES)[number];
  /** Of `poly`. Absent ⇒ 2. */
  trendlineOrder?: number;
  /** Points of `movingAvg`. Absent ⇒ 2. */
  trendlinePeriod?: number;
  trendlineEquation?: boolean;
  trendlineRSquared?: boolean;
  errorBars?: (typeof CHART_ERROR_BARS)[number];
  /** The amount, the percentage, or the number of deviations. */
  errorValue?: number;
  /** By `chartPointKey` of the category, so a color stays with its name. */
  points?: Record<string, ChartPointStyle>;
};

export type ChartOptions = {
  subtitle?: string;
  /** For screen readers. */
  altText?: string;
  /** The first row names the series. Absent ⇒ detected from the cells. */
  headerRow?: boolean;
  /**
   * Rows are the series and columns the categories. `xAxisColumn` then names
   * the series and `seriesColumns` are the categories; `lineColumns` and
   * `rightAxisColumns` do not apply.
   */
  seriesInRows?: boolean;
  /** Leave out rows and columns that are hidden or filtered away. */
  excludeHidden?: boolean;
  /** How an empty cell is drawn. Absent ⇒ `'gap'`. */
  blanks?: (typeof CHART_BLANKS)[number];
  /** `#rrggbb`. */
  background?: string;
  text?: ChartTextOptions;
  titleText?: ChartTextOptions;
  legendText?: ChartTextOptions;
  categoryAxis?: ChartAxisOptions;
  valueAxis?: ChartAxisOptions;
  rightAxis?: ChartAxisOptions;
  dataLabels?: ChartDataLabelOptions;
  /** By the letter of the source column; `seriesInRows`: by the row number. */
  seriesStyles?: Record<string, ChartSeriesStyle>;
  /** Bars: percent of a bar's width between two groups. */
  gapWidth?: number;
  /** Donut: percent of its radius. */
  holeSize?: number;
  /** Pie: where the first slice starts, in degrees clockwise from the top. */
  firstAngle?: number;
};

type Rule =
  | { kind: 'string'; max: number; pattern?: RegExp; says?: string }
  | { kind: 'number'; min?: number; max?: number; integer?: boolean }
  | { kind: 'boolean' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'enums'; values: readonly string[] }
  | { kind: 'object'; fields: Rules }
  | { kind: 'map'; key: RegExp; keyName: string; max: number; fields: Rules };
export type ChartOptionRules = Rules;
type Rules = { [field: string]: Rule };

const flag: Rule = { kind: 'boolean' };
const text = (max: number): Rule => ({ kind: 'string', max });
const number = (min?: number, max?: number): Rule => ({ kind: 'number', min, max });
const whole = (min: number, max: number): Rule => ({ kind: 'number', min, max, integer: true });
const oneOf = (values: readonly string[]): Rule => ({ kind: 'enum', values });
const color: Rule = {
  kind: 'string', max: 7, pattern: /^#[0-9a-f]{6}$/i, says: 'a #rrggbb color',
};
const currency: Rule = {
  kind: 'string', max: 3, pattern: /^[A-Z]{3}$/, says: 'an ISO 4217 code such as USD',
};

const TEXT: Rule = {
  kind: 'object',
  fields: { size: number(6, 72), bold: flag, italic: flag, color, font: text(100) },
};
const NUMBER_FORMAT: Rules = {
  numberFormat: oneOf(CHART_NUMBER_FORMATS),
  decimals: whole(0, 10),
  currency,
};
const AXIS: Rule = {
  kind: 'object',
  fields: {
    title: text(200),
    min: number(),
    max: number(),
    majorUnit: number(0),
    log: flag,
    reversed: flag,
    gridlines: flag,
    minorGridlines: flag,
    hideLabels: flag,
    labelRotation: number(-90, 90),
    ...NUMBER_FORMAT,
    text: TEXT,
  },
};

/** Every option, by the name it is stored under. */
export const CHART_OPTION_RULES: { [K in keyof Required<ChartOptions>]: Rule } = {
  subtitle: text(500),
  altText: text(1000),
  headerRow: flag,
  seriesInRows: flag,
  excludeHidden: flag,
  blanks: oneOf(CHART_BLANKS),
  background: color,
  text: TEXT,
  titleText: TEXT,
  legendText: TEXT,
  categoryAxis: AXIS,
  valueAxis: AXIS,
  rightAxis: AXIS,
  dataLabels: {
    kind: 'object',
    fields: {
      position: oneOf(CHART_LABEL_POSITIONS),
      content: { kind: 'enums', values: CHART_LABEL_CONTENTS },
      ...NUMBER_FORMAT,
      text: TEXT,
    },
  },
  seriesStyles: {
    kind: 'map',
    key: /^(?:[A-Z]{1,3}|[1-9]\d{0,6})$/,
    keyName: 'a column letter or row number',
    max: MAX_SERIES_STYLES,
    fields: {
      color,
      colorIndex: whole(0, 1000),
      lineWidth: number(0.5, 20),
      dash: oneOf(CHART_DASHES),
      marker: oneOf(CHART_MARKERS),
      markerSize: number(2, 72),
      smooth: flag,
      showDataLabels: flag,
      trendline: oneOf(CHART_TRENDLINES),
      trendlineOrder: whole(2, 6),
      trendlinePeriod: whole(2, 255),
      trendlineEquation: flag,
      trendlineRSquared: flag,
      errorBars: oneOf(CHART_ERROR_BARS),
      errorValue: number(0),
      points: {
        kind: 'map',
        key: /^c:[^.]*$/,
        keyName: 'the chartPointKey of a category',
        max: 1000,
        fields: { color, explode: number(0, 100) },
      },
    },
  },
  gapWidth: number(0, 500),
  holeSize: number(10, 90),
  firstAngle: number(0, 360),
};

/**
 * The options that say how a chart looks and nothing about its data, so they
 * can be carried over to another chart. Of `seriesStyles`, `points` and
 * `colorIndex` belong to the data.
 */
export const CHART_STYLE_FIELDS = [
  'colorPalette', 'legendPosition', 'showGridlines', 'showDataLabels',
  'background', 'text', 'titleText', 'legendText', 'dataLabels', 'gapWidth',
  'holeSize', 'firstAngle',
] as const satisfies readonly (keyof SheetChart)[];

/**
 * The key of a category among the `points` of a series. Its own text will not
 * do: the document takes no `.` in a key.
 */
export function chartPointKey(category: string): string {
  // A lone surrogate, which a cell can hold, makes `encodeURIComponent` throw.
  const whole = category.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '\uFFFD',
  );
  return `c:${encodeURIComponent(whole).replace(/\./g, '%2E')}`;
}

/** The category a `chartPointKey` was made from. */
export function chartPointCategory(key: string): string {
  const encoded = key.replace(/^c:/, '');
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

/** `T` with `null` for what goes back to automatic. */
export type ChartPatch<T = SheetChart> = {
  [K in keyof T]?:
    | (NonNullable<T[K]> extends readonly unknown[]
        ? T[K]
        : NonNullable<T[K]> extends object
          ? ChartPatch<NonNullable<T[K]>>
          : T[K])
    | null;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Writes `patch` into `chart`, a plain object or one of the document. An
 * `undefined` leaves a field as it is, `null` removes it, an object is merged
 * and anything else replaces what was there. Only what differs is written, so
 * a change takes no more of the document than it needs.
 */
export function applyChartPatch(
  chart: SheetChart,
  patch: ChartPatch,
): void {
  merge(chart as unknown as Record<string, unknown>, patch);
}

/** What every object inherits, and a merge must not reach into. */
const INHERITED = ['__proto__', 'constructor', 'prototype'];

function merge(target: Record<string, unknown>, patch: object): void {
  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined || INHERITED.includes(field)) continue;
    const now = target[field];
    if (value === null) {
      if (now !== undefined) delete target[field];
    } else if (Array.isArray(value)) {
      target[field] = [...value];
    } else if (isObject(value)) {
      if (typeof now !== 'object' || now === null) {
        const fresh: Record<string, unknown> = {};
        merge(fresh, value);
        if (Object.keys(fresh).length > 0) target[field] = fresh;
      } else {
        merge(now as Record<string, unknown>, value);
      }
    } else if (now !== value) {
      target[field] = value;
    }
  }
}

/**
 * Checks the options among the fields of `raw` and returns them as a copy.
 * Fields that are not options are left to the caller. Throws an `Error` that
 * names the field. With `isPatch`, `null` stands for "back to automatic".
 */
export function parseChartOptions(
  raw: Record<string, unknown>,
  { isPatch = false }: { isPatch?: boolean } = {},
): ChartPatch<ChartOptions> {
  const known = Object.fromEntries(
    Object.keys(CHART_OPTION_RULES)
      .filter((field) => raw[field] !== undefined)
      .map((field) => [field, raw[field]]),
  );
  const options = readFields(known, CHART_OPTION_RULES, '', isPatch) as ChartPatch<ChartOptions>;
  if (countPointStyles(options) > MAX_POINT_STYLES) {
    throw new Error(`'seriesStyles' must style at most ${MAX_POINT_STYLES} points in all`);
  }
  return options;
}

/** Of all series of a chart together: each takes several nodes of the document. */
export const MAX_POINT_STYLES = 2000;

export function countPointStyles(chart: ChartPatch<ChartOptions>): number {
  return Object.values(chart.seriesStyles ?? {}).reduce(
    (sum, style) => sum + Object.keys(style?.points ?? {}).length,
    0,
  );
}

/**
 * The options `fields` of a chart as a plain copy, for drawing it. The
 * document can hold what no editor writes; by the rules `parseChartOptions`
 * refuses, that is left out here, so it counts as automatic.
 */
export function readChartOptions(
  chart: ChartOptions,
  fields: readonly (keyof ChartOptions)[],
): ChartOptions {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const value = readLeniently(chart[field], CHART_OPTION_RULES[field]);
    if (value !== undefined) out[field] = value;
  }
  return out as ChartOptions;
}

function readLeniently(value: unknown, rule: Rule): unknown {
  if (value === undefined || value === null) return undefined;
  if (rule.kind === 'object' || rule.kind === 'map') {
    if (!isObject(value)) return undefined;
    // The keys of a document's record can fail to list after concurrent edits.
    const known = safeWorksheetRecordEntries(value).flatMap(([key, entry]) => {
      let own: Rule | undefined;
      if (rule.kind === 'map') {
        if (rule.key.test(key)) own = { kind: 'object', fields: rule.fields };
      } else if (Object.prototype.hasOwnProperty.call(rule.fields, key)) {
        own = rule.fields[key];
      }
      const read = own && readLeniently(entry, own);
      return read === undefined ? [] : [[key, read] as const];
    });
    return known.length > 0 ? Object.fromEntries(known) : undefined;
  }
  let plain = value;
  if (rule.kind === 'enums') {
    // An array of the document can be iterated but is no `Array`.
    if (typeof value !== 'object' || !(Symbol.iterator in value)) return undefined;
    plain = [...(value as Iterable<unknown>)].filter((v) =>
      rule.values.includes(v as string),
    );
  }
  try {
    return readValue(plain, rule, '', false);
  } catch {
    return undefined;
  }
}

function readFields(
  raw: Record<string, unknown>,
  rules: Rules,
  path: string,
  isPatch: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const rule = Object.prototype.hasOwnProperty.call(rules, field)
      ? rules[field]
      : undefined;
    if (!rule) throw new Error(`'${path}${field}' is not a chart option`);
    out[field] =
      value === null && isPatch ? null : readValue(value, rule, path + field, isPatch);
  }
  return out;
}

/** Past this, sums and ranges of numbers are no longer finite. */
const MAX_NUMBER = 1e300;

function readValue(value: unknown, rule: Rule, at: string, isPatch: boolean): unknown {
  const fail = (says: string): never => {
    throw new Error(`'${at}' must be ${says}`);
  };
  switch (rule.kind) {
    case 'boolean':
      return typeof value === 'boolean' ? value : fail('a boolean');
    case 'string':
      if (typeof value !== 'string') return fail('a string');
      if (rule.pattern && !rule.pattern.test(value)) return fail(rule.says ?? 'valid');
      return value.length <= rule.max
        ? value
        : fail(`at most ${rule.max} characters long`);
    case 'number': {
      const { min = -Infinity, max = Infinity } = rule;
      if (typeof value !== 'number' || !(Math.abs(value) <= MAX_NUMBER)) {
        return fail('a finite number');
      }
      if (rule.integer && !Number.isInteger(value)) return fail('a whole number');
      if (value < min || value > max) {
        return fail(max === Infinity ? `at least ${min}` : `between ${min} and ${max}`);
      }
      return value;
    }
    case 'enum':
      return rule.values.includes(value as string)
        ? value
        : fail(`one of ${rule.values.join(', ')}`);
    case 'enums':
      return Array.isArray(value) &&
        value.length > 0 &&
        value.every((v) => rule.values.includes(v as string))
        ? [...new Set(value)]
        : fail(`a list of ${rule.values.join(', ')}`);
    case 'object':
      return isObject(value)
        ? readFields(value, rule.fields, `${at}.`, isPatch)
        : fail('an object');
    case 'map': {
      if (!isObject(value)) return fail('an object');
      const entries = Object.entries(value);
      if (entries.length > rule.max) return fail(`at most ${rule.max} entries long`);
      return Object.fromEntries(
        entries.map(([key, entry]) => {
          if (!rule.key.test(key)) {
            throw new Error(`a key of '${at}' must be ${rule.keyName}; got "${key}"`);
          }
          if (entry === null && isPatch) return [key, null];
          if (!isObject(entry)) throw new Error(`'${at}.${key}' must be an object`);
          return [key, readFields(entry, rule.fields, `${at}.${key}.`, isPatch)];
        }),
      );
    }
  }
}

/**
 * What to write so that the series that stay plotted keep their colors when
 * `next` takes the place of `plotted`. A series that joins gets the first
 * color of the palette no other has.
 */
export function pinSeriesColors(
  chart: Pick<SheetChart, 'seriesStyles'>,
  plotted: readonly string[],
  next: readonly string[],
): Record<string, ChartSeriesStyle> {
  const indexes = new Map<string, number>();
  plotted.forEach((key, at) => {
    if (next.includes(key)) {
      indexes.set(key, chart.seriesStyles?.[key]?.colorIndex ?? at);
    }
  });
  const taken = new Set(indexes.values());
  for (const key of next) {
    if (indexes.has(key)) continue;
    let free = 0;
    while (taken.has(free)) free++;
    taken.add(free);
    indexes.set(key, free);
  }
  return Object.fromEntries(
    [...indexes].map(([key, colorIndex]) => [key, { colorIndex }]),
  );
}
