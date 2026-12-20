import {
  act,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ZOOM_SAVE_DEBOUNCE_MS, zoomStorageKey } from "@/app/shared/zoom";

// The viewer's zoom control carries a tooltip; App.tsx provides the
// provider in the app, so the tests do too.
const render = (ui: ReactElement) =>
  rtlRender(ui, { wrapper: TooltipProvider });

// Holds `getPage` open when set, so a test can move a page out of range
// while its raster is still waiting on pdf.js.
const pageGate = vi.hoisted(() => ({
  wait: null as Promise<void> | null,
  renders: 0,
}));

const streamTextContent = vi.fn();
const textLayerRender = vi.fn();
const textLayerCancel = vi.fn();
// Every TextLayer the viewer constructs, so tests can assert how many pages
// got one and what each was handed.
const textLayerCalls: Array<{ container: HTMLElement }> = [];

vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({
  default: "/pdf.worker.mjs",
}));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => {
  const viewport = {
    width: 612,
    height: 792,
    scale: 1,
    rotation: 0,
    rawDims: { pageWidth: 612, pageHeight: 792, pageX: 0, pageY: 0 },
  };
  const page = {
    getViewport: () => viewport,
    render: () => {
      pageGate.renders += 1;
      return { promise: Promise.resolve(), cancel: vi.fn() };
    },
    streamTextContent,
  };
  return {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 2,
        getPage: async () => {
          if (pageGate.wait) await pageGate.wait;
          return page;
        },
      }),
      destroy: () => Promise.resolve(),
    }),
    TextLayer: class {
      constructor(opts: { container: HTMLElement }) {
        textLayerCalls.push(opts);
      }
      render = textLayerRender;
      cancel = textLayerCancel;
      textDivs: HTMLElement[] = [];
    },
  };
});

const { PdfViewer } = await import("../pdf-viewer.tsx");

beforeEach(() => {
  textLayerCalls.length = 0;
  textLayerRender.mockReset().mockResolvedValue(undefined);
  textLayerCancel.mockReset();
  streamTextContent.mockReset().mockReturnValue({ __stream: true });

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(8),
    })),
  );
  // jsdom has no layout, so a page wrapper measures 0 wide and the layer
  // would be skipped as unmeasurable. Give it a width.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
});

describe("PdfViewer text layer", () => {
  it("builds one selectable text layer per page", async () => {
    render(<PdfViewer fileUrl="/f/1" />);

    await waitFor(() => {
      expect(screen.getAllByTestId("pdf-text-layer")).toHaveLength(2);
    });
    await waitFor(() => expect(textLayerCalls).toHaveLength(2));
    // The layer must be handed the page's streamed text, not re-derived.
    expect(streamTextContent).toHaveBeenCalledTimes(2);
    expect(textLayerRender).toHaveBeenCalledTimes(2);
  });

  it("sizes the layer to the rendered page and carries the render scale", async () => {
    render(<PdfViewer fileUrl="/f/1" />);

    await waitFor(() => expect(textLayerCalls).toHaveLength(2));
    const layer = screen.getAllByTestId("pdf-text-layer")[0]!;

    await waitFor(() => expect(layer.style.width).toBe("1000px"));
    // Spans are positioned in percentages of the page box; this variable is
    // the only thing that scales them to the canvas beside them.
    expect(layer.style.getPropertyValue("--total-scale-factor")).toBe(
      String(1000 / 612),
    );
  });

  it("stacks the text layer above the canvas and below the overlay", async () => {
    render(
      <PdfViewer
        fileUrl="/f/1"
        renderPageOverlay={(i) => <div data-testid={`overlay-${i}`} />}
      />,
    );

    await waitFor(() => expect(textLayerCalls).toHaveLength(2));
    const layer = screen.getAllByTestId("pdf-text-layer")[0]!;
    const siblings = Array.from(layer.parentElement!.children);

    // Order is the whole mechanism: pixels, then selection, then comment pins.
    expect(siblings.findIndex((el) => el.tagName === "CANVAS")).toBeLessThan(
      siblings.indexOf(layer),
    );
    expect(siblings.indexOf(layer)).toBeLessThan(
      siblings.indexOf(screen.getByTestId("overlay-0")),
    );
  });

  it("keeps the page readable when the text layer fails", async () => {
    // A malformed text stream, or an environment with no 2D canvas context
    // for glyph measurement. The document must still open.
    textLayerRender.mockRejectedValue(new Error("no 2d context"));

    render(<PdfViewer fileUrl="/f/1" />);

    await waitFor(() => {
      expect(screen.getByTestId("pdf-pages")).toBeTruthy();
    });
    await waitFor(() => expect(textLayerCalls).toHaveLength(2));
    expect(screen.getAllByTestId("pdf-text-layer")).toHaveLength(2);
  });
});

