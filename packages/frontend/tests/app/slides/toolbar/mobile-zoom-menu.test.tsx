import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SlidesStore } from "@wafflebase/slides";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FIT_ZOOM } from "@/app/shared/zoom/zoom-controller";
import { createSlidesZoomController } from "@/app/slides/slides-zoom";
import { MobileSlidesToolbar } from "@/app/slides/toolbar/mobile-toolbar";
import { getToolbarState } from "@/app/slides/toolbar/state";

/**
 * The phone toolbar has no room for the zoom dropdown, so its ⋮ menu
 * carries the zoom levels: Fit (with its effective scale) and the presets
 * this device's range allows.
 */
function stubStore(): SlidesStore {
  return {
    canUndo: () => false,
    canRedo: () => false,
    undo: () => {},
    redo: () => {},
    read: () => ({ slides: [] }),
  } as unknown as SlidesStore;
}

function renderBar(controller: ReturnType<typeof createSlidesZoomController> | null) {
  const store = stubStore();
  return render(
    <TooltipProvider>
      <MobileSlidesToolbar
        editor={null}
        store={store}
        state={getToolbarState(null, store)}
        onImagePick={() => {}}
        zoomController={controller}
      />
    </TooltipProvider>,
  );
}

async function openMore() {
  await userEvent.click(screen.getByRole("button", { name: "More slide options" }));
  return screen.findByRole("menu");
}

describe("MobileSlidesToolbar zoom entry", () => {
  it("lists Fit with its scale and the device's presets, current one checked", async () => {
    const c = createSlidesZoomController(undefined, { min: 0.1, max: 0.82 });
    c.setFitScale(0.2);
    renderBar(c);
    const menu = await openMore();
    const group = within(menu).getByRole("group", { name: "Zoom" });
    const radios = within(group).getAllByRole("menuitemradio");
    expect(radios.map((r) => r.textContent)).toEqual([
      "Fit · 20%",
      "10%",
      "25%",
      "50%",
      "67%",
      "75%",
    ]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
  });

  it("sets the picked level", async () => {
    const c = createSlidesZoomController();
    renderBar(c);
    let menu = await openMore();
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "50%" }));
    expect(c.get()).toBe(0.5);

    menu = await openMore();
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: /^Fit/ }));
    expect(c.get()).toBe(FIT_ZOOM);
  });

  it("is absent without a controller", async () => {
    renderBar(null);
    const menu = await openMore();
    expect(within(menu).queryByRole("group", { name: "Zoom" })).toBeNull();
  });
});
