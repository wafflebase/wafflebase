import {
  FIT_ZOOM,
  createZoomController,
  type ZoomController,
} from "@/app/shared/zoom/zoom-controller";
import { ZOOM_RANGES, type ZoomRange } from "@/app/shared/zoom/zoom-ladder";
import { SLIDE_WIDTH } from "@wafflebase/slides";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";

/**
 * The slides editor's zoom controller, shared between `SlidesView` (which
 * sizes the host canvas in `refitCanvas` and reports the fit scale back)
 * and the toolbar's `ZoomControl`.
 *
 * Fit and absolute zoom are two different sizing models: at Fit the host
 * tracks the available column, preserving the slide aspect; at N% the
 * host is the slide's logical size (1920 wide) × N and the canvas area
 * scrolls. Fit is the opening view and what `Mod+0` returns to.
 *
 * `initial` is a restored (persisted) zoom; omitted, the deck opens at Fit.
 * `range` narrows the slides range for a touch device (`slidesZoomRange`).
 */
export function createSlidesZoomController(
  initial?: number,
  range: ZoomRange = ZOOM_RANGES.slides,
): ZoomController {
  return createZoomController({
    range,
    initial,
    resetTo: FIT_ZOOM,
    supportsFit: true,
  });
}

/**
 * iOS Safari's canvas ceiling: a canvas whose backing store exceeds
 * 16,777,216 px paints nothing at all. Desktop browsers allow far more.
 */
export const TOUCH_CANVAS_MAX_AREA = 16_777_216;

/**
 * A phone's floor. Fit on a 390px-wide phone is about 20%, under the
 * desktop 25% floor, so the ladder's 10% rung stays reachable there.
 */
export const PHONE_SLIDES_MIN_ZOOM = 0.1;

/**
 * The zoom range for this device.
 *
 * - A mouse gets the plain slides range.
 * - A phone lowers the floor (see {@link PHONE_SLIDES_MIN_ZOOM}).
 * - A touch device caps the ceiling at the largest zoom whose backing
 *   store (CSS size × dpr²) stays inside {@link TOUCH_CANVAS_MAX_AREA}.
 *   Neither slides host can lower its dpr after mount, so past this a
 *   pinch would blank the slide on an iPhone or iPad. The budget is taken
 *   for a 4:3 deck, the tallest common aspect, rounded down to 1%.
 */
export function slidesZoomRange({
  coarse,
  phone,
  dpr,
}: {
  coarse: boolean;
  phone: boolean;
  dpr: number;
}): ZoomRange {
  const base = ZOOM_RANGES.slides;
  const min = phone ? PHONE_SLIDES_MIN_ZOOM : base.min;
  if (!coarse) return { min, max: base.max };
  const ratio = dpr > 0 ? dpr : 1;
  const area = SLIDE_WIDTH * ((SLIDE_WIDTH * 3) / 4) * ratio * ratio;
  const cap = Math.floor(Math.sqrt(TOUCH_CANVAS_MAX_AREA / area) * 100) / 100;
  return { min, max: Math.max(min, Math.min(base.max, cap)) };
}

/**
 * {@link slidesZoomRange} for the device this page runs on, read once:
 * hosts create their controller at mount.
 */
export function deviceSlidesZoomRange(phone: boolean): ZoomRange {
  return slidesZoomRange({
    coarse: isCoarsePointer(),
    phone,
    dpr: typeof window === "undefined" ? 1 : window.devicePixelRatio || 1,
  });
}

/**
 * The slide host's CSS size for `zoom`, and the scale Fit would show.
 *
 * - Fit: the column-fit box, capped at `maxHostW` (an ultra-wide column
 *   must not allocate a 4K bitmap), aspect kept.
 * - N%: the slide's logical size × N — no cap, the user asked for an
 *   absolute size — and the canvas area scrolls.
 *
 * `fitScale` is the capped fit width against the 1920 logical width,
 * reported at either zoom so the dropdown can label Fit `Fit · 43%`.
 */
export function slidesHostSize(
  fit: { width: number; height: number },
  zoom: number,
  slideH: number,
  maxHostW: number,
): { w: number; h: number; fitScale: number } {
  const fitW = Math.min(maxHostW, Math.round(fit.width));
  const fitScale = fitW / SLIDE_WIDTH;
  if (zoom === FIT_ZOOM) {
    const shrink = fit.width > 0 ? fitW / fit.width : 1;
    return { w: fitW, h: Math.round(fit.height * shrink), fitScale };
  }
  return { w: Math.round(SLIDE_WIDTH * zoom), h: Math.round(slideH * zoom), fitScale };
}
