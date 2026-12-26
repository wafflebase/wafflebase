import { BadRequestException } from '@nestjs/common';
import {
  applyChartPatch,
  CHART_OPTION_RULES,
  countPointStyles,
  MAX_POINT_STYLES,
  MAX_SERIES_STYLES,
  parseChartOptions,
  parseRef,
  toPlainValue,
} from '@wafflebase/sheets';
import type { ChartPatch, SheetChart } from '@wafflebase/sheets';

const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'scatter'] as const;
const LEGEND_POSITIONS = ['top', 'bottom', 'right', 'left', 'none'] as const;
const STACKINGS = ['none', 'stacked', 'percent'] as const;

function reject(message: string): never {
  throw new BadRequestException(message);
}

type FieldReader = (value: unknown, field: string) => unknown;

const readId: FieldReader = (value, field) => {
  if (typeof value !== 'string' || value.length === 0) {
    reject(`chart '${field}' must be a non-empty string`);
  }
  return value;
};

/** What a proxy of the document answers itself, whatever is stored there. */
const PROXY_NAMES = ['getID', 'toJSON', 'toJS', 'toJSForTest', 'toString'];

/** The id is a key of the document, so it has to be one that reads back. */
const readChartId: FieldReader = (value, field) => {
  const id = readId(value, field) as string;
  if (id.includes('.') || id in {} || PROXY_NAMES.includes(id)) {
    reject(`chart '${field}' "${id}" cannot be used: choose another one`);
  }
  return id;
};

const readNumber: FieldReader = (value, field) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    reject(`chart '${field}' must be a finite number`);
  }
  return value;
};

const readSize: FieldReader = (value, field) => {
  if ((readNumber(value, field) as number) <= 0) {
    reject("chart 'width' and 'height' must be positive");
  }
  return value;
};

const readString: FieldReader = (value, field) => {
  if (typeof value !== 'string') reject(`chart '${field}' must be a string`);
  return value;
};

const readBoolean: FieldReader = (value, field) => {
  if (typeof value !== 'boolean') reject(`chart '${field}' must be a boolean`);
  return value;
};

const readColumns: FieldReader = (value, field) => {
  if (!Array.isArray(value) || value.some((s) => typeof s !== 'string')) {
    reject(`chart '${field}' must be an array of strings`);
  }
  // The lists are matched against each other as written.
  return (value as string[]).map((column) => column.trim().toUpperCase());
};

const readAnchor: FieldReader = (value, field) => {
  const anchor = readId(value, field) as string;
  try {
    parseRef(anchor); // throws a plain Error on a malformed A1 anchor
  } catch {
    reject(`chart '${field}' must be a valid A1 reference; got "${anchor}"`);
  }
  return anchor;
};

const oneOf =
  (values: readonly string[]): FieldReader =>
  (value, field) => {
    if (!values.includes(value as string)) {
      reject(`chart '${field}' must be one of ${values.join(', ')}`);
    }
    return value;
  };

/**
 * The fields of a chart that `parseChartOptions` does not know. The source is
 * only checked to be there: a chart outlives a deleted tab or range, and what
 * GET returns must be accepted back.
 */
const REQUIRED_FIELDS = {
  id: readChartId,
  type: oneOf(CHART_TYPES),
  sourceTabId: readId,
  sourceRange: readId,
  anchor: readAnchor,
  offsetX: readNumber,
  offsetY: readNumber,
  width: readSize,
  height: readSize,
} satisfies { [K in keyof SheetChart]?: FieldReader };

const OPTIONAL_FIELDS = {
  title: readString,
  xAxisColumn: readString,
  colorPalette: readString,
  legendPosition: oneOf(LEGEND_POSITIONS),
  stacking: oneOf(STACKINGS),
  seriesColumns: readColumns,
  lineColumns: readColumns,
  rightAxisColumns: readColumns,
  showGridlines: readBoolean,
  horizontal: readBoolean,
  donut: readBoolean,
  showDataLabels: readBoolean,
} satisfies { [K in keyof SheetChart]?: FieldReader };

function readOptions(c: Record<string, unknown>, isPatch: boolean) {
  try {
    return parseChartOptions(c, { isPatch });
  } catch (error) {
    const { message } = error as Error;
    reject(message.startsWith("'") ? `chart ${message}` : `chart: ${message}`);
  }
}

