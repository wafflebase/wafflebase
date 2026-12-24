import { imageNaturalSize } from '@wafflebase/core/image-size';
import type { UploadImage } from './index';
import type { ImportReport } from './report';
import type { PptxArchive } from './unzip';

/** Media the slides renderer can load, by file extension. */
export const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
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
}
const caches = new WeakMap<PptxArchive, MediaCache>();

function cacheFor(archive: PptxArchive): MediaCache {
  let cache = caches.get(archive);
  if (!cache) caches.set(archive, (cache = { parts: new Map(), rasters: new Map() }));
  return cache;
}

/**
 * Upload a media part and return its URL, once per archive however many
 * pictures use it. `undefined` when the part is missing. Rejects when the
 * upload fails, and forgets the failure so the next reference retries.
 */
export async function uploadPart(
  archive: PptxArchive,
  path: string,
  upload: UploadImage,
): Promise<string | undefined> {
  const { parts } = cacheFor(archive);
  const known = parts.get(path);
  if (known) return known;
  const bytes = await archive.readBytes(path);
  if (!bytes) return undefined;
  const mime = EXT_TO_MIME[extensionOf(path)] ?? 'application/octet-stream';
  const src = upload(bytes, mime);
  parts.set(path, src);
  src.catch(() => parts.delete(path));
  return src;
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

  const src = await rasterSrc(archive, svgPath, wanted, covers, upload, rasterize);
  if (!src && fallbackPath) report.svgFallbacks += 1;
  return src;
}

/** Rasterize and upload, or reuse; `undefined` when that is not possible. */
async function rasterSrc(
  archive: PptxArchive,
  svgPath: string,
  wanted: Size,
  covers: (s: Size) => boolean,
  upload: UploadImage,
  rasterize: RasterizeSvg | undefined,
): Promise<string | undefined> {
  if (!rasterize) return undefined;
  const { rasters } = cacheFor(archive);
  const known = rasters.get(svgPath) ?? [];
  const reusable = known.find(covers);
  if (reusable) return reusable.src;

  const src = (async () => {
    try {
      const svg = await archive.readBytes(svgPath);
      const raster = svg && (await rasterize({ svg, ...wanted }));
      return raster ? await upload(raster.bytes, raster.mime) : undefined;
    } catch (err) {
      console.warn(`pptx import: could not rasterize ${svgPath}:`, err);
      return undefined;
    }
  })();
  rasters.set(svgPath, [...known, { ...wanted, src }]);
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
