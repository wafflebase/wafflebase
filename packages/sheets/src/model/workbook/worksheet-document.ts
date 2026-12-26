import type { ChartOptions } from './chart-options';
import type {
  Cell,
  CellStyle,
  ConditionalFormatRule,
  DataValidationRule,
  FilterCondition,
  MergeSpan,
  PivotTableDefinition,
  Sref,
} from '../core/types';
import type { RangeStylePatch } from '../worksheet/range-styles';
import type { Thread } from '../../comment/types';
import { sheetsModelMessages } from '../messages';
import type { MovedOrder } from './worksheet-record';

export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'scatter';

export type ChartStacking = 'none' | 'stacked' | 'percent';

/** `ChartOptions` are all optional, and absent means automatic. */
export type SheetChart = ChartOptions & {
  id: string;
  type: ChartType;
  title?: string;
  sourceTabId: string;
  sourceRange: string;
  xAxisColumn?: string;
  seriesColumns?: string[];
  anchor: Sref;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  legendPosition?: 'top' | 'bottom' | 'right' | 'left' | 'none';
  showGridlines?: boolean;
  colorPalette?: string;
  // Variants of a type are fields rather than types of their own: a client
  // that does not know them still draws the base chart.
  /** Bar and area. Absent ⇒ `'none'`. */
  stacking?: ChartStacking;
  /** Bar: the bars lie down. */
  horizontal?: boolean;
  /** Pie: with a hole. */
  donut?: boolean;
  /** Bar, upright: series columns drawn as lines over the bars. */
  lineColumns?: string[];
  /** Series columns drawn as lines that are measured on an axis at the right. */
  rightAxisColumns?: string[];
  /** Write the values (of a pie, the shares) on the chart. */
  showDataLabels?: boolean;
};

export type SheetImage = {
  id: string;
  src: string;
  anchor: Sref;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  alt?: string;
};

/**
 * A floating DrawingML object (Excel "Insert > Shapes": shape, text box,
 * connector, or group) placed over the grid with the same anchor + offset
 * pattern as {@link SheetImage}.
 *
 * `element` is a serialized `@wafflebase/slides` element (`type` is
 * `'shape' | 'text' | 'connector' | 'group'`) at its authored frame; the
 * painter refits it to `width` × `height`, so a resize only changes those. Sheets treats it as opaque JSON so this package
 * stays free of a slides dependency; the frontend paints it with the slides
 * renderer. Colors are resolved to concrete sRGB at import (sheets has no
 * theme roles).
 */
export type SheetShape = {
  id: string;
  anchor: Sref;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  element: { type: string; [key: string]: unknown };
  /** Source object name (`<xdr:cNvPr name>`), when imported. */
  name?: string;
};

export type WorksheetFilterState = {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  columns: {
    [key: string]: FilterCondition;
  };
  hiddenRows: number[];
};

export type Worksheet = {
  cells: {
    [key: string]: Cell;
  };
  /** The axis IDs of a dense worksheet. Read them through `AxisIndex`. */
  rowOrder: string[] | MovedOrder;
  colOrder: string[] | MovedOrder;
  nextRowId: number;
  nextColId: number;
  /**
   * 2 once untouched rows and columns use numbered IDs instead of an entry
   * each. The order is then in `rowAxis` / `colAxis`, as axis tokens. A
   * worksheet switches on the first write far below its rows (`coverAxis`).
   * See docs/design/sheets/sparse-axis.md.
   */
  axisVersion?: 2;
  rowAxis?: string[];
  colAxis?: string[];
  rowHeights: {
    [key: string]: number;
  };
  colWidths: {
    [key: string]: number;
  };
  colStyles: {
    [key: string]: CellStyle;
  };
  rowStyles: {
    [key: string]: CellStyle;
  };
  sheetStyle?: CellStyle;
  rangeStyles?: RangeStylePatch[];
  conditionalFormats?: ConditionalFormatRule[];
  dataValidations?: DataValidationRule[];
  merges?: {
    [key: Sref]: MergeSpan;
  };
  filter?: WorksheetFilterState;
  hiddenRows?: number[];
  hiddenColumns?: number[];
  charts?: {
    [id: string]: SheetChart;
  };
  images?: {
    [id: string]: SheetImage;
  };
  shapes?: {
    [id: string]: SheetShape;
  };
  comments?: {
    [threadId: string]: Thread;
  };
  frozenRows: number;
  frozenCols: number;
  pivotTable?: PivotTableDefinition;
};

