/**
 * How far a page bitmap may outgrow its display before it is re-rastered
 * smaller. Below this, the CSS-scaled bitmap is kept: a re-raster costs a
 * pdf.js render, and a small shrink (a narrower window) would undo itself on
 * the next grow.
 */
const SHRINK_RATIO = 2;

/**
 * Whether a page whose bitmap is `rastered` device px wide must be rendered
 * again to show sharply at `target` device px.
 *
 * Growing always re-renders, for sharpness. Shrinking re-renders only past
 * {@link SHRINK_RATIO}: zoom made that case real — a page seen at 400% holds
 * a bitmap near the 16-megapixel canvas ceiling (~64MB) that 100% never
 * needs.
 */
export function shouldRaster(target: number, rastered: number): boolean {
  if (rastered <= 0) return true;
  return target > rastered || rastered > target * SHRINK_RATIO;
}
