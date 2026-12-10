import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DocsFormattingToolbar } from "@/app/docs/docs-formatting-toolbar";
import { createDocsZoomController } from "@/app/docs/docs-zoom";
import { FIT_ZOOM } from "@/app/shared/zoom";
import type { EditorAPI } from "@wafflebase/docs";

// jsdom ships no matchMedia; the toolbar reads it through `useIsMobile()`.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** An editor stub whose every method is a no-op returning `undefined`. */
function makeEditor(): EditorAPI {
  const named: Record<string, unknown> = {
    getSelectionStyle: () => ({}),
    getRangeStyleSummary: () => ({}),
    getBlockStyle: () => ({}),
    getBlockType: () => ({ type: "paragraph" }),
    getDocStyles: () => ({}),
    onCursorMove: () => () => {},
  };
  return new Proxy(named, {
    get(target, prop) {
      if (typeof prop === "symbol" || prop === "then") return undefined;
      if (prop in target) return target[prop as string];
      return vi.fn();
    },
  }) as unknown as EditorAPI;
}

/**
 * The docs toolbar carries the shared zoom dropdown (finding P-2: the
 * level is always visible, and Fit says what it fits).
 */
describe("DocsFormattingToolbar zoom", () => {
  it("shows the current level in the body toolbar", () => {
    const zoom = createDocsZoomController(false);
    render(
      <TooltipProvider>
        <DocsFormattingToolbar editor={makeEditor()} zoom={zoom} />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Zoom, 100%" })).toBeTruthy();
  });

  it("names Fit as Fit width, with the effective percentage", () => {
    const zoom = createDocsZoomController(false);
    zoom.set(FIT_ZOOM);
    zoom.setFitScale(0.5);
    render(
      <TooltipProvider>
        <DocsFormattingToolbar editor={makeEditor()} zoom={zoom} />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Zoom, Fit width (50%)" })).toBeTruthy();
  });

  it("keeps the dropdown in the header/footer toolbar", () => {
    const zoom = createDocsZoomController(false);
    render(
      <TooltipProvider>
        <DocsFormattingToolbar editor={makeEditor()} editContext="header" zoom={zoom} />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Zoom, 100%" })).toBeTruthy();
  });
});
