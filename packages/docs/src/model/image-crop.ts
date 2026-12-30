/** How a picture is set in its box: the part of it that shows, and how far it is turned. */
import type { ImageData } from './types.js';

/** `ImageData` fields for the share of a picture hidden at each edge. */
const CROP_FIELDS = ['cropLeft', 'cropRight', 'cropTop', 'cropBottom'] as const;
/** Every Yorkie attribute of a crop and a rotation, for a writer that clears one. */
export const IMAGE_CROP_ATTRS = [...CROP_FIELDS, 'rotation'].map((field) => `image.${field}`);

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

/** Clockwise degrees in [0, 360), or `undefined` for a picture that stands upright. */
export function normalizeRotation(degrees: unknown): number | undefined {
  if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return undefined;
  return ((degrees % 360) + 360) % 360 || undefined;
}

/**
 * The size of a turned picture itself in the `width` × `height` box it takes
 * with its corners. A quarter turn swaps the two. At another angle a box can
 * hold pictures of many shapes, so it is the largest of the `aspect`
 * (width / height) of the part of the source that shows.
 */
export function turnedSize(
  { rotation }: Pick<ImageData, 'rotation'>, width: number, height: number, aspect: number,
): { width: number; height: number } {
  const degrees = normalizeRotation(rotation) ?? 0;
  if (degrees % 180 === 0) return { width, height };
  if (degrees % 90 === 0) return { width: height, height: width };
  const sin = Math.abs(Math.sin((degrees * Math.PI) / 180));
  const cos = Math.abs(Math.cos((degrees * Math.PI) / 180));
  const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const own = Math.min(width / (ratio * cos + sin), height / (ratio * sin + cos));
  return { width: own * ratio, height: own };
}

export function serializeCropAttrs(image: ImageCrop & Pick<ImageData, 'rotation'>): Record<string, string> {
  const rotation = normalizeRotation(image.rotation);
  const set = { ...normalizeCrop(image), ...(rotation !== undefined && { rotation }) };
  return Object.fromEntries(Object.entries(set).map(([field, value]) => [`image.${field}`, String(value)]));
}

export function parseCropAttrs(attrs: Record<string, string>): ImageCrop & Pick<ImageData, 'rotation'> {
  const rotation = normalizeRotation(Number(attrs['image.rotation']));
  return {
    ...normalizeCrop(Object.fromEntries(CROP_FIELDS.map((field) => [field, Number(attrs[`image.${field}`])]))),
    ...(rotation !== undefined && { rotation }),
  };
}

/** `ctx.drawImage` of the part of `img` that shows, turned in its box. */
export function drawCropped(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, crop: ImageCrop & Pick<ImageData, 'rotation'>,
  x: number, y: number, width: number, height: number,
): void {
  const rotation = normalizeRotation(crop.rotation);
  if (rotation !== undefined) {
    const shown = visiblePart(crop) ?? { width: 1, height: 1 };
    const own = turnedSize(crop, width, height, (img.naturalWidth * shown.width) / (img.naturalHeight * shown.height));
    ctx.save();
    ctx.translate(x + width / 2, y + height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    drawCropped(ctx, img, { ...crop, rotation: undefined }, -own.width / 2, -own.height / 2, own.width, own.height);
    ctx.restore();
    return;
  }
  const part = visiblePart(crop);
  if (!part) {
    ctx.drawImage(img, x, y, width, height);
    return;
  }
  const { naturalWidth: w, naturalHeight: h } = img;
  ctx.drawImage(img, part.x * w, part.y * h, part.width * w, part.height * h, x, y, width, height);
}
