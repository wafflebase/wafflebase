import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FormDefinition } from "@wafflebase/core/forms";
import { createFormDefinition } from "@wafflebase/core/forms";
import { Document } from "@yorkie-js/sdk";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { FormPresence, YorkieFormRoot } from "@/types/form-document";
import { FormOutline } from "./form-outline";
import { FormInspector } from "./form-inspector";
import { FormStore } from "./form-store";

beforeAll(() => {
  if (!window.matchMedia) {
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
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function definition(): FormDefinition {
  return {
    ...createFormDefinition("Survey"),
    items: [
      { id: "q1", kind: "question", type: "short", title: "Name", required: false },
      { id: "q2", kind: "question", type: "short", title: "Email", required: false },
      { id: "q3", kind: "question", type: "short", title: "Phone", required: false },
    ],
  };
}

function renderOutline() {
  render(
    <TooltipProvider>
      <FormOutline
        definition={definition()}
        selectedId={null}
        onSelect={vi.fn()}
        onAddAfter={vi.fn()}
        onAddQuestion={vi.fn()}
        onAddSection={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
        collapsed={false}
        onCollapsedChange={vi.fn()}
        fullWidth
      />
    </TooltipProvider>,
  );
  const row = screen.getByRole("option", { name: /Name/ });
  // The sortable wrapper around the row carries the lifted styling.
  const lifted = () => row.parentElement!.className.includes("opacity-80");
  return { row, lifted };
}

const touch = (el: Element, x: number, y: number) => ({
  touches: [{ identifier: 0, target: el, clientX: x, clientY: y }],
  changedTouches: [{ identifier: 0, target: el, clientX: x, clientY: y }],
});

describe("FormOutline on touch", () => {
  it("does not lift a row when a finger swipes across it", () => {
    const { row, lifted } = renderOutline();
    // What a scrolling finger sends before the browser takes the gesture.
    fireEvent.pointerDown(row, { pointerType: "touch", isPrimary: true, button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(document, { pointerType: "touch", isPrimary: true, clientX: 50, clientY: 30 });
    fireEvent.touchStart(row, touch(row, 50, 50));
    fireEvent.touchMove(row, touch(row, 50, 20));
    expect(lifted()).toBe(false);
    fireEvent.pointerUp(document, { pointerType: "touch" });
    fireEvent.touchEnd(row, touch(row, 50, 20));
  });

  it("lifts a row after a press-and-hold, then follows the finger", () => {
    vi.useFakeTimers();
    const { row, lifted } = renderOutline();
    fireEvent.touchStart(row, touch(row, 50, 50));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.touchMove(row, touch(row, 50, 70));
    expect(lifted()).toBe(true);
    fireEvent.touchEnd(row, touch(row, 50, 70));
  });

  it("still lifts a row on a short mouse drag", () => {
    const { row, lifted } = renderOutline();
    fireEvent.mouseDown(row, { button: 0, clientX: 50, clientY: 50 });
    fireEvent.mouseMove(document, { clientX: 50, clientY: 60 });
    expect(lifted()).toBe(true);
    fireEvent.mouseUp(document, { clientX: 50, clientY: 60 });
  });

  it("does not lift a row on a middle-button drag", () => {
    const { row, lifted } = renderOutline();
    fireEvent.mouseDown(row, { button: 1, clientX: 50, clientY: 50 });
    fireEvent.mouseMove(document, { clientX: 50, clientY: 60 });
    expect(lifted()).toBe(false);
    fireEvent.mouseUp(document, { button: 1, clientX: 50, clientY: 60 });
  });
});

describe("FormInspector option grip on touch", () => {
  it("is a finger-sized handle that keeps the gesture from scrolling", () => {
    const def: FormDefinition = {
      ...createFormDefinition("Survey"),
      items: [
        {
          id: "q",
          kind: "question",
          type: "choice",
          title: "Pick",
          required: false,
          options: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
          ],
        },
      ],
    };
    const doc = new Document<YorkieFormRoot, FormPresence>("grip");
    doc.update((root) => {
      root.title = def.title;
      root.description = def.description;
      root.items = def.items;
      root.theme = def.theme;
      root.settings = def.settings;
    });
    render(
      <TooltipProvider>
        <FormInspector
          definition={def}
          selectedId="q"
          store={new FormStore(doc)}
          onAddAfter={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          focusToken={0}
        />
      </TooltipProvider>,
    );
    const grips = screen.getAllByRole("button", { name: /Drag to reorder option/ });
    expect(grips).toHaveLength(2);
    for (const grip of grips) {
      // The browser would otherwise take the finger's first move as a pan
      // and cancel the pointer stream before the drag could start.
      expect(grip).toHaveClass("touch-none");
      expect(grip).toHaveClass("pointer-coarse:size-11");
    }
  });
});