describe("PdfViewer load failure", () => {
  it("shows a recovery hint, not the raw status, when the fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 502, headers: { get: () => null } })),
    );

    render(<PdfViewer fileUrl="/f/1" />);

    expect(
      await screen.findByText(
        "Couldn't open this PDF. Reload the page to try again.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/502/)).toBeNull();
  });
});

/**
 * PDF zoom (F17): Fit width is today's layout; an absolute level sizes each
 * page from its natural CSS width (PDF points × 96/72), and the existing
 * resize path re-rasters the canvas and re-places the text layer.
 *
 * The mocked page is US Letter (612 × 792 pt = 816 px wide at 100%) in a
 * 1000px viewer, so Fit width is (1000 − 32) / 816 ≈ 119%.
 */
describe("PdfViewer zoom", () => {
  const FIT = (1000 - 32) / 816;
  const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isApple ? { metaKey: true } : { ctrlKey: true };

  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  async function ready() {
    await waitFor(() =>
      expect(document.querySelectorAll("[data-pdf-page]")).toHaveLength(2),
    );
    return Array.from(
      document.querySelectorAll<HTMLElement>("[data-pdf-page]"),
    );
  }

  it("opens at Fit width, the layout it always had", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    const pages = await ready();
    expect(pages[0]!.style.width).toBe("");
    expect(pages[0]!.className).toContain("w-full");
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: `Zoom, Fit width (${Math.round(FIT * 100)}%)`,
        }),
      ).toBeTruthy(),
    );
  });

  it("sizes every page from its natural width at an absolute level", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    const pages = await ready();
    await screen.findByRole("button", { name: /^Zoom, Fit width \(/ });

    // From Fit (≈119%) the next rung up is 125%.
    act(() => {
      fireEvent.keyDown(window, { key: "=", code: "Equal", ...mod });
    });
    expect(pages[0]!.style.width).toBe(`${816 * 1.25}px`);
    expect(pages[1]!.style.width).toBe(`${816 * 1.25}px`);
    expect(screen.getByRole("button", { name: "Zoom, 125%" })).toBeTruthy();
    // The page's aspect ratio still sets its height.
    expect(pages[0]!.style.aspectRatio).toBe("612 / 792");

    act(() => {
      fireEvent.keyDown(window, { key: "0", code: "Digit0", ...mod });
    });
    expect(pages[0]!.style.width).toBe("");
  });

  it("zooms on ctrl+wheel without zooming the page, and shows the level", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    await ready();
    await screen.findByRole("button", { name: /^Zoom, Fit width \(/ });
    const wheel = new WheelEvent("wheel", {
      deltaY: 10,
      ctrlKey: true,
      clientX: 200,
      clientY: 200,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      screen.getByTestId("pdf-pages").dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(true);
    const level = `${Math.round(FIT * Math.exp(-0.1) * 100)}%`;
    expect(screen.getByRole("button", { name: `Zoom, ${level}` })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(`Zoom ${level}`);
  });

  it("zooms on a two-finger pinch over the pages", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    await ready();
    await screen.findByRole("button", { name: /^Zoom, Fit width \(/ });
    const scroller = screen.getByTestId("pdf-pages");
    expect(scroller.style.touchAction).toBe("pan-x pan-y");
    const at = (...p: Array<[number, number]>) =>
      p.map(([clientX, clientY]) => ({ clientX, clientY }));
    fireEvent.touchStart(scroller, { touches: at([100, 100], [200, 100]) });
    act(() => {
      fireEvent.touchMove(scroller, { touches: at([50, 100], [250, 100]) });
    });
    // A 2× spread doubles the fit scale.
    expect(screen.getByRole("button", { name: "Zoom, 237%" })).toBeTruthy();
  });

  it("remembers the level per document", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PdfViewer fileUrl="/f/1" zoomDocId="d1" />);
    await ready();
    await screen.findByRole("button", { name: /^Zoom, Fit width \(/ });
    act(() => {
      fireEvent.keyDown(window, { key: "=", code: "Equal", ...mod });
    });
    act(() => {
      vi.advanceTimersByTime(ZOOM_SAVE_DEBOUNCE_MS);
    });
    expect(localStorage.getItem(zoomStorageKey("pdf", "d1", "desktop"))).toBe(
      "1.25",
    );
  });
});

