/**
 * Zoom math for the grid (docs/design/document-zoom.md, "Sheets").
 *
 * The painter draws in unzoomed sheet space under `ctx.scale(zoom)`, and the
 * scroll offset is kept in that same unzoomed space: `scroll.left` is how far
 * the first visible sheet pixel sits from the sheet's origin, whatever the
 * zoom. Only the screen size of the viewport changes with zoom.
 */

/** Where a zoom gesture is anchored, in client px. */
export type ZoomAnchor = { clientX: number; clientY: number };

/** The smallest grid zoom (50%). Matches `ZOOM_RANGES.sheet` in the app. */
export const MinZoom = 0.5;

/** The largest grid zoom (200%). */
export const MaxZoom = 2;

/** `level` clamped to the sheet's range, or `null` when it is not a number. */
export function clampSheetZoom(level: number): number | null {
  if (!Number.isFinite(level)) return null;
  return Math.min(MaxZoom, Math.max(MinZoom, level));
}

/**
 * The scroll area's CSS size along one axis, for `content` sheet px shown in
 * a `viewport` of CSS px at `zoom`.
 *
 * The scroll offset is in sheet px, so the farthest it has to reach is
 * `content - viewport / zoom` — the point where the last row or column
 * comes into view. The scroll area is that reach plus the viewport. Sizing
 * it as `content * zoom` instead stranded the second half of the sheet at
 * 50% and scrolled into blank space past the end at 200%.
 */
export function scrollExtent(
  content: number,
  viewport: number,
  zoom: number,
): number {
  if (content * zoom <= viewport) return content * zoom;
  return content - viewport / zoom + viewport;
}

/**
 * The scroll offset that keeps the sheet point `offset` CSS px into the
 * viewport in place when the zoom goes `from` → `to`. Every point maps as
 * `sheet = offset / zoom + scroll + c` (`c` holds the header and frozen
 * terms, which do not change), so holding `sheet` fixed gives this.
 */
export function anchoredScroll(
  scroll: number,
  offset: number,
  from: number,
  to: number,
): number {
  return scroll + offset / from - offset / to;
}
