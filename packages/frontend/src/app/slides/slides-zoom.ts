import {
  FIT_ZOOM,
  createZoomController,
  type ZoomController,
} from "@/app/shared/zoom/zoom-controller";
import { ZOOM_RANGES } from "@/app/shared/zoom/zoom-ladder";
import { SLIDE_WIDTH } from "@wafflebase/slides";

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
 */
export function createSlidesZoomController(initial?: number): ZoomController {
  return createZoomController({
    range: ZOOM_RANGES.slides,
    initial,
    resetTo: FIT_ZOOM,
    supportsFit: true,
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