/**
 * Anchored zoom over the pages. jsdom has no layout, so each page's box is
 * modelled from its inline width and the scroller's offsets: a 16px column
 * pad, pages stacked with a 32px gap, all moving opposite to the scroll.
 */
describe("PdfViewer anchored zoom", () => {
  const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isApple ? { metaKey: true } : { ctrlKey: true };
  const at = (...p: Array<[number, number]>) =>
    p.map(([clientX, clientY]) => ({ clientX, clientY }));

  beforeEach(() => localStorage.clear());

  /** Open at 125% with a modelled layout. */
  async function openAt125() {
    render(<PdfViewer fileUrl="/f/1" />);
    await screen.findByRole("button", { name: /^Zoom, Fit width \(/ });
    const scroller = screen.getByTestId("pdf-pages");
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
    const pages = Array.from(
      document.querySelectorAll<HTMLElement>("[data-pdf-page]"),
    );
    pages.forEach((page, i) => {
      page.getBoundingClientRect = () => {
        const width = parseFloat(page.style.width) || 968;
        const height = (width * 792) / 612;
        return {
          left: 16 - scroll.left,
          top: 16 + i * (height + 32) - scroll.top,
          width,
          height,
          bottom: 16 + i * (height + 32) + height - scroll.top,
        } as DOMRect;
      };
    });
    act(() => {
      fireEvent.keyDown(window, { key: "=", code: "Equal", ...mod });
    });
    expect(pages[0]!.style.width).toBe(`${816 * 1.25}px`);
    return { scroller, scroll, pages };
  }

  // The spot under the fingers' previous midpoint lands under their new
  // one, so a pinch pans as it zooms instead of the layout pass undoing it.
  it("pans with the fingers while a pinch zooms", async () => {
    const { scroller, scroll, pages } = await openAt125();
    fireEvent.touchStart(scroller, { touches: at([100, 100], [200, 100]) });
    act(() => {
      // Spread 2× while the midpoint travels 25px left (150 → 125).
      fireEvent.touchMove(scroller, { touches: at([25, 100], [225, 100]) });
    });
    expect(pages[0]!.style.width).toBe(`${816 * 2.5}px`);
    // Page x (150 − 16) of 1020 → 268 of 2040, now under x 125.
    expect(scroll.left).toBeCloseTo(16 + 268 - 125);
    expect(scroll.top).toBeCloseTo(84);
  });

  it("drops the anchor of a wheel that hit the range end", async () => {
    const { scroller, scroll, pages } = await openAt125();
    for (let i = 0; i < 4; i++) {
      act(() => {
        fireEvent.keyDown(window, { key: "=", code: "Equal", ...mod });
      });
    }
    expect(pages[0]!.style.width).toBe(`${816 * 4}px`);
    act(() => {
      scroller.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: -10,
          ctrlKey: true,
          clientX: 150,
          clientY: 100,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    act(() => {
      fireEvent.keyDown(window, { key: "-", code: "Minus", ...mod });
    });
    expect(pages[0]!.style.width).toBe(`${816 * 3}px`);
    expect(scroll.left).toBe(0);
    expect(scroll.top).toBe(0);
  });
});

/**
 * Zoom makes page bitmaps large (up to the 16-megapixel canvas ceiling), so
 * a page far from the viewport must not keep one: a long document scrolled
 * through at 400% would otherwise hold gigabytes.
 */
describe("PdfViewer page bitmap lifetime", () => {
  type IoCallback = (entries: Array<{ isIntersecting: boolean }>) => void;
  const observers: Array<{ cb: IoCallback; el?: Element }> = [];

  beforeEach(() => {
    observers.length = 0;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private entry: { cb: IoCallback; el?: Element };
        constructor(cb: IoCallback) {
          this.entry = { cb };
          observers.push(this.entry);
        }
        observe(el: Element) {
          this.entry.el = el;
        }
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      {} as unknown as CanvasRenderingContext2D,
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  function pageObserver(index: number) {
    const page = document.querySelectorAll("[data-pdf-page]")[index];
    return observers.find((o) => o.el === page)!;
  }

  it("rasters a page near the viewport and releases it once it leaves", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    await waitFor(() =>
      expect(document.querySelectorAll("[data-pdf-page]")).toHaveLength(2),
    );
    const canvas = document.querySelector<HTMLCanvasElement>(
      "[data-pdf-page='0'] canvas",
    )!;
    await act(async () => pageObserver(0).cb([{ isIntersecting: true }]));
    await waitFor(() => expect(canvas.width).toBeGreaterThan(0));

    await act(async () => pageObserver(0).cb([{ isIntersecting: false }]));
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);

    // Back in range: drawn again, not left blank.
    await act(async () => pageObserver(0).cb([{ isIntersecting: true }]));
    await waitFor(() => expect(canvas.width).toBeGreaterThan(0));
  });

  // The release effect runs while a raster may still be awaiting pdf.js;
  // the raster must not then re-allocate the bitmap just freed.
  it("does not draw a page that left range while its raster was pending", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    await waitFor(() =>
      expect(document.querySelectorAll("[data-pdf-page]")).toHaveLength(2),
    );
    const before = pageGate.renders;
    let open!: () => void;
    pageGate.wait = new Promise<void>((resolve) => {
      open = resolve;
    });
    try {
      await act(async () => pageObserver(0).cb([{ isIntersecting: true }]));
      await act(async () => pageObserver(0).cb([{ isIntersecting: false }]));
      await act(async () => {
        open();
        await pageGate.wait;
      });
      expect(pageGate.renders).toBe(before);
    } finally {
      pageGate.wait = null;
    }
  });
});

describe("PdfViewer keyboard", () => {
  it("takes focus once the pages are in, so the keys scroll it", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    const pages = screen.getByTestId("pdf-pages");
    expect(pages).toHaveAttribute("tabindex", "0");
    expect(pages).toHaveAccessibleName("PDF pages");
    await waitFor(() => expect(document.activeElement).toBe(pages));
  });

  it("steps a page at a time with PageDown / PageUp, and to the ends with Home / End", async () => {
    render(<PdfViewer fileUrl="/f/1" />);
    await waitFor(() =>
      expect(document.querySelectorAll("[data-pdf-page]")).toHaveLength(2),
    );
    const scroller = screen.getByTestId("pdf-pages");
    // jsdom has no layout: page 1 at 0, page 2 at 800, the viewport at 0.
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      top: 0,
    } as DOMRect);
    const [p1, p2] = Array.from(
      document.querySelectorAll<HTMLElement>("[data-pdf-page]"),
    );
    vi.spyOn(p1, "getBoundingClientRect").mockImplementation(
      () => ({ top: 0 - scroller.scrollTop }) as DOMRect,
    );
    vi.spyOn(p2, "getBoundingClientRect").mockImplementation(
      () => ({ top: 800 - scroller.scrollTop }) as DOMRect,
    );
    const scrollTo = vi.fn((opts: ScrollToOptions) => {
      scroller.scrollTop = opts.top ?? 0;
    });
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;

    fireEvent.keyDown(scroller, { key: "PageDown" });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 800 });
    fireEvent.keyDown(scroller, { key: "PageUp" });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0 });
    fireEvent.keyDown(scroller, { key: "End" });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 800 });
    fireEvent.keyDown(scroller, { key: "Home" });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0 });
    // A modified PageDown is not ours.
    scrollTo.mockClear();
    fireEvent.keyDown(scroller, { key: "PageDown", shiftKey: true });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
