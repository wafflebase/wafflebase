import { imageNaturalSize } from '@wafflebase/core/image-size';
import type { UploadImage, UploadMedia } from './index';
import type { ImportReport } from './report';
import { sniffForeign, sniffShown } from './picture/sniff';
import type { Converted } from './picture';
import type { PptxArchive } from './unzip';

/** Media we import, by file extension; {@link uploadPicture} converts those from `bmp` on. */
export const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  dib: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  emz: 'image/x-emf',
  wmz: 'image/x-wmf',
  pict: 'image/x-pict',
  pct: 'image/x-pict',
  pcz: 'image/x-pict',
};

export interface RasterizeSvgRequest {
  /** Untrusted SVG source from the deck. */
  svg: Uint8Array;
  /** Size, in pixels, the raster must cover on both axes. */
  width: number;
  height: number;
}

/**
 * Host hook that turns an SVG into a bitmap. The engine runs without a DOM
 * (the CLI imports in Node), so the host provides one if it can. `undefined`
 * or a rejection means "keep the PNG fallback".
 */
export type RasterizeSvg = (
  request: RasterizeSvgRequest,
) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;

/** Longest side of an SVG raster. */
export const MAX_RASTER_SIDE = 4096;
/** Raster pixels per slide pixel, so a picture stays sharp on a 2x display. */
const RASTER_DENSITY = 2;

type Size = { width: number; height: number };

/** What one archive has uploaded so far; dies with the archive. */
interface MediaCache {
  parts: Map<string, Promise<string>>;
  rasters: Map<string, Array<Size & { src: Promise<string | undefined> }>>;
  converted: Map<string, Promise<Converted | undefined>>;
}
const caches = new WeakMap<PptxArchive, MediaCache>();

function cacheFor(archive: PptxArchive): MediaCache {
  let cache = caches.get(archive);
  if (!cache) caches.set(archive, (cache = { parts: new Map(), rasters: new Map(), converted: new Map() }));
  return cache;
}

/**
 * Upload the picture in a media part and return its URL. A format browsers do
 * not show (TIFF, BMP, EMF, WMF, PICT) becomes a PNG first, a metafile at the size
 * it is `drawn` in slide px. `undefined` when the part is missing or cannot be
 * converted.
 */
export async function uploadPicture(
  archive: PptxArchive,
  path: string,
  drawn: Size | undefined,
  upload: UploadImage,
  rasterize: RasterizeSvg | undefined,
  report: ImportReport,
): Promise<string | undefined> {
  const file = await archive.readBytes(path);
  const format = file && sniffForeign(file);
  if (!format) return uploadPart(archive, path, upload);

  const { converted } = cacheFor(archive);
  let conversion = converted.get(path);
  if (!conversion) {
    // The decoders are loaded only by the decks that need them.
    conversion = import('./rare').then((m) => m.convertPicture(file, format));
    converted.set(path, conversion);
    conversion.then((c) => {
      if (c?.kind === 'svg' && c.partial) report.metafilesApproximated += 1;
    }, () => {});
  }
  const picture = await conversion;
  if (picture?.kind === 'bitmap') return uploadPart(archive, path, () => upload(picture.bytes, picture.mime));
  const wanted = picture && rasterSize(drawn ?? imageSizeOfSvg(picture.bytes));
  if (!wanted) return undefined;
  const covers = (s: Size) => s.width >= wanted.width && s.height >= wanted.height;
  return rasterSrc(archive, path, async () => picture.bytes, wanted, covers, upload, rasterize);
}

/** The size our own metafile player gave its SVG. */
function imageSizeOfSvg(svg: Uint8Array): Size {
  const head = new TextDecoder().decode(svg.subarray(0, 200));
  const [width, height] = ['width', 'height'].map((n) => Number(new RegExp(` ${n}="([^"]+)"`).exec(head)?.[1]));
  return { width, height };
}

/**
 * Upload a media part and return its URL, once per archive however many
 * pictures use it. `undefined` when the part is missing. Rejects when the
 * upload fails, and forgets the failure so the next reference retries.
 */
async function uploadPart(
  archive: PptxArchive,
  path: string,
  upload: UploadImage,
): Promise<string | undefined> {
  const { parts } = cacheFor(archive);
  const known = parts.get(path);
  if (known) return known;
  const bytes = await archive.readBytes(path);
  if (!bytes) return undefined;
  // Its name may be wrong, and the host goes by the type we state.
  const mime = sniffShown(bytes) ?? EXT_TO_MIME[extensionOf(path)] ?? 'application/octet-stream';
  const src = upload(bytes, mime);
  parts.set(path, src);
  src.catch(() => parts.delete(path));
  return src;
}

/** The same for a video or a sound, whose type the caller has checked. */
export async function uploadMediaPart(
  archive: PptxArchive,
  path: string,
  mime: string,
  upload: UploadMedia,
): Promise<string | undefined> {
  return uploadPart(archive, path, (bytes) => upload(bytes, mime));
}

/**
 * Rasterize an SVG part for a picture `drawn` slide px large and upload the
 * result. `undefined` when the caller should use the PNG fallback: it is
 * already sharp enough, or the SVG cannot be rasterized. Reuses an earlier
 * raster of the same part that is large enough. A fallback used only because
 * there is no raster is counted on `report`.
 */
export async function uploadSvgRaster(
  archive: PptxArchive,
  svgPath: string,
  fallbackPath: string | undefined,
  drawn: Size,
  upload: UploadImage,
  rasterize: RasterizeSvg | undefined,
  report: ImportReport,
): Promise<string | undefined> {
  const wanted = rasterSize(drawn);
  if (!wanted) return undefined;
  const covers = (s: Size) => s.width >= wanted.width && s.height >= wanted.height;

  if (fallbackPath) {
    const png = await archive.readBytes(fallbackPath);
    const size = png ? imageNaturalSize(png) : null;
    if (size && covers({ width: size.w, height: size.h })) return undefined;
  }

  const src = await rasterSrc(
    archive, svgPath, () => archive.readBytes(svgPath), wanted, covers, upload, rasterize,
  );
  if (!src && fallbackPath) report.svgFallbacks += 1;
  return src;
}

/** Rasterize and upload, or reuse; `undefined` when that is not possible. */
async function rasterSrc(
  archive: PptxArchive,
  path: string,
  readSvg: () => Promise<Uint8Array | undefined>,
  wanted: Size,
  covers: (s: Size) => boolean,
  upload: UploadImage,
  rasterize: RasterizeSvg | undefined,
): Promise<string | undefined> {
  if (!rasterize) return undefined;
  const { rasters } = cacheFor(archive);
  const known = rasters.get(path) ?? [];
  const reusable = known.find(covers);
  if (reusable) return reusable.src;

  const src = (async () => {
    try {
      const svg = await readSvg();
      const raster = svg && (await rasterize({ svg, ...wanted }));
      return raster ? await upload(raster.bytes, raster.mime) : undefined;
    } catch (err) {
      console.warn(`pptx import: could not rasterize ${path}:`, err);
      return undefined;
    }
  })();
  rasters.set(path, [...known, { ...wanted, src }]);
  return src;
}

function rasterSize({ width, height }: Size): Size | undefined {
  if (!(width > 0 && height > 0)) return undefined;
  const scale = Math.min(RASTER_DENSITY, MAX_RASTER_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.ceil(width * scale)),
    height: Math.max(1, Math.ceil(height * scale)),
  };
}

export function extensionOf(path: string): string {
  return path.split('.').pop()?.toLowerCase() ?? '';
}
