import {
  importedSheetTabId,
  importJsonText,
  importParquetFile,
  importXlsxWorkbook,
  type ImportedSheet,
  type ImportedXlsxSheet,
  type JsonImportMode,
  type SpreadsheetDocument,
  type TabMeta,
  type XlsxDrawingObjectParser,
  type XlsxImportOptions,
} from "@wafflebase/sheets";
import { uploadImageFile } from "./image-upload";
import { getUniqueTabName } from "@/app/documents/tab-name";
import { parseCsvFile } from "./csv-actions";
import { sheetImportBaseName } from "./sheet-import-name";
import { spreadsheetMessages } from "./messages";

export { sheetImportBaseName };

export type ImportedSpreadsheetFile = {
  document: SpreadsheetDocument;
  fileName: string;
  /**
   * Set when an import budget stopped the file short, with the row count that
   * did arrive. Only the CSV path can report these — the XLSX and JSON
   * importers read their input whole and have no budget to stop on — so a
   * caller must treat them as absent rather than false.
   */
  truncated?: boolean;
  rowCount?: number;
  /** Charts of an `.xlsx` that sheets cannot show. Absent when there are none. */
  skippedCharts?: number;
  /** Conditional formatting rules sheets cannot express. Absent for none. */
  skippedConditionalFormats?: number;
  /** Hyperlinks no cell could keep. Absent for none. */
  skippedHyperlinks?: number;
  /** Formulas kept as their values. Absent for none. */
  skippedFormulas?: number;
  /** Data validation rules sheets cannot express. Absent for none. */
  skippedDataValidations?: number;
  /** Filter criteria sheets cannot express. Absent for none. */
  skippedFilters?: number;
  /** Comments that could not be read. Absent for none. */
  skippedComments?: number;
};

function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : "";
}


export function createSpreadsheetDocumentFromImportedSheets(
  importedSheets: ImportedSheet[],
): SpreadsheetDocument {
  const tabs: Record<string, TabMeta> = {};
  const tabOrder: string[] = [];
  const sheets: SpreadsheetDocument["sheets"] = {};

  const t = spreadsheetMessages().imports;
  importedSheets.forEach((sheet, index) => {
    const tabId = importedSheetTabId(index);
    const tab: TabMeta = {
      id: tabId,
      name: getUniqueTabName(
        tabs,
        sheet.name,
        index === 0 ? t.sheet : t.sheetN(index + 1),
      ),
      type: "sheet",
    };

    tabs[tabId] = tab;
    tabOrder.push(tabId);
    sheets[tabId] = sheet.worksheet;
  });

  return { tabs, tabOrder, sheets };
}

export function createSpreadsheetDocumentFromImportedXlsxSheets(
  importedSheets: ImportedXlsxSheet[],
): SpreadsheetDocument {
  return createSpreadsheetDocumentFromImportedSheets(importedSheets);
}

/**
 * Turns one Excel drawing object (shape, text box, connector, group) into a
 * slides element with the slides DrawingML adapter — sheets cannot depend on
 * slides, so the frontend hands it in. Loaded on first use: most workbooks
 * have no drawings, and the slides engine is a large chunk.
 *
 * A drawing that fails to parse is dropped, never the workbook.
 */
const parseDrawingObject: XlsxDrawingObjectParser = async (input) => {
  try {
    const { parseDrawingObjectWithSlides } = await import(
      "./xlsx-drawing-parser"
    );
    return await parseDrawingObjectWithSlides(input);
  } catch (error) {
    console.warn("Skipped an XLSX drawing object", error);
    return null;
  }
};

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * Uploads a picture embedded in a drawing part to the workspace the new
 * document is created in, through the access-gated workspace image route the
 * sheet image insert also uses. `uploadImageFile` keeps to raster types and
 * the size limit; anything else throws and the reader skips that picture.
 */
function workspaceDrawingImageUploader(
  workspaceId: string,
): NonNullable<XlsxImportOptions["uploadImage"]> {
  return async (bytes, mime) => {
    const file = new File(
      [bytes as BlobPart],
      `image.${MIME_TO_EXT[mime] ?? "bin"}`,
      { type: mime },
    );
    const { url } = await uploadImageFile(file, workspaceId);
    return url;
  };
}

