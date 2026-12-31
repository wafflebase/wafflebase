import {
  exportWorksheetCsv,
  exportXlsxWorkbook,
  sniffImageMime,
  toPlainValue,
  XLSX_MIME_TYPE,
  type SpreadsheetDocument,
  type XlsxExportReport,
  type XlsxShapeSerializer,
} from "@wafflebase/sheets";
import {
  docsImageFetcher,
  downloadBlob,
  safeFilename,
} from "@/app/docs/export-utils";
import { resolveImageSrc } from "./image-cache";
import { browserCodec } from "./image-downscale";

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

const EXCEL_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif"];

/** The bytes of an image, as PNG when Excel does not show its type (WebP…). */
async function fetchExcelImage(src: string): Promise<Uint8Array | undefined> {
  try {
    const blob = await docsImageFetcher(resolveImageSrc(src));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // By its bytes: a server can send any type, or none.
    if (EXCEL_IMAGE_TYPES.includes(sniffImageMime(bytes) ?? "")) return bytes;
    const png = await toPng(blob);
    return png ? new Uint8Array(await png.arrayBuffer()) : undefined;
  } catch (error) {
    console.warn("XLSX export: skipped an image", error);
    return undefined;
  }
}

async function toPng(blob: Blob): Promise<Blob | null> {
  const image = await browserCodec.decode(
    new File([blob], "image", { type: blob.type }),
  );
  try {
    const { width, height } = image;
    return await browserCodec.encode(image, width, height, "image/png", 1);
  } finally {
    image.close?.();
  }
}

/** Loads the slides engine on the first shape: most workbooks have none. */
const serializeShape: XlsxShapeSerializer = async (shape) => {
  try {
    const { serializeShapeWithSlides } = await import(
      "./xlsx-shape-serializer"
    );
    return await serializeShapeWithSlides(shape);
  } catch (error) {
    console.warn("XLSX export: skipped a shape", error);
    return undefined;
  }
};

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
    { onProgress, fetchImage: fetchExcelImage, serializeShape },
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
