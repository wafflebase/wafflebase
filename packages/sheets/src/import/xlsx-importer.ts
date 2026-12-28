import JSZip from 'jszip';
import { stripXlsxFunctionPrefixes } from '../formula/xlsx-function-names';
import { parseRef, toSref } from '../model/core/coordinates';
import {
  mergeBudgetAdmits,
  mergeBudgetOf,
} from '../model/worksheet/merging';
import type { Cell, CellStyle, Ref } from '../model/core/types';
import {
  createWorksheet,
  type SheetShape,
  type Worksheet,
} from '../model/workbook/worksheet-document';
import { sparseAxes, type WorksheetAxes } from '../model/workbook/axis-index';
import { writeWorksheetCell } from '../model/workbook/worksheet-grid';
import type { ImportedSheet } from './imported-sheet';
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
import { importConditionalFormats } from './xlsx-conditional-format';
import { importWorksheetHyperlinks } from './xlsx-hyperlinks';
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
  /** Hyperlinks no cell could keep. Absent for none. */
  skippedHyperlinks?: number;
};

/**
 * Charts read from one workbook, and characters of their parts: any number of
 * frames can name one large part.
 */
const MAX_CHARTS = 500;
const MAX_CHART_CHARS = 50_000_000;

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

function parseCell(cell: Element, sharedStrings: string[]): Cell | undefined {
  const formulaText = cellText(cell, 'f');
  const value = resolveCellValue(cell, sharedStrings);
  const parsed: Cell = {};

  if (formulaText) {
    const formula = stripXlsxFunctionPrefixes(formulaText);
    parsed.f = formula.startsWith('=') ? formula : `=${formula}`;
  }
  if (value) {
    parsed.v = value;
  }

  return parsed.f || parsed.v ? parsed : undefined;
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
): ImportedXlsxSheet {
  const worksheet = createWorksheet();
  let axes: WorksheetAxes | undefined;
  const stylePatches: RangeStylePatch[] = [];
  const hiddenRows: number[] = [];
  let cellCount = 0;
  let maxRow = 0;
  let maxColumn = 0;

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

      const parsedCell = parseCell(cell, sharedStrings);
      if (parsedCell) {
        convertDateSerial(cell, parsedCell, style, date1904);
        writeWorksheetCell(worksheet, ref, parsedCell, axes);
        // A cell far below the others makes the worksheet sparse.
        axes ??= sparseAxes(worksheet);
        cellCount += 1;
        maxRow = Math.max(maxRow, ref.r);
        maxColumn = Math.max(maxColumn, ref.c);
      }
      nextColumn = ref.c + 1;
    }
  });

  applyColumns(worksheet, doc, maxColumn);
  applyMergeRanges(worksheet, doc);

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
    cellCount,
    rowCount: maxRow,
    columnCount: maxColumn,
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
