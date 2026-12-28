/**
 * OOXML ↔ CSS px unit conversions.
 *
 * 1 inch = 1440 twips = 914400 EMUs = 72 points = 96 CSS px
 */

/** Twips (1/1440 inch) → CSS pixels (1/96 inch). */
export function twipsToPx(twips: number): number {
  return twips * 96 / 1440;
}

/**
 * CSS pixels → twips. Rounded because OOXML attributes expect integer values.
 */
export function pxToTwips(px: number): number {
  return Math.round(px * 1440 / 96);
}

/** EMUs (1/914400 inch) → CSS pixels. */
export function emusToPx(emus: number): number {
  return emus * 96 / 914400;
}

/**
 * CSS pixels → EMUs. Rounded because OOXML drawing extents expect integer
 * EMU values.
 */
export function pxToEmus(px: number): number {
  return Math.round(px * 914400 / 96);
}

/**
 * Points → EMUs. Used to normalize legacy VML shape sizes (CSS points) onto
 * the same EMU extent contract as DrawingML `<wp:extent>`.
 */
export function pointsToEmus(points: number): number {
  return Math.round(points * 914400 / 72);
}

/** OOXML half-points → points. */
export function halfPointsToPoints(halfPts: number): number {
  return halfPts / 2;
}

/**
 * Points → OOXML half-points. Rounded because OOXML size attributes expect
 * integer half-point values.
 */
export function pointsToHalfPoints(pts: number): number {
  return Math.round(pts * 2);
}

/** HWPUNIT (1/7200 inch, Hangul's length unit) → CSS pixels. */
export function hwpUnitToPx(v: number): number {
  return v / 7200 * 96;
}

/** CSS pixels → HWPUNIT. Rounded because OWPML lengths are integers. */
export function pxToHwpUnit(px: number): number {
  return Math.round(px * 7200 / 96);
}

/** Points → HWPUNIT, which is also the char-shape height unit (1/100 pt). */
export function pointsToHwpUnit(points: number): number {
  return Math.round(points * 100);
}

/** Hangul char-shape height (1/100 pt) → points. */
export function hwpHeightToPt(v: number): number {
  return v / 100;
}
