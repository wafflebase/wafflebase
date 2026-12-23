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
 *
 * With `crop` (insets as fractions of the bitmap; the importer asks for it
 * with PNG/JPEG/GIF/WEBP too) only the visible window is encoded: Hangul's
 * picture crop is baked into the imported image.
 */
export const browserImageConverter: HwpImageConverter = async (
  bytes,
  mime,
  crop,
) => {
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
      const blob = await bitmapToPng(bitmap, crop && cropWindow(bitmap, crop));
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

interface PixelWindow {
  x: number;
  y: number;
  width: number;
  height: number;
}

type CropInsets = NonNullable<Parameters<HwpImageConverter>[2]>;

/** The visible window of `bitmap` under `crop`, at least one pixel. */
function cropWindow(bitmap: ImageBitmap, crop: CropInsets): PixelWindow {
  const x = Math.round(bitmap.width * crop.left);
  const y = Math.round(bitmap.height * crop.top);
  const right = Math.round(bitmap.width * (1 - crop.right));
  const bottom = Math.round(bitmap.height * (1 - crop.bottom));
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

async function bitmapToPng(
  bitmap: ImageBitmap,
  window?: PixelWindow,
): Promise<Blob | null> {
  const width = window?.width ?? bitmap.width;
  const height = window?.height ?? bitmap.height;
  const draw = (ctx: {
    drawImage: CanvasRenderingContext2D["drawImage"];
  }) => {
    if (window) {
      ctx.drawImage(bitmap, window.x, window.y, width, height, 0, 0, width, height);
    } else {
      ctx.drawImage(bitmap, 0, 0);
    }
  };
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    draw(ctx);
    return canvas.convertToBlob({ type: "image/png" });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  draw(ctx);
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
