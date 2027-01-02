/**
 * Embedded image handling for the Hangul import: byte sniffing, the
 * display/convert/drop policy, and upload with progress.
 *
 * The declared `HwpBinData.ext` is never trusted — a renamed or hostile file
 * can call anything `png`. Only the leading bytes decide:
 * - PNG / JPEG / GIF / WEBP: the browser shows them; upload as-is.
 * - BMP / TIFF / WMF / EMF: re-encode through the injected `convertImage`
 *   (browser OffscreenCanvas; WMF/EMF via the metafile rasterizer in
 *   `./metafile/`). Without one, or without an answer from it, a BMP goes
 *   through the decoder of our own (`./bmp-png.ts`); skip the others and
 *   count `unsupportedImages`.
 * - EPS / PostScript / OLE / anything else: never decoded, skipped and
 *   counted `unsupportedImages`.
 */
import type { ImageUploader } from '../docx-importer.js';
import type { ImageConverter } from './hwp-to-document.js';
import { bmpToPng } from './bmp-png.js';
import type { HwpBinData } from './ir.js';
import { DEFAULT_HWP_LIMITS, type HwpLimits } from './limits.js';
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

/** Edges hidden on each side, as fractions 0..1 of the image's size. */
export interface CropInsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How a picture is cropped: insets already known as fractions, or (HWP 5,
 * when the record alone cannot place them) the raw visible rectangle in
 * HWPUNIT, resolved against the decoded image's pixel size here.
 */
export interface PictureCrop {
  fractions?: CropInsets;
  rect?: CropInsets;
}

/** The `resolveImages` key a cropped variant of `id` is uploaded under. */
export function cropKey(id: string, crop: PictureCrop): string {
  const f = crop.fractions;
  const r = crop.rect;
  return f
    ? `${id}#f:${f.left},${f.top},${f.right},${f.bottom}`
    : `${id}#r:${r?.left},${r?.top},${r?.right},${r?.bottom}`;
}

export interface ResolveImagesOptions {
  report: HwpImportReport;
  imageUploader?: ImageUploader;
  onProgress?: (done: number, total: number) => void;
  convertImage?: (
    bytes: Uint8Array,
    mime: string,
    crop?: CropInsets,
  ) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;
  /**
   * Crops per id. Each is baked into its own upload (`cropKey`) through
   * `convertImage(bytes, mime, insets)`; one that cannot be baked (no
   * converter, a metafile, a failed re-encode) leaves the uncropped upload
   * under the plain id, which is then uploaded even when `ids` lacks it.
   */
  crops?: ReadonlyMap<string, readonly PictureCrop[]>;
  /** The import's effective limits; the defaults when absent. */
  limits?: Pick<HwpLimits, 'maxDecodePixels' | 'maxTotalCropPixels'>;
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
  const plain = new Set(ids);
  const crops = options.crops ?? new Map<string, readonly PictureCrop[]>();
  const unique = [...new Set([...ids, ...crops.keys()])];
  const total = unique.length;
  const { onProgress, imageUploader } = options;
  const skip = options.onSkip ?? ((_id: string, reason: 'imagesSkipped' | 'unsupportedImages') => options.report[reason]++);
  onProgress?.(0, total);
  if (!imageUploader) return urls;

  let done = 0;
  const limits = options.limits ?? DEFAULT_HWP_LIMITS;
  const cropBudget = { pixels: limits.maxTotalCropPixels };
  for (const id of unique) {
    try {
      const image = await loadDisplayable(binData.get(id), options, (reason) => skip(id, reason));
      if (image) {
        let needPlain = plain.has(id);
        const imageCrops = crops.get(id) ?? [];
        // Once per image: a hostile GIF can make this a walk of the whole file.
        const size = imageCrops.length > 0 ? imagePixelSize(image.bytes, image.kind) : undefined;
        for (const crop of imageCrops) {
          const url = await uploadCropped(id, image, size, crop, imageUploader, options, cropBudget);
          if (url) urls.set(cropKey(id, crop), url);
          else needPlain = true;
        }
        if (needPlain) urls.set(id, await upload(id, image, imageUploader));
      }
    } catch {
      skip(id, 'imagesSkipped');
    } finally {
      done++;
      onProgress?.(done, total);
    }
  }
  return urls;
}

interface DisplayableImage {
  bytes: Uint8Array;
  kind: SniffedImageKind;
  /** What the file held before any conversion. */
  sourceKind: SniffedImageKind;
}

/**
 * Embedded image bytes in a format the editor shows, converted if need be, or
 * `undefined`. The one picture policy of the Hangul and DOCX importers.
 */
