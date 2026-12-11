/**
 * The one zoom ladder every document type steps along, and the range each
 * type clamps it to (see docs/design/document-zoom.md).
 *
 * Before the kit each editor had its own presets and its own step rule, so
 * `Mod+=` from 100% went to 150% in slides, 200% on the board and nowhere
 * in a sheet. One ladder means the same rung follows 100% everywhere; a
 * type only decides how far up and down it can go.
 */

/**
 * Sentinel for "fit the content to the available area". A sentinel rather
 * than a number because Fit is viewport-relative: the scale it produces
 * changes with the window, while `1` always means 100%.
 *
 * Defined here rather than in `zoom-controller.ts` (which re-exports it) so
 * `clampZoom` can preserve it without an import cycle.
 */
export const FIT_ZOOM = 0;

export const ZOOM_LADDER = [
  0.1, 0.25, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4, 8,
] as const;

export interface ZoomRange {
  readonly min: number;
  readonly max: number;
}

/**
 * Per-type clamps. Every end sits on a rung, so stepping to the end of a
 * range lands on a value the dropdown lists.
 */
export const ZOOM_RANGES = {
  board: { min: 0.1, max: 8 },
  slides: { min: 0.25, max: 4 },
  sheet: { min: 0.5, max: 2 },
  doc: { min: 0.5, max: 3 },
  notes: { min: 0.75, max: 2 },
  pdf: { min: 0.5, max: 4 },
  image: { min: 0.1, max: 8 },
} as const satisfies Record<string, ZoomRange>;

/**
 * Tolerance for "on a rung". A zoom written back from a gesture or a
 * fit computation is a float; 1.0000001 must step to 125%, not to 100%.
 */
const EPS = 1e-6;

/** The rungs inside `range`, ends included: the dropdown's presets. */
export function presetsFor(range: ZoomRange): number[] {
  return ZOOM_LADDER.filter((z) => z >= range.min - EPS && z <= range.max + EPS);
}

/** A zoom factor as the UI shows it: `1.5` → `150%`. */
export function formatZoomPercent(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

/** Clamp an absolute zoom into `range`. `FIT_ZOOM` passes through. */
export function clampZoom(value: number, range: ZoomRange): number {
  if (value === FIT_ZOOM) return FIT_ZOOM;
  return Math.min(range.max, Math.max(range.min, value));
}

/**
 * The rung strictly past `current` in direction `dir`, clamped to `range`.
 * Stepping to a rung rather than by a fixed factor means a wheel-zoomed
 * 137% goes to 150% / 125% and the next step is a round number again.
 *
 * `current` must be an absolute scale: a caller at Fit passes the
 * effective fit scale (`ZoomController.effective()`), never `FIT_ZOOM`.
 */
export function stepZoom(current: number, dir: 1 | -1, range: ZoomRange): number {
  const rungs = presetsFor(range);
  if (dir > 0) {
    return rungs.find((z) => z > current + EPS) ?? range.max;
  }
  for (let i = rungs.length - 1; i >= 0; i--) {
    if (rungs[i] < current - EPS) return rungs[i];
  }
  return range.min;
}
