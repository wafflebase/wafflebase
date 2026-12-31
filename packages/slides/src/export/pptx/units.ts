import { SLIDE_WIDTH } from '../../model/presentation.js';

// The logical canvas width (1920 px) maps to a fixed 13.333" (12192000
// EMU) page, i.e. 6350 EMU/px. The mapping is **isotropic**: Y uses the
// same factor as X, so a non-16:9 deck (taller logical height) exports
// with square pixels and its true aspect. The deck's `<p:sldSz cy>` is
// derived from the same factor (see presentation.ts).
const EMU_PER_DECK_PX = 12_192_000 / SLIDE_WIDTH;
let emuPerPx = EMU_PER_DECK_PX;

/**
 * Runs `serialize` with another scale for every length. A spreadsheet drawing
 * is in CSS px, not deck px. Synchronous only: the scale is module state, which
 * spares each serializer a parameter that PPTX never sets.
 */
export function withEmuPerPx<T>(scale: number, serialize: () => T): T {
  const previous = emuPerPx;
  emuPerPx = scale;
  try {
    return serialize();
  } finally {
    emuPerPx = previous;
  }
}

export function pxToEmuX(px: number): number {
  return Math.round(px * emuPerPx);
}
export function pxToEmuY(px: number): number {
  return Math.round(px * emuPerPx);
}
/** Uniform px→EMU using the X factor; for stroke widths and square extents. */
export function pxToEmu(px: number): number {
  return Math.round(px * emuPerPx);
}
export function radToRot60k(rad: number): number {
  return Math.round(rad * (180 / Math.PI) * 60_000);
}
export function ptToHundredths(pt: number): number {
  return Math.round(pt * 100);
}
