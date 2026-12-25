import {
  DocxImporter,
  DocxExporter,
  type Document as DocsDocument,
} from "@wafflebase/docs";
import {
  docsImageUploader,
  docsImageFetcher,
  downloadBlob,
  safeFilename,
} from "./export-utils";

// Back-compat aliases for any external consumers that still import the
// docx-prefixed names.
export const docxImageUploader = docsImageUploader;
export const docxImageFetcher = docsImageFetcher;

/**
 * Parse an already-selected .docx `File` into a Docs `Document`. Used
 * directly by the upload queue.
 */
export async function importDocx(
  file: File,
  onProgress?: (p: {
    done: number;
    total: number;
    fileName: string;
  }) => void,
): Promise<{ doc: DocsDocument; fileName: string; imagesSkipped: number }> {
  const buffer = await file.arrayBuffer();
  let imagesSkipped = 0;
  const doc = await DocxImporter.import(
    buffer,
    docsImageUploader,
    onProgress
      ? (done, total) => onProgress({ done, total, fileName: file.name })
      : undefined,
    {
      // Loaded on the first WMF/EMF/BMP/TIFF: few documents carry one, and
      // the metafile rasterizer comes with the Hangul importer's chunk.
      convertImage: async (bytes, mime) =>
        (await import("./hwp-actions")).browserImageConverter(bytes, mime),
      onImageSkipped: () => imagesSkipped++,
    },
  );
  return { doc, fileName: file.name, imagesSkipped };
}

/**
 * Export the given Document as a .docx file and trigger a browser
 * download.
 */
export async function exportDocxAndDownload(
  doc: DocsDocument,
  title: string,
  onProgress?: (done: number, total: number, phase: string) => void,
): Promise<void> {
  const blob = await DocxExporter.export(doc, docsImageFetcher, onProgress);
  downloadBlob(blob, safeFilename(title, "docx"));
}
