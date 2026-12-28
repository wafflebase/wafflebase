import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  applyChartPatch,
  MaxCellFontSize,
  MinCellFontSize,
  NumberFormats,
  type CellStyle,
  type ChartPatch,
  type ConditionalFormatOperator,
  type ConditionalFormatStyle,
  type Range,
  type RangeStylePatch,
  type SheetChart,
} from '@wafflebase/sheets';
import {
  columnToLetters,
  lettersToColumn,
  parseA1,
  parseRange,
  rangeToA1,
  toA1,
  type RangeBounds,
} from './a1';
import {
  assertFieldsApply,
  chartFieldsOf,
  chartLookArgs,
  chartLookChanges,
  chartView,
} from './chart-tool-args';
import { configuredPublicApiUrl } from '../oauth/oauth-config';
import { json } from './render';
import type { ToolDef, TabInfo } from './tools';
import { seg, V1Client } from './v1-client';

/**
 * Sheets tools for making an agent-built sheet look finished: formatting,
 * sizes and freeze panes, tabs, charts, conditional formats and images.
 *
 * Each is a thin adapter over the worksheet routes of `/api/v1`. The "add"
 * tools (and formatting) use the POST append routes, which add one entry in a
 * single Yorkie update; they never read a collection and PUT it back, which
 * would drop whatever a collaborator added in between.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

// ---------------------------------------------------------------- schemas

const documentId = z.string().min(1).describe('Document id');
const tabParam = z
  .string()
  .min(1)
  .optional()
  .describe('Sheet tab id or name; defaults to the first tab');
const color = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'a #rgb or #rrggbb color');
const a1Range = z.string().min(1).max(32);

/** Bounds that keep one call's payload and stored geometry reasonable. */
const MAX_SIZE_PX = 2000;
const MAX_DIMENSION_INDICES = 1000;
/** The engine's `MaxSnappedFreeze`: deeper freezes are refused by v1. */
const MAX_FREEZE = 1000;
const MAX_OBJECT_PX = 4000;

const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'scatter'] as const;
const chartId = z.string().min(1).describe('Chart id from sheets_list_charts');
const chartRange = a1Range.describe('A1 range of the data, e.g. "A1:C13"');
const chartAnchor = z
  .string()
  .describe('Cell the top-left corner sits on, e.g. "F2"');
const chartSize = z.number().min(100).max(MAX_OBJECT_PX);
const CONDITIONS = [
  'isEmpty',
  'isNotEmpty',
  'textContains',
  'greaterThan',
  'between',
  'dateBefore',
  'dateAfter',
] as const satisfies readonly ConditionalFormatOperator[];

// ---------------------------------------------------------------- helpers

function docPath(id: string, rest = ''): string {
  return `documents/${seg(id)}${rest}`;
}

function tabPath(id: string, tabId: string, rest: string): string {
  return docPath(id, `/tabs/${seg(tabId)}/${rest}`);
}

/** Same lookup as `sheets_write_range`: id, then case-insensitive name. */
async function resolveTab(
  v1: V1Client,
  id: string,
  tab: string | undefined,
): Promise<TabInfo> {
  const raw = await v1.get(docPath(id, '/tabs'));
  const tabs: TabInfo[] = Array.isArray(raw)
    ? (raw as TabInfo[])
    : ((raw as { tabs?: TabInfo[] } | undefined)?.tabs ?? []);
  if (!tab) {
    const first = tabs.find((t) => (t.type ?? 'sheet') === 'sheet') ?? tabs[0];
    if (!first) throw new Error('This spreadsheet has no tabs');
    return first;
  }
  const wanted = tab.toLowerCase();
  const found =
    tabs.find((t) => t.id === tab) ??
    tabs.find((t) => (t.name ?? '').toLowerCase() === wanted);
  if (!found) {
    const names = tabs.map((t) => `"${t.name ?? t.id}" (${t.id})`).join(', ');
    throw new Error(`No tab "${tab}". Tabs: ${names || 'none'}`);
  }
  return found;
}

function put<T = unknown>(v1: V1Client, path: string, body: unknown) {
  return v1.request<T>('PUT', path, { body });
}