export type TimeTravelPoint =
  | { kind: 'version'; version: number }
  | { kind: 'snapshot'; snapshotId: string }
  | { kind: 'timestamp'; iso: string };

/**
 * Which lakehouse table a tab shows: a direct metadata/table-root URI, or
 * catalog coordinates (namespace + table) for catalog-mode sources.
 */
export type LakehouseTableRef = {
  metadataUri?: string;
  namespace?: string[];
  table?: string;
};

export type TabType = 'sheet' | 'datasource' | 'lakehouse';

export type SheetKind = 'normal' | 'pivot';

export type TabMeta = {
  id: string;
  name: string;
  type: TabType;
  kind?: SheetKind;
  datasourceId?: string;
  query?: string;
  lakehouseSourceId?: string;
  lakehouseRef?: LakehouseTableRef;
  asOf?: TimeTravelPoint;
};

export type SpreadsheetDocument = {
  tabs: { [id: string]: TabMeta };
  tabOrder: string[];
  sheets: { [tabId: string]: Worksheet };
};

export const DEFAULT_TAB_ID = 'tab-1';
/** The English first-tab name; new documents use `defaultTabName()`. */
export const DEFAULT_TAB_NAME = 'Sheet1';

/**
 * The first tab's name for a new workbook, in the UI language ("Sheet1",
 * "시트1"). It is stored, so it stays in the creator's language.
 */
export function defaultTabName(): string {
  return sheetsModelMessages().tabs.sheet(1);
}

export function createWorksheet(overrides: Partial<Worksheet> = {}): Worksheet {
  return {
    cells: {},
    ...(overrides.axisVersion === 2
      ? { rowOrder: {}, colOrder: {}, rowAxis: [], colAxis: [] }
      : { rowOrder: [], colOrder: [] }),
    nextRowId: 1,
    nextColId: 1,
    rowHeights: {},
    colWidths: {},
    colStyles: {},
    rowStyles: {},
    conditionalFormats: [],
    dataValidations: [],
    merges: {},
    charts: {},
    images: {},
    shapes: {},
    // Seed `comments` at creation for the same reason as the other map
    // containers: Yorkie resolves concurrent assignment of the same object
    // key by LWW. If the map were instead created lazily on first comment
    // (`if (!ws.comments) ws.comments = {}`), two users adding the first
    // comment concurrently would each create a fresh map and one — with its
    // thread — would be dropped wholesale. A shared container means
    // concurrent inserts only set distinct keys, which merge.
    comments: {},
    frozenRows: 0,
    frozenCols: 0,
    ...overrides,
  };
}

export function createSpreadsheetDocument(options?: {
  tabId?: string;
  tabName?: string;
  worksheet?: Worksheet;
}): SpreadsheetDocument {
  const tabId = options?.tabId ?? DEFAULT_TAB_ID;
  const tabName = options?.tabName ?? defaultTabName();
  const worksheet = options?.worksheet ?? createWorksheet();

  return {
    tabs: {
      [tabId]: {
        id: tabId,
        name: tabName,
        type: 'sheet',
      },
    },
    tabOrder: [tabId],
    sheets: {
      [tabId]: worksheet,
    },
  };
}

export function initialSpreadsheetDocument(): SpreadsheetDocument {
  return createSpreadsheetDocument();
}
