import { useEffect, useRef, useState } from "react";
import type { DocZoom, EditorAPI } from "@wafflebase/docs";
import { MOBILE_BREAKPOINT } from "@/lib/breakpoints";
import {
  FIT_ZOOM,
  ZOOM_RANGES,
  attachPinchZoom,
  attachWheelZoom,
  createZoomController,
  usePersistedZoom,
  type ZoomAnchor,
  type ZoomController,
  type ZoomSource,
} from "@/app/shared/zoom";
import { useDocsViewMode } from "./docs-view-mode";
import { docsToolbarMessages } from "./toolbar.messages";

/**
 * Docs zoom (docs/design/document-zoom.md, "Per-type integration → Docs").
 * The engine owns the scale; this module turns the shared kit's controller
 * into `EditorAPI.setZoom` calls and feeds the engine's fit-width factor
 * back so the label can show it.
 */

/** A document's Fit fits the page width; the label says so. */
export function docsFitLabel(): string {
  return docsToolbarMessages().fitWidth;
}

/**
 * Whether this viewport is a phone, read synchronously. `useIsMobile`
 * reports `false` on its first render, and the opening view is decided
 * once, at mount (the same reason `usePersistedZoom` reads it this way).
 */
export function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT;
}

/**
 * The opening view: a desktop document opens at an absolute 100%, so
 * browser / OS zoom enlarges it (WCAG 1.4.4; an automatic fit cancelled
 * page zoom, finding F5). A phone opens at Fit width. `Mod+0` returns there.
 */
export function createDocsZoomController(phone: boolean): ZoomController {
  return createZoomController({
    range: ZOOM_RANGES.doc,
    supportsFit: true,
    resetTo: phone ? FIT_ZOOM : 1,
  });
}

/** The reflowed view's zoom: the text's scale. The column always fits. */
export function createDocsTextScaleController(): ZoomController {
  return createZoomController({ range: ZOOM_RANGES.doc, resetTo: 1 });
}

/**
 * The zoom of the document `docId` (a document id, or a share-link
 * viewer's token), remembered per viewer and device class. A new id gets
 * a new controller at its own opening view: in-app navigation between
 * documents keeps the layout mounted, and one document's zoom must not
 * carry into the next. The reflowed view's text scale is a zoom of its own,
 * remembered apart from the pages'.
 */
export function useDocsZoomController(docId: string | null | undefined): ZoomController {
  const [state, setState] = useState(() => ({
    docId,
    controller: createDocsZoomController(isPhoneViewport()),
    text: createDocsTextScaleController(),
  }));
  let current = state;
  if (state.docId !== docId) {
    current = {
      docId,
      controller: createDocsZoomController(isPhoneViewport()),
      text: createDocsTextScaleController(),
    };
    setState(current);
  }
  usePersistedZoom(current.controller, { docType: "doc", docId });
  usePersistedZoom(current.text, { docType: "doc-text", docId });
  return useDocsViewMode() === "reflow" ? current.text : current.controller;
}

/** The kit's Fit (`0`) is the engine's `'fit'`. */
export function toEditorZoom(value: number): DocZoom {
  return value === FIT_ZOOM ? "fit" : value;
}

/**
 * The zoom a wheel / pinch step of `factor` lands on. On a phone, Fit
 * (≈43%) sits below the range's 50% floor, so a plain clamp would strand
 * a pinch at 50%: zooming out past the floor returns to Fit instead, and
 * zooming in from Fit starts at the floor.
 */
export function docsGestureZoom(controller: ZoomController, factor: number): number {
  const next = controller.effective() * factor;
  const { min } = controller.range;
  const fit = controller.getFitScale();
  if (controller.supportsFit && fit !== null && fit < min && next < min) {
    return controller.get() === FIT_ZOOM && factor > 1 ? min : FIT_ZOOM;
  }
  return next;
}

