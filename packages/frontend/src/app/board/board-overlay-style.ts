/**
 * Shared inline-style values for the board's vanilla-DOM overlays (cursor
 * chat, peer cursors and their chat bubbles, the follow banner). They are
 * built with `style.cssText` rather than Tailwind classes, so the DESIGN.md
 * shape and elevation tokens are spelled out here once instead of each
 * overlay inventing its own 12px / 18px corners and shadows.
 *
 * `--radius` is the app's radius base (tokens.css); the steps mirror the
 * `@theme inline` scale in index.css, which Tailwind inlines rather than
 * emitting as variables. The fallbacks only matter where tokens.css is
 * absent (unit tests, a bare host).
 */

const BASE = "var(--radius, 4.8px)";

export const OVERLAY_RADIUS = {
  /** 2px: the bubble's tail corner. */
  xs: "2px",
  /** 2.8px: controls and small labels. */
  md: `calc(${BASE} - 2px)`,
  /** 4.8px: floating surfaces (popovers, toasts). */
  lg: BASE,
  /** 8.8px: the bubble's round corners. */
  xl: `calc(${BASE} + 4px)`,
} as const;

/**
 * A speech bubble hanging off the cursor: the corner nearest the pointer
 * stays nearly square, the other three take the card radius.
 */
export const BUBBLE_RADIUS = `${OVERLAY_RADIUS.xs} ${OVERLAY_RADIUS.xl} ${OVERLAY_RADIUS.xl} ${OVERLAY_RADIUS.xl}`;

/** DESIGN.md's popover elevation: things that float above the canvas. */
export const OVERLAY_SHADOW =
  "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)";
