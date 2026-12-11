import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { DocZoom, EditorAPI } from "@wafflebase/docs";
import { FIT_ZOOM, ZOOM_RANGES } from "@/app/shared/zoom";
import {
  DOCS_FIT_LABEL,
  createDocsZoomController,
  docsGestureZoom,
  toEditorZoom,
  useDocsZoom,
  useDocsZoomController,
} from "@/app/docs/docs-zoom";

/**
 * The docs host's half of document zoom (docs/design/document-zoom.md,
 * "Opening view" and "Per-type integration → Docs"): desktop opens at an
 * absolute 100% so browser zoom is never cancelled (F5), a phone opens at
 * Fit width, and every input path drives the engine through one
 * controller with a visible label (P-2).
 */
describe("createDocsZoomController", () => {
  it("opens a desktop document at 100% and resets there", () => {
    const zoom = createDocsZoomController(false);
    expect(zoom.get()).toBe(1);
    expect(zoom.resetTo).toBe(1);
    expect(zoom.supportsFit).toBe(true);
    expect(zoom.range).toEqual(ZOOM_RANGES.doc);
  });

  it("opens a phone document at Fit width and resets there", () => {
    const zoom = createDocsZoomController(true);
    expect(zoom.get()).toBe(FIT_ZOOM);
    expect(zoom.resetTo).toBe(FIT_ZOOM);
  });

  it("names Fit for what it does to a page", () => {
    expect(DOCS_FIT_LABEL).toBe("Fit width");
  });
});

describe("useDocsZoomController", () => {
  it("opens each document at its own view when the route switches documents", () => {
    // In-app navigation from one document to another keeps the layout
    // mounted; the zoom must not carry over from the previous document.
    localStorage.clear();
    const { result, rerender } = renderHook(({ id }) => useDocsZoomController(id), {
      initialProps: { id: "doc-a" },
    });
    result.current.set(2, "menu");
    rerender({ id: "doc-b" });
    expect(result.current.get()).toBe(1);
    localStorage.clear();
  });

  it("keeps one controller across re-renders of the same document", () => {
    const { result, rerender } = renderHook(({ id }) => useDocsZoomController(id), {
      initialProps: { id: "doc-a" },
    });
    const first = result.current;
    rerender({ id: "doc-a" });
    expect(result.current).toBe(first);
  });
});

describe("toEditorZoom", () => {
  it("maps the kit's Fit to the engine's", () => {
    expect(toEditorZoom(FIT_ZOOM)).toBe("fit");
    expect(toEditorZoom(1.5)).toBe(1.5);
  });
});

describe("docsGestureZoom", () => {
  it("multiplies the effective scale by the gesture factor", () => {
    const zoom = createDocsZoomController(false);
    expect(docsGestureZoom(zoom, 1.1)).toBeCloseTo(1.1);
  });

  it("starts from the fit scale at Fit", () => {
    const zoom = createDocsZoomController(true);
    zoom.setFitScale(0.43);
    expect(docsGestureZoom(zoom, 1.5)).toBeCloseTo(0.645);
  });

  // A phone's Fit (≈43%) is below the range's 50% floor: pinching out past
  // it must land back on Fit rather than stick at 50%.
  it("snaps to Fit when pinching below a fit that sits under the range", () => {
    const zoom = createDocsZoomController(true);
    zoom.setFitScale(0.43);
    zoom.set(0.5);
    // A pinch reports small incremental factors: even 2% has to get there.
    expect(docsGestureZoom(zoom, 0.98)).toBe(FIT_ZOOM);
  });

  it("leaves a sub-range Fit for the range floor when zooming in", () => {
    const zoom = createDocsZoomController(true);
    zoom.setFitScale(0.43);
    expect(docsGestureZoom(zoom, 1.02)).toBe(ZOOM_RANGES.doc.min);
    // Zooming out at Fit stays at Fit.
    expect(docsGestureZoom(zoom, 0.98)).toBe(FIT_ZOOM);
  });

  it("does not snap to a desktop fit that is inside the range", () => {
    const zoom = createDocsZoomController(false);
    zoom.setFitScale(1);
    expect(docsGestureZoom(zoom, 0.9)).toBeCloseTo(0.9);
  });
});

function makeEditor() {
  let fitCb: ((s: number) => void) | null = null;
  const editor = {
    setZoom: vi.fn<(z: DocZoom, a?: { clientX: number; clientY: number }) => void>(),
    getFitScale: vi.fn(() => 0.8),
    onFitScaleChange: vi.fn((cb: (s: number) => void) => {
      fitCb = cb;
      return () => {
        fitCb = null;
      };
    }),
    setFitHidesRulers: vi.fn(),
  };
  return {
    editor,
    api: editor as unknown as EditorAPI,
    emitFit: (s: number) => fitCb?.(s),
  };
}

describe("useDocsZoom", () => {
  it("applies the controller's zoom to the editor and follows changes", () => {
    const { editor, api } = makeEditor();
    const zoom = createDocsZoomController(false);
    renderHook(() => useDocsZoom(api, zoom, null, { phone: false }));
    expect(editor.setZoom).toHaveBeenLastCalledWith(1, undefined);
    zoom.set(FIT_ZOOM, "menu");
    expect(editor.setZoom).toHaveBeenLastCalledWith("fit", undefined);
  });

  it("reports the editor's fit scale into the controller", () => {
    const { api, emitFit } = makeEditor();
    const zoom = createDocsZoomController(false);
    renderHook(() => useDocsZoom(api, zoom, null, { phone: false }));
    expect(zoom.getFitScale()).toBe(0.8);
    emitFit(0.6);
    expect(zoom.getFitScale()).toBe(0.6);
  });

  it("hides rulers at a shrinking Fit only on a phone", () => {
    const desktop = makeEditor();
    renderHook(() =>
      useDocsZoom(desktop.api, createDocsZoomController(false), null, { phone: false }),
    );
    expect(desktop.editor.setFitHidesRulers).toHaveBeenCalledWith(false);
    const phone = makeEditor();
    renderHook(() =>
      useDocsZoom(phone.api, createDocsZoomController(true), null, { phone: true }),
    );
    expect(phone.editor.setFitHidesRulers).toHaveBeenCalledWith(true);
  });

  it("zooms the document about the cursor on ctrl+wheel", () => {
    const { editor, api } = makeEditor();
    const zoom = createDocsZoomController(false);
    const surface = document.createElement("div");
    renderHook(() => useDocsZoom(api, zoom, surface, { phone: false }));
    const e = new WheelEvent("wheel", {
      deltaY: -10,
      ctrlKey: true,
      clientX: 120,
      clientY: 340,
      bubbles: true,
      cancelable: true,
    });
    surface.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(zoom.getSource()).toBe("wheel");
    expect(zoom.get()).toBeCloseTo(Math.exp(0.1));
    expect(editor.setZoom).toHaveBeenLastCalledWith(zoom.get(), { clientX: 120, clientY: 340 });
  });

  it("leaves a plain wheel to scroll", () => {
    const { api } = makeEditor();
    const zoom = createDocsZoomController(false);
    const surface = document.createElement("div");
    renderHook(() => useDocsZoom(api, zoom, surface, { phone: false }));
    const e = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
    surface.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(zoom.get()).toBe(1);
  });
});
