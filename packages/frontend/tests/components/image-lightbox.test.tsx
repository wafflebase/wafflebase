import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import {
  ImageLightbox,
  type LightboxItem,
} from "@/components/image-lightbox";

const item = (id: string, over: Partial<LightboxItem> = {}): LightboxItem => ({
  id,
  title: `Title ${id}`,
  src: `/img/${id}`,
  ...over,
});

function renderLightbox(items: LightboxItem[], index: number | null) {
  const onIndexChange = vi.fn();
  const utils = render(
    <MemoryRouter>
      <ImageLightbox
        items={items}
        index={index}
        onIndexChange={onIndexChange}
      />
    </MemoryRouter>,
  );
  return { ...utils, onIndexChange };
}

describe("ImageLightbox", () => {
  it("renders nothing while index is null", () => {
    renderLightbox([item("a")], null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("steps with the arrow keys and clamps at both ends", () => {
    const items = [item("a"), item("b"), item("c")];

    const middle = renderLightbox(items, 1);
    expect(screen.getByRole("dialog").textContent).toContain("2 of 3");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowRight" });
    expect(middle.onIndexChange).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowLeft" });
    expect(middle.onIndexChange).toHaveBeenLastCalledWith(0);
    middle.unmount();

    const first = renderLightbox(items, 0);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowLeft" });
    expect(first.onIndexChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Previous image" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(first.onIndexChange).toHaveBeenLastCalledWith(1);
    first.unmount();

    const last = renderLightbox(items, 2);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowRight" });
    expect(last.onIndexChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull();
  });

  it("keeps the image out of HTML5 drag and offers its touch callout", () => {
    renderLightbox([item("a")], 0);
    const img = screen.getByRole("img", { name: "Title a" }) as HTMLImageElement;
    expect(img.draggable).toBe(false);
    expect(img.className).toContain("[-webkit-touch-callout:default]");
  });

  it("closes on Escape and on the close button", () => {
    const { onIndexChange } = renderLightbox([item("a")], 0);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onIndexChange).toHaveBeenLastCalledWith(null);
    onIndexChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onIndexChange).toHaveBeenLastCalledWith(null);
  });

  it("tries fallbackSrc when src fails, then says it couldn't load", () => {
    renderLightbox([item("a", { fallbackSrc: "/thumb/a" })], 0);
    fireEvent.error(screen.getByRole("img", { name: "Title a" }));
    const img = screen.getByRole("img", { name: "Title a" });
    expect(img).toHaveAttribute("src", "/thumb/a");
    fireEvent.error(img);
    expect(screen.queryByRole("img", { name: "Title a" })).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain(
      "This image couldn't be loaded",
    );
  });

  it("routes an in-app Open in place and an external one in a new tab", () => {
    const { onIndexChange, unmount } = renderLightbox(
      [item("a", { openHref: "/f/a" })],
      0,
    );
    const open = screen.getByRole("link", { name: "Open" });
    expect(open).toHaveAttribute("href", "/f/a");
    expect(open).not.toHaveAttribute("target");
    fireEvent.click(open);
    expect(onIndexChange).toHaveBeenLastCalledWith(null);
    unmount();

    renderLightbox([item("b", { openHref: "https://example.com/b.png" })], 0);
    const external = screen.getByRole("link", { name: "Open" });
    expect(external).toHaveAttribute("target", "_blank");
    expect(external).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("has no Open without an openHref", () => {
    renderLightbox([item("a")], 0);
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
  });

  it("keeps its events from bubbling to the component that renders it", () => {
    const onKeyDown = vi.fn();
    const onClick = vi.fn();
    render(
      <MemoryRouter>
        <div onKeyDown={onKeyDown} onClick={onClick}>
          <ImageLightbox
            items={[item("a"), item("b")]}
            index={0}
            onIndexChange={() => {}}
          />
        </div>
      </MemoryRouter>,
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("img", { name: "Title a" }));
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("ImageLightbox touch", () => {
  const stage = () => document.querySelector<HTMLElement>("[data-photo-stage]")!;
  const at = (x: number, y: number) => ({ clientX: x, clientY: y });
  const drag = (from: [number, number], to: [number, number]) => {
    fireEvent.touchStart(stage(), { touches: [at(...from)] });
    fireEvent.touchMove(stage(), { touches: [at(...to)] });
    fireEvent.touchEnd(stage(), { touches: [] });
  };
  const layer = () => screen.getByRole("img").parentElement!;

  it("swipes to the next and previous picture, and down to close", () => {
    const { onIndexChange } = renderLightbox(
      [item("a"), item("b"), item("c")],
      1,
    );
    drag([300, 200], [150, 210]);
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
    drag([100, 200], [250, 210]);
    expect(onIndexChange).toHaveBeenLastCalledWith(0);
    drag([100, 100], [110, 300]);
    expect(onIndexChange).toHaveBeenLastCalledWith(null);
  });

  it("does not step past the last picture", () => {
    const { onIndexChange } = renderLightbox([item("a")], 0);
    drag([300, 200], [100, 200]);
    expect(onIndexChange).not.toHaveBeenCalled();
    expect(layer().style.transform).toBe("");
  });

  it("zooms with two fingers, after which one finger pans instead of stepping", () => {
    const { onIndexChange } = renderLightbox([item("a"), item("b")], 0);
    fireEvent.touchStart(stage(), { touches: [at(100, 200), at(200, 200)] });
    fireEvent.touchMove(stage(), { touches: [at(50, 200), at(250, 200)] });
    fireEvent.touchEnd(stage(), { touches: [] });
    expect(layer().style.transform).toContain("scale(2)");
    drag([300, 200], [100, 200]);
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  it("toggles the zoom on a double tap", () => {
    renderLightbox([item("a")], 0);
    const tap = () => {
      fireEvent.touchStart(stage(), { touches: [at(100, 200)] });
      fireEvent.touchEnd(stage(), { touches: [] });
    };
    tap();
    expect(layer().style.transform).toBe("");
    tap();
    expect(layer().style.transform).toContain("scale(2.5)");
    tap();
    tap();
    expect(layer().style.transform).toBe("");
  });
});
