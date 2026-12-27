import type { ImageData } from './types.js';

/** `ImageData` fields for the share of a picture hidden at each edge. */
const CROP_FIELDS = ['cropLeft', 'cropRight', 'cropTop', 'cropBottom'] as const;
/** Every Yorkie attribute of a crop, for a writer that clears one. */
export const IMAGE_CROP_ATTRS = CROP_FIELDS.map((field) => `image.${field}`);

export type ImageCrop = Pick<ImageData, (typeof CROP_FIELDS)[number]>;

/**
 * The part of a picture that shows, as shares of its size, or `undefined` for
 * all of it. A crop that leaves nothing counts as none: the values come from
 * files and other writers.
 */
export function visiblePart(crop: ImageCrop): { x: number; y: number; width: number; height: number } | undefined {
  const share = (value: number | undefined) =>
    (typeof value === 'number' && value > 0 && value < 1 ? value : 0);
  const x = share(crop.cropLeft);
  const y = share(crop.cropTop);
  const width = 1 - x - share(crop.cropRight);
  const height = 1 - y - share(crop.cropBottom);
  if (!(width > 0.0001) || !(height > 0.0001) || (width === 1 && height === 1)) return undefined;
  return { x, y, width, height };
}

/** `crop` with only the edges it hides something at. */
export function normalizeCrop(crop: ImageCrop): ImageCrop {
  const out: ImageCrop = {};
  if (!visiblePart(crop)) return out;
  for (const field of CROP_FIELDS) {
    const value = crop[field];
    if (typeof value === 'number' && value > 0 && value < 1) out[field] = value;
  }
  return out;
}

export function serializeCropAttrs(crop: ImageCrop): Record<string, string> {
  return Object.fromEntries(Object.entries(normalizeCrop(crop)).map(([field, value]) => [`image.${field}`, String(value)]));
}

export function parseCropAttrs(attrs: Record<string, string>): ImageCrop {
  return normalizeCrop(Object.fromEntries(CROP_FIELDS.map((field) => [field, Number(attrs[`image.${field}`])])));
}

/** `ctx.drawImage` of the part of `img` that shows. */
export function drawCropped(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, crop: ImageCrop,
  x: number, y: number, width: number, height: number,
): void {
  const part = visiblePart(crop);
  if (!part) {
    ctx.drawImage(img, x, y, width, height);
    return;
  }
  const { naturalWidth: w, naturalHeight: h } = img;
  ctx.drawImage(img, part.x * w, part.y * h, part.width * w, part.height * h, x, y, width, height);
}
