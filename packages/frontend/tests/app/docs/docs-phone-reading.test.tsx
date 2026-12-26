import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DocsFormattingToolbar } from "@/app/docs/docs-formatting-toolbar";
import { DocsEditButton } from "@/app/docs/docs-view-options";
import {
  getDocsViewMode,
  isBlankDocument,
  isTouchPhone,
  setDocsViewMode,
} from "@/app/docs/docs-view-mode";
import { attachDocsPreviewZoom, useDocsZoomController } from "@/app/docs/docs-zoom";
import { FIT_ZOOM } from "@/app/shared/zoom";
import type { EditorAPI } from "@wafflebase/docs";

/**
 * A phone opens a document for reading, reflowed
 * (docs/design/document-zoom.md, "Docs on a phone").
 */
const original = { width: window.innerWidth, matchMedia: window.matchMedia };

function device({ width, coarse, screenWidth = width, screenHeight = 852 }: {
  width: number; coarse: boolean; screenWidth?: number; screenHeight?: number;
}) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "screen", {
    value: { width: screenWidth, height: screenHeight }, configurable: true,
  });
  window.matchMedia = ((query: string) => ({
    matches: query.includes("coarse") ? coarse : width < 640,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

function makeEditor(initiallyReading: boolean) {
  let reading = initiallyReading;
  const listeners = new Set<() => void>();
  const setReading = vi.fn((next: boolean) => {
    reading = next;
    for (const l of listeners) l();
  });
  const named: Record<string, unknown> = {
    getSelectionStyle: () => ({}),
    getRangeStyleSummary: () => ({}),
    getBlockStyle: () => ({}),
    getBlockType: () => ({ type: "paragraph" }),
    getDocStyles: () => ({}),
    onCursorMove: () => () => {},
    isReading: () => reading,
    onReadingChange: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    setReading,
    startEditing: () => setReading(false),
  };
  return new Proxy(named, {
    get(target, prop) {
      if (typeof prop === "symbol" || prop === "then") return undefined;
      return prop in target ? target[prop as string] : vi.fn();
    },
  }) as unknown as EditorAPI & { setReading: typeof setReading };
}

beforeEach(() => {
  localStorage.clear();
  device({ width: 393, coarse: true });
  setDocsViewMode("reflow");
});
afterEach(() => {
  cleanup();
  window.matchMedia = original.matchMedia;
  Object.defineProperty(window, "innerWidth", { value: original.width, configurable: true });
});

describe("which devices read first", () => {
  it("is a phone either way up, not a tablet, a mouse or a narrow window", () => {
    expect(isTouchPhone()).toBe(true);
    device({ width: 852, coarse: true, screenHeight: 393 });
    expect(isTouchPhone()).toBe(true);
    device({ width: 1024, coarse: true, screenHeight: 768 });
    expect(isTouchPhone()).toBe(false);
    device({ width: 393, coarse: false });
    expect(isTouchPhone()).toBe(false);
  });

  it("reflows only there, and remembers the choice of pages", () => {
    expect(getDocsViewMode()).toBe("reflow");
    setDocsViewMode("pages");
    expect(getDocsViewMode()).toBe("pages");
    expect(localStorage.getItem("wafflebase:docs-view-mode")).toBe("pages");
    setDocsViewMode("reflow");
    device({ width: 1280, coarse: false, screenHeight: 800 });
    expect(getDocsViewMode()).toBe("pages");
  });
});

describe("toolbar and Edit button", () => {
  it("shows no toolbar while reading, and Done ends editing", () => {
    const editor = makeEditor(true);
    render(
      <TooltipProvider>
        <DocsFormattingToolbar editor={editor} />
        <DocsEditButton editor={editor} />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(editor.setReading).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("offers no Done on a tablet, but a Find button", () => {
    device({ width: 1024, coarse: true, screenHeight: 768 });
    render(
      <TooltipProvider>
        <DocsFormattingToolbar editor={makeEditor(false)} />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    expect(screen.getByRole("button", { name: "Find" })).toBeTruthy();
  });
});

describe("isBlankDocument", () => {
  const withBlocks = (blocks: unknown[]) =>
    ({ getDoc: () => ({ document: { blocks } }) }) as unknown as EditorAPI;
  it("is a document with no text, image, rule or table", () => {
    expect(isBlankDocument(withBlocks([{ type: "paragraph", inlines: [{ text: "" }] }]))).toBe(true);
    expect(isBlankDocument(withBlocks([{ type: "paragraph", inlines: [{ text: "\uFFFC" }] }]))).toBe(false);
    expect(isBlankDocument(withBlocks([{ type: "table", inlines: [] }]))).toBe(false);
  });
});

describe("zoom per view", () => {
  it("keeps the text scale apart from the page zoom", () => {
    const { result } = renderHook(() => useDocsZoomController("doc-a"));
    expect(result.current.supportsFit).toBe(false);
    act(() => result.current.set(1.5, "pinch"));
    act(() => setDocsViewMode("pages"));
    expect(result.current.get()).toBe(FIT_ZOOM);
    act(() => setDocsViewMode("reflow"));
    expect(result.current.get()).toBe(1.5);
  });

  it("attachDocsPreviewZoom pinches a preview about the fingers", () => {
    const setZoom = vi.fn();
    const editor = {
      setFitHidesRulers: vi.fn(), getFitScale: () => 0.8, setZoom,
      onFitScaleChange: () => () => {},
    } as unknown as EditorAPI;
    const surface = document.createElement("div");
    const off = attachDocsPreviewZoom(editor, surface);
    expect(setZoom).toHaveBeenLastCalledWith("fit");
    const touch = (type: string, half: number) => {
      const e = new Event(type, { cancelable: true });
      Object.defineProperty(e, "touches", {
        value: [{ clientX: 100 - half, clientY: 50 }, { clientX: 100 + half, clientY: 50 }],
      });
      surface.dispatchEvent(e);
    };
    touch("touchstart", 40);
    touch("touchmove", 80);
    expect(setZoom).toHaveBeenLastCalledWith(1.6, { clientX: 100, clientY: 50 });
    off();
    touch("touchmove", 90);
    expect(setZoom).toHaveBeenCalledTimes(2);
  });
});