function toEngineRange({ start, end }: RangeBounds): Range {
  return [
    { r: start.row, c: start.col },
    { r: end.row, c: end.col },
  ];
}

function tabRef(tab: TabInfo) {
  return { id: tab.id, name: tab.name };
}

function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

/** `"B"` or `"B:D"` → column span; `"3"` or `"3:5"` → row span (inclusive). */
function keySpan(
  key: string,
  axis: 'column' | 'row',
): { from: number; to: number } {
  const parts = key.trim().split(':');
  const pattern = axis === 'column' ? /^[A-Za-z]{1,3}$/ : /^[1-9]\d{0,6}$/;
  if (parts.length > 2 || !parts.every((p) => pattern.test(p))) {
    const example = axis === 'column' ? '"B" or "B:D"' : '"3" or "3:5"';
    throw new Error(`"${key}" is not a ${axis} key; use ${example}`);
  }
  const toIndex = (p: string) =>
    axis === 'column' ? parseA1(`${p}1`).col : parseA1(`A${p}`).row;
  const a = toIndex(parts[0]);
  const b = parts.length === 2 ? toIndex(parts[1]) : a;
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

function expandSizes(
  input: Record<string, number | null>,
  axis: 'column' | 'row',
): Record<string, number | null> {
  const tooMany = () =>
    new Error(`At most ${MAX_DIMENSION_INDICES} ${axis}s per call`);
  // Every span is sized before anything is expanded, so a key such as
  // "1:1000000" is refused without building a million entries.
  const spans = Object.entries(input).map(([key, size]) => ({
    ...keySpan(key, axis),
    size,
  }));
  let total = 0;
  for (const { from, to } of spans) {
    total += to - from + 1;
    if (total > MAX_DIMENSION_INDICES) {
      // Overlapping keys may still fit once deduplicated; count exactly.
      const distinct = new Set<number>();
      for (const span of spans) {
        if (span.to - span.from + 1 > MAX_DIMENSION_INDICES) throw tooMany();
        for (let i = span.from; i <= span.to; i++) {
          distinct.add(i);
          if (distinct.size > MAX_DIMENSION_INDICES) throw tooMany();
        }
      }
      break;
    }
  }
  const out: Record<string, number | null> = {};
  for (const { from, to, size } of spans) {
    for (let i = from; i <= to; i++) out[String(i)] = size;
  }
  return out;
}

async function readCharts(
  v1: V1Client,
  id: string,
  tabId: string,
): Promise<SheetChart[]> {
  const res = await v1.get<{ charts?: SheetChart[] }>(
    tabPath(id, tabId, 'charts'),
  );
  return res?.charts ?? [];
}

/** The range a chart reads now, which may be lost (`#REF!`). */
function chartBounds(chart: SheetChart): RangeBounds {
  try {
    return parseRange(chart.sourceRange);
  } catch {
    throw new Error(
      `The chart has no valid data range (${chart.sourceRange}); ` +
        'pass data_range with its columns',
    );
  }
}

/** With a new range, columns chosen for the old one may no longer be in it. */
function assertColumnsInside(chart: SheetChart, bounds: RangeBounds): void {
  const check = (column: string, arg: string) => {
    try {
      columnLetter(column, bounds, arg);
    } catch (error) {
      throw new Error(
        `${(error as Error).message}; pass new ${arg}, or null to choose ` +
          'from the data',
      );
    }
  };
  // Empty: no label column, on purpose.
  if (chart.xAxisColumn) check(chart.xAxisColumn, 'x_axis_column');
  chart.seriesColumns?.forEach((c) => check(c, 'series_columns'));
}

function columnLetter(value: string, bounds: RangeBounds, field: string) {
  const letters = value.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(letters)) {
    throw new Error(`${field} "${value}" is not a column letter`);
  }
  const col = lettersToColumn(letters);
  if (col < bounds.start.col || col > bounds.end.col) {
    throw new Error(
      `${field} "${letters}" is outside the data range ${rangeToA1(bounds)}`,
    );
  }
  return letters;
}

/**
 * A src the sheet editor can render for every viewer, never a script. An
 * image uploaded to this workspace is stored absolute on the public API
 * origin, as the editor stores its uploads (`resolveImageUrl` in the
 * frontend's `image-upload.ts`), so it loads from a frontend on another
 * origin; without a configured origin it stays relative (same-origin install).
 */
