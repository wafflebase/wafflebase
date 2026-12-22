import type { Document as DocsDocument } from "@wafflebase/docs";
// The Hangul importer is its own package entry so it is not bundled into
// the shared editor chunk; this module is itself loaded lazily by the
// upload queue.
import {
  HwpImporter,
  rasterizeMetafile,
  type HwpImageConverter,
  type HwpImportReport,
} from "@wafflebase/docs/hwp";
import { docsImageUploader } from "./export-utils";

/**
 * Re-encode an image the editor cannot show directly as PNG. WMF / EMF
 * metafiles (charts and clip art in Hangul documents) go through the docs
 * metafile rasterizer; BMP, TIFF and other bitmaps decode through
 * `createImageBitmap`, so it handles whatever the browser can decode.
 * Anything else resolves to `undefined` and the importer counts the image
 * as unsupported instead of failing the whole import.
 */
export const browserImageConverter: HwpImageConverter = async (bytes, mime) => {
  try {
    if (mime === "image/wmf" || mime === "image/emf") {
      const png = await rasterizeMetafile(
        bytes,
        mime === "image/wmf" ? "wmf" : "emf",
      );
      return png ? { bytes: png, mime: "image/png" } : undefined;
    }
    if (typeof createImageBitmap !== "function") return undefined;
    const bitmap = await createImageBitmap(
      new Blob([bytes as BlobPart], { type: mime }),
    );
    try {
      const blob = await bitmapToPng(bitmap);
      if (!blob) return undefined;
      return {
        bytes: new Uint8Array(await blob.arrayBuffer()),
        mime: "image/png",
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
};

async function bitmapToPng(bitmap: ImageBitmap): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    return canvas.convertToBlob({ type: "image/png" });
  }
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/**
 * Parse an already-selected `.hwp` / `.hwpx` `File` into a Docs `Document`.
 * Used directly by the upload queue. The importer identifies the format by
 * its bytes, so a renamed file still imports. Throws `HwpImportError` for
 * unreadable, password-protected or over-limit files.
 */
export async function importHwpFile(
  file: File,
  onProgress?: (p: { done: number; total: number; fileName: string }) => void,
): Promise<{ doc: DocsDocument; report: HwpImportReport; fileName: string }> {
  const buffer = await file.arrayBuffer();
  const { document, report } = await HwpImporter.import(buffer, {
    imageUploader: docsImageUploader,
    convertImage: browserImageConverter,
    onProgress: onProgress
      ? (done, total) => onProgress({ done, total, fileName: file.name })
      : undefined,
  });
  return { doc: document, report, fileName: file.name };
}
