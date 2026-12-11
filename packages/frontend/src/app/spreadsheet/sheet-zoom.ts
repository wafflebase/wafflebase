import { useState, type RefObject } from "react";
import type { Spreadsheet } from "@wafflebase/sheets";
import {
  createZoomController,
  type ZoomController,
  type ZoomSource,
} from "@/app/shared/zoom/zoom-controller";
import { ZOOM_RANGES, clampZoom } from "@/app/shared/zoom/zoom-ladder";
import { useWheelZoom, type ZoomAnchor } from "@/app/shared/zoom/use-wheel-zoom";
import { usePinchZoom } from "@/app/shared/zoom/use-pinch-zoom";
import { useZoomShortcuts } from "@/app/shared/zoom/use-zoom-shortcuts";
import { usePersistedZoom } from "@/app/shared/zoom/zoom-persistence";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * Sheet zoom glue (docs/design/document-zoom.md, "Sheets"). The engine's
 * zoom is the source of truth; the shared controller carries intent from
 * the toolbar, the shortcuts and persistence in, and gesture reports out.
 */

export type SheetZoomEngine = Pick<Spreadsheet, "getZoom" | "setZoom">;

/** The sheet's controller: 50–200%, opens at 100%, no Fit. */
export function createSheetZoomController(): ZoomController {
  return createZoomController({ range: ZOOM_RANGES.sheet });
}

/**
 * Apply `controller`'s zoom to a freshly mounted `engine` (a restored zoom,
 * or the level the previous tab left), then follow every later change. A
 * menu, shortcut or restore carries no anchor, so the top-left cell holds.
 * Gesture changes arrive here already applied (`zoomSheetBy`) and are
 * skipped. Returns the unsubscribe.
 */
export function bindSheetZoom(
  engine: SheetZoomEngine,
  controller: ZoomController,
): () => void {
  const apply = () => {
    const zoom = controller.get();
    if (engine.getZoom() !== zoom) engine.setZoom(zoom);
  };
  apply();
  return controller.subscribe(apply);
}

/**
 * One gesture step (ctrl+wheel, trackpad or touch pinch): zoom `engine` by
 * `factor` about `anchor`, keeping the cell under it in place, then report
 * the result through `controller` with the gesture's `source` so the
 * readout flashes and persistence saves it. The engine moves first because
 * only it can honour the anchor; the bound subscription then finds it
 * already at the reported level. Hosts with no controller (the datasource
 * and lakehouse result grids) just zoom.
 */
export function zoomSheetBy(
  engine: SheetZoomEngine,
  controller: ZoomController | null | undefined,
  factor: number,
  source: ZoomSource,
  anchor?: ZoomAnchor,
): void {
  if (!(factor > 0)) return;
  engine.setZoom(clampZoom(engine.getZoom() * factor, ZOOM_RANGES.sheet), anchor);
  controller?.set(engine.getZoom(), source);
}

/**
 * One two-finger touch move: carry the content with the fingers' midpoint
 * (`pan`, client px) at the zoom it was under, then zoom by `factor` about
 * where the midpoint is now, so the cell between the fingers stays between
 * them. The move is claimed from the browser, so nothing else scrolls.
 */
export function pinchSheet(
  engine: SheetZoomEngine & Pick<Spreadsheet, "panBy">,
  controller: ZoomController | null | undefined,
  factor: number,
  mid: ZoomAnchor,
  pan: { dx: number; dy: number },
): void {
  const zoom = engine.getZoom();
  if (pan.dx !== 0 || pan.dy !== 0) {
    engine.panBy(-pan.dx / zoom, -pan.dy / zoom);
  }
  zoomSheetBy(engine, controller, factor, "pinch", mid);
}

export interface SheetZoomOptions {
  /**
   * What wheel and pinch listen on: the box holding the grid container AND
   * the charts, images and popovers laid over it, so a ctrl+wheel or pinch
   * that lands on one of those zooms the grid rather than the page.
   */
  surfaceRef: RefObject<HTMLElement | null>;
  sheetRef: RefObject<Spreadsheet | undefined>;
  /** The document id, or a share-link viewer's token, to remember zoom under. */
  docId: string | null | undefined;
  /** False until the surface is in the DOM (the view shows a loader first). */
  enabled: boolean;
}

/**
 * The sheet's zoom controller and every desktop / tablet input that drives
 * it: `Mod+=` / `Mod+-` / `Mod+0` on this route, ctrl/⌘+wheel and trackpad
 * pinch about the cursor, and a two-finger touch pinch about its midpoint
 * on a tablet, where the grid scrolls natively. A phone's touches belong to
 * `useMobileSheetGestures`, which pinches through the same controller. The
 * level is remembered per viewer, document and device class. The host
 * binds each engine it mounts with `bindSheetZoom`.
 */
export function useSheetZoom({
  surfaceRef,
  sheetRef,
  docId,
  enabled,
}: SheetZoomOptions): ZoomController {
  const [controller] = useState(createSheetZoomController);
  const isMobile = useIsMobile();

  usePersistedZoom(controller, { docType: "sheet", docId });
  useZoomShortcuts(controller);
  useWheelZoom(
    surfaceRef,
    (factor, anchor) => {
      const sheet = sheetRef.current;
      if (sheet) zoomSheetBy(sheet, controller, factor, "wheel", anchor);
    },
    { enabled },
  );
  usePinchZoom(surfaceRef, {
    enabled: enabled && !isMobile,
    onPinch: (factor, mid, pan) => {
      const sheet = sheetRef.current;
      if (sheet) pinchSheet(sheet, controller, factor, mid, pan);
    },
  });

  return controller;
}
