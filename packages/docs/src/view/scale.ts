/**
 * Padding (px) on each side of the page when zoom-to-fit is active.
 */
export const MOBILE_PADDING = 16;

/**
 * Compute the scale factor to fit a page within the container width.
 *
 * Returns a value in (0, 1] — 1 means no scaling needed.
 * When the container is wide enough for the page + padding, returns 1.
 */
export function computeScaleFactor(
  containerWidth: number,
  pageWidth: number,
): number {
  if (pageWidth <= 0) return 1;
  const available = containerWidth - MOBILE_PADDING * 2;
  if (available <= 0)
    return Math.max(
      Number.EPSILON,
      containerWidth / (pageWidth + MOBILE_PADDING * 2),
    );
  return Math.min(1, available / pageWidth);
}

/**
 * The editor's zoom: an absolute factor (`1` = 100%), or `'fit'` — fit the
 * page to the container width, never enlarging past 100%. The `<= 1` clamp
 * belongs to Fit only; an absolute zoom renders at exactly that factor.
 */
export type DocZoom = number | 'fit';

/** The render scale for `zoom`, given the current fit-width factor. */
export function resolveRenderScale(zoom: DocZoom, fitScale: number): number {
  if (zoom === 'fit' || !Number.isFinite(zoom) || zoom <= 0) return fitScale;
  return zoom;
}

/**
 * Canvas width in CSS px (`physical`) and in unscaled document px
 * (`logical`). The canvas always fills the viewport; when the scaled page
 * is wider it grows past it, so the container scrolls horizontally and the
 * page, centred in the logical width, stays centred whenever it fits.
 */
export function computeCanvasWidths(
  viewportWidth: number,
  pageWidth: number,
  scale: number,
): { physical: number; logical: number } {
  const physical = Math.max(viewportWidth, pageWidth * scale);
  return { physical, logical: physical / scale };
}

/**
 * Whether the rulers show. They scale with the page at every zoom; only a
 * Fit that shrinks the page hides them, and only when the host opts in
 * (a phone, where 20px of ruler is too much of the screen).
 */
export function rulersVisible(
  zoom: DocZoom,
  scale: number,
  fitHidesRulers: boolean,
): boolean {
  return !(fitHidesRulers && zoom === 'fit' && scale < 1);
}

/**
 * Map a rect in document coordinates (logical canvas x, document y) to
 * client px, given the canvas's client origin and the container's
 * vertical scroll. The canvas scrolls horizontally with the content, so
 * its client `left` already carries the horizontal scroll.
 */
export function docRectToScreen(
  rect: { x: number; y: number; width: number; height: number },
  canvasOrigin: { left: number; top: number },
  scrollTop: number,
  scale: number,
): { x: number; y: number; width: number; height: number } {
  return {
    x: canvasOrigin.left + rect.x * scale,
    y: canvasOrigin.top + rect.y * scale - scrollTop,
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

/** One side of a zoom change, as {@link anchoredZoomScroll} reads it. */
export interface ZoomScrollFrame {
  scale: number;
  /** Page left edge in logical canvas px (`getPageXOffset`). */
  pageX: number;
  /** Canvas top inside the container (the ruler height, or 0). */
  canvasTop: number;
}

/**
 * The scroll that keeps the document point under `anchor` (container px)
 * in place across a zoom change. Page-relative x is what survives: the
 * page re-centres in a logical width that changes with the scale.
 */
export function anchoredZoomScroll(
  before: ZoomScrollFrame & { scrollLeft: number; scrollTop: number },
  after: ZoomScrollFrame,
  anchor: { x: number; y: number },
): { scrollLeft: number; scrollTop: number } {
  const pageRelX = (anchor.x + before.scrollLeft) / before.scale - before.pageX;
  const docY = (anchor.y - before.canvasTop + before.scrollTop) / before.scale;
  return {
    scrollLeft: Math.max(0, (pageRelX + after.pageX) * after.scale - anchor.x),
    scrollTop: Math.max(0, docY * after.scale - (anchor.y - after.canvasTop)),
  };
}
