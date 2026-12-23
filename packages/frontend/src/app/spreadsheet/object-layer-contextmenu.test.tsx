import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { Spreadsheet } from "@wafflebase/sheets";
import type { SpreadsheetDocument } from "@/types/worksheet";
import { ImageObjectLayer } from "./image-object-layer";
import { ShapeObjectLayer } from "./shape-object-layer";

const loaded = vi.hoisted(() => ({ img: null as HTMLImageElement | null }));
vi.mock("./image-cache", () => ({
  resolveImageSrc: (src: string) => src,
  getOrLoadImage: () => loaded.img,
}));
vi.mock("./shape-canvas", () => ({ ShapeCanvas: () => null }));

const rect = { left: 0, top: 0, width: 800, height: 600 };
const spreadsheet = {
  getZoom: () => 1,
  getGridViewportRect: () => rect,
  getScrollableGridViewportRect: () => rect,
  getCellRectInScrollableViewport: () => ({ left: 10, top: 10, width: 100, height: 20 }),
} as unknown as Spreadsheet;

const base = { anchor: "B2", offsetX: 0, offsetY: 0, width: 50, height: 50 };
const root = {
  sheets: {
    t1: {
      images: { img1: { ...base, id: "img1", src: "x.png" } },
      shapes: { shp1: { ...base, id: "shp1", element: {} } },
    },
  },
} as unknown as SpreadsheetDocument;

const layerProps = {
  spreadsheet,
  root,
  tabId: "t1",
  readOnly: false,
  renderVersion: 0,
};

afterEach(() => {
  cleanup();
  loaded.img = null;
});

// Android opens the cell menu on a held object through a native
// `contextmenu`; a touch press selects nothing, so the hold must select the
// held object before the menu around the layer reads the selection.
describe("object hold before the cell menu", () => {
  it.each([
    ["placeholder", false],
    ["loaded image", true],
  ])("selects the held image (%s)", (_label, isLoaded) => {
    if (isLoaded) loaded.img = document.createElement("img");
    const onSelectImage = vi.fn();
    const { container } = render(
      <ImageObjectLayer
        {...layerProps}
        selectedImageId="other"
        onSelectImage={onSelectImage}
        onUpdateImage={vi.fn()}
        onDeleteImage={vi.fn()}
      />,
    );
    const target = isLoaded
      ? container.querySelector("img")!
      : container.querySelector(".bg-muted")!;
    fireEvent.contextMenu(target);
    expect(onSelectImage).toHaveBeenCalledWith("img1");
  });

  it("selects the held shape", () => {
    const onSelectShape = vi.fn();
    const { container } = render(
      <ShapeObjectLayer
        {...layerProps}
        selectedShapeId={null}
        onSelectShape={onSelectShape}
        onUpdateShape={vi.fn()}
        onDeleteShape={vi.fn()}
      />,
    );
    fireEvent.contextMenu(container.querySelector("[data-sheet-shape]")!);
    expect(onSelectShape).toHaveBeenCalledWith("shp1");
  });
});
