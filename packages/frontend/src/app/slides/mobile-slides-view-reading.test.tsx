import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Document } from "@yorkie-js/sdk";
import type { YorkieSlidesRoot } from "@/types/slides-document";
import type { SlidesPresence } from "@/types/users";
import { TooltipProvider } from "@/components/ui/tooltip";

/** A phone opens a deck for reading; the editor mounts on Edit. */

let mockDoc: Document<YorkieSlidesRoot, SlidesPresence>;
let editing = false;
const exitTextEditing = vi.fn();
const cancelTextEditing = vi.fn();
const mountEditor = vi.fn();

vi.mock("@yorkie-js/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@yorkie-js/react")>()),
  useDocument: () => ({ doc: mockDoc, root: mockDoc.getRoot(), presences: [], loading: false }),
}));
vi.mock("@wafflebase/slides", async (importOriginal) => {
  const noop = () => {};
  const off = () => noop;
  return {
    ...(await importOriginal<typeof import("@wafflebase/slides")>()),
    initializeEditor: () => {
      mountEditor();
      return {
        setHostSize: noop,
        setCurrentSlide: noop,
        markDirty: noop,
        render: noop,
        getCurrentSlideId: () => null,
        getSelection: () => [],
        isTextEditing: () => editing,
        exitTextEditing,
        cancelTextEditing,
        onSelectionChange: off,
        onTextEditingChange: off,
        onCurrentSlideChange: off,
        detach: noop,
      };
    },
    renderThumbnail: noop,
  };
});

import { MobileSlidesView } from "./mobile-slides-view";
import { useSlidesPhoneMode } from "./slides-phone";
import { SlidesToolbar } from "./toolbar";
import { MobileSlidesToolbar } from "./toolbar/mobile-toolbar";
import { ensureSlidesRoot, YorkieSlidesStore } from "./yorkie-slides-store";

function deck(withContent: boolean) {
  mockDoc = new Document<YorkieSlidesRoot, SlidesPresence>("slides-reading");
  mockDoc.setActor("000000000000000000000001");
  ensureSlidesRoot(mockDoc);
  const store = new YorkieSlidesStore(mockDoc);
  store.batch(() => {
    const id = store.addSlide("title-slide");
    if (!withContent) return;
    store.addElement(id, {
      type: "shape",
      frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      data: { kind: "rect" },
    });
    store.withNotes(id, () => [
      { id: "n", type: "paragraph", inlines: [{ text: "Say hello", style: {} }], style: {} } as never,
    ]);
  });
  return store;
}

function Phone({ canEdit = true }: { canEdit?: boolean }) {
  const phone = useSlidesPhoneMode(canEdit);
  return (
    <MemoryRouter>
     <TooltipProvider>
      <MobileSlidesToolbar
        editor={null}
        store={null}
        state={{ kind: "idle" }}
        onImagePick={() => {}}
        phone={phone}
      />
      <MobileSlidesView mode={canEdit ? "edit" : "view"} phone={phone} />
     </TooltipProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  editing = false;
  vi.clearAllMocks();
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => vi.unstubAllGlobals());

describe("a deck on a phone", () => {
  it("opens for reading, and edits between Edit and Done", async () => {
    deck(true);
    render(<Phone />);
    expect(mountEditor).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Add slide" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(mountEditor).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Add slide" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  // The toolbar's own width check answers "not a phone" on its first render, as
  // it does throughout in jsdom. The desktop toolbar writes to the deck.
  it("gives a viewer no editing toolbar, whatever the width says", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const store = deck(true);
    function Viewer() {
      const phone = useSlidesPhoneMode(false);
      return (
        <TooltipProvider>
          <SlidesToolbar
            editor={null}
            store={store}
            onImagePick={() => {}}
            onToggleThemePanel={() => {}}
            onToggleFormatPanel={() => {}}
            onToggleMotionPanel={() => {}}
            phone={phone}
          />
        </TooltipProvider>
      );
    }
    render(<Viewer />);
    expect(screen.getByRole("button", { name: "More slide options" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add slide" })).toBeNull();
  });

  it("commits the open text on Done", async () => {
    deck(true);
    render(<Phone />);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    editing = true;
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(exitTextEditing).toHaveBeenCalledOnce();
    expect(cancelTextEditing).not.toHaveBeenCalled();
  });

  it("opens a deck with nothing in it for editing", () => {
    deck(false);
    render(<Phone />);
    expect(mountEditor).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("offers a viewer no Edit", () => {
    deck(false);
    render(<Phone canEdit={false} />);
    expect(mountEditor).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("shows the speaker notes, and takes changes only while editing", async () => {
    const store = deck(true);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const openNotes = async () => {
      await user.click(screen.getByRole("button", { name: "More slide options" }));
      await user.click(screen.getByRole("menuitem", { name: "Speaker notes…" }));
    };
    render(<Phone />);
    await openNotes();
    expect(screen.getByText("Say hello")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await openNotes();
    const field = screen.getByRole("textbox", { name: "Speaker notes" });
    expect(field).toHaveValue("Say hello");
    expect(field).not.toHaveFocus();
    await user.type(field, "!");
    expect(JSON.stringify(store.read().slides[0].notes)).toContain("Say hello!");
  });
});
