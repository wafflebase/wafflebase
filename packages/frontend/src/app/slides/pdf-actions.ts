import type { SlidesDocument } from "@wafflebase/slides";
import { exportSlidesPdf } from "@wafflebase/slides";
import { docsImageFetcher, downloadBlob, safeFilename } from "../docs/export-utils";
import { loadDeckFonts } from "./deck-fonts";

/**
 * Render the presentation to a PDF (one slide per page) and trigger a
 * browser download.
 *
 * Two things must be ready before the raster pipeline paints, and both
 * are the frontend's responsibility because the slides package can't
 * reach the app's font CSS or auth cookies:
 *
 *   1. Fonts — `loadDeckFonts` loads every face the deck paints with, so
 *      slides the user never opened measure and paint with real glyphs.
 *   2. Images — `exportSlidesPdf` fetches each image's bytes through the
 *      injected `docsImageFetcher` (credentialed) into a same-origin
 *      object URL, so cross-origin backend images don't taint the canvas.
 *
 * pdf-lib itself is dynamically imported inside `exportSlidesPdf`, so it
 * stays out of the editor bundle until the user actually exports.
 */
export async function exportSlidesPdfAndDownload(
  doc: SlidesDocument,
  title: string,
  onProgress?: (done: number, total: number, phase: string) => void,
): Promise<void> {
  const releaseFonts = await loadDeckFonts(doc);
  const bytes = await exportSlidesPdf(doc, {
    imageFetcher: docsImageFetcher,
    title,
    onProgress,
  }).finally(releaseFonts);
  const blob = new Blob([bytes], { type: "application/pdf" });
  downloadBlob(blob, safeFilename(title, "pdf"));
}
