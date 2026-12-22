/**
 * WMF / EMF rasterizer for the Hangul import. Hangul documents embed charts
 * and clip art as Windows metafiles, which browsers cannot display; this
 * parses them into a display list (pure, bounds-checked TypeScript) and
 * paints it onto an `OffscreenCanvas` to produce PNG bytes.
 *
 * Browser-only at the PNG step (needs `OffscreenCanvas`); the parsers run
 * anywhere.
 */
import { paintDisplayList } from './canvas.js';
import type { DisplayList } from './display-list.js';
import { parseEmf } from './emf.js';
import { parseWmf } from './wmf.js';

export { parseWmf } from './wmf.js';
export { parseEmf } from './emf.js';
export { paintDisplayList } from './canvas.js';
export { DEFAULT_METAFILE_LIMITS, type MetafileLimits } from './gdi.js';
export type * from './display-list.js';

export interface RasterizeOptions {
  /** Cap on output width × height (default 4 MP). */
  maxPixels?: number;
  /** Output pixels per CSS pixel of the picture's natural size (default 2). */
  scale?: number;
}

const DEFAULT_MAX_PIXELS = 4 * 1024 * 1024;
const MAX_SIDE = 8192;
/** Longest side, in CSS px, for a picture that does not state its size. */
const FALLBACK_SIDE = 800;

/** Output canvas size for a display list. */
export function outputSize(
  list: DisplayList,
  opts: RasterizeOptions = {},
): { width: number; height: number; pixelScale: number } | undefined {
  const vw = Math.abs(list.viewBox.right - list.viewBox.left);
  const vh = Math.abs(list.viewBox.bottom - list.viewBox.top);
  if (!(vw > 0 && vh > 0 && Number.isFinite(vw) && Number.isFinite(vh))) return undefined;
  let nw: number;
  let nh: number;
  const n = list.naturalSize;
  if (n && n.width > 0 && n.height > 0 && n.width < 1e5 && n.height < 1e5) {
    nw = n.width;
    nh = n.height;
  } else {
    const k = FALLBACK_SIDE / Math.max(vw, vh);
    nw = vw * k;
    nh = vh * k;
  }
  const scale = Math.min(Math.max(opts.scale ?? 2, 0.1), 16);
  const maxPixels = Math.max(opts.maxPixels ?? DEFAULT_MAX_PIXELS, 1);
  let w = nw * scale;
  let h = nh * scale;
  const fit = Math.min(1, Math.sqrt(maxPixels / (w * h)), MAX_SIDE / w, MAX_SIDE / h);
  w *= fit;
  h *= fit;
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  return { width, height, pixelScale: width / nw };
}

/** Parse WMF / EMF bytes; `undefined` when unparseable or nothing is drawn. */
export function parseMetafile(bytes: Uint8Array, kind: 'wmf' | 'emf'): DisplayList | undefined {
  try {
    const list = kind === 'wmf' ? parseWmf(bytes) : parseEmf(bytes);
    return list && list.commands.length > 0 ? list : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Rasterize a WMF / EMF metafile to PNG bytes. Resolves `undefined` when
 * there is no `OffscreenCanvas`, the bytes do not parse, or nothing would
 * be drawn — never rejects.
 */
export async function rasterizeMetafile(
  bytes: Uint8Array,
  kind: 'wmf' | 'emf',
  opts: RasterizeOptions = {},
): Promise<Uint8Array | undefined> {
  try {
    if (typeof OffscreenCanvas === 'undefined') return undefined;
    const list = parseMetafile(bytes, kind);
    if (!list) return undefined;
    const size = outputSize(list, opts);
    if (!size) return undefined;
    const canvas = new OffscreenCanvas(size.width, size.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    paintDisplayList(ctx, list, size.width, size.height, {
      pixelScale: size.pixelScale,
      createCanvas: (w, h) => new OffscreenCanvas(w, h),
    });
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return undefined;
  }
}
