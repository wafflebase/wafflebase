import { z } from 'zod';
import {
  CHART_OPTION_RULES,
  CHART_PALETTES,
  chartPointCategory,
  chartHasBlanks,
  chartPointKey,
  chartSeriesStyles,
  chartVariants,
  parseChartOptions,
  type ChartOptionRules,
  type ChartPatch,
  type ChartSeriesStyle,
  type SheetChart,
} from '@wafflebase/sheets';

/**
 * How the chart tools say what a chart is: the arguments, the same names in
 * what they return, and the checks that refuse what the chart would ignore.
 */

const LEGEND_POSITIONS = ['top', 'bottom', 'right', 'left', 'none'] as const;
const STACKINGS = ['none', 'stacked', 'percent'] as const;
const COLUMN = z.string();

// ------------------------------------------------------- options schema

type Rule = ChartOptionRules[string];
type OptionName = keyof typeof CHART_OPTION_RULES;

/** What a name and its values do not say by themselves. */
const HINTS: Partial<Record<OptionName, string>> = {
  altText: 'For screen readers',
  headerRow: 'Whether the first row names the series; detected when absent',
  seriesInRows:
    'Rows are the series: x_axis_column then names the series and ' +
    'series_columns are the categories',
  excludeHidden: 'Leave out hidden and filtered rows and columns',
  blanks: 'How empty cells are drawn; line, area, or bar with lines',
  text: 'All text of the chart; size in points',
  categoryAxis: 'Not pie. Bounds and steps only for numbers (scatter)',
  valueAxis: 'Not pie',
  rightAxis: 'The axis of right_axis_columns',
  dataLabels: 'Look of the labels that data_labels turns on',
  seriesStyles: 'Styles of single series, and of single points in points',
  gapWidth: 'bar: percent of a bar width between groups',
  holeSize: 'pie with donut: percent of the radius',
  firstAngle: 'pie: start of the first slice, degrees clockwise from the top',
};

/**
 * One property per option. The nested ones are described in a line of text
 * and checked by `parseChartOptions`: spelled out as JSON Schema, the three
 * axes alone would take more of the model's context than the other tools.
 */
function optionsShape(): Record<OptionName, z.ZodType> {
  const seen = new Map<Rule, string>();
  return Object.fromEntries(
    Object.entries(CHART_OPTION_RULES).map(([name, rule]) => {
      const hint = HINTS[name as OptionName];
      const nested = rule.kind === 'object' || rule.kind === 'map';
      const says = [hint, nested ? describeRule(rule, name, seen) : undefined]
        .filter(Boolean)
        .join('. ');
      const schema = schemaOf(rule);
      return [name, says ? schema.describe(says) : schema];
    }),
  ) as Record<OptionName, z.ZodType>;
}

function schemaOf(rule: Rule): z.ZodType {
  switch (rule.kind) {
    case 'boolean':
      return z.boolean();
    case 'string':
      // No pattern in the schema: JSON Schema has no `i` flag, so a host that
      // checks it would refuse #FF0000. The parser checks it.
      return rule.says
        ? z.string().describe(rule.says)
        : z.string().max(rule.max);
    case 'number': {
      const number = rule.integer ? z.int() : z.number();
      return number.min(rule.min ?? -1e15).max(rule.max ?? 1e15);
    }
    case 'enum':
      return z.enum(rule.values as [string, ...string[]]);
    case 'enums':
      return z.array(z.enum(rule.values as [string, ...string[]])).min(1);
    case 'object':
    case 'map':
      return z.record(z.string(), z.unknown());
  }
}

