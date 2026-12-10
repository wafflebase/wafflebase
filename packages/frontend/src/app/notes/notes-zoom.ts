import { useState } from "react";
import {
  ZOOM_RANGES,
  createZoomController,
  usePersistedZoom,
  useZoomShortcuts,
  type ZoomController,
} from "@/app/shared/zoom";

/**
 * The note route's zoom: text zoom with no Fit (a note reflows to any
 * width, so there is nothing to fit), opening at 100%, remembered per
 * viewer under `docId` (the document id, or a share link's token), and
 * driven by `Mod+=` / `Mod+-` / `Mod+0` while the route is mounted.
 *
 * Wheel, trackpad and touch pinch are wired by `NotesView` on the editor
 * surface itself, since only it holds the element.
 */
export function useNotesZoom(docId: string | null | undefined): ZoomController {
  const [controller] = useState(() =>
    createZoomController({ range: ZOOM_RANGES.notes }),
  );
  usePersistedZoom(controller, { docType: "notes", docId });
  useZoomShortcuts(controller);
  return controller;
}
