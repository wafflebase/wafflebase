import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemSlidesStore, defaultDark, defaultLight } from "@wafflebase/slides";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemePanel } from "./theme-panel";

afterEach(cleanup);

/** An imported deck: slide 2 is on a second master with its own theme. */
function twoMasters() {
  const doc = new MemSlidesStore().read();
  const [first] = doc.masters;
  doc.themes = [
    { ...defaultLight, id: "theme-1", name: "One" },
    { ...defaultDark, id: "theme-2", name: "Two" },
  ];
  doc.masters = [
    { ...first, id: "m1", themeId: "theme-1" },
    { ...first, id: "m2", themeId: "theme-2" },
  ];
  doc.meta.themeId = "theme-1";
  doc.meta.masterId = "m1";
  return new MemSlidesStore(doc);
}

describe("ThemePanel on a deck with several masters", () => {
  const open = (store: MemSlidesStore, masterId?: string) => {
    render(
      <TooltipProvider>
        <ThemePanel store={store} currentMasterId={masterId} onClose={() => {}} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Customize" }));
  };

  it("edits the theme and master of the current slide only, one undo step each", () => {
    const store = twoMasters();
    const before = structuredClone(store.read());
    open(store, "m2");
    expect(screen.getByText("Two")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Accent 1"), { target: { value: "#123456" } });
    expect(store.read().themes.map((t) => t.colors.accent1)).toEqual([
      before.themes[0].colors.accent1, "#123456",
    ]);
    fireEvent.change(screen.getByLabelText(/master background/i), { target: { value: "#abcdef" } });
    expect(store.read().masters[1].background.fill).toEqual({ kind: "srgb", value: "#abcdef" });
    expect(store.read().masters[0]).toEqual(before.masters[0]);

    store.undo();
    expect(store.read().masters).toEqual(before.masters);
    store.undo();
    expect(store.read().themes).toEqual(before.themes);
  });

  it("edits the deck's own master while no slide is known", () => {
    open(twoMasters());
    expect(screen.getByText("One")).toBeTruthy();
  });
});
