import JSZip from 'jszip';
import {
  evaluateWithSpill,
  expandUnboundedRanges,
  extractReferences,
} from '../formula/formula';
import { stripXlsxFunctionPrefixes } from '../formula/xlsx-function-names';
import {
  isCrossSheetRef,
  isSrng,
  parseRange,
  parseRef,
  toRefs,
  toSref,
  toSrefs,
} from '../model/core/coordinates';
import {
  MaxSnappedFreeze,
  mergeBudgetAdmits,
  mergeBudgetOf,
  snapFreezePastMerges,
} from '../model/worksheet/merging';
import type { Cell, CellStyle, Grid, Range, Ref } from '../model/core/types';
import {
  createWorksheet,
  type SheetShape,
  type Worksheet,
} from '../model/workbook/worksheet-document';
import { sparseAxes, type WorksheetAxes } from '../model/workbook/axis-index';
import {
  ensureWorksheetExtent,
  getWorksheetCell,
  writeWorksheetCell,
} from '../model/workbook/worksheet-grid';
import { importedSheetTabId, type ImportedSheet } from './imported-sheet';
import {
  coalesceRangeStylePatchesMaximal,
  type RangeStylePatch,
} from '../model/worksheet/range-styles';
import { parseStyleTable, type StyleTable } from './xlsx-styles';
import { excelSerialToDateString } from './xlsx-serial-date';
import {
  childrenByLocalName,
  columnWidthToPixels,
  firstChildByLocalName,
  normalizeZipPath,
  parseXml,
  pointsToPixels,
  readText,
} from './xlsx-xml';
import {
  parseChartTheme,
  parseXlsxChart,
  type SkippedChart,
} from './xlsx-charts';
import {
  generateObjectId,
  importWorksheetDrawing,
  type DrawingChart,
} from './xlsx-drawings';
import { importAutoFilter } from './xlsx-auto-filter';
import { importWorksheetComments } from './xlsx-comments';
import { importConditionalFormats } from './xlsx-conditional-format';
import { importDataValidations } from './xlsx-data-validation';
import { importWorksheetHyperlinks } from './xlsx-hyperlinks';
import { SharedFormulas } from './xlsx-shared-formula';
import { sheetsImportMessages } from './messages';

type WorkbookSheetRef = {
  name: string;
  relationshipId?: string;
};

type Relationship = {
  id: string;
  type: string;
  target: string;
};

export type ImportedXlsxSheet = ImportedSheet & {
  /** Charts of the sheet that were left out, for the caller to report. */
  skippedCharts?: SkippedChart[];
  /** Conditional formatting rules sheets cannot express. Absent for none. */
  skippedConditionalFormats?: number;
  /**
   * Formulas kept as their last value: cells that name a shared formula the
   * file does not have, and what-if data tables. Absent for none.
   */
  skippedFormulas?: number;
  /** Hyperlinks no cell could keep. Absent for none. */
  skippedHyperlinks?: number;
  /** Data validation rules sheets cannot express. Absent for none. */
  skippedDataValidations?: number;
  /** Column criteria of a filter sheets cannot express. Absent for none. */
  skippedFilters?: number;
  /** Comments that could not be read. Absent for none. */
  skippedComments?: number;
};

/**
 * Charts read from one workbook, and characters of their parts: any number of
 * frames can name one large part.
 */
const MAX_CHARTS = 500;
const MAX_CHART_CHARS = 50_000_000;

/** Characters the shared formulas of one workbook may expand to. */
const MAX_SHARED_FORMULA_CHARS = 200_000_000;

/** Cells read and marked for the array formulas of one sheet. */
const MAX_ARRAY_FORMULA_CELLS = 1_000_000;
/** Cells and products the array formulas of one sheet may take to compute. */
const MAX_ARRAY_FORMULA_WORK = 100_000_000;
/** Functions whose work grows with the third power of the size. */
const MatrixFunctions = new Set(['MMULT', 'MINVERSE', 'MDETERM']);

