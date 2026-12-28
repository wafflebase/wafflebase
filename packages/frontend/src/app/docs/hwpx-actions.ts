import type { Document as DocsDocument } from "@wafflebase/docs";
// Loaded by the export menu when the row is chosen: the exporter ships in the
// Hangul entry, not in the editor chunk.
import { HwpxExporter } from "@wafflebase/docs/hwp";
import { docsImageFetcher, downloadBlob, safeFilename } from "./export-utils";
import { browserImageConverter } from "./hwp-actions";

const HANGUL_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/bmp"];

/** `docsImageFetcher`, with what Hangul does not open (WebP, AVIF…) as PNG. */
async function hangulImageFetcher(src: string): Promise<Blob> {
  const blob = await docsImageFetcher(src);
  if (HANGUL_IMAGE_TYPES.includes(blob.type)) return blob;
  const png = await browserImageConverter(
    new Uint8Array(await blob.arrayBuffer()),
    blob.type,
  );
  // Left as it is, the exporter goes by the bytes and counts it if need be.
  return png ? new Blob([png.bytes as BlobPart], { type: png.mime }) : blob;
}

/**
 * Export the given Document as a .hwpx file and trigger a browser download.
 * Resolves to what could not be written, when there is something to say.
 */
export async function exportHwpxAndDownload(
  doc: DocsDocument,
  title: string,
  onProgress?: (done: number, total: number, phase: string) => void,
): Promise<string | undefined> {
  const { blob, report } = await HwpxExporter.export(
    doc,
    hangulImageFetcher,
    onProgress,
    // One picture that can't be fetched must not cost the whole document: it
    // is left out and counted in the report.
    (src, error) => console.warn(`HWPX export: skipped image ${src}`, error),
  );
  downloadBlob(blob, safeFilename(title, "hwpx"));
  return report.hasNotices() ? report.summary() : undefined;
}
