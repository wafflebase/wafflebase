import type { Frame } from "@wafflebase/slides";
import { zoomAt, type Viewport } from "@wafflebase/board";
import {
  FIT_ZOOM,
  createZoomController,
  type ZoomController,
  type ZoomSource,
} from "@/app/shared/zoom/zoom-controller";
import { ZOOM_RANGES, clampZoom, stepZoom } from "@/app/shared/zoom/zoom-ladder";
import { MAX_FIT_ZOOM, fitViewportToScene } from "./fit-to-content";
import type { FitInsets } from "./fit-insets";
import { sceneBounds } from "./minimap-geometry";

/**
 * The board's zoom range — the shared kit's `ZOOM_RANGES.board`, which is
 * also what `zoomAt` clamps to in `@wafflebase/board`'s viewport module.
 * Deliberately wider than slides' [0.25, 4]: an infinite plane is
 * routinely surveyed further out and inspected further in than a slide.
 */
export const BOARD_MIN_ZOOM = ZOOM_RANGES.board.min;
export const BOARD_MAX_ZOOM = ZOOM_RANGES.board.max;

/**
 * Ceiling for zoom-to-selection (Shift+2). Higher than the whole-board
 * fit's 1:1 because the user asked to look closely at what they picked,
 * but not the full 8×, where one small sticky reads as a blur.
 */
export const SELECTION_FIT_MAX_ZOOM = 2;

/**
 * The board's zoom VALUE holder: the shared controller over the board
 * range, opening at Fit and resetting (`Mod+0`) to Fit. Its presets are
 * the whole shared ladder, down to 10% — an infinite canvas spends much
 * of its time zoomed out over a map.
 *
 * The controller is an intent/label channel, never a second copy of the
 * scale — the viewport in `BoardView` stays the single source of truth.
 * Session-only: no Yorkie, no localStorage.
 */
export function createBoardZoomController(initial: number = FIT_ZOOM): ZoomController {
  return createZoomController({
    range: ZOOM_RANGES.board,
    initial,
    resetTo: FIT_ZOOM,
    supportsFit: true,
  });
}

/**
 * Resolve a controller value into the viewport to commit.
 *
 * - `FIT_ZOOM` frames every element (the repeatable form of the board's
 *   open-time fit — `createFitToContentOnce` is a one-shot latch and
 *   must not be reused here).
 * - A preset zooms about the HOST CENTRE, so the content the user is
 *   looking at stays put instead of sliding toward a corner.
 *
 * `undefined` means "nothing to commit": an empty scene on FIT, or a
 * host with no area yet. Callers must treat it as a no-op, never as a
 * viewport reset.
 */
export function applyZoomValue(
  vp: Viewport,
  value: number,
  host: { w: number; h: number },
  frames: Frame[],
  insets?: FitInsets,
): Viewport | undefined {
  if (!(host.w > 0) || !(host.h > 0)) return undefined;
  if (value === FIT_ZOOM) {
    return fitViewportToScene(sceneBounds(frames), host, MAX_FIT_ZOOM, insets);
  }
  const target = clampZoom(value, ZOOM_RANGES.board);
  // zoomAt takes a multiplicative factor; convert the absolute target.
  return zoomAt(
    vp,
    { x: host.w / 2, y: host.h / 2 },
    target / vp.zoom,
    BOARD_MIN_ZOOM,
    BOARD_MAX_ZOOM,
  );
}

export interface BoardZoomBindingOptions {
  /** The live viewport — the single source of truth for scale. */
  getViewport: () => Viewport;
  getHost: () => { w: number; h: number };
  /** Element frames, read only when a fit has to be resolved. */
  getFrames: () => Frame[];
  /** Commit a resolved viewport (viewport + editor + minimap). */
  commit: (next: Viewport) => void;
  /** Chrome floating over the host that a fit keeps content out of. */
  getInsets?: () => FitInsets;
}

export interface BoardZoomBinding {
  /** Hand this to `ZoomControl`; it renders and drives the dropdown. */
  controller: ZoomController;
  /**
   * Re-frame every element now, AND move the readout to "Fit". This is
   * the context menu's "Fit to content": it must leave the dropdown
   * label agreeing with what the viewport just did, exactly as picking
   * Fit from the dropdown does — otherwise a board at 200 % re-frames
   * while the dropdown still claims 200 %.
   */
  fit: () => void;
  /**
   * Report a scale the VIEWPORT already applied (wheel / pinch), so the
   * dropdown label tracks it. Label-only: it never commits a viewport.
   * `source` (default `program`) lets the readout flash for a gesture.
   */
  reportViewportZoom: (zoom: number, source?: ZoomSource) => void;
  /**
   * Tell the binding a viewport was committed, by any path. While the
   * readout says "Fit", a viewport other than the one the fit produced
   * (a pan, the minimap, a find jump) means the board is no longer
   * fitted, so the readout moves to the percentage. Label-only.
   */
  noteViewport: (vp: Viewport) => void;
  /**
   * Record `vp` as a fit the binding did not run itself (the open-time
   * latch), so committing it does not read as leaving Fit, and report
   * its scale as the fit scale.
   */
  markFitted: (vp: Viewport) => void;
}

function sameViewport(a: Viewport, b: Viewport): boolean {
  const eps = 1e-6;
  return (
    Math.abs(a.zoom - b.zoom) < eps &&
    Math.abs(a.panX - b.panX) < eps &&
    Math.abs(a.panY - b.panY) < eps
  );
}

