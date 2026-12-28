import {
  exportWorksheetCsv,
  exportXlsxWorkbook,
  toPlainValue,
  XLSX_MIME_TYPE,
  type SpreadsheetDocument,
  type XlsxExportReport,
} from "@wafflebase/sheets";
import { downloadBlob, safeFilename } from "@/app/docs/export-utils";

type OnProgress = (done: number, total: number) => void;

/**
 * A copy the export can read across its yields while the document goes on
 * changing. `toJS` of an object proxy is far faster on a large sheet than
 * reading it field by field.
 */
function detach<T extends object>(value: T): T {
  const { toJS } = value as { toJS?: () => T };
  return typeof toJS === "function" ? toJS.call(value) : toPlainValue(value);
}

export async function exportXlsxAndDownload(
  root: SpreadsheetDocument,
  title: string,
  onProgress?: OnProgress,
): Promise<XlsxExportReport> {
  const { bytes, report } = await exportXlsxWorkbook(
    {
      tabs: detach(root.tabs),
      // `toJS` of an array proxy throws on an array of strings.
      tabOrder: Array.from(root.tabOrder),
      sheets: detach(root.sheets),
    },
    { onProgress },
  );
  downloadBlob(
    new Blob([bytes as BlobPart], { type: XLSX_MIME_TYPE }),
    safeFilename(title, "xlsx"),
  );
  return report;
}

export async function exportCsvAndDownload(
  root: SpreadsheetDocument,
  tabId: string,
  title: string,
  onProgress?: OnProgress,
): Promise<void> {
  // Read now: someone may delete the tab while the export runs.
  const { name } = root.tabs[tabId];
  const csv = await exportWorksheetCsv(detach(root.sheets[tabId]), {
    onProgress,
  });
  downloadBlob(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    safeFilename(`${title} - ${name}`, "csv"),
  );
}