function checkImageUrl(url: string, workspaceId: string): string {
  const uploaded = new RegExp(
    `^/api/v1/workspaces/${escapeRegExp(workspaceId)}/images/[A-Za-z0-9._-]+$`,
  );
  if (uploaded.test(url)) {
    const base = configuredPublicApiUrl();
    return base ? `${base}${url}` : url;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      'url must be an https URL or an image uploaded to this workspace',
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(
      'url must be an https URL or an image uploaded to this workspace',
    );
  }
  return parsed.toString();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------- tools

export const SHEETS_TOOLS: ToolDef[] = [
  tool({
    name: 'sheets_format_range',
    overwrites: true,
    title: 'Format sheet range',
    class: 'write',
    description:
      'Format an A1 range of a spreadsheet tab: bold, italic, underline, ' +
      'strikethrough, font and size, text and fill colors, alignment, ' +
      'number format (currency, percent, date, ...) and borders. Only the properties you ' +
      'pass change; they replace the same properties already set on those ' +
      'cells. Cell values are untouched.',
    inputSchema: z.object({
      document_id: documentId,
      range: a1Range.describe('A1 range, e.g. "A1:D1"'),
      tab_id: tabParam,
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      underline: z.boolean().optional(),
      strikethrough: z.boolean().optional(),
      font_family: z
        .string()
        .min(1)
        .max(100)
        .optional()
        .describe('One font family, e.g. "Roboto". The default is Arial'),
      font_size: z
        .number()
        .min(MinCellFontSize)
        .max(MaxCellFontSize)
        .optional()
        .describe('Font size in points. The default is 10'),
      text_color: color.optional().describe('Text color, e.g. "#1a73e8"'),
      fill_color: color.optional().describe('Background color'),
      align: z.enum(['left', 'center', 'right']).optional(),
      vertical_align: z.enum(['top', 'middle', 'bottom']).optional(),
      number_format: z
        .enum(NumberFormats as [string, ...string[]])
        .optional()
        .describe('How numbers display'),
      currency: z
        .string()
        .regex(/^[A-Za-z]{3}$/, 'an ISO 4217 code such as USD')
        .optional()
        .describe('Currency code for currency/accounting, e.g. "USD"'),
      decimals: z
        .number()
        .int()
        .min(0)
        .max(10)
        .optional()
        .describe('Decimal places'),
      borders: z
        .enum(['all', 'outer', 'none'])
        .optional()
        .describe(
          '"all" outlines every cell, "outer" only the range edge, "none" ' +
            'removes the borders of these cells',
        ),
    }),
    async handler(args, { v1 }) {
      const bounds = parseRange(args.range);
      const style: CellStyle = {};
      if (args.bold !== undefined) style.b = args.bold;
      if (args.italic !== undefined) style.i = args.italic;
      if (args.underline !== undefined) style.u = args.underline;
      if (args.strikethrough !== undefined) style.st = args.strikethrough;
      if (args.font_family) style.ff = args.font_family;
      if (args.font_size !== undefined) style.fs = args.font_size;
      if (args.text_color) style.tc = args.text_color;
      if (args.fill_color) style.bg = args.fill_color;
      if (args.align) style.al = args.align;
      if (args.vertical_align) style.va = args.vertical_align;
      if (args.number_format) {
        style.nf = args.number_format as CellStyle['nf'];
      }
      if (args.currency) style.cu = args.currency.toUpperCase();
      if (args.decimals !== undefined) style.dp = args.decimals;

      const patches: RangeStylePatch[] = [];
      if (Object.keys(style).length > 0) {
        patches.push({ range: toEngineRange(bounds), style });
      }
      patches.push(...borderPatches(bounds, args.borders));
      if (patches.length === 0) {
        throw new Error('Pass at least one formatting property');
      }

      const tab = await resolveTab(v1, args.document_id, args.tab_id);
      const path = tabPath(args.document_id, tab.id, 'range-styles');
      await v1.post(path, { rangeStyles: patches });
      const result = {
        tab: tabRef(tab),
        range: rangeToA1(bounds),
        style,
        ...(args.borders ? { borders: args.borders } : {}),
      };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_set_dimensions',
    title: 'Set column widths, row heights and freeze',
    class: 'write',
    description:
      'Set column widths and row heights in pixels, and freeze header rows ' +
      'or columns, on a spreadsheet tab. Keys are column letters ("A", ' +
      '"B:D") or row numbers ("1", "2:5"); null resets a size to the ' +
      'default. Freezing 0 rows or columns unfreezes them.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: tabParam,
      column_widths: z
        .record(z.string(), z.number().positive().max(MAX_SIZE_PX).nullable())
        .optional()
        .describe('Column letter or range → width in px, e.g. {"A": 180}'),
      row_heights: z
        .record(z.string(), z.number().positive().max(MAX_SIZE_PX).nullable())
        .optional()
        .describe('Row number or range → height in px, e.g. {"1": 32}'),
      freeze_rows: z
        .number()
        .int()
        .min(0)
        .max(MAX_FREEZE)
        .optional()
        .describe('Rows to keep visible at the top'),
      freeze_cols: z
        .number()
        .int()
        .min(0)
        .max(MAX_FREEZE)
        .optional()
        .describe('Columns to keep visible at the left'),
    }),
    async handler(args, { v1 }) {
      const widths = args.column_widths
        ? expandSizes(args.column_widths, 'column')
        : undefined;
      const heights = args.row_heights
        ? expandSizes(args.row_heights, 'row')
        : undefined;
      const freezing =
        args.freeze_rows !== undefined || args.freeze_cols !== undefined;
      if (
        !freezing &&
        Object.keys(widths ?? {}).length === 0 &&
        Object.keys(heights ?? {}).length === 0
      ) {
        throw new Error(
          'Pass column_widths, row_heights, freeze_rows or freeze_cols',
        );
      }

      const tab = await resolveTab(v1, args.document_id, args.tab_id);
      const path = (rest: string) => tabPath(args.document_id, tab.id, rest);
      const result: Record<string, unknown> = { tab: tabRef(tab) };
      if (widths && Object.keys(widths).length > 0) {
        await put(v1, path('column-widths'), { columnWidths: widths });
        result.columnWidths = Object.fromEntries(
          Object.entries(widths).map(([i, w]) => [
            columnToLetters(Number(i)),
            w,
          ]),
        );
      }
      if (heights && Object.keys(heights).length > 0) {
        await put(v1, path('row-heights'), { rowHeights: heights });
        result.rowHeights = heights;
      }
      if (freezing) {
        // PATCH changes only the axes given, so a concurrent change to the
        // other one survives. v1 may snap the boundary past merged cells and
        // answers with both stored axes.
        const { freeze_rows: rows, freeze_cols: cols } = args;
        const body = {
          ...(rows !== undefined ? { rows } : {}),
          ...(cols !== undefined ? { cols } : {}),
        };
        result.freeze =
          (await v1.patch<{ rows: number; cols: number }>(
            path('freeze'),
            body,
          )) ?? body;
      }
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_add_tab',
    title: 'Add sheet tab',
    class: 'write',
    description:
      'Add an empty tab to a spreadsheet. Without a name it gets the next ' +
      'free "SheetN"; a taken name is made unique. position (1 = first) ' +
      'places it in the tab bar; by default it goes last.',
    inputSchema: z.object({
      document_id: documentId,
      name: z.string().min(1).max(100).optional(),
      position: z.number().int().min(1).optional(),
    }),
    async handler({ document_id, name, position }, { v1 }) {
      const created = await v1.post<TabInfo>(docPath(document_id, '/tabs'), {
        ...(name ? { name } : {}),
      });
      const result: Record<string, unknown> = {
        id: created.id,
        name: created.name,
      };
      if (position !== undefined) {
        const moved = await v1.post<{ index?: number }>(
          docPath(document_id, `/tabs/${seg(created.id)}/reorder`),
          { index: position },
        );
        result.position = moved?.index ?? position;
      }
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_rename_tab',
    title: 'Rename sheet tab',
    class: 'write',
    description:
      'Rename a spreadsheet tab. Fails if another tab already has the name.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: z.string().min(1).describe('Tab id or current name'),
      name: z.string().min(1).max(100).describe('New tab name'),
    }),
    async handler({ document_id, tab_id, name }, { v1 }) {
      const tab = await resolveTab(v1, document_id, tab_id);
      const renamed = await v1.patch<TabInfo>(
        docPath(document_id, `/tabs/${seg(tab.id)}`),
        { name },
      );
      const result = { id: tab.id, name: renamed?.name ?? name };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_delete_tab',
    title: 'Delete sheet tab',
    class: 'sensitive',
    description:
      'Delete a spreadsheet tab and all its cells, charts and images. A ' +
      'spreadsheet keeps at least one tab.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: z.string().min(1).describe('Tab id or name'),
    }),
    async handler({ document_id, tab_id }, { v1 }) {
      const tab = await resolveTab(v1, document_id, tab_id);
      const res = await v1.delete(docPath(document_id, `/tabs/${seg(tab.id)}`));
      return json(res ?? { id: tab.id, deleted: true });
    },
  }),

  tool({
    name: 'sheets_list_charts',
    title: 'List charts',
    class: 'read',
    description:
      'List the charts on a spreadsheet tab: id, type, data range, place, ' +
      'looks and options, by the argument names of sheets_update_chart. ' +
      'What a chart leaves out is automatic.',
    inputSchema: z.object({ document_id: documentId, tab_id: tabParam }),
    async handler({ document_id, tab_id }, { v1 }) {
      const tab = await resolveTab(v1, document_id, tab_id);
      const charts = await readCharts(v1, document_id, tab.id);
      const result = { tab: tabRef(tab), charts: charts.map(chartView) };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_add_chart',
    title: 'Add chart',
    class: 'write',
    description:
      'Add a chart (bar, line, area, pie or scatter) of an A1 data range to ' +
      'a spreadsheet tab. A first row of text names the series; say so with ' +
      'options.headerRow when it is not detected right, such as for years. ' +
      'Without x_axis_column/series_columns the columns are chosen from the ' +
      'data. The chart floats over the grid at anchor; by default it sits ' +
      'just right of its data. Read guide topic sheets first: one chart per ' +
      'question, conclusion stated above it.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: tabParam.describe(
        'Tab to place the chart on (id or name); defaults to the first tab',
      ),
      type: z.enum(CHART_TYPES),
      data_range: chartRange,
      data_tab: z
        .string()
        .min(1)
        .optional()
        .describe('Tab holding the data (id or name); defaults to tab_id'),
      anchor: chartAnchor.optional(),
      width: chartSize.optional(),
      height: chartSize.optional(),
      ...chartLookArgs,
    }),
    async handler(args, { v1 }) {
      const bounds = parseRange(args.data_range);
      const fields = chartFieldsOf(
        args,
        (value, arg) => columnLetter(value, bounds, arg),
        false,
      );
      assertFieldsApply({ ...fields, type: args.type } as SheetChart, fields);
      const explicitAnchor = args.anchor
        ? toA1(parseA1(args.anchor))
        : undefined;

      const tab = await resolveTab(v1, args.document_id, args.tab_id);
      const dataTab = args.data_tab
        ? await resolveTab(v1, args.document_id, args.data_tab)
        : tab;
      const anchor =
        explicitAnchor ??
        (dataTab.id === tab.id
          ? toA1({ row: bounds.start.row, col: bounds.end.col + 2 })
          : 'A1');

      const chart = {
        ...fields,
        id: newId('chart'),
        type: args.type,
        sourceTabId: dataTab.id,
        sourceRange: rangeToA1(bounds),
        anchor,
        offsetX: 0,
        offsetY: 0,
        width: args.width ?? 420,
        height: args.height ?? 260,
      } as SheetChart;
      const path = tabPath(args.document_id, tab.id, 'charts');
      await v1.post(path, { chart });
      const result = { tab: tabRef(tab), ...chartView(chart) };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_update_chart',
    title: 'Update chart',
    class: 'write',
    overwrites: true,
    description:
      'Change a chart on a spreadsheet tab. Only the arguments given change; ' +
      'null puts one back to automatic. A list of columns replaces the one ' +
      'before. Get chart_id and the current values from sheets_list_charts.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: tabParam.describe(
        'Tab the chart is on (id or name); defaults to the first tab',
      ),
      chart_id: chartId,
      type: z.enum(CHART_TYPES).optional(),
      data_range: chartRange.optional(),
      data_tab: z
        .string()
        .min(1)
        .optional()
        .describe('Tab holding the data (id or name)'),
      anchor: chartAnchor.optional(),
      width: chartSize.optional(),
      height: chartSize.optional(),
      ...chartLookChanges,
    }),
    async handler(args, { v1 }) {
      const tab = await resolveTab(v1, args.document_id, args.tab_id);
      const charts = await readCharts(v1, args.document_id, tab.id);
      const current = charts.find((chart) => chart.id === args.chart_id);
      if (!current) {
        const ids = charts.map((chart) => `"${chart.id}"`).join(', ');
        throw new Error(
          `No chart "${args.chart_id}" on this tab. Charts: ${ids || 'none'}`,
        );
      }

      const given = args.data_range ? parseRange(args.data_range) : undefined;
      const column = (value: string, arg: string) =>
        columnLetter(value, given ?? chartBounds(current), arg);
      const dataTab = args.data_tab
        ? await resolveTab(v1, args.document_id, args.data_tab)
        : undefined;
      const patch: ChartPatch = {
        ...chartFieldsOf(args, column, true),
        ...(args.type ? { type: args.type } : {}),
        ...(given ? { sourceRange: rangeToA1(given) } : {}),
        ...(dataTab ? { sourceTabId: dataTab.id } : {}),
        // The offsets were from the anchor before. One taken back from the
        // list does not move the chart.
        ...(args.anchor && toA1(parseA1(args.anchor)) !== current.anchor
          ? { anchor: toA1(parseA1(args.anchor)), offsetX: 0, offsetY: 0 }
          : {}),
        ...(args.width !== undefined ? { width: args.width } : {}),
        ...(args.height !== undefined ? { height: args.height } : {}),
      };
      if (Object.keys(patch).length === 0) {
        throw new Error('Nothing to change: give at least one argument');
      }

      const next = structuredClone(current);
      applyChartPatch(next, patch);
      assertFieldsApply(next, patch);
      if (given) assertColumnsInside(next, given);

      const res = await v1.patch<{ chart?: SheetChart }>(
        tabPath(args.document_id, tab.id, `charts/${seg(current.id)}`),
        { chart: patch },
      );
      const result = { tab: tabRef(tab), ...chartView(res?.chart ?? next) };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_delete_chart',
    title: 'Delete chart',
    class: 'sensitive',
    description:
      'Delete a chart from a spreadsheet tab. Its data stays. Get chart_id ' +
      'from sheets_list_charts.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: tabParam.describe(
        'Tab the chart is on (id or name); defaults to the first tab',
      ),
      chart_id: chartId,
    }),
    async handler({ document_id, tab_id, chart_id }, { v1 }) {
      const tab = await resolveTab(v1, document_id, tab_id);
      const res = await v1.delete(
        tabPath(document_id, tab.id, `charts/${seg(chart_id)}`),
      );
      return json(res ?? { id: chart_id, deleted: true });
    },
  }),

  tool({
    name: 'sheets_add_conditional_format',
    title: 'Add conditional format',
    class: 'write',
    description:
      'Add a conditional formatting rule to an A1 range of a spreadsheet ' +
      'tab: cells that meet the condition show the style. greaterThan and ' +
      'between (inclusive, needs value and value2) compare numbers; ' +
      'textContains matches case-insensitively; dateBefore/dateAfter take ' +
      'a date such as "2026-01-31". When rules overlap, later rules win.',
    inputSchema: z.object({
      document_id: documentId,
      range: a1Range.describe('A1 range, e.g. "D2:D50"'),
      tab_id: tabParam,
      condition: z.enum(CONDITIONS),
      value: z.string().max(200).optional(),
      value2: z.string().max(200).optional(),
      style: z.object({
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
        underline: z.boolean().optional(),
        text_color: color.optional(),
        fill_color: color.optional(),
      }),
    }),
    async handler(args, { v1 }) {
      const bounds = parseRange(args.range);
      const value = args.value?.trim();
      const value2 = args.value2?.trim();
      const takesValue =
        args.condition !== 'isEmpty' && args.condition !== 'isNotEmpty';
      if (takesValue && !value) {
        throw new Error(`condition "${args.condition}" needs value`);
      }
      if (args.condition === 'between' && !value2) {
        throw new Error('condition "between" needs value and value2');
      }
      const style: ConditionalFormatStyle = {};
      if (args.style.bold !== undefined) style.b = args.style.bold;
      if (args.style.italic !== undefined) style.i = args.style.italic;
      if (args.style.underline !== undefined) style.u = args.style.underline;
      if (args.style.text_color) style.tc = args.style.text_color;
      if (args.style.fill_color) style.bg = args.style.fill_color;
      if (Object.keys(style).length === 0) {
        throw new Error('style needs at least one property');
      }

      const rule = {
        id: newId('cf'),
        ranges: [toEngineRange(bounds)],
        op: args.condition,
        ...(takesValue ? { value } : {}),
        ...(args.condition === 'between' ? { value2 } : {}),
        style,
      };
      const tab = await resolveTab(v1, args.document_id, args.tab_id);
      const path = tabPath(args.document_id, tab.id, 'conditional-formats');
      await v1.post(path, { rule });
      const result = {
        tab: tabRef(tab),
        id: rule.id,
        range: rangeToA1(bounds),
        condition: rule.op,
        ...(rule.value !== undefined ? { value: rule.value } : {}),
        ...(rule.value2 !== undefined ? { value2: rule.value2 } : {}),
        style,
      };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'sheets_insert_image',
    title: 'Insert image into sheet',
    class: 'write',
    description:
      'Place an image (e.g. a logo) over a spreadsheet tab with its ' +
      'top-left corner on the anchor cell. Upload the image with ' +
      'upload_image first and pass the url it returns (an https image URL ' +
      'also works); use its width/height to keep the aspect ratio. This ' +
      'tool does not upload files.',
    inputSchema: z.object({
      document_id: documentId,
      tab_id: tabParam,
      url: z.string().min(1).max(2048),
      anchor: z.string().min(1).describe('Cell for the top-left corner'),
      width: z.number().positive().max(MAX_OBJECT_PX).describe('Width in px'),
      height: z.number().positive().max(MAX_OBJECT_PX).describe('Height in px'),
      alt: z.string().max(500).optional().describe('Alternative text'),
    }),
    async handler(args, { v1 }) {
      const src = checkImageUrl(args.url.trim(), v1.workspaceId);
      const anchor = toA1(parseA1(args.anchor));
      const image = {
        id: newId('image'),
        src,
        anchor,
        offsetX: 0,
        offsetY: 0,
        width: args.width,
        height: args.height,
        originalWidth: args.width,
        originalHeight: args.height,
        ...(args.alt !== undefined ? { alt: args.alt } : {}),
      };
      const tab = await resolveTab(v1, args.document_id, args.tab_id);
      const path = tabPath(args.document_id, tab.id, 'images');
      await v1.post(path, { image });
      const result = { tab: tabRef(tab), ...image };
      return { text: json(result), structured: result };
    },
  }),
];

/** Border patches; later patches override per key, as the editor layers them. */
function borderPatches(
  bounds: RangeBounds,
  borders: 'all' | 'outer' | 'none' | undefined,
): RangeStylePatch[] {
  if (!borders) return [];
  const range = toEngineRange(bounds);
  if (borders === 'all' || borders === 'none') {
    const on = borders === 'all';
    return [{ range, style: { bt: on, br: on, bb: on, bl: on } }];
  }
  const { start, end } = bounds;
  const edge = (
    a: { row: number; col: number },
    b: { row: number; col: number },
    style: CellStyle,
  ): RangeStylePatch => ({
    range: [
      { r: a.row, c: a.col },
      { r: b.row, c: b.col },
    ],
    style,
  });
  return [
    edge(start, { row: start.row, col: end.col }, { bt: true }),
    edge({ row: end.row, col: start.col }, end, { bb: true }),
    edge(start, { row: end.row, col: start.col }, { bl: true }),
    edge({ row: start.row, col: end.col }, end, { br: true }),
  ];
}
