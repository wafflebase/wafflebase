/**
 * Fallback extension by blob MIME type, used when a document's stored `fileId`
 * (which carries the original extension) isn't available on the caller, or
 * when the blob key has no dot at all (an extension-less `file` upload).
 * Covers the blob types the app accepts (pdf + the image formats).
 */
const MIME_EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** Whether a title already ends in something that looks like an extension. */
const TITLE_HAS_EXTENSION = /\.[^./\\]{1,12}$/;

/**
 * Build the saved-file name: keep the document title and ensure it ends with
 * the file's extension (from `fileId` first, then the blob MIME type). Returns
 * the bare title when no extension can be determined.
 *
 * Uploads title a blob document with the whole filename, so most titles already
 * carry the right extension and both fallbacks are no-ops. They remain for rows
 * stored before that change, whose titles were stripped.
 */
export function downloadFileName(
  title: string,
  fileId?: string,
  mime?: string,
): string {
  const keyExt = (
    fileId?.includes(".") ? fileId.split(".").pop() : undefined
  )?.toLowerCase();
  // The MIME fallback is a *guess* and can disagree with an extension the
  // title already has — `image/jpeg` maps to "jpg", which would turn
  // "photo.jpeg" into "photo.jpeg.jpg". Only use it when the title offers
  // nothing, which is exactly the legacy stripped-title case it exists for.
  // The key extension has no such problem: it came from this same filename.
  const ext =
    keyExt ?? (TITLE_HAS_EXTENSION.test(title) ? undefined : mime && MIME_EXT[mime]);
  if (!ext) return title;
  return title.toLowerCase().endsWith(`.${ext}`) ? title : `${title}.${ext}`;
}

/**
 * Hand an object URL to the browser as a download named `fileName`. The caller
 * owns the URL and revokes it once the save has had time to read it.
 */
export function clickDownload(url: string, fileName: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
}