export async function toDisplayable(
  bytes: Uint8Array,
  convertImage: ImageConverter | undefined,
  maxDecodePixels = DEFAULT_HWP_LIMITS.maxDecodePixels,
): Promise<DisplayableImage | undefined> {
  const sourceKind = sniffImage(bytes);
  if (DISPLAYABLE_MIME[sourceKind]) return { bytes, kind: sourceKind, sourceKind };
  const sourceMime = CONVERTIBLE_MIME[sourceKind];
  if (!sourceMime) return undefined;
  // Metafiles have their own raster cap; a bitmap is decoded at whatever
  // size its header claims, so it must be known and affordable first.
  if (sourceKind === 'bmp' || sourceKind === 'tiff') {
    const size = imagePixelSize(bytes, sourceKind);
    if (!size || size.width * size.height > maxDecodePixels) return undefined;
  }
  let converted = await convertImage?.(bytes, sourceMime);
  if (!converted && sourceKind === 'bmp') {
    const png = await bmpToPng(bytes, maxDecodePixels);
    converted = png && { bytes: png, mime: 'image/png' };
  }
  // Re-sniff the converter's output rather than trusting its `mime`.
  const kind = converted ? sniffImage(converted.bytes) : 'unknown';
  return converted && DISPLAYABLE_MIME[kind] ? { bytes: converted.bytes, kind, sourceKind } : undefined;
}

async function loadDisplayable(
  entry: HwpBinData | undefined,
  options: ResolveImagesOptions,
  skip: (reason: 'imagesSkipped' | 'unsupportedImages') => void,
): Promise<DisplayableImage | undefined> {
  if (!entry || entry.kind === 'link') {
    skip('imagesSkipped');
    return undefined;
  }
  const image = await toDisplayable(await entry.load(), options.convertImage, options.limits?.maxDecodePixels);
  if (!image) skip('unsupportedImages');
  return image;
}

function upload(id: string, image: DisplayableImage, uploader: ImageUploader, suffix = ''): Promise<string> {
  const mime = DISPLAYABLE_MIME[image.kind]!;
  const safeId = id.replace(/[^A-Za-z0-9_-]/g, '_') || 'image';
  return uploader(toBlob(image.bytes, mime), `${safeId}${suffix}.${EXT_FOR_KIND[image.kind]}`);
}

/**
 * Bake `crop` into a fresh upload of `image`, or `undefined` when it cannot
 * be: no converter, a metafile (its crop space is not its raster's), a
 * bitmap of unknown or over-budget size, an unplaceable rectangle, or a
 * converter that fails. Cropping at import
 * drops the hidden part, which an import can afford: the Docs image has no
 * crop of its own that survives storage, painting and export.
 */
async function uploadCropped(
  id: string,
  image: DisplayableImage,
  size: { width: number; height: number } | undefined,
  crop: PictureCrop,
  uploader: ImageUploader,
  options: ResolveImagesOptions,
  budget: { pixels: number },
): Promise<string | undefined> {
  if (!options.convertImage) return undefined;
  if (image.sourceKind === 'wmf' || image.sourceKind === 'emf') return undefined;
  // Uncropped PNG/JPEG/GIF/WEBP are uploaded undecoded, so a crop is what
  // would decode a small file claiming a huge bitmap: no known, affordable
  // size, no decode.
  if (!size) return undefined;
  const pixels = size.width * size.height;
  if (pixels > (options.limits ?? DEFAULT_HWP_LIMITS).maxDecodePixels || pixels > budget.pixels) return undefined;
  const insets = crop.fractions
    ?? (crop.rect && cropRectToInsets(crop.rect, size.width, size.height));
  if (!insets) return undefined;
  budget.pixels -= pixels;
  try {
    const converted = await options.convertImage(image.bytes, DISPLAYABLE_MIME[image.kind]!, insets);
    const kind = converted ? sniffImage(converted.bytes) : 'unknown';
    if (!converted || !DISPLAYABLE_MIME[kind]) return undefined;
    return await upload(id, { bytes: converted.bytes, kind, sourceKind: image.sourceKind }, uploader, '-crop');
  } catch {
    return undefined;
  }
}

/**
 * A browser grows a GIF's canvas to its first frame, so the logical screen
 * alone understates it. Walks the extension blocks to that frame.
 */
function gifPixelSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.byteLength < 13) return undefined;
  const le16 = (i: number) => bytes[i] | (bytes[i + 1] << 8);
  let i = 13 + (bytes[10] & 0x80 ? 3 * (2 << (bytes[10] & 7)) : 0);
  while (i < bytes.byteLength && bytes[i] === 0x21) {
    i += 2;
    while (i < bytes.byteLength && bytes[i] !== 0) i += bytes[i] + 1;
    i++;
  }
  if (bytes[i] !== 0x2c || i + 9 >= bytes.byteLength) return undefined;
  const width = Math.max(le16(6), le16(i + 1) + le16(i + 5));
  const height = Math.max(le16(8), le16(i + 3) + le16(i + 7));
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** ImageWidth (256) and ImageLength (257) of a TIFF's first directory. */
function tiffPixelSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.byteLength < 8) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = bytes[0] === 0x49;
  const ifd = view.getUint32(4, le);
  if (ifd + 2 > bytes.byteLength) return undefined;
  let width = 0;
  let height = 0;
  const count = view.getUint16(ifd, le);
  for (let n = 0, at = ifd + 2; n < count && at + 12 <= bytes.byteLength; n++, at += 12) {
    const tag = view.getUint16(at, le);
    if (tag !== 256 && tag !== 257) continue;
    // SHORT (3) or LONG (4), stored inline.
    const value = view.getUint16(at + 2, le) === 3
      ? view.getUint16(at + 8, le)
      : view.getUint32(at + 8, le);
    if (tag === 256) width = value;
    else height = value;
  }
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** Pixel size a decoder would allocate for the image, or `undefined`. */
export function imagePixelSize(
  bytes: Uint8Array,
  kind: SniffedImageKind,
): { width: number; height: number } | undefined {
  const be16 = (i: number) => (bytes[i] << 8) | bytes[i + 1];
  const le16 = (i: number) => bytes[i] | (bytes[i + 1] << 8);
  const be32 = (i: number) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  const ok = (width: number, height: number) =>
    width > 0 && height > 0 ? { width, height } : undefined;
  switch (kind) {
    case 'png':
      return bytes.byteLength >= 24 ? ok(be32(16), be32(20)) : undefined;
    case 'gif':
      return gifPixelSize(bytes);
    case 'bmp': {
      // BITMAPCOREHEADER (12 bytes) has 16-bit sizes; every later header has
      // int32, where a negative height means top-down.
      if (bytes.byteLength < 26) return undefined;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return view.getUint32(14, true) === 12
        ? ok(le16(18), le16(20))
        : ok(view.getInt32(18, true), Math.abs(view.getInt32(22, true)));
    }
    case 'tiff':
      return tiffPixelSize(bytes);
    case 'jpeg': {
      // Walk the markers to the first start-of-frame (SOF0–SOF15 bar
      // DHT/JPG/DAC); its height and width follow the precision byte.
      let i = 2;
      while (i + 9 < bytes.byteLength) {
        if (bytes[i] !== 0xff) return undefined;
        const marker = bytes[i + 1];
        if (marker === 0xff) { i++; continue; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return ok(be16(i + 7), be16(i + 5));
        }
        i += 2 + be16(i + 2);
      }
      return undefined;
    }
    case 'webp': {
      if (bytes.byteLength < 30) return undefined;
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'VP8 ') return ok(le16(26) & 0x3fff, le16(28) & 0x3fff);
      if (chunk === 'VP8L') {
        const b = (i: number) => bytes[21 + i];
        return ok(1 + (((b(1) & 0x3f) << 8) | b(0)), 1 + (((b(3) & 0x0f) << 10) | (b(2) << 2) | ((b(1) & 0xc0) >> 6)));
      }
      if (chunk === 'VP8X') {
        const le24 = (i: number) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16);
        return ok(1 + le24(24), 1 + le24(27));
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/**
 * HWP 5's crop rectangle (HWPUNIT) as insets of a `width`×`height` px
 * image. Ported from rhwp (MIT) `compute_image_crop_src`'s fallback for
 * records without the image's stored extent: an axis whose rectangle starts
 * at 0 proposes `end / px` HWPUNIT per pixel, the larger proposal wins (one
 * scale for both axes), and it holds only if both far edges then land
 * inside the image; otherwise the standard 75 HWPUNIT per pixel (96 dpi).
 * `undefined` when nothing is cropped or the window is degenerate.
 */
export function cropRectToInsets(rect: CropInsets, width: number, height: number): CropInsets | undefined {
  if (!(width > 0 && height > 0) || !(rect.right > rect.left && rect.bottom > rect.top)) return undefined;
  const axis = (start: number, end: number, px: number) =>
    start === 0 && end > 0 ? end / px : undefined;
  const sx = axis(rect.left, rect.right, width);
  const sy = axis(rect.top, rect.bottom, height);
  let scale = sx !== undefined && sy !== undefined ? Math.max(sx, sy) : (sx ?? sy);
  if (scale !== undefined && !(rect.right / scale <= width + 1 && rect.bottom / scale <= height + 1)) {
    scale = undefined;
  }
  const s = scale ?? 75;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const insets = {
    left: clamp(rect.left / s / width),
    top: clamp(rect.top / s / height),
    right: clamp(1 - rect.right / s / width),
    bottom: clamp(1 - rect.bottom / s / height),
  };
  // Looser than the fraction readers' epsilon: the scale is inferred, and
  // a rounding sliver is not worth re-encoding the image for.
  const EPS = 0.005;
  for (const k of ['left', 'top', 'right', 'bottom'] as const) if (insets[k] < EPS) insets[k] = 0;
  if (!insets.left && !insets.top && !insets.right && !insets.bottom) return undefined;
  if (insets.left + insets.right >= 1 || insets.top + insets.bottom >= 1) return undefined;
  return insets;
}
