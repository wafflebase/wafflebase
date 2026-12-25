import { BadRequestException } from '@nestjs/common';
import { parseRef } from '@wafflebase/sheets';
import type { SheetChart } from '@wafflebase/sheets';

const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'scatter'] as const;
const LEGEND_POSITIONS = ['top', 'bottom', 'right', 'left', 'none'] as const;
const STACKINGS = ['none', 'stacked', 'percent'] as const;
const FLAGS = ['showGridlines', 'horizontal', 'donut', 'showDataLabels'] as const;
const COLUMN_LISTS = [
  'seriesColumns',
  'lineColumns',
  'rightAxisColumns',
] as const;

function reject(message: string): never {
  throw new BadRequestException(message);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    reject(`chart '${field}' must be a non-empty string`);
  }
  return value;
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    reject(`chart '${field}' must be a finite number`);
  }
  return value;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') reject(`chart '${field}' must be a string`);
  return value;
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') reject(`chart '${field}' must be a boolean`);
  return value;
}

function optionalStrings(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((s) => typeof s !== 'string')) {
    reject(`chart '${field}' must be an array of strings`);
  }
  return value as string[];
}

function parseChart(raw: unknown, index: number): SheetChart {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    reject(`charts[${index}] must be an object`);
  }
  const c = raw as Record<string, unknown>;

  const type = c.type;
  if (!CHART_TYPES.includes(type as (typeof CHART_TYPES)[number])) {
    reject(`chart 'type' must be one of ${CHART_TYPES.join(', ')}`);
  }

  const anchor = requireString(c.anchor, 'anchor');
  try {
    parseRef(anchor); // throws a plain Error on a malformed A1 anchor
  } catch {
    reject(`chart 'anchor' must be a valid A1 reference; got "${anchor}"`);
  }

  const width = requireNumber(c.width, 'width');
  const height = requireNumber(c.height, 'height');
  if (width <= 0 || height <= 0) {
    reject("chart 'width' and 'height' must be positive");
  }

  let legendPosition: SheetChart['legendPosition'];
  if (c.legendPosition !== undefined) {
    if (
      !LEGEND_POSITIONS.includes(
        c.legendPosition as (typeof LEGEND_POSITIONS)[number],
      )
    ) {
      reject(
        `chart 'legendPosition' must be one of ${LEGEND_POSITIONS.join(', ')}`,
      );
    }
    legendPosition = c.legendPosition as SheetChart['legendPosition'];
  }

  if (
    c.stacking !== undefined &&
    !STACKINGS.includes(c.stacking as (typeof STACKINGS)[number])
  ) {
    reject(`chart 'stacking' must be one of ${STACKINGS.join(', ')}`);
  }

  const chart: SheetChart = {
    id: requireString(c.id, 'id'),
    type: type as SheetChart['type'],
    sourceTabId: requireString(c.sourceTabId, 'sourceTabId'),
    sourceRange: requireString(c.sourceRange, 'sourceRange'),
    anchor,
    offsetX: requireNumber(c.offsetX, 'offsetX'),
    offsetY: requireNumber(c.offsetY, 'offsetY'),
    width,
    height,
  };

  const title = optionalString(c.title, 'title');
  if (title !== undefined) chart.title = title;
  const xAxisColumn = optionalString(c.xAxisColumn, 'xAxisColumn');
  if (xAxisColumn !== undefined) chart.xAxisColumn = xAxisColumn;
  const colorPalette = optionalString(c.colorPalette, 'colorPalette');
  if (colorPalette !== undefined) chart.colorPalette = colorPalette;
  if (legendPosition !== undefined) chart.legendPosition = legendPosition;
  if (c.stacking !== undefined) {
    chart.stacking = c.stacking as SheetChart['stacking'];
  }
  for (const field of COLUMN_LISTS) {
    const columns = optionalStrings(c[field], field);
    if (columns !== undefined) {
      // The lists are matched against each other as written.
      chart[field] = columns.map((column) => column.trim().toUpperCase());
    }
  }
  for (const field of FLAGS) {
    const flag = optionalBoolean(c[field], field);
    if (flag !== undefined) chart[field] = flag;
  }

  return chart;
}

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
  return charts.map((raw, i) => {
    const chart = parseChart(raw, i);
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