/**
 * Zoom `controller` from ctrl/⌘+wheel, Safari gesture events and a two-finger
 * pinch on `surface`, which pans with the two fingers as well: the browser's
 * own two-finger pan is cancelled with the pinch. `apply` runs each change
 * with the point it is about. Returns the undo.
 */
function attachDocsZoomGestures(
  surface: HTMLElement,
  controller: ZoomController,
  apply: (anchor: ZoomAnchor, change: () => void) => void,
): () => void {
  const zoomAt = (factor: number, anchor: ZoomAnchor, source: ZoomSource) =>
    apply(anchor, () => controller.set(docsGestureZoom(controller, factor), source));
  const offWheel = attachWheelZoom(surface, (factor, anchor) =>
    zoomAt(factor, anchor, "wheel"),
  );
  const offPinch = attachPinchZoom(surface, {
    onPinch: (factor, mid, pan) => {
      surface.scrollLeft -= pan.dx;
      surface.scrollTop -= pan.dy;
      zoomAt(factor, mid, "pinch");
    },
  });
  return () => {
    offWheel();
    offPinch();
  };
}

/**
 * Pinch and wheel zoom for a docs editor with no toolbar around it, such as
 * a revision preview: `editor` in its own scroll container `surface`. Returns
 * the undo.
 */
export function attachDocsPreviewZoom(editor: EditorAPI, surface: HTMLElement): () => void {
  const phone = isPhoneViewport();
  const controller = createDocsZoomController(phone);
  editor.setFitHidesRulers(phone);
  controller.setFitScale(editor.getFitScale());
  editor.setZoom(toEditorZoom(controller.get()));
  const offFit = editor.onFitScaleChange((scale) => controller.setFitScale(scale));
  surface.style.touchAction = "pan-x pan-y";
  const offGestures = attachDocsZoomGestures(surface, controller, (anchor, change) => {
    change();
    editor.setZoom(toEditorZoom(controller.get()), anchor);
  });
  return () => {
    offFit();
    offGestures();
  };
}

export interface DocsZoomOptions {
  /** A phone: Fit width that shrinks the page hides the rulers. */
  phone: boolean;
  /** Wheel and pinch input; off while a revision preview covers the view. */
  enabled?: boolean;
}

/**
 * Bind `controller` to `editor` and to the scroll container `surface`:
 * every controller change becomes `editor.setZoom`, the engine's fit
 * factor flows back into the controller, and ctrl/⌘+wheel, Safari
 * gesture events and a two-finger touch pinch zoom the document about the
 * pointer (never the page chrome). The surface keeps native one-finger
 * scrolling; its `touch-action` is the host's to set.
 */
export function useDocsZoom(
  editor: EditorAPI | null,
  controller: ZoomController | null,
  surface: HTMLElement | null,
  { phone, enabled = true }: DocsZoomOptions,
): void {
  // The anchor of the gesture being applied. Set around `controller.set`,
  // which notifies synchronously, so the subscriber below reads it.
  const anchorRef = useRef<ZoomAnchor | undefined>(undefined);

  useEffect(() => {
    if (!editor || !controller) return;
    editor.setFitHidesRulers(phone);
    controller.setFitScale(editor.getFitScale());
    const offFit = editor.onFitScaleChange((scale) => controller.setFitScale(scale));
    const apply = () => editor.setZoom(toEditorZoom(controller.get()), anchorRef.current);
    apply();
    const off = controller.subscribe(apply);
    return () => {
      off();
      // Optional call: editor test doubles answer unknown methods with no-ops.
      offFit?.();
    };
  }, [editor, controller, phone]);

  useEffect(() => {
    if (!surface || !controller || !enabled) return;
    return attachDocsZoomGestures(surface, controller, (anchor, change) => {
      anchorRef.current = anchor;
      try {
        change();
      } finally {
        anchorRef.current = undefined;
      }
    });
  }, [surface, controller, enabled]);
}