/**
 * Bind a board zoom {@link ZoomController} to the viewport it drives.
 *
 * The controller alone is a value holder, and its `set` deliberately
 * early-returns when the value is unchanged. That is right for slides,
 * where Fit is an idempotent sizing MODE, but wrong for a board, where
 * Fit is an ACTION: "re-frame the content now". A board sits at
 * `FIT_ZOOM` by default and returns to it after every fit, so routing
 * Fit through the value channel would make the menu item a no-op in
 * exactly the state users meet it in (pan gestures never change the
 * value either, so it would stay dead).
 *
 * So this binding treats the two dropdown branches differently:
 *
 * - **Fit** — always executes {@link BoardZoomBinding.fit}, regardless
 *   of the stored value. The value is still set (the label reads "Fit").
 * - **A preset** — resolved about the host centre and committed.
 *
 * Applying happens HERE, on the intent, rather than in a `subscribe`
 * callback, so a value written for labelling alone
 * ({@link BoardZoomBinding.reportViewportZoom}) cannot re-enter the
 * commit path and re-anchor a zoom the viewport already owns. The
 * controller therefore stays a pure intent/label channel and never
 * becomes a second copy of the scale.
 */
export function createBoardZoomBinding(
  controller: ZoomController,
  opts: BoardZoomBindingOptions,
): BoardZoomBinding {
  // The viewport the last fit produced. While the value is FIT_ZOOM, any
  // other committed viewport means the user has moved off the fit.
  let fitted: Viewport | null = null;
  const recordFit = (vp: Viewport) => {
    fitted = vp;
    // What "Fit" means right now, for the `Fit · N%` label and for
    // `zoomIn` / `zoomOut` stepping out of Fit.
    controller.setFitScale(vp.zoom);
  };
  // The ACTION half of a fit: resolve + commit, no label write. Split
  // out so the dropdown branch below (which has already written the
  // value) does not write it a second time.
  const applyFit = () => {
    const next = applyZoomValue(
      opts.getViewport(),
      FIT_ZOOM,
      opts.getHost(),
      opts.getFrames(),
      opts.getInsets?.(),
    );
    // `undefined` means "nothing to commit" (empty scene / unsized
    // host) — leave the viewport where the user put it.
    if (!next) return;
    // Recorded BEFORE the commit, which reports back via `noteViewport`.
    recordFit(next);
    opts.commit(next);
  };
  // Every intent — a menu pick, a step, a reset — lands here: write the
  // value, then act on it. Fit always acts, even when the value already
  // was Fit (see above).
  const intend = (value: number, source?: ZoomSource) => {
    controller.set(value, source);
    if (value === FIT_ZOOM) {
      applyFit();
      return;
    }
    // The preset branch of `applyZoomValue` reads no frames, so the
    // scene read is skipped rather than computed and discarded.
    const next = applyZoomValue(opts.getViewport(), value, opts.getHost(), []);
    if (next) opts.commit(next);
  };

  return {
    markFitted: recordFit,
    noteViewport: (vp) => {
      if (controller.get() !== FIT_ZOOM) return;
      if (fitted && sameViewport(vp, fitted)) return;
      fitted = null;
      controller.set(vp.zoom);
    },
    // Label + action, for callers that did not come through the dropdown
    // (the canvas context menu's "Fit to content", Shift+1).
    fit: () => intend(FIT_ZOOM),
    reportViewportZoom: (zoom, source) => controller.set(zoom, source),
    // The full controller `ZoomControl` and the shortcuts drive. Reads
    // pass through; every write goes through `intend`, so a step or a
    // reset moves the viewport and not just the label.
    controller: {
      range: controller.range,
      presets: controller.presets,
      supportsFit: controller.supportsFit,
      resetTo: controller.resetTo,
      get: () => controller.get(),
      getSource: () => controller.getSource(),
      getFitScale: () => controller.getFitScale(),
      getLimit: () => controller.getLimit(),
      setFitScale: (scale) => controller.setFitScale(scale),
      effective: () => controller.effective(),
      subscribe: (cb) => controller.subscribe(cb),
      set: intend,
      zoomIn: (source) => intend(stepZoom(controller.effective(), 1, controller.range), source),
      zoomOut: (source) => intend(stepZoom(controller.effective(), -1, controller.range), source),
      reset: (source) => intend(controller.resetTo, source),
    },
  };
}

/**
 * The viewport Shift+2 commits: the selected top-level elements framed in
 * the host, up to {@link SELECTION_FIT_MAX_ZOOM}. `undefined` when no
 * selected id is a top-level element (nothing selected, or a member
 * selected inside a drilled-into group, whose frame is group-local and
 * would frame the wrong place) or when the host has no area yet.
 */
export function selectionFitViewport(
  elements: ReadonlyArray<{ id: string; frame: Frame }>,
  selectedIds: ReadonlyArray<string>,
  host: { w: number; h: number },
  insets?: FitInsets,
): Viewport | undefined {
  const ids = new Set(selectedIds);
  if (ids.size === 0) return undefined;
  const frames = elements.filter((e) => ids.has(e.id)).map((e) => e.frame);
  return fitViewportToScene(sceneBounds(frames), host, SELECTION_FIT_MAX_ZOOM, insets);
}