/** A rule as a TypeScript-like type; one met before is named, not repeated. */
function describeRule(rule: Rule, at: string, seen: Map<Rule, string>): string {
  const fields = (rules: ChartOptionRules) =>
    `{ ${Object.entries(rules)
      .map(([name, field]) => {
        const says = describeRule(field, `${at}.${name}`, seen);
        return `${name}: ${says}`;
      })
      .join(', ')} }`;
  switch (rule.kind) {
    case 'boolean':
      return 'boolean';
    case 'string':
      return rule.says ?? 'string';
    case 'number':
      if (rule.max !== undefined) return `${rule.min}..${rule.max}`;
      return rule.min !== undefined ? `number >= ${rule.min}` : 'number';
    case 'enums':
      return `(${rule.values.join('|')})[]`;
    default: {
      const earlier = seen.get(rule);
      if (earlier) return `as ${earlier}`;
      seen.set(rule, at);
      if (rule.kind === 'enum') return rule.values.join('|');
      if (rule.kind === 'object') return fields(rule.fields);
      const key = at.endsWith('.points') ? 'category name' : rule.keyName;
      return `{ [${key}]: ${fields(rule.fields)} }`;
    }
  }
}

function nullableShape(
  shape: Record<string, z.ZodType>,
): Record<string, z.ZodType> {
  return Object.fromEntries(
    Object.entries(shape).map(([name, schema]) => [name, schema.nullable()]),
  );
}

const OPTIONS = optionsShape();
// Strict: a misspelled option would otherwise be dropped in silence.
const addOptions = z
  .strictObject(OPTIONS)
  .partial()
  .describe('Further looks of the chart; leave out what should be automatic');
const updateOptions = z
  .strictObject(nullableShape(OPTIONS))
  .partial()
  .describe(
    'Options to change; objects are merged, and null at any depth puts an ' +
      'option back to automatic',
  );

// ----------------------------------------------------------- arguments

/** The optional fields of a chart besides `options`, by argument name. */
const LOOKS = {
  title: z.string().max(200),
  x_axis_column: COLUMN.describe(
    'Column letter of the category labels, e.g. "A"',
  ),
  series_columns: z
    .array(COLUMN)
    .min(1)
    .max(50)
    .describe('Column letters plotted as series, e.g. ["B", "C"]'),
  legend_position: z.enum(LEGEND_POSITIONS),
  stacking: z
    .enum(STACKINGS)
    .describe('bar and area: stack the series; percent makes 100% stacks'),
  horizontal: z
    .boolean()
    .describe('bar: bars lie down; good for long category names'),
  donut: z.boolean().describe('pie: with a hole'),
  line_columns: z
    .array(COLUMN)
    .max(50)
    .describe('bar, not horizontal: series columns drawn as lines'),
  right_axis_columns: z
    .array(COLUMN)
    .max(50)
    .describe(
      'Series columns drawn as lines (all of a line chart, line_columns ' +
        'of a bar chart) that are measured on a second axis at the right',
    ),
  data_labels: z
    .boolean()
    .describe('Write the values (pie: the shares) on the chart'),
  show_gridlines: z.boolean().describe('Not pie; on by default'),
  color_palette: z.enum(CHART_PALETTES),
};

type Nullable<S extends z.ZodRawShape> = {
  [K in keyof S]: z.ZodNullable<S[K]>;
};

export const chartLookArgs = {
  ...z.object(LOOKS).partial().shape,
  options: addOptions.optional(),
};
export const chartLookChanges = {
  ...z.object(nullableShape(LOOKS) as Nullable<typeof LOOKS>).partial().shape,
  options: updateOptions.optional(),
};

const LOOK_FIELDS = {
  title: 'title',
  x_axis_column: 'xAxisColumn',
  series_columns: 'seriesColumns',
  legend_position: 'legendPosition',
  stacking: 'stacking',
  horizontal: 'horizontal',
  donut: 'donut',
  line_columns: 'lineColumns',
  right_axis_columns: 'rightAxisColumns',
  data_labels: 'showDataLabels',
  show_gridlines: 'showGridlines',
  color_palette: 'colorPalette',
} as const satisfies Record<keyof typeof LOOKS, keyof SheetChart>;

type LookArgs = {
  [K in keyof typeof LOOKS]?: z.infer<(typeof LOOKS)[K]> | null;
} & { options?: Record<string, unknown> };

