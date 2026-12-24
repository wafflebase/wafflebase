import {
  exportPptx,
  importPptx,
  type ImportReport,
  type SlideCommentThread,
  type SlidesDocument,
  type UploadImage,
} from "@wafflebase/slides";
import { fetchMedia, uploadMedia } from "@/api/deck-media";
import { fetchFont, postFont } from "@/api/fonts";
import {
  docsImageFetcher,
  docsImageUploader,
  downloadBlob,
  safeFilename,
} from "../docs/export-utils";
import { rasterizeSvg } from "./svg-rasterizer";

const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};

/**
 * Bridge the slides importer's bytes+mime signature onto the shared
 * /images upload endpoint, which expects a `Blob` + filename. Reuses
 * `docsImageUploader` so PPTX images land in the same workspace bucket
 * as DOCX images.
 */
const slidesImageUploader: UploadImage = async (
  bytes: Uint8Array,
  mime: string,
): Promise<string> => {
  const ext = MIME_TO_EXT[mime] ?? "bin";
  const blob = new Blob([bytes], { type: mime });
  return docsImageUploader(blob, `image.${ext}`);
};

/**
 * Parse an already-selected .pptx `File` into a Slides `SlidesDocument`.
 * Named `importPptxFile` (not `importPptx`) to avoid shadowing the
 * package-level `importPptx` imported above from `@wafflebase/slides`.
 * Used directly by the upload queue.
 * Throws on a malformed archive or a failed image upload — the caller
 * surfaces a toast and aborts the document-creation flow.
 */
export async function importPptxFile(
  file: File,
  onProgress?: (p: {
    done: number;
    total: number;
    fileName: string;
  }) => void,
): Promise<{
  document: SlidesDocument;
  comments: SlideCommentThread[];
  report: ImportReport;
  fileName: string;
}> {
  const buffer = await file.arrayBuffer();
  const { document, comments, report } = await importPptx(buffer, {
    uploadImage: slidesImageUploader,
    uploadMedia,
    uploadFont: postFont,
    rasterizeSvg,
    onProgress: onProgress
      ? (done, total) => onProgress({ done, total, fileName: file.name })
      : undefined,
  });
  return { document, comments, report, fileName: file.name };
}

/**
 * Export the presentation to a `.pptx` archive and trigger a browser
 * download.
 *
 * Unlike the PDF path, PPTX is vector DrawingML XML — there is no canvas
 * raster step, so fonts need no preloading; PowerPoint resolves the family
 * names at open time. Fonts the deck itself carries (`meta.fonts`) are written
 * back into the file. Images are embedded as `ppt/media/` parts: `exportPptx`
 * asks for each unique image `src`'s bytes through `fetchImage`, which we
 * satisfy with the same credentialed `docsImageFetcher` used by the docs and
 * slides PDF exporters (backend images are same-origin-fetched with cookies).
 * Videos and sounds are read through the document they belong to.
 *
 * `exportPptx` is re-exported from the browser entry of `@wafflebase/slides`
 * and is DOM-free, so it is safe to call from the editor. `onProgress` is
 * forwarded to the per-slide progress callback so the caller can drive an
 * export toast, mirroring the PDF path.
 */
export async function exportSlidesPptxAndDownload(
  doc: SlidesDocument,
  title: string,
  onProgress?: (done: number, total: number, phase: string) => void,
  {
    documentId,
    comments = [],
    onCommentsDropped,
    onObjectsDropped,
  }: {
    /** Without it the deck's videos and sounds are left out. */
    documentId?: string;
    comments?: readonly SlideCommentThread[];
    onCommentsDropped?: (threads: number) => void;
    onObjectsDropped?: (objects: number) => void;
  } = {},
): Promise<void> {
  const bytes = await exportPptx(doc, {
    comments,
    onCommentsDropped,
    onObjectsDropped,
    fetchImage: async (src) => {
      const blob = await docsImageFetcher(src);
      return {
        bytes: new Uint8Array(await blob.arrayBuffer()),
        mime: blob.type || "image/png",
      };
    },
    fetchFont,
    onFontError: (src, error) => console.warn(`PPTX export: font ${src} left out:`, error),
    ...(documentId && { fetchMedia: (src: string) => fetchMedia(documentId, src) }),
    onMediaError: (src, error) => console.warn(`PPTX export: medium ${src} left out:`, error),
    onProgress,
  });
  const blob = new Blob([bytes], { type: PPTX_MIME });
  downloadBlob(blob, safeFilename(title, "pptx"));
}
