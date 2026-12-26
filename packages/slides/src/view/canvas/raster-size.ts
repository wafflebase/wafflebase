/**
 * Longest bitmap side we ask a browser for. Chrome and Firefox refuse a
 * canvas side past 32k; 16k leaves headroom and is still far past any
 * screen.
 */
export const REGION_MAX_SIDE = 16384;

/**
 * Largest bitmap area: Safari's canvas limit (4096 × 4096). Past it Safari
 * hands back a canvas that silently draws nothing, so a huge board is
 * downscaled rather than exported blank.
 */
export const REGION_MAX_AREA = 16_777_216;

/**
 * The bitmap size for `region` at `scale`, shrinking the scale (never the
 * region) until both {@link REGION_MAX_SIDE} and {@link REGION_MAX_AREA}
 * hold. Pure.
 */
export function regionRasterSize(
  region: { w: number; h: number },
  scale: number,
  maxSide: number = REGION_MAX_SIDE,
  maxArea: number = REGION_MAX_AREA,
): { width: number; height: number; scale: number } {
  const w = Math.max(1, region.w);
  const h = Math.max(1, region.h);
  let s = scale;
  s = Math.min(s, maxSide / w, maxSide / h);
  s = Math.min(s, Math.sqrt(maxArea / (w * h)));
  const width = Math.max(1, Math.floor(w * s));
  const height = Math.max(1, Math.floor(h * s));
  return { width, height, scale: s };
}