/**
 * The fields of a chart the arguments set, `null` for what goes back to
 * automatic. `column` checks a column letter given for an argument.
 */
export function chartFieldsOf(
  args: LookArgs,
  column: (value: string, arg: string) => string,
  isPatch: boolean,
): ChartPatch {
  const fields: Record<string, unknown> = {};
  for (const [arg, field] of Object.entries(LOOK_FIELDS)) {
    const value = args[arg as keyof typeof LOOKS];
    if (value === undefined) continue;
    if (arg === 'x_axis_column' && typeof value === 'string') {
      fields[field] = column(value, arg);
    } else if (Array.isArray(value)) {
      fields[field] = value.map((v) => column(v, arg));
    } else {
      fields[field] = value;
    }
  }
  const options = parseChartOptions(
    mapPointKeys(args.options ?? {}, chartPointKey),
    { isPatch },
  );
  return { ...fields, ...options } as ChartPatch;
}

/**
 * A stored chart (plain JSON) by the names of the arguments, so that what a
 * tool returns can be passed back to change it.
 */
export function chartView(chart: SheetChart) {
  const looks = Object.entries(LOOK_FIELDS).flatMap(([arg, field]) =>
    chart[field] === undefined ? [] : [[arg, chart[field]] as const],
  );
  const options = Object.fromEntries(
    Object.keys(CHART_OPTION_RULES)
      .filter((name) => chart[name as OptionName] !== undefined)
      .map((name) => [name, chart[name as OptionName]]),
  );
  return {
    id: chart.id,
    type: chart.type,
    data_range: chart.sourceRange,
    data_tab: chart.sourceTabId,
    anchor: chart.anchor,
    width: chart.width,
    height: chart.height,
    ...(Object.fromEntries(looks) as Record<string, unknown>),
    ...(Object.keys(options).length > 0
      ? { options: mapPointKeys(options, chartPointCategory) }
      : {}),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Agents name a point by its category; the document encodes that. */
function mapPointKeys(
  options: Record<string, unknown>,
  toKey: (key: string) => string,
): Record<string, unknown> {
  const { seriesStyles } = options;
  if (!isObject(seriesStyles)) return options;
  const entries = Object.entries(seriesStyles).map(
    ([series, style]): [string, unknown] => {
      if (!isObject(style) || !isObject(style.points)) return [series, style];
      const mapped = Object.entries(style.points).map(
        ([k, v]) => [toKey(k), v] as const,
      );
      return [series, { ...style, points: Object.fromEntries(mapped) }];
    },
  );
  return { ...options, seriesStyles: Object.fromEntries(entries) };
}

// -------------------------------------------------------------- checks

/** The columns drawn as lines, or whether all are. */
const linesOf = (chart: SheetChart): true | string[] => {
  if (chart.type === 'line') return true;
  if (!chartVariants(chart).canMixLines || chart.seriesInRows) return [];
  return chart.lineColumns ?? [];
};
const notPie = [
  (chart: SheetChart) => chart.type !== 'pie',
  'a type other than "pie"',
] as const;

/** Which charts a field applies to, and how to say so. */
const APPLIES: {
  [K in keyof SheetChart]?: readonly [(chart: SheetChart) => boolean, string];
} = {
  stacking: [
    ({ type }) => type === 'bar' || type === 'area',
    'type "bar" or "area"',
  ],
  horizontal: [({ type }) => type === 'bar', 'type "bar"'],
  donut: [({ type }) => type === 'pie', 'type "pie"'],
  lineColumns: [
    (chart) => chartVariants(chart).canMixLines && !chart.seriesInRows,
    'type "bar" that is not horizontal, without seriesInRows',
  ],
  rightAxisColumns: [
    (chart) => !chart.seriesInRows,
    'a chart without seriesInRows',
  ],
  rightAxis: [
    (chart) => chart.type === 'line' || chartVariants(chart).canMixLines,
    'type "line", or "bar" that is not horizontal',
  ],
  showGridlines: notPie,
  categoryAxis: notPie,
  valueAxis: notPie,
  blanks: [
    (chart) => {
      const lines = linesOf(chart);
      return chartHasBlanks(chart, lines === true || lines.length > 0);
    },
    'type "line" or "area", or "bar" with line_columns',
  ],
  gapWidth: [({ type }) => type === 'bar', 'type "bar"'],
  holeSize: [
    (chart) => chartVariants(chart).donut,
    'type "pie" with donut',
  ],
  firstAngle: [({ type }) => type === 'pie', 'type "pie"'],
};

/** The part of a series each of its styles is about. */
const STYLE_PARTS: {
  [K in keyof ChartSeriesStyle]?: readonly [
    keyof ReturnType<typeof chartSeriesStyles>,
    string,
  ];
} = {
  lineWidth: ['line', 'a series drawn as a line, or type "area"'],
  dash: ['line', 'a series drawn as a line, or type "area"'],
  smooth: ['smooth', 'a series drawn as a line'],
  marker: ['markers', 'a series drawn as a line, or type "area" or "scatter"'],
  markerSize: [
    'markers',
    'a series drawn as a line, or type "area" or "scatter"',
  ],
  trendline: ['trendline', 'a series that is not stacked, in no pie'],
  errorBars: ['errorBars', 'a series that is not 100% stacked, in no pie'],
};

function assertSeriesStylesApply(chart: SheetChart, fields: ChartPatch): void {
  const lines = linesOf(chart);
  for (const [series, style] of Object.entries(fields.seriesStyles ?? {})) {
    if (!style) continue;
    const name = `options.seriesStyles.${series}`;
    const parts = chartSeriesStyles(
      chart,
      lines === true || lines.includes(series),
    );
    for (const key of Object.keys(STYLE_PARTS) as (keyof ChartSeriesStyle)[]) {
      const [part, needs] = STYLE_PARTS[key]!;
      if (!isPlain(style[key]) && !parts[part]) {
        throw new Error(`${name}.${key} needs ${needs}`);
      }
    }
    const isExploded = Object.values(style.points ?? {}).some(
      (point) => point?.explode,
    );
    if (isExploded && chart.type !== 'pie') {
      throw new Error(`${name}.points: explode needs type "pie"`);
    }
  }
}

const argOf = (field: string): string =>
  Object.entries(LOOK_FIELDS).find(([, name]) => name === field)?.[0] ??
  `options.${field}`;

/** Asks for nothing special, so it does no harm where it does not apply. */
const isPlain = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === false ||
  value === 'none' ||
  (Array.isArray(value) && value.length === 0);

/**
 * Throws when `chart` would ignore what the arguments set (`fields`), since
 * the reply would claim it is there. What the chart held before is left
 * alone: a chart keeps the options of a type it may be switched back to.
 */
export function assertFieldsApply(chart: SheetChart, fields: ChartPatch): void {
  for (const field of Object.keys(APPLIES) as (keyof SheetChart)[]) {
    const [applies, needs] = APPLIES[field]!;
    if (
      field === 'showGridlines'
        ? fields[field] !== true
        : isPlain(fields[field])
    ) {
      continue;
    }
    if (!applies(chart)) throw new Error(`${argOf(field)} needs ${needs}`);
  }
  assertSeriesStylesApply(chart, fields);

  const { seriesColumns } = chart;
  const notPlotted = fields.lineColumns?.find(
    (c) => seriesColumns && !seriesColumns.includes(c),
  );
  if (notPlotted) {
    throw new Error(`line_columns "${notPlotted}" is not in series_columns`);
  }
  const drawnAsLines = linesOf(chart);
  const lines = drawnAsLines === true ? seriesColumns : drawnAsLines;
  const notLine = fields.rightAxisColumns?.find(
    (c) => lines && !lines.includes(c),
  );
  if (notLine) {
    throw new Error(
      `right_axis_columns "${notLine}" is not drawn as a line; ` +
        'list it in line_columns of a bar chart, or use type "line"',
    );
  }
}