/**
 * Everything a drawing-object parser needs to turn one anchored
 * `<xdr:sp>` / `<xdr:cxnSp>` / `<xdr:grpSp>` into a {@link SheetShape}
 * element. Structurally mirrored by `XlsxDrawingObjectInput` in
 * `@wafflebase/slides`, which supplies the parser (sheets must not depend on
 * slides).
 */
export type XlsxDrawingObjectInput = {
  /** Serialized object element, namespaces declared on itself. */
  objectXml: string;
  /** Zip path of the drawing part, e.g. `xl/drawings/drawing1.xml`. */
  drawingPartPath: string;
  /** Drawing part relationships keyed by rId (targets as written). */
  rels: Map<string, { type: string; target: string; external: boolean }>;
  /** `xl/theme/theme1.xml`, when present, for scheme colors / style refs. */
  themeXml?: string;
  /** Read a zip entry (media) by absolute zip path. */
  readBytes(path: string): Promise<Uint8Array | undefined>;
  /** Anchor box in CSS px — authoritative over the object's `<a:xfrm>`. */
  width: number;
  height: number;
};

export type XlsxDrawingObjectParser = (
  input: XlsxDrawingObjectInput,
) => Promise<SheetShape['element'] | null>;

export type XlsxImportOptions = {
  /**
   * Upload an embedded picture and return its URL. Absent ⇒ pictures in
   * drawings are skipped.
   */
  uploadImage?: (bytes: Uint8Array, mime: string) => Promise<string>;
  /** Parse one drawing object. Absent ⇒ shapes in drawings are skipped. */
  parseDrawingObject?: XlsxDrawingObjectParser;
};

export type XlsxFileLike = {
  arrayBuffer(): Promise<ArrayBuffer | Uint8Array>;
};

const XLSX_WORKBOOK_PATH = 'xl/workbook.xml';
const XLSX_WORKBOOK_RELS_PATH = 'xl/_rels/workbook.xml.rels';
const XLSX_SHARED_STRINGS_PATH = 'xl/sharedStrings.xml';
const XLSX_STYLES_PATH = 'xl/styles.xml';
const XLSX_DEFAULT_THEME_PATH = 'xl/theme/theme1.xml';
const THEME_RELATIONSHIP_TYPE_SUFFIX = '/relationships/theme';

// A `<col>` range may set widths/hidden a little past the populated data (an
// intentionally hidden or sized empty column), but a whole-sheet span
// (min=1 max=16384) is Excel encoding the default column width and must not be
// materialized per column. Keep entries within this many columns of the data.
const COLUMN_SPAN_MARGIN = 64;
const OFFICE_RELATIONSHIP_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

async function readZipText(
  zip: JSZip,
  path: string,
): Promise<string | undefined> {
  return zip.file(path)?.async('string');
}

// The workbook opts into the legacy 1904 date system via
// `<workbookPr date1904="1"/>` (or `date1904="true"`); dates are otherwise
// serials in the default 1900 system.
function parseDate1904(workbookXml: string): boolean {
  const doc = parseXml(workbookXml, XLSX_WORKBOOK_PATH);
  const pr = firstChildByLocalName(doc, 'workbookPr');
  const val = pr?.getAttribute('date1904');
  return val === '1' || val === 'true';
}

function parseWorkbookSheets(workbookXml: string): WorkbookSheetRef[] {
  const doc = parseXml(workbookXml, XLSX_WORKBOOK_PATH);
  return childrenByLocalName(doc, 'sheet').map((sheet, index) => ({
    name:
      sheet.getAttribute('name')?.trim() ||
      sheetsImportMessages().names.sheet(index + 1),
    relationshipId:
      sheet.getAttributeNS(OFFICE_RELATIONSHIP_NS, 'id') ??
      sheet.getAttribute('r:id') ??
      sheet.getAttribute('id') ??
      undefined,
  }));
}

