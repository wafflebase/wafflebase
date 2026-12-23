import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { fetchDocument, fetchDocuments } from "@/api/documents";
import type { Document } from "@/types/documents";
import { ImageViewer } from "@/app/files/image-viewer";
import { ZOOM_SAVE_DEBOUNCE_MS, zoomStorageKey } from "@/app/shared/zoom";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const navigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom",
    );
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("@/api/auth", () => ({
  fetchWithAuth: vi.fn(async () => ({
    ok: true,
    blob: async () => new Blob(["x"], { type: "image/png" }),
  })),
}));
vi.mock("@/api/documents", () => ({
  fetchDocument: vi.fn(),
  fetchDocuments: vi.fn(),
}));
vi.mock("@/api/files", () => ({ fileUrl: () => "/documents/d1/file" }));
const pointer = vi.hoisted(() => ({ coarse: false }));
vi.mock("@/hooks/use-coarse-pointer", () => ({
  useCoarsePointer: () => pointer.coarse,
}));

// jsdom has no object-URL implementation; the viewer only needs a string.
URL.createObjectURL = vi.fn(() => "blob:image");
URL.revokeObjectURL = vi.fn();

/** An image document row, with only the fields the viewer reads spelled out. */
function img(
  id: string,
  title: string,
  folderId: string | null = null,
): Document {
  return { id, title, type: "image", workspaceId: "w1", folderId } as Document;
}

/**
 * Two siblings so ←/→ have somewhere to go. With an empty list `prevId` and
 * `nextId` are undefined and `navigate` is unreachable, which made every
 * arrow-key assertion pass for the wrong reason.
 *
 * Each `describe` sets the data it needs in its own `beforeEach`, after the
 * `vi.clearAllMocks()` in the same hook list. Do not hoist this to a
 * file-level hook: it would then depend on `clearAllMocks` keeping
 * implementations (only `resetAllMocks` drops them), and one edit to the
 * apparently-equivalent reset would empty the list and take the arrow
 * assertions back to passing vacuously.
 */
function mockTwoSiblings() {
  vi.mocked(fetchDocument).mockResolvedValue(img("d1", "cat.png"));
  vi.mocked(fetchDocuments).mockResolvedValue([
    img("d1", "cat.png"),
    img("d2", "dog.png"),
  ]);
}

