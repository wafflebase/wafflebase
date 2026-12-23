/**
 * Embedded image handling for the Hangul import: byte sniffing, the
 * display/convert/drop policy, and upload with progress.
 *
 * The declared `HwpBinData.ext` is never trusted — a renamed or hostile file
 * can call anything `png`. Only the leading bytes decide:
 * - PNG / JPEG / GIF / WEBP: the browser shows them; upload as-is.
 * - BMP / TIFF / WMF / EMF: re-encode through the injected `convertImage`
 *   (browser OffscreenCanvas; WMF/EMF via the metafile rasterizer in
 *   `./metafile/`); without one, skip and count `unsupportedImages`.
 * - EPS / PostScript / OLE / anything else: never decoded, skipped and
 *   counted `unsupportedImages`.
 */
import type { ImageUploader } from '../docx-importer.js';
import type { HwpBinData } from './ir.js';
import type { HwpImportReport } from './report.js';

export type SniffedImageKind =
  | 'png'
  | 'jpeg'
  | 'gif'
  | 'webp'
  | 'bmp'
  | 'tiff'
  | 'wmf'
  | 'emf'
  | 'eps'
  | 'unknown';

/** Displayable kinds → MIME the backend image endpoint accepts. */
export const DISPLAYABLE_MIME: Partial<Record<SniffedImageKind, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** Kinds a converter may re-encode, with the MIME handed to it. */
export const CONVERTIBLE_MIME: Partial<Record<SniffedImageKind, string>> = {
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  wmf: 'image/wmf',
  emf: 'image/emf',
};

const EXT_FOR_KIND: Partial<Record<SniffedImageKind, string>> = {
  png: 'png',
  jpeg: 'jpg',
  gif: 'gif',
  webp: 'webp',
};

function startsWith(bytes: Uint8Array, magic: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (bytes[offset + i] !== magic[i]) return false;
  }
  return true;
}

function ascii(s: string): number[] {
  return Array.from(s, (c) => c.charCodeAt(0));
}

/** Identify an image by its leading bytes. */
export function sniffImage(bytes: Uint8Array): SniffedImageKind {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'webp';
  if (startsWith(bytes, ascii('BM')) && bytes.byteLength >= 26) return 'bmp';
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) {
    return 'tiff';
  }
  // Placeable WMF, then the bare WMF header (memory / disk metafile).
  if (startsWith(bytes, [0xd7, 0xcd, 0xc6, 0x9a])) return 'wmf';
  if (
    (startsWith(bytes, [0x01, 0x00, 0x09, 0x00]) || startsWith(bytes, [0x02, 0x00, 0x09, 0x00])) &&
    bytes.byteLength >= 18
  ) {
    return 'wmf';
  }
  if (startsWith(bytes, [0x01, 0x00, 0x00, 0x00]) && startsWith(bytes, ascii(' EMF'), 40)) return 'emf';
  if (startsWith(bytes, ascii('%!PS')) || startsWith(bytes, [0xc5, 0xd0, 0xd3, 0xc6])) return 'eps';
  return 'unknown';
}

export interface ResolveImagesOptions {
  report: HwpImportReport;
  imageUploader?: ImageUploader;
  onProgress?: (done: number, total: number) => void;
  convertImage?: (
    bytes: Uint8Array,
    mime: string,
  ) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;
  /**
   * Called instead of bumping `report[reason]` when an id resolves to
   * nothing, for callers that account for some ids themselves (drawing
   * objects count as dropped shapes, not images).
   */
  onSkip?: (id: string, reason: 'imagesSkipped' | 'unsupportedImages') => void;
}

/** Copy into a fresh ArrayBuffer-backed view so `Blob` accepts it everywhere. */
function toBlob(bytes: Uint8Array, mime: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mime });
}

/**
 * Load, vet and upload each distinct referenced bin item once. Returns the
 * uploaded URL per binDataId; an id missing from the map is skipped (and
 * already counted). Progress follows `DocxImporter.import`: `(0, total)`
 * once up front, then `(done, total)` after every image, success or not.
 *
 * Without an uploader nothing is loaded and nothing is counted — images are
 * dropped silently, exactly like the DOCX importer.
 */
export async function resolveImages(
  ids: readonly string[],
  binData: Map<string, HwpBinData>,
  options: ResolveImagesOptions,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const unique = [...new Set(ids)];
  const total = unique.length;
  const { onProgress, imageUploader } = options;
  const skip = options.onSkip ?? ((_id: string, reason: 'imagesSkipped' | 'unsupportedImages') => options.report[reason]++);
  onProgress?.(0, total);
  if (!imageUploader) return urls;

  let done = 0;
  for (const id of unique) {
    try {
      const url = await resolveOne(id, binData.get(id), imageUploader, options, (reason) => skip(id, reason));
      if (url) urls.set(id, url);
    } catch {
      skip(id, 'imagesSkipped');
    } finally {
      done++;
      onProgress?.(done, total);
    }
  }
  return urls;
}

async function resolveOne(
  id: string,
  entry: HwpBinData | undefined,
  uploader: ImageUploader,
  options: ResolveImagesOptions,
  skip: (reason: 'imagesSkipped' | 'unsupportedImages') => void,
): Promise<string | undefined> {
  if (!entry || entry.kind === 'link') {
    skip('imagesSkipped');
    return undefined;
  }
  let bytes = await entry.load();
  let kind = sniffImage(bytes);
  if (!DISPLAYABLE_MIME[kind]) {
    const sourceMime = CONVERTIBLE_MIME[kind];
    if (!sourceMime || !options.convertImage) {
      skip('unsupportedImages');
      return undefined;
    }
    const converted = await options.convertImage(bytes, sourceMime);
    // Re-sniff the converter's output rather than trusting its `mime`.
    const convertedKind = converted ? sniffImage(converted.bytes) : 'unknown';
    if (!converted || !DISPLAYABLE_MIME[convertedKind]) {
      skip('unsupportedImages');
      return undefined;
    }
    bytes = converted.bytes;
    kind = convertedKind;
  }
  const mime = DISPLAYABLE_MIME[kind]!;
  const safeId = id.replace(/[^A-Za-z0-9_-]/g, '_') || 'image';
  return uploader(toBlob(bytes, mime), `${safeId}.${EXT_FOR_KIND[kind]}`);
}