function parseWorkbookRelationships(
  relsXml: string | undefined,
): Map<string, Relationship> {
  if (!relsXml) {
    return new Map();
  }

  const doc = parseXml(relsXml, XLSX_WORKBOOK_RELS_PATH);
  const relationships = new Map<string, Relationship>();
  for (const rel of childrenByLocalName(doc, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (!id || !target) {
      continue;
    }
    relationships.set(id, {
      id,
      type: rel.getAttribute('Type') ?? '',
      target,
    });
  }
  return relationships;
}

function resolveWorkbookRelationshipTarget(target: string): string {
  if (target.startsWith('/')) {
    return normalizeZipPath(target.slice(1));
  }
  return normalizeZipPath(`xl/${target}`);
}

function resolveThemePath(relationships: Map<string, Relationship>): string {
  for (const rel of relationships.values()) {
    if (rel.type.endsWith(THEME_RELATIONSHIP_TYPE_SUFFIX)) {
      return resolveWorkbookRelationshipTarget(rel.target);
    }
  }
  return XLSX_DEFAULT_THEME_PATH;
}

function parseSharedStrings(sharedStringsXml: string | undefined): string[] {
  if (!sharedStringsXml) {
    return [];
  }

  const doc = parseXml(sharedStringsXml, XLSX_SHARED_STRINGS_PATH);
  return childrenByLocalName(doc, 'si').map((item) => {
    const directText = firstChildByLocalName(item, 't');
    if (directText && directText.parentElement === item) {
      return readText(directText);
    }
    return childrenByLocalName(item, 't').map(readText).join('');
  });
}

function safeParseRef(sref: string): Ref | undefined {
  try {
    return parseRef(sref);
  } catch {
    return undefined;
  }
}

function cellText(cell: Element, localName: string): string {
  return readText(firstChildByLocalName(cell, localName)).trim();
}

function inlineString(cell: Element): string {
  const inline = firstChildByLocalName(cell, 'is');
  if (!inline) {
    return '';
  }
  return childrenByLocalName(inline, 't').map(readText).join('');
}

function resolveCellValue(cell: Element, sharedStrings: string[]): string {
  const type = cell.getAttribute('t');

  if (type === 'inlineStr') {
    return inlineString(cell);
  }

  const rawValue = cellText(cell, 'v');
  if (!rawValue) {
    return '';
  }

  if (type === 's') {
    const sharedIndex = Number(rawValue);
    return Number.isInteger(sharedIndex)
      ? sharedStrings[sharedIndex] ?? ''
      : '';
  }

  if (type === 'b') {
    return rawValue === '1' ? 'TRUE' : 'FALSE';
  }

  return rawValue;
}

function parseCell(
  cell: Element,
  sharedStrings: string[],
  formula: string | undefined,
): Cell | undefined {
  const value = resolveCellValue(cell, sharedStrings);
  const parsed: Cell = {};

  if (formula) {
    parsed.f = formula;
  }
  if (value) {
    parsed.v = value;
  }

  return parsed.f || parsed.v ? parsed : undefined;
}

function parseFormulaText(formula: Element | null): string | undefined {
  const text = readText(formula).trim();
  if (!text) {
    return undefined;
  }
  const stripped = stripXlsxFunctionPrefixes(text);
  return stripped.startsWith('=') ? stripped : `=${stripped}`;
}

// Cell types that carry a literal (non-numeric) value and must not be treated
// as a date serial even when the style says the number format is a date.
const NON_NUMERIC_CELL_TYPES = new Set(['s', 'str', 'inlineStr', 'b', 'e']);

/**
 * When a cell's number format is a date, its stored value is an Excel serial
 * number; rewrite it to the model's `YYYY-MM-DD[ HH:MM:SS]` date string so it
 * renders as a date rather than the raw serial.
 */
function convertDateSerial(
  cell: Element,
  parsed: Cell,
  style: CellStyle | undefined,
  date1904: boolean,
): void {
  if (style?.nf !== 'date' || parsed.v === undefined) {
    return;
  }
  const type = cell.getAttribute('t');
  if (type && NON_NUMERIC_CELL_TYPES.has(type)) {
    return;
  }
  const serial = Number(parsed.v);
  if (!Number.isFinite(serial)) {
    return;
  }
  const dateString = excelSerialToDateString(serial, date1904);
  if (dateString) {
    parsed.v = dateString;
  }
}

function applyMergeRanges(worksheet: Worksheet, worksheetRoot: Document): void {
  // An imported `.xlsx` is a file the importer does not control, so it spends
  // the same merge budget every other writer does (`Sheet.canMergeSelection`,
  // the collaborative store, the v1 `PUT merges` validator). A file naming more
  // merges than the load-time cover-map walk can afford imports without them
  // rather than producing a document nobody can open.
  let budget = mergeBudgetOf(Object.values(worksheet.merges ?? {}));
  for (const merge of childrenByLocalName(worksheetRoot, 'mergeCell')) {
    const range = merge.getAttribute('ref');
    if (!range) {
      continue;
    }

    const [startRef, endRef] = range.split(':').map(safeParseRef);
    if (!startRef || !endRef) {
      continue;
    }

    const rowSpan = Math.abs(endRef.r - startRef.r) + 1;
    const columnSpan = Math.abs(endRef.c - startRef.c) + 1;
    if (rowSpan <= 1 && columnSpan <= 1) {
      continue;
    }

    const span = { rs: rowSpan, cs: columnSpan };
    if (!mergeBudgetAdmits(budget, [span])) {
      continue;
    }
    budget = {
      entries: budget.entries + 1,
      coveredCells: budget.coveredCells + rowSpan * columnSpan,
    };

    worksheet.merges ??= {};
    worksheet.merges[toSref(startRef)] = span;
  }
}

function applyColumns(
  worksheet: Worksheet,
  doc: Document,
  maxColumn: number,
): void {
  const hidden: number[] = [];
  for (const col of childrenByLocalName(doc, 'col')) {
    const min = Number(col.getAttribute('min'));
    const rawMax = Number(col.getAttribute('max'));
    if (!Number.isInteger(min) || !Number.isInteger(rawMax) || min < 1) {
      continue;
    }
    // Whole-sheet `<col>` spans (e.g. min=1 max=16384) would otherwise write an
    // entry per column; clamp near the populated range so the model stays small.
    const max = Math.min(rawMax, maxColumn + COLUMN_SPAN_MARGIN);
    const rawWidth = Number(col.getAttribute('width'));
    const isHidden = col.getAttribute('hidden') === '1';
    const hasCustomWidth =
      col.getAttribute('customWidth') === '1' && Number.isFinite(rawWidth);
    for (let index = min; index <= max; index += 1) {
      if (hasCustomWidth) {
        worksheet.colWidths[String(index)] = columnWidthToPixels(rawWidth);
      }
      if (isHidden) {
        hidden.push(index);
      }
    }
  }
  if (hidden.length > 0) {
    worksheet.hiddenColumns = hidden;
  }
}

function applyFrozenPane(worksheet: Worksheet, doc: Document): void {
  const view = firstChildByLocalName(doc, 'sheetView');
  const pane = view && firstChildByLocalName(view, 'pane');
  // The sizes of a pane that is only split are lengths, not counts.
  if (!pane || !/^frozen(Split)?$/.test(pane.getAttribute('state') ?? '')) {
    return;
  }
  // Every frozen row and column is painted, so a pane past the limit would
  // leave a tab that cannot be drawn, or unfrozen.
  const count = (name: string): number => {
    const value = Number(pane.getAttribute(name));
    return Number.isInteger(value) && value > 0 && value <= MaxSnappedFreeze
      ? value
      : 0;
  };
  const { frozenRows, frozenCols } = snapFreezePastMerges(
    Object.entries(worksheet.merges ?? {}),
    count('ySplit'),
    count('xSplit'),
  );
  worksheet.frozenRows = frozenRows;
  worksheet.frozenCols = frozenCols;
}

/**
 * At most how many cells and products it takes to compute an array formula, by
 * the longest side of any array in it: `TRANSPOSE` can turn one around, and a
 * column with a row makes a rectangle. `Infinity` when that is not known.
 */
function arrayFormulaWork(
  formula: string,
  references: ReadonlySet<string>,
): number {
  let [rows, columns] = [1, 1];
  for (const reference of references) {
    if (!isSrng(reference)) continue;
    const [from, to] = parseRange(reference);
    rows = Math.max(rows, Math.abs(to.r - from.r) + 1);
    columns = Math.max(columns, Math.abs(to.c - from.c) + 1);
  }
  const calls = Array.from(formula.matchAll(/([A-Z][\w.]*)\s*\(/gi), ([, name]) =>
    name.toUpperCase(),
  );
  // One that is not nested has no array but the ranges.
  if (calls.length === 1 && calls[0] !== 'MUNIT' && !MatrixFunctions.has(calls[0])) {
    return rows * columns;
  }
  // The items of an array in the text, at most.
  let longest = Math.max(rows, columns, formula.split(/[,;]/).length);
  const sizes = formula.match(/\bMUNIT\s*\(\s*\d+\s*\)/gi) ?? [];
  if (sizes.length < calls.filter((name) => name === 'MUNIT').length) {
    return Infinity;
  }
  for (const size of sizes) {
    longest = Math.max(longest, Number(/\d+/.exec(size)![0]));
  }
  const products = calls.filter((name) => MatrixFunctions.has(name)).length;
  if (products === 0) return calls.length * longest ** 2;
  // Another function could make an array longer than all of these.
  return calls.every(
    (name) => MatrixFunctions.has(name) || name === 'MUNIT' || name === 'TRANSPOSE',
  )
    ? calls.length * longest ** 3
    : Infinity;
}

/**
 * Marks the block of an array formula as its spilled cells. Left as constants
 * they would block the formula, which turns into `#REF!` when it recalculates.
 * Only for a formula our engine spills into the same block: it would clear the
 * cells of any other, and lose their values.
 */
function markArrayBlocks(
  worksheet: Worksheet,
  arrays: Array<{ formula: string; block: Range }>,
  bounds: Range,
  axes: WorksheetAxes | undefined,
): void {
  let budget = MAX_ARRAY_FORMULA_CELLS;
  let work = MAX_ARRAY_FORMULA_WORK;
  for (const { formula: text, block } of arrays) {
    const formula = expandUnboundedRanges(text, bounds);
    const references = extractReferences(formula);
    // Other sheets are not all read yet.
    if ([...references].some(isCrossSheetRef)) {
      continue;
    }
    const grid: Grid = new Map();
    for (const sref of toSrefs(references)) {
      budget -= 1;
      if (budget < 0) {
        return;
      }
      const ref = safeParseRef(sref);
      const cell = ref && getWorksheetCell(worksheet, ref, axes);
      if (cell) {
        grid.set(sref, cell);
      }
    }

    const needed = arrayFormulaWork(formula, references);
    if (needed > work) {
      continue;
    }
    work -= needed;

    const result = evaluateWithSpill(formula, grid);
    const [from, to] = block;
    const spillRows = to.r - from.r + 1;
    const spillCols = to.c - from.c + 1;
    if (
      typeof result === 'string' ||
      result.rows !== spillRows ||
      result.cols !== spillCols
    ) {
      continue;
    }
    budget -= spillRows * spillCols;
    if (budget < 0) {
      return;
    }

    const anchor = getWorksheetCell(worksheet, from, axes);
    const rest = Array.from(toRefs(block))
      .slice(1)
      .map((ref) => ({ ref, cell: getWorksheetCell(worksheet, ref, axes) }));
    if (!anchor || rest.some(({ cell }) => cell?.f || cell?.spillAnchor)) {
      continue;
    }
    writeWorksheetCell(
      worksheet,
      from,
      { ...anchor, spillRows, spillCols },
      axes,
    );
    for (const { ref, cell } of rest) {
      // Also an empty one, which could be edited otherwise.
      writeWorksheetCell(
        worksheet,
        ref,
        { ...(cell ?? { v: '' }), spillAnchor: toSref(from) },
        axes,
      );
    }
  }
}

function applyRowStyles(
  worksheet: Worksheet,
  rowNumber: number,
  row: Element,
  hiddenRows: number[],
): void {
  if (row.getAttribute('customHeight') === '1') {
    const height = Number(row.getAttribute('ht'));
    if (Number.isFinite(height) && height > 0) {
      worksheet.rowHeights[String(rowNumber)] = pointsToPixels(height);
    }
  }
  if (row.getAttribute('hidden') === '1') {
    hiddenRows.push(rowNumber);
  }
}

function parseWorksheet(
  sheetName: string,
  doc: Document,
  sharedStrings: string[],
  styleTable: StyleTable,
  date1904: boolean,
  sharedFormulas: SharedFormulas,
): ImportedXlsxSheet {
  const worksheet = createWorksheet();
  const cells: Array<{ ref: Ref; cell: Cell }> = [];
  const stylePatches: RangeStylePatch[] = [];
  const hiddenRows: number[] = [];
  let maxRow = 0;
  let maxColumn = 0;
  let skippedFormulas = 0;
  /** Cells whose shared formula was not seen before them. */
  const waiting: Array<{
    cell: Element;
    ref: Ref;
    style: CellStyle | undefined;
    si: string | null;
  }> = [];
  const arrays: Array<{ formula: string; block: Range }> = [];

  const addCell = (
    cell: Element,
    ref: Ref,
    style: CellStyle | undefined,
    formula: string | undefined,
  ): void => {
    const parsedCell = parseCell(cell, sharedStrings, formula);
    if (!parsedCell) {
      return;
    }
    convertDateSerial(cell, parsedCell, style, date1904);
    cells.push({ ref, cell: parsedCell });
    maxRow = Math.max(maxRow, ref.r);
    maxColumn = Math.max(maxColumn, ref.c);
  };

  childrenByLocalName(doc, 'row').forEach((row, rowIndex) => {
    const rowNumber = Number(row.getAttribute('r')) || rowIndex + 1;
    let nextColumn = 1;

    applyRowStyles(worksheet, rowNumber, row, hiddenRows);

    for (const cell of childrenByLocalName(row, 'c')) {
      const ref = cell.getAttribute('r')
        ? safeParseRef(cell.getAttribute('r') ?? '')
        : { r: rowNumber, c: nextColumn };
      if (!ref) {
        nextColumn += 1;
        continue;
      }

      const styleIndex = cell.getAttribute('s');
      const style =
        styleIndex !== null
          ? styleTable.resolveCellStyle(Number(styleIndex))
          : undefined;
      if (style) {
        stylePatches.push({
          range: [{ ...ref }, { ...ref }],
          style,
        });
      }

      nextColumn = ref.c + 1;

      const f = firstChildByLocalName(cell, 'f');
      const type = f?.getAttribute('t');
      let formula = parseFormulaText(f);
      if (f && type === 'shared') {
        const si = f.getAttribute('si');
        if (!formula) {
          formula = sharedFormulas.expand(si, ref);
          if (!formula) {
            waiting.push({ cell, ref, style, si });
            continue;
          }
        } else if (si !== null) {
          sharedFormulas.define(si, ref, formula, f.hasAttribute('ref'));
        }
      } else if (f && type === 'array' && formula) {
        const [from, to] = (f.getAttribute('ref') ?? '')
          .split(':')
          .map(safeParseRef);
        if (from && to && toSref(from) === toSref(ref)) {
          arrays.push({ formula, block: [from, to] });
        }
      } else if (type === 'dataTable') {
        skippedFormulas += 1;
      }
      addCell(cell, ref, style, formula);
    }
  });

  for (const { cell, ref, style, si } of waiting) {
    const formula = sharedFormulas.expandFirst(si, ref);
    if (!formula) {
      skippedFormulas += 1;
    }
    addCell(cell, ref, style, formula);
  }
  // Grown once, before the writes: growing it row by row reads it every time.
  if (cells.length > 0) {
    ensureWorksheetExtent(worksheet, { r: maxRow, c: maxColumn });
  }
  const axes = sparseAxes(worksheet);
  for (const { ref, cell } of cells) {
    writeWorksheetCell(worksheet, ref, cell, axes);
  }
  if (arrays.length > 0) {
    const bounds: Range = [
      { r: 1, c: 1 },
      { r: maxRow, c: maxColumn },
    ];
    markArrayBlocks(worksheet, arrays, bounds, axes);
  }

  applyColumns(worksheet, doc, maxColumn);
  applyMergeRanges(worksheet, doc);
  applyFrozenPane(worksheet, doc);

  if (hiddenRows.length > 0) {
    worksheet.hiddenRows = hiddenRows;
  }
  if (stylePatches.length > 0) {
    // Tile same-style regions into maximal rectangles. Excel stamps a style on
    // every cell of a formatted table's used range, so a naive per-cell patch
    // list explodes the Yorkie document size (each patch is an expensive CRDT
    // subtree). Maximal-rectangle tiling collapses the count far more than an
    // adjacent merge when no whole row/column is a single style.
    worksheet.rangeStyles = coalesceRangeStylePatchesMaximal(stylePatches);
  }

  return {
    name: sheetName,
    worksheet,
    cellCount: cells.length,
    rowCount: maxRow,
    columnCount: maxColumn,
    ...(skippedFormulas > 0 && { skippedFormulas }),
  };
}

/**
 * Adds the charts of every sheet once all are read, since a chart can plot the
 * cells of any of them.
 */
async function addCharts(
  zip: JSZip,
  sheets: ImportedXlsxSheet[],
  chartsOf: ReadonlyMap<ImportedXlsxSheet, DrawingChart[]>,
  loadThemeXml: () => Promise<string | undefined>,
): Promise<void> {
  if (chartsOf.size === 0) return;
  const theme = parseChartTheme(await loadThemeXml());
  let count = 0;
  let chars = 0;
  for (const [sheet, charts] of chartsOf) {
    for (const { name, altText, place, source } of charts) {
      count += 1;
      const xml =
        'partPath' in source && count <= MAX_CHARTS && chars <= MAX_CHART_CHARS
          ? await readZipText(zip, source.partPath)
          : undefined;
      chars += xml?.length ?? 0;
      const chart =
        'skipped' in source
          ? source.skipped
          : count > MAX_CHARTS || chars > MAX_CHART_CHARS
            ? 'limit'
            : parseXlsxChart(xml, sheets, theme);
      if (typeof chart === 'string') {
        (sheet.skippedCharts ??= []).push({ name, reason: chart });
        continue;
      }
      const id = generateObjectId('chart');
      sheet.worksheet.charts ??= {};
      sheet.worksheet.charts[id] = {
        id,
        ...chart,
        ...place,
        ...(altText && { altText }),
      };
    }
  }
}

export async function importXlsxWorkbook(
  workbookData: ArrayBuffer | Uint8Array,
  options: XlsxImportOptions = {},
): Promise<ImportedXlsxSheet[]> {
  const zip = await JSZip.loadAsync(workbookData);
  const workbookXml = await readZipText(zip, XLSX_WORKBOOK_PATH);
  if (!workbookXml) {
    throw new Error(sheetsImportMessages().errors.xlsxNoWorkbook);
  }

  const workbookSheets = parseWorkbookSheets(workbookXml);
  if (workbookSheets.length === 0) {
    throw new Error(sheetsImportMessages().errors.xlsxNoSheets);
  }
  const date1904 = parseDate1904(workbookXml);

  const relationships = parseWorkbookRelationships(
    await readZipText(zip, XLSX_WORKBOOK_RELS_PATH),
  );
  const sharedStrings = parseSharedStrings(
    await readZipText(zip, XLSX_SHARED_STRINGS_PATH),
  );
  const loadStylesXml = () => readZipText(zip, XLSX_STYLES_PATH);
  const styleTable = parseStyleTable(await loadStylesXml());

  // The theme is only needed by drawing objects; read it once, on demand.
  let themeXml: Promise<string | undefined> | undefined;
  const loadThemeXml = () => {
    themeXml ??= readZipText(zip, resolveThemePath(relationships));
    return themeXml;
  };

  const importedSheets: ImportedXlsxSheet[] = [];
  const sharedFormulaBudget = { chars: MAX_SHARED_FORMULA_CHARS };
  const chartsOf = new Map<ImportedXlsxSheet, DrawingChart[]>();
  const hasWorkbookRelationships = relationships.size > 0;
  for (const [index, sheet] of workbookSheets.entries()) {
    const relationship = sheet.relationshipId
      ? relationships.get(sheet.relationshipId)
      : undefined;
    let worksheetPath: string;
    if (relationship) {
      worksheetPath = resolveWorkbookRelationshipTarget(relationship.target);
    } else if (!hasWorkbookRelationships) {
      // Some older or minimally structured writers omit sheet relationship
      // entries, so fall back to Excel's conventional worksheet path pattern.
      worksheetPath = `xl/worksheets/sheet${index + 1}.xml`;
    } else {
      throw new Error(
        sheetsImportMessages().errors.xlsxUnresolvedSheet(
          sheet.relationshipId ?? '(missing)',
          sheet.name,
        ),
      );
    }
    const worksheetXml = await readZipText(zip, worksheetPath);

    if (!worksheetXml) {
      throw new Error(
        sheetsImportMessages().errors.xlsxMissingSheet(sheet.name),
      );
    }

    const worksheetDoc = parseXml(worksheetXml, sheet.name);
    const imported = parseWorksheet(
      sheet.name,
      worksheetDoc,
      sharedStrings,
      styleTable,
      date1904,
      new SharedFormulas(sharedFormulaBudget),
    );
    const charts = await importWorksheetDrawing({
      zip,
      worksheetPath,
      worksheetDoc,
      worksheet: imported.worksheet,
      loadThemeXml,
      options,
    });
    if (charts.length > 0) chartsOf.set(imported, charts);
    const { worksheet } = imported;
    const skippedRules = await importConditionalFormats({
      worksheetDoc,
      worksheet,
      loadStylesXml,
      date1904,
    });
    if (skippedRules > 0) imported.skippedConditionalFormats = skippedRules;
    const skippedLinks = await importWorksheetHyperlinks({
      zip,
      worksheetPath,
      worksheetDoc,
      worksheet,
    });
    if (skippedLinks > 0) imported.skippedHyperlinks = skippedLinks;
    const skippedValidations = importDataValidations({
      worksheetDoc,
      worksheet,
      date1904,
    });
    if (skippedValidations > 0) {
      imported.skippedDataValidations = skippedValidations;
    }
    const skippedFilters = await importAutoFilter({
      zip,
      worksheetPath,
      worksheetDoc,
      worksheet,
    });
    if (skippedFilters > 0) imported.skippedFilters = skippedFilters;
    const skippedComments = await importWorksheetComments({
      zip,
      worksheetPath,
      worksheet,
      tabId: importedSheetTabId(index),
    });
    if (skippedComments > 0) imported.skippedComments = skippedComments;
    importedSheets.push(imported);
  }
  await addCharts(zip, importedSheets, chartsOf, loadThemeXml);

  return importedSheets;
}

export async function importXlsxFile(
  file: XlsxFileLike,
  options: XlsxImportOptions = {},
): Promise<ImportedXlsxSheet[]> {
  return importXlsxWorkbook(await file.arrayBuffer(), options);
}