/**
 * Imports an `.xlsx`. Pictures in drawings are uploaded only when the caller
 * names the workspace the document will live in; without one they are
 * skipped rather than written anywhere unscoped.
 */
export async function importXlsx(
  file: File,
  options: { workspaceId?: string } = {},
): Promise<ImportedSpreadsheetFile> {
  const data = await file.arrayBuffer();
  // Drawings are best-effort inside the reader: an object or picture that
  // fails is skipped there, never the workbook.
  const importedSheets = await importXlsxWorkbook(data, {
    parseDrawingObject,
    uploadImage: options.workspaceId
      ? workspaceDrawingImageUploader(options.workspaceId)
      : undefined,
  });
  const total = (of: (sheet: ImportedXlsxSheet) => number | undefined) =>
    importedSheets.reduce((count, sheet) => count + (of(sheet) ?? 0), 0);
  const skippedCharts = total((sheet) => sheet.skippedCharts?.length);
  const skippedConditionalFormats = total(
    (sheet) => sheet.skippedConditionalFormats,
  );
  const skippedHyperlinks = total((sheet) => sheet.skippedHyperlinks);
  const skippedFormulas = total((sheet) => sheet.skippedFormulas);
  const skippedDataValidations = total((sheet) => sheet.skippedDataValidations);
  const skippedFilters = total((sheet) => sheet.skippedFilters);
  const skippedComments = total((sheet) => sheet.skippedComments);
  return {
    document: createSpreadsheetDocumentFromImportedSheets(importedSheets),
    fileName: file.name,
    ...(skippedCharts > 0 && { skippedCharts }),
    ...(skippedConditionalFormats > 0 && { skippedConditionalFormats }),
    ...(skippedHyperlinks > 0 && { skippedHyperlinks }),
    ...(skippedFormulas > 0 && { skippedFormulas }),
    ...(skippedDataValidations > 0 && { skippedDataValidations }),
    ...(skippedFilters > 0 && { skippedFilters }),
    ...(skippedComments > 0 && { skippedComments }),
  };
}

async function importJson(
  file: File,
  mode: JsonImportMode,
): Promise<ImportedSpreadsheetFile> {
  const sheetName = sheetImportBaseName(
    file.name,
    spreadsheetMessages().imports.json,
  );
  const text = new TextDecoder().decode(await file.arrayBuffer());
  const importedSheet = importJsonText(text, {
    sheetName,
    mode,
  });
  return {
    document: createSpreadsheetDocumentFromImportedSheets([importedSheet]),
    fileName: file.name,
  };
}

/**
 * Streams a `.csv` / `.tsv` into a sheet.
 *
 * Unlike the other two formats this one is bounded: a CSV can be arbitrarily
 * large, so the writer stops at a budget and reports what arrived instead of
 * building a document nobody can persist. That is what `truncated`/`rowCount`
 * carry back to the upload queue.
 */
async function importCsv(file: File): Promise<ImportedSpreadsheetFile> {
  const table = await parseCsvFile(file, sheetImportBaseName(file.name));
  return {
    document: createSpreadsheetDocumentFromImportedSheets([table]),
    fileName: file.name,
    truncated: table.truncated,
    rowCount: table.rowCount,
  };
}

async function importParquet(file: File): Promise<ImportedSpreadsheetFile> {
  const sheetName = sheetImportBaseName(
    file.name,
    spreadsheetMessages().imports.parquet,
  );
  const importedSheet = await importParquetFile(await file.arrayBuffer(), {
    sheetName,
  });
  return {
    document: createSpreadsheetDocumentFromImportedSheets([importedSheet]),
    fileName: file.name,
  };
}

export async function importSheetFile(
  file: File,
  options: { workspaceId?: string } = {},
): Promise<ImportedSpreadsheetFile> {
  switch (fileExtension(file.name)) {
    case "xlsx":
      return importXlsx(file, options);
    case "json":
      return importJson(file, "auto");
    case "jsonl":
    case "ndjson":
      return importJson(file, "ndjson");
    case "csv":
    case "tsv":
      return importCsv(file);
    case "parquet":
      return importParquet(file);
    default:
      throw new Error(`Unsupported sheet import format: ${file.name}`);
  }
}
