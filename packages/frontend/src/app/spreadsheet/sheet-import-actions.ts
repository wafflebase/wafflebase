import {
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
import { docsImageUploader } from "@/app/docs/export-utils";
import { getUniqueTabName } from "@/app/documents/tab-name";
import { parseCsvFile } from "./csv-actions";
import { sheetImportBaseName } from "./sheet-import-name";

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

  importedSheets.forEach((sheet, index) => {
    const tabId = `tab-${index + 1}`;
    const tab: TabMeta = {
      id: tabId,
      name: getUniqueTabName(
        tabs,
        sheet.name,
        index === 0 ? "Imported Sheet" : `Imported Sheet ${index + 1}`,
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
  "image/bmp": "bmp",
};

/**
 * Uploads a picture embedded in a drawing part. The import runs in the upload
 * queue before the document exists, so this goes through the same `/images`
 * endpoint the PPTX and DOCX importers use rather than a document-scoped one.
 */
const uploadDrawingImage: NonNullable<XlsxImportOptions["uploadImage"]> = (
  bytes,
  mime,
) =>
  docsImageUploader(
    new Blob([bytes as BlobPart], { type: mime }),
    `image.${MIME_TO_EXT[mime] ?? "bin"}`,
  );

export async function importXlsx(
  file: File,
): Promise<ImportedSpreadsheetFile> {
  const data = await file.arrayBuffer();
  let importedSheets: ImportedXlsxSheet[];
  try {
    importedSheets = await importXlsxWorkbook(data, {
      parseDrawingObject,
      uploadImage: uploadDrawingImage,
    });
  } catch (error) {
    // Drawings are best-effort: a failed picture upload must not cost the
    // user their cells. Retry without them; a workbook that is genuinely
    // unreadable fails here too and surfaces as before.
    console.warn("XLSX import with drawings failed; retrying without", error);
    importedSheets = await importXlsxWorkbook(data);
  }
  return {
    document: createSpreadsheetDocumentFromImportedSheets(importedSheets),
    fileName: file.name,
  };
}

async function importJson(
  file: File,
  mode: JsonImportMode,
): Promise<ImportedSpreadsheetFile> {
  const sheetName = sheetImportBaseName(file.name, "Imported JSON");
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
  const sheetName = sheetImportBaseName(file.name, "Imported Parquet");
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
): Promise<ImportedSpreadsheetFile> {
  switch (fileExtension(file.name)) {
    case "xlsx":
      return importXlsx(file);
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
