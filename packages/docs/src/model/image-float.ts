import type { ImageData, ImageFloat } from './types.js';

/** Farthest a picture may lie from its paragraph or page, in px: a hundred inches. */
const MAX_FLOAT_OFFSET = 9600;

/** Every Yorkie attribute of a placement, for a writer that clears one. */
export const IMAGE_FLOAT_ATTRS = ['image.floatX', 'image.floatY', 'image.floatFrom', 'image.floatBehind'] as const;

/**
 * A placement from a file, the clipboard or another writer as one to store.
 * Without a usable place there is none, and the picture stands in the line;
 * one too far off is brought back to the farthest a place may be.
 */
export function normalizeFloat(raw: unknown): ImageFloat | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { x, y, fromPage, behind } = raw as Record<string, unknown>;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const band = (value: unknown) => Math.max(-MAX_FLOAT_OFFSET, Math.min(MAX_FLOAT_OFFSET, value as number));
  return {
    x: band(x),
    y: band(y),
    ...(fromPage === true && { fromPage: true as const }),
    ...(behind === true && { behind: true as const }),
  };
}

export function floatsEqual(a: ImageFloat | undefined, b: ImageFloat | undefined): boolean {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y && !a.fromPage === !b.fromPage && !a.behind === !b.behind);
}

/**
 * A value is written for every field, the unset ones too: attributes merge,
 * so an absent one would keep what a picture had before it was moved.
 */
export function serializeFloatAttrs(image: Pick<ImageData, 'float'>): Record<string, string> {
  const float = normalizeFloat(image.float);
  if (!float) return {};
  return {
    'image.floatX': String(float.x),
    'image.floatY': String(float.y),
    'image.floatFrom': float.fromPage ? 'page' : 'paragraph',
    'image.floatBehind': float.behind ? '1' : '0',
  };
}

export function parseFloatAttrs(attrs: Record<string, string>): Pick<ImageData, 'float'> {
  if (!attrs['image.floatX'] || !attrs['image.floatY']) return {};
  const float = normalizeFloat({
    x: Number(attrs['image.floatX']),
    y: Number(attrs['image.floatY']),
    fromPage: attrs['image.floatFrom'] === 'page',
    behind: attrs['image.floatBehind'] === '1',
  });
  return float ? { float } : {};
}
