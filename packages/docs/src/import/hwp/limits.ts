import type { HwpImportReport } from './report.js';

/**
 * Hard caps that keep hostile Hangul files (deflate/zip bombs, cyclic CFB
 * chains, absurd record sizes, runaway nesting) from exhausting the tab or
 * the CLI process. Every reader checks these; exceeding one throws
 * `HwpImportError('limit', …)` so the user sees a clear failure instead of
 * a frozen page.
 */
export interface HwpLimits {
  /** Max decompressed bytes for any single stream / zip entry. */
  maxStreamBytes: number;
  /** Max decompressed bytes summed over the whole file. */
  maxTotalBytes: number;
  /** Max decompressed/compressed ratio for one stream (bomb guard). */
  maxCompressionRatio: number;
  /** Max entries in a zip / streams in a CFB container. */
  maxEntries: number;
  /** Max records in one HWP5 stream. */
  maxRecords: number;
  /** Max nesting depth of tables / sub-lists / shape containers. */
  maxNestingDepth: number;
  /** Max table rows × cols for a single table. */
  maxTableCells: number;
  /** Max XML nodes parsed from one HWPX part (rough, by tag count). */
  maxXmlBytes: number;
  /**
   * Max path points kept for one drawing object (a group counts all its
   * members). Past it the geometry is discarded and the shape is reported
   * as dropped rather than failing the import.
   */
  maxDrawingPoints: number;
  /**
   * Max master pages (바탕쪽) read per section. Hangul makes at most one
   * each for both/even/odd pages plus a few page-bound ones; extras are
   * ignored and counted as dropped rather than failing the import.
   */
  maxMasterPages: number;
  /**
   * Max distinct drawing objects rasterized and uploaded per import
   * (identical drawings share one picture). Each costs a canvas render and
   * an upload while a `gso` record is ~200 bytes, so past it shapes are
   * reported as dropped rather than failing the import.
   */
  maxDrawings: number;
  /**
   * Max total bytes of encoded drawing EMF kept per import. Synthetic EMF is
   * built in memory, not read from the file, so it is not counted by
   * `maxTotalBytes`; this bounds it the same way, and with `maxDrawings`
   * caps the rasterize/upload work a small file can ask for.
   */
  maxDrawingBytes: number;
  /**
   * Max total displayed area (CSS px²) of drawings kept per import. A tiny
   * record can declare a page-sized box, and raster + upload cost follows
   * the box, not the record; 16 M px² is ~18 full A4 pages of shapes.
   */
  maxDrawingPixels: number;
  /**
   * Max pixels of a bitmap decoded to convert it or bake its crop. The decoder allocates
   * 4 bytes a pixel from a header a few hundred bytes can claim; 64 M px
   * (256 MB) is above any camera photo.
   */
  maxDecodePixels: number;
  /** Max pixels decoded for crops per import (one picture, many crops). */
  maxTotalCropPixels: number;
}

export const DEFAULT_HWP_LIMITS: HwpLimits = {
  maxStreamBytes: 64 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 1000,
  maxEntries: 10_000,
  maxRecords: 2_000_000,
  maxNestingDepth: 16,
  maxTableCells: 100_000,
  maxXmlBytes: 64 * 1024 * 1024,
  maxDrawingPoints: 20_000,
  maxMasterPages: 8,
  maxDrawings: 500,
  maxDrawingBytes: 16 * 1024 * 1024,
  maxDrawingPixels: 16_000_000,
  maxDecodePixels: 64_000_000,
  maxTotalCropPixels: 1_000_000_000,
};

export type HwpImportErrorCode =
  /** Not a recognised HWP/HWPX/HWP3 file, or the container is corrupt. */
  | 'invalid'
  /** Password-protected document. */
  | 'encrypted'
  /** A safety limit tripped. */
  | 'limit'
  /** Recognised but unsupported variant (e.g. HWP 2.x). */
  | 'unsupported';

export class HwpImportError extends Error {
  readonly code: HwpImportErrorCode;
  constructor(code: HwpImportErrorCode, message: string) {
    super(message);
    this.name = 'HwpImportError';
    this.code = code;
  }
}

/** State threaded through every reader. */
export interface HwpReadContext {
  report: HwpImportReport;
  limits: HwpLimits;
  /** Running total of decompressed bytes (readers add to it via `trackBytes`). */
  totalBytes: number;
}

/**
 * Account for `n` freshly decompressed bytes from a stream whose compressed
 * size was `compressed`. Throws `HwpImportError('limit')` past any cap.
 */
export function trackBytes(ctx: HwpReadContext, n: number, compressed?: number): void {
  const { limits } = ctx;
  if (n > limits.maxStreamBytes) {
    throw new HwpImportError('limit', `Stream too large (${n} bytes)`);
  }
  if (compressed !== undefined && compressed > 0 && n / compressed > limits.maxCompressionRatio) {
    throw new HwpImportError('limit', 'Compression ratio too high');
  }
  ctx.totalBytes += n;
  if (ctx.totalBytes > limits.maxTotalBytes) {
    throw new HwpImportError('limit', 'Document too large after decompression');
  }
}

/** Throw if `depth` exceeds the nesting cap. */
export function checkDepth(ctx: HwpReadContext, depth: number): void {
  if (depth > ctx.limits.maxNestingDepth) {
    throw new HwpImportError('limit', `Nesting too deep (${depth})`);
  }
}