function renderViewer(
  props: { onClose?: () => void; token?: string } = {},
  overlay: boolean | "tooltip" = false,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/f/d1"]}>
        <ImageViewer documentId="d1" {...props} />
        {/* A real Radix Dialog, so the viewer's open-overlay detection is
            asserted against the library's actual markup rather than a
            hand-written stand-in. Controlled + always open: Esc asks it to
            close but it stays mounted, which is exactly the instant the
            viewer must not act on. */}
        {overlay === true && (
          <Dialog open>
            <DialogContent>
              <DialogTitle>Share</DialogTitle>
            </DialogContent>
          </Dialog>
        )}
        {/* A real sidebar-style nav tooltip: portaled into a Radix popper
            wrapper, and `hidden` because that is how SidebarMenuButton renders
            it on an expanded desktop sidebar. Nothing is on screen, so the
            viewer's keys must keep working. */}
        {overlay === "tooltip" && (
          <TooltipProvider>
            <Tooltip open>
              <TooltipTrigger>Documents</TooltipTrigger>
              <TooltipContent hidden>Documents</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ImageViewer Esc handling (issue #840)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTwoSiblings();
  });

  it("leaves the viewer on Esc", async () => {
    const onClose = vi.fn();
    renderViewer({ onClose });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("ignores Esc while typing — the header rename field uses it to cancel", () => {
    const onClose = vi.fn();
    renderViewer({ onClose });
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    input.remove();
  });

  // The ShareDialog sits in the same header as the viewer, and on mobile so
  // does the sidebar Sheet. Both dismiss on Esc from a document-level
  // listener without stopping propagation, so an unguarded window listener
  // would close the overlay *and* navigate away behind it.
  it("ignores Esc that dismisses an overlay layered over it", () => {
    const onClose = vi.fn();
    const { unmount } = renderViewer({ onClose }, true);
    const dialog = document.querySelector('[role="dialog"]')!;
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    // Arrow keys belong to the overlay too while it is open.
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(navigate).not.toHaveBeenCalled();
    unmount();

    // With no overlay mounted the very same keystroke does leave the viewer,
    // so the guard above is not just suppressing Esc outright.
    renderViewer({ onClose });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // A hovered or focused sidebar nav item opens a Radix tooltip whose content
  // is `hidden` on an expanded sidebar. It mounts a popper wrapper all the
  // same, so treating every wrapper as an open overlay left Esc and the arrow
  // keys dead with nothing visible to explain it.
  it("still handles keys while an invisible nav tooltip is mounted", () => {
    const onClose = vi.fn();
    renderViewer({ onClose }, "tooltip");
    expect(
      document.querySelector("[data-radix-popper-content-wrapper]"),
    ).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The arrows are the other half of what a hovered nav item used to kill,
  // and they fail differently: Esc has `onClose` to observe, while prev/next
  // needs a populated neighbour list before `navigate` is reachable at all.
  it("still navigates with the arrows while that tooltip is mounted", async () => {
    renderViewer({ onClose: vi.fn() }, "tooltip");
    await waitFor(() =>
      expect(
        document.querySelector("[data-radix-popper-content-wrapper]"),
      ).not.toBeNull(),
    );

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/f/d2"));
  });

  // The share mount passes a token and no `onClose`: an anonymous viewer has
  // no documents list, so Esc must stay inert rather than navigate anywhere.
  it("does nothing on Esc for a share-link viewer, which has no list", () => {
    // jsdom reports an exception thrown inside a listener as a window
    // `error` event rather than rethrowing out of dispatchEvent, so the
    // missing-`onClose` guard has to be asserted through that channel — an
    // `expect(...).not.toThrow()` around the dispatch would pass either way.
    const onError = vi.fn();
    window.addEventListener("error", onError);
    renderViewer({ token: "share-token" });
    fireEvent.keyDown(window, { key: "Escape" });
    window.removeEventListener("error", onError);
    expect(onError).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("ImageViewer prev/next scope", () => {
  // No shared default here: every test below states its own folder layout,
  // which is the thing under test.
  beforeEach(() => vi.clearAllMocks());

  // Neighbours used to be every image in the workspace. An image opened from
  // a folder would then step into images the user was not browsing, and the
  // back button afterwards returns to *that* image's folder — a list the user
  // never opened.
  it("walks only the images in the same folder", async () => {
    vi.mocked(fetchDocument).mockResolvedValue(img("d1", "a.png", "f1"));
    vi.mocked(fetchDocuments).mockResolvedValue([
      img("d1", "a.png", "f1"),
      // Sorts between the two folder images, so an unscoped list would reach
      // it first and the assertion below could not pass by accident.
      img("d2", "b.png", null),
      img("d3", "c.png", "f1"),
    ]);

    renderViewer({ onClose: vi.fn() });
    await waitFor(() =>
      expect(document.querySelector('[aria-label="Next image"]')).not.toBeNull(),
    );

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/f/d3"));
  });

  it("walks the root images from a root image, not the foldered ones", async () => {
    vi.mocked(fetchDocument).mockResolvedValue(img("d2", "b.png", null));
    vi.mocked(fetchDocuments).mockResolvedValue([
      img("d1", "a.png", "f1"),
      img("d2", "b.png", null),
      img("d3", "c.png", "f1"),
      img("d4", "d.png", null),
    ]);

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={["/f/d2"]}>
          <ImageViewer documentId="d2" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(document.querySelector('[aria-label="Next image"]')).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/f/d4"));
    // The root image is the first of its own list, so there is no previous.
    expect(document.querySelector('[aria-label="Previous image"]')).toBeNull();
  });
});

/**
 * Zoom (F15): the image is sized by width/height inside a scroller rather
 * than CSS-transformed, so every edge of a zoomed image can be scrolled to.
 * Fit is the opening view; 100% is the image's natural pixels.
 */
describe("ImageViewer zoom", () => {
  const VIEW_W = 1000;
  const VIEW_H = 800;
  let restore: Array<() => void> = [];

  /** Give jsdom elements a size it never computes on its own. */
  function stubSize(proto: object, prop: string, value: number) {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    Object.defineProperty(proto, prop, { configurable: true, get: () => value });
    restore.push(() => {
      if (desc) Object.defineProperty(proto, prop, desc);
      else delete (proto as Record<string, unknown>)[prop];
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockTwoSiblings();
    stubSize(HTMLElement.prototype, "clientWidth", VIEW_W);
    stubSize(HTMLElement.prototype, "clientHeight", VIEW_H);
  });

  afterEach(() => {
    for (const undo of restore.reverse()) undo();
    restore = [];
    vi.useRealTimers();
  });

  /** Render, then let the image "load" at its natural size. */
  async function loadImage(
    natural: { width: number; height: number },
    props: { token?: string } = {},
  ) {
    renderViewer({ onClose: vi.fn(), ...props });
    const img = await screen.findByRole("img");
    Object.defineProperty(img, "naturalWidth", { value: natural.width });
    Object.defineProperty(img, "naturalHeight", { value: natural.height });
    fireEvent.load(img);
    return img as HTMLImageElement;
  }

  const pill = () => screen.getByTestId("image-zoom-level");

  it("opens at Fit, sized by width and height rather than a transform", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    expect(img.style.width).toBe("1000px");
    expect(img.style.height).toBe("500px");
    expect(img.style.transform).toBe("");
    expect(pill().textContent).toBe("Fit · 50%");
  });

  it("never enlarges a small image to fit", async () => {
    const img = await loadImage({ width: 200, height: 100 });
    expect(img.style.width).toBe("200px");
    expect(pill().textContent).toBe("Fit · 100%");
  });

  it("is not a drag source on touch, and keeps the touch Save Image callout", async () => {
    pointer.coarse = true;
    try {
      const img = await loadImage({ width: 2000, height: 1000 });
      // A held finger would otherwise lift the image as an HTML5 drag, which
      // fights the one-finger pan the scroller owns.
      expect(img.draggable).toBe(false);
      // The app turns the touch callout off app-wide; on the viewer's own
      // image, saving it is exactly what a hold should offer.
      expect(img.className).toContain("[-webkit-touch-callout:default]");
    } finally {
      pointer.coarse = false;
    }
  });

  it("stays a drag source for a mouse, to drag out to another app", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    expect(img.draggable).toBe(true);
  });

  // `safe` centring: an image larger than the viewport overflows to the
  // end only, so its start edge is never pushed out of scroll reach.
  it("centres the image with safe alignment in a scroller", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    const scroller = img.parentElement!;
    expect(scroller.className).toContain("overflow-auto");
    expect(scroller.className).toContain("justify-center-safe");
    expect(scroller.className).toContain("items-center-safe");
  });

  it("steps the shared ladder from the fit scale", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(pill().textContent).toBe("67%");
    expect(img.style.width).toBe("1340px");
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(pill().textContent).toBe("25%");
  });

  it("goes from Fit to natural pixels and back from the level pill", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    fireEvent.click(pill());
    expect(pill().textContent).toBe("100%");
    expect(img.style.width).toBe("2000px");
    // Any absolute level returns to Fit.
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(pill());
    expect(pill().textContent).toBe("Fit · 50%");
  });

  it("zooms on ctrl+wheel without zooming the page, and shows the level", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    const wheel = new WheelEvent("wheel", {
      deltaY: -10,
      ctrlKey: true,
      clientX: 500,
      clientY: 400,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      img.parentElement!.dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(true);
    expect(pill().textContent).toBe("55%");
    expect(screen.getByRole("status").textContent).toBe("Zoom 55%");
  });

  it("follows Mod+= and returns to Fit on Mod+0", async () => {
    await loadImage({ width: 2000, height: 1000 });
    const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
    const mod = isApple ? { metaKey: true } : { ctrlKey: true };
    fireEvent.keyDown(window, { key: "=", code: "Equal", ...mod });
    expect(pill().textContent).toBe("67%");
    fireEvent.keyDown(window, { key: "0", code: "Digit0", ...mod });
    expect(pill().textContent).toBe("Fit · 50%");
  });

  it("zooms on a two-finger pinch", async () => {
    const img = await loadImage({ width: 2000, height: 1000 });
    const scroller = img.parentElement!;
    expect(scroller.style.touchAction).toBe("pan-x pan-y");
    const at = (...p: Array<[number, number]>) =>
      p.map(([clientX, clientY]) => ({ clientX, clientY }));
    fireEvent.touchStart(scroller, { touches: at([400, 400], [600, 400]) });
    act(() => {
      fireEvent.touchMove(scroller, { touches: at([300, 400], [700, 400]) });
    });
    expect(pill().textContent).toBe("100%");
  });

  it("remembers the level per image, under the share token for a link", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await loadImage({ width: 2000, height: 1000 }, { token: "tok" });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    act(() => {
      vi.advanceTimersByTime(ZOOM_SAVE_DEBOUNCE_MS);
    });
    expect(
      localStorage.getItem(zoomStorageKey("image", "tok", "desktop")),
    ).toBe("0.67");
  });
});

/**
 * Anchored zoom: a wheel or pinch keeps the image point under the pointer
 * still. jsdom has no layout, so the image's box is modelled from its
 * inline size and the scroller's offsets (a start-aligned, overflowing
 * image whose left/top move opposite to the scroll).
 */
describe("ImageViewer anchored zoom", () => {
  let restore: Array<() => void> = [];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockTwoSiblings();
    for (const [prop, value] of [
      ["clientWidth", 1000],
      ["clientHeight", 800],
    ] as const) {
      const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
      Object.defineProperty(HTMLElement.prototype, prop, {
        configurable: true,
        get: () => value,
      });
      restore.push(() => {
        if (desc) Object.defineProperty(HTMLElement.prototype, prop, desc);
      });
    }
  });

  afterEach(() => {
    for (const undo of restore.reverse()) undo();
    restore = [];
  });

  /** Load a 2000×1000 image at 100% with a modelled layout. */
  async function loadAtActualSize() {
    renderViewer({ onClose: vi.fn() });
    const img = (await screen.findByRole("img")) as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: 2000 });
    Object.defineProperty(img, "naturalHeight", { value: 1000 });
    fireEvent.load(img);
    const scroller = img.parentElement!;
    const scroll = { left: 0, top: 0 };
    Object.defineProperty(scroller, "scrollLeft", {
      configurable: true,
      get: () => scroll.left,
      set: (v: number) => (scroll.left = v),
    });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scroll.top,
      set: (v: number) => (scroll.top = v),
    });
    img.getBoundingClientRect = () =>
      ({
        left: -scroll.left,
        top: -scroll.top,
        width: parseFloat(img.style.width),
        height: parseFloat(img.style.height),
      }) as DOMRect;
    fireEvent.click(screen.getByTestId("image-zoom-level"));
    expect(img.style.width).toBe("2000px");
    return { img, scroller, scroll };
  }

  const at = (...p: Array<[number, number]>) =>
    p.map(([clientX, clientY]) => ({ clientX, clientY }));

  // The spot under the fingers' previous midpoint must land under their
  // new one: the pinch zooms AND pans. Anchoring at the new midpoint alone
  // undid the pan in the layout pass that follows it.
  it("pans with the fingers while a pinch zooms", async () => {
    const { img, scroller, scroll } = await loadAtActualSize();
    fireEvent.touchStart(scroller, { touches: at([400, 400], [600, 400]) });
    act(() => {
      // Spread 2× while the midpoint travels 50px left (500 → 450).
      fireEvent.touchMove(scroller, { touches: at([250, 400], [650, 400]) });
    });
    expect(img.style.width).toBe("4000px");
    // Image x 500 (a quarter in) was under x 500; at 4000px it sits at 1000
    // and must now be under x 450.
    expect(scroll.left).toBe(550);
    expect(scroll.top).toBe(400);
  });

  // A wheel past the range end changes nothing, so its anchor must not
  // linger and re-scroll the next change made from a button.
  it("drops the anchor of a wheel that hit the range end", async () => {
    const { img, scroller, scroll } = await loadAtActualSize();
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    for (let i = 0; i < 6; i++) fireEvent.click(zoomIn);
    expect(img.style.width).toBe("16000px");
    act(() => {
      scroller.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: -10,
          ctrlKey: true,
          clientX: 500,
          clientY: 400,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(img.style.width).toBe("8000px");
    expect(scroll.left).toBe(0);
    expect(scroll.top).toBe(0);
  });
});