function parseChart(raw: unknown, index: number): SheetChart {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    reject(`charts[${index}] must be an object`);
  }
  const c = raw as Record<string, unknown>;
  const chart: Record<string, unknown> = {};
  for (const [field, read] of Object.entries(REQUIRED_FIELDS)) {
    chart[field] = read(c[field], field);
  }
  for (const [field, read] of Object.entries(OPTIONAL_FIELDS)) {
    if (c[field] !== undefined) chart[field] = read(c[field], field);
  }
  return { ...chart, ...readOptions(c, false) } as SheetChart;
}

/** Of all charts of a request, whose styles all become nodes of the document. */
const MAX_STYLES_PER_REQUEST = 10000;

/**
 * Validate a `{ charts: SheetChart[] }` body. The list replaces the whole chart
 * collection (keyed by each chart's `id`); omitting a chart deletes it. Each
 * chart is structurally validated and `id`s must be unique.
 */
export function parseCharts(body: unknown): SheetChart[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('body must be an object { charts: [...] }');
  }
  const charts = (body as Record<string, unknown>).charts;
  if (!Array.isArray(charts)) {
    throw new BadRequestException("'charts' must be an array");
  }
  const seen = new Set<string>();
  let styles = 0;
  return charts.map((raw, i) => {
    const chart = parseChart(raw, i);
    styles += Object.keys(chart.seriesStyles ?? {}).length;
    styles += countPointStyles(chart);
    if (styles > MAX_STYLES_PER_REQUEST) {
      throw new BadRequestException(
        `'charts' must style at most ${MAX_STYLES_PER_REQUEST} series and points in all`,
      );
    }
    if (seen.has(chart.id)) {
      throw new BadRequestException(`duplicate chart id "${chart.id}"`);
    }
    seen.add(chart.id);
    return chart;
  });
}

/**
 * Validate a `{ chart: SheetChart }` body for appending one chart. Same
 * structural checks as a chart inside `parseCharts`.
 */
export function parseChartEntry(body: unknown): SheetChart {
  const chart = entryOf(body, 'chart');
  return parseCharts({ charts: [chart] })[0];
}

/**
 * Validate a `{ chart: ChartPatch }` body for changing some fields of one
 * chart. `null` sends an optional field back to automatic. A field no chart
 * has is refused, unlike in a whole chart, where it may come from a newer
 * client: here the caller would believe it was set.
 */
export function parseChartPatch(body: unknown): ChartPatch {
  const raw = entryOf(body, 'chart');
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    reject("'chart' must be an object");
  }
  const c = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(c)) {
    if (value === undefined) continue;
    if (field === 'id') reject("chart 'id' cannot be changed");
    if (Object.hasOwn(REQUIRED_FIELDS, field)) {
      if (value === null) reject(`chart '${field}' cannot be null`);
      patch[field] = REQUIRED_FIELDS[field as keyof typeof REQUIRED_FIELDS](
        value,
        field,
      );
    } else if (Object.hasOwn(OPTIONAL_FIELDS, field)) {
      patch[field] =
        value === null
          ? null
          : OPTIONAL_FIELDS[field as keyof typeof OPTIONAL_FIELDS](
              value,
              field,
            );
    } else if (!Object.hasOwn(CHART_OPTION_RULES, field)) {
      reject(`'${field}' is not a field of a chart`);
    }
  }
  return { ...patch, ...readOptions(c, true) } as ChartPatch;
}

/**
 * The styles a chart has once `patch` is merged into it. One patch after
 * another could add styles without end, though each is within the limit.
 */
export function assertStylesFit(chart: SheetChart, patch: ChartPatch): void {
  // Plain first: the keys of a proxy can fail to list after concurrent edits.
  const current = toPlainValue(chart);
  const merged = structuredClone(current);
  applyChartPatch(merged, patch);
  const check = (max: number, what: string, count: (c: SheetChart) => number) => {
    // One that has more already can still be changed otherwise, or cleared.
    if (count(merged) > max && count(merged) > count(current)) {
      reject(`a chart must style at most ${max} ${what} in all`);
    }
  };
  check(MAX_POINT_STYLES, 'points', countPointStyles);
  check(
    MAX_SERIES_STYLES,
    'series',
    (c) => Object.keys(c.seriesStyles ?? {}).length,
  );
}

function entryOf(body: unknown, field: string): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(`body must be an object { ${field}: {...} }`);
  }
  const entry = (body as Record<string, unknown>)[field];
  if (entry === undefined) {
    throw new BadRequestException(`'${field}' is required`);
  }
  return entry;
}
