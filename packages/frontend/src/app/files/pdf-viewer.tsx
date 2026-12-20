import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  isEditableTarget,
  isImeKeyEvent,
  matchesCombo,
} from "@wafflebase/core/keymap";
import { applyTextLayerBox, textLayerBox } from "./pdf-text-layer.ts";
import { HttpError, userFacingError } from "@/api/http-error";
import { WaffleLogo } from "@/components/waffle-logo";
import { filesMessages } from "@/app/files/messages";
import {
  FIT_ZOOM,
  ZOOM_RANGES,
  ZoomControl,
  ZoomToast,
  createZoomController,
  usePersistedZoom,
  usePinchZoom,
  useWheelZoom,
  useZoomShortcuts,
  type PinchPan,
  type ZoomAnchor,
} from "@/app/shared/zoom";
import {
  anchorScrollDelta,
  captureZoomAnchor,
  type ScrollZoomAnchor,
} from "@/app/shared/zoom/zoom-anchor";
// Use the legacy build: it ships polyfills (e.g. `Uint8Array.prototype.toHex`,
// which pdf.js calls when computing document fingerprints during
// getDocument()). The modern build assumes those TC39 APIs exist and throws
// "a.toHex is not a function" on browsers below Chrome ~140 / Safari 18.2 /
// Firefox 133, breaking PDF loading entirely.
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { shouldRaster } from "./pdf-raster";

// Cap page width so pages don't grow unreadably wide on large viewports.
const MAX_PAGE_WIDTH = 1000;
// The page column's horizontal padding (`px-4`), each side.
const COLUMN_PAD_X = 16;
// CSS px per PDF point: a page at 100% is its printed size on a 96dpi screen,
// the convention pdf.js's own viewer uses.
const CSS_PX_PER_PT = 96 / 72;
// Raster ceiling in device pixels per page canvas (pdf.js's viewer default).
// A Letter page at 400% on a 2× screen would otherwise ask for ~55M pixels;
// past this the bitmap is CSS-upscaled slightly instead of exhausting memory.
const MAX_CANVAS_PIXELS = 16_777_216;
// Rasterize a page once it comes within this margin of the viewport, so
// scrolling reveals sharp pages without rendering the whole document upfront.
const PREFETCH_MARGIN = "600px 0px";

type PageDim = { width: number; height: number };

/** `page`'s CSS width at an absolute `zoom` (1 = 100%). */
function pageCssWidth(page: PageDim, zoom: number): number {
  return page.width * CSS_PX_PER_PT * zoom;
}

/**
 * The scale Fit width shows `page` at in a viewer `viewWidth` wide: the
 * column's width (capped at {@link MAX_PAGE_WIDTH}) minus its padding, over
 * the page's natural CSS width.
 */
function pdfFitScale(page: PageDim, viewWidth: number): number | null {
  const natural = pageCssWidth(page, 1);
  const fitted = Math.min(viewWidth, MAX_PAGE_WIDTH) - 2 * COLUMN_PAD_X;
  if (!(natural > 0) || !(fitted > 0)) return null;
  return fitted / natural;
}

/**
 * The page under `clientY` in `scroller`, or the nearest one when the
 * point is in the gap between two — the page a wheel or pinch zooms about.
 */
function pageAt(scroller: HTMLElement, clientY: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestDist = Infinity;
  for (const el of scroller.querySelectorAll<HTMLElement>("[data-pdf-page]")) {
    const r = el.getBoundingClientRect();
    const dist =
      clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
    if (dist < bestDist) {
      best = el;
      bestDist = dist;
    }
    if (dist === 0) break;
  }
  return best;
}
// Structural subset of pdf.js's RenderTask (avoids depending on the exported
// type name across versions).
type RenderTaskLike = { promise: Promise<void>; cancel: () => void };
// Structural subset of pdf.js's TextLayer, for the same reason.
type TextLayerLike = { render: () => Promise<unknown>; cancel: () => void };
// The lazily-loaded pdf.js module. Loaded once by `PdfViewer` and handed to
/**
 * Where PageUp/PageDown/Home/End land in `scroller`: the top of the next or
 * previous page (PageUp first returns to the top of a page scrolled into),
 * or of the first or last page. Null when there is nowhere to go.
 */
function pageJumpTarget(
  scroller: HTMLElement,
  key: "PageUp" | "PageDown" | "Home" | "End",
): number | null {
  const pages = Array.from(
    scroller.querySelectorAll<HTMLElement>("[data-pdf-page]"),
  );
  if (pages.length === 0) return null;
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const tops = pages.map((p) => p.getBoundingClientRect().top - origin);
  if (key === "Home") return tops[0];
  if (key === "End") return tops[tops.length - 1];
  const at = scroller.scrollTop;
  // A pixel of slack absorbs sub-pixel layout, so a page whose top sits at
  // the viewport's top counts as the current one, not the one above.
  if (key === "PageDown") return tops.find((t) => t > at + 1) ?? null;
  const above = tops.filter((t) => t < at - 1);
  return above.length ? above[above.length - 1] : null;
}

// every page, rather than re-imported per page: `await import()` of the same
// specifier from N pages at once is N concurrent resolutions of one module.
type PdfjsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");


/**
 * Fetch the PDF while reporting download progress. Streams the body when the
 * server provides `Content-Length`; otherwise falls back to a single read and
 * reports indeterminate progress (`null`).
 */
async function fetchPdf(
  url: string,
  onProgress: (fraction: number | null) => void,
): Promise<ArrayBuffer> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new HttpError(filesMessages().pdf.loadFailed, res.status);
  const total = Number(res.headers?.get?.("Content-Length")) || 0;
  if (!res.body || !total) {
    onProgress(null);
    return res.arrayBuffer();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(1, received / total));
  }
  const out = new Uint8Array(received);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out.buffer;
}

/**
 * Renders a PDF read-only, fit to the container width. `pdfjs-dist` (the large
 * engine) is imported dynamically so it stays in its own lazy chunk, off the
 * main bundle and clear of the frontend chunk gate.
 *
 * Layout reflows instantly via CSS (aspect-ratio placeholders + `width:100%`
 * canvases), so window resizes and sidebar collapse/expand feel immediate;
 * pages are rasterized lazily as they scroll into view and re-sharpened in the
 * background when their display width grows.
 */
export function PdfViewer({
  fileUrl,
  renderPageOverlay,
  onActivePageChange,
  onDocumentLoaded,
  zoomDocId,
}: {
  fileUrl: string;
  renderPageOverlay?: (pageIndex: number) => React.ReactNode;
  onActivePageChange?: (pageIndex: number) => void;
  /** The parsed document, once, so a caller can reuse it (the list preview)
   *  instead of downloading the file again. */
  onDocumentLoaded?: (pdf: PDFDocumentProxy) => void;
  /**
   * Whose zoom to remember: the document id, or a share link's token.
   * Omitted, the zoom works but is not remembered.
   */
  zoomDocId?: string;
}) {
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  // Read through a ref so a new callback identity never reloads the file.
  const onDocumentLoadedRef = useRef(onDocumentLoaded);
  useEffect(() => {
    onDocumentLoadedRef.current = onDocumentLoaded;
  });
  const pdfjsRef = useRef<PdfjsModule | null>(null);
  // The getDocument() loading task owns teardown (destroy) — the resolved
  // document proxy does not expose it in every pdf.js version.
  const loadingTaskRef = useRef<{ destroy?: () => Promise<void> } | null>(null);
  const [pages, setPages] = useState<PageDim[]>([]);
  const [progress, setProgress] = useState<number | null>(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [errorMsg, setErrorMsg] = useState("");
  const scrollerRef = useRef<HTMLDivElement>(null);

  // Zoom: Fit width (the opening view and `Mod+0`) is the layout the viewer
  // always had; an absolute level sizes each page from its natural width.
  // One controller per file, so a different PDF opens at its own level.
  const zoom = useMemo(
    () => createZoomController({ range: ZOOM_RANGES.pdf, supportsFit: true }),
    // The dep is the identity of the file, not an input to the factory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fileUrl],
  );
  usePersistedZoom(zoom, { docType: "pdf", docId: zoomDocId });
  useZoomShortcuts(zoom);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => zoom.subscribe(rerender), [zoom]);
  const level = zoom.get();

  // Report what Fit width shows the first page at, so Fit reads
  // `Fit width · 119%` and a step from Fit starts at the size on screen.
  const firstPage = pages[0];
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !firstPage) return;
    const measure = () =>
      zoom.setFitScale(pdfFitScale(firstPage, scroller.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [zoom, firstPage]);

  // A wheel or pinch holds the point under the pointer still: record where
  // it sits on its page before the level changes, then scroll that spot
  // back under the pointer once the new page sizes have laid out.
  const pendingAnchor = useRef<{ page: number; anchor: ScrollZoomAnchor } | null>(
    null,
  );
  // A pinch also pans: the spot under the previous midpoint lands under the
  // new one.
  const zoomAbout = (
    factor: number,
    at: ZoomAnchor,
    source: "wheel" | "pinch",
    pan: PinchPan = { dx: 0, dy: 0 },
  ) => {
    const scroller = scrollerRef.current;
    const from = { clientX: at.clientX - pan.dx, clientY: at.clientY - pan.dy };
    const page = scroller ? pageAt(scroller, from.clientY) : null;
    const before = zoom.get();
    pendingAnchor.current = page
      ? {
          page: Number(page.dataset.pdfPage),
          anchor: {
            ...captureZoomAnchor(page.getBoundingClientRect(), from),
            clientX: at.clientX,
            clientY: at.clientY,
          },
        }
      : null;
    zoom.set(zoom.effective() * factor, source);
    // No new level (a range end): no layout pass will consume the anchor,
    // so drop it rather than let it re-scroll the next shortcut or menu
    // zoom, and apply the pan directly.
    if (zoom.get() === before || !pendingAnchor.current) {
      pendingAnchor.current = null;
      if (scroller) {
        scroller.scrollLeft -= pan.dx;
        scroller.scrollTop -= pan.dy;
      }
    }
  };
  useLayoutEffect(() => {
    const pending = pendingAnchor.current;
    pendingAnchor.current = null;
    const scroller = scrollerRef.current;
    if (!pending || !scroller) return;
    const page = scroller.querySelector<HTMLElement>(
      `[data-pdf-page="${pending.page}"]`,
    );
    if (!page) return;
    const { dx, dy } = anchorScrollDelta(page.getBoundingClientRect(), pending.anchor);
    scroller.scrollLeft += dx;
    scroller.scrollTop += dy;
  }, [level]);
  const ready = status === "ready";
  useWheelZoom(scrollerRef, (factor, at) => zoomAbout(factor, at, "wheel"), {
    enabled: status !== "error",
  });
  usePinchZoom(scrollerRef, {
    enabled: status !== "error",
    // Two fingers also pan, so a pinch can travel along the page.
    onPinch: (factor, mid, pan) => zoomAbout(factor, mid, "pinch", pan),
  });

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setProgress(0);
    setPages([]);
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        pdfjsRef.current = pdfjs;

        const data = await fetchPdf(fileUrl, (p) => {
          if (!cancelled) setProgress(p);
        });
        if (cancelled) return;
        // cMapUrl/standardFontDataUrl point at pdf.js's bundled assets,
        // served by the `pdfjs-assets` Vite plugin. Without them, CID-keyed
        // fonts (e.g. CJK PDFs) render blank and non-embedded standard fonts
        // fall back incorrectly.
        const loadingTask = pdfjs.getDocument({
          data,
          cMapUrl: "/pdfjs/cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/pdfjs/standard_fonts/",
        });
        loadingTaskRef.current = loadingTask;
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        pdfRef.current = pdf;
        onDocumentLoadedRef.current?.(pdf);

        // Collect natural page dimensions so placeholders reserve correct
        // space (and the scrollbar is accurate) before any raster.
        const dims: PageDim[] = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const page = await pdf.getPage(n);
          if (cancelled) return;
          const vp = page.getViewport({ scale: 1 });
          dims.push({ width: vp.width, height: vp.height });
        }
        if (cancelled) return;
        setPages(dims);
        setStatus("ready");
      } catch (e) {
        if (!cancelled) {
          // pdf.js rejects with parser text ("Invalid PDF structure"), which
          // is not written for a reader — only an HTTP refusal is shown as is.
          setErrorMsg(userFacingError(e, filesMessages().pdf.loadFailed));
          setStatus("error");
        }
      }
    })();
    return () => {
      cancelled = true;
      pdfRef.current = null;
      pdfjsRef.current = null;
      // Release the pdf.js document + worker transport and cached page bitmaps
      // via the loading task; otherwise each fileUrl change / unmount leaks
      // them. Guard the method — some pdf.js versions omit it.
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task && typeof task.destroy === "function") {
        void task.destroy().catch(() => undefined);
      }
    };
  }, [fileUrl]);

  // Take focus once the pages are in, so PageDown and the arrows scroll the
  // document straight away — but never from something the user is already
  // in (the title field, a comment box).
  useEffect(() => {
    if (status !== "ready") return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    scrollerRef.current?.focus({ preventScroll: true });
  }, [status]);

  // PageUp/PageDown step a page at a time, Home/End go to the first or last
  // page; the arrows keep the native fine scroll. Only bare keys, and never
  // from a text field (a comment composer drawn over a page).
  const onPagesKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || isImeKeyEvent(e.nativeEvent)) return;
    if (isEditableTarget(e.target)) return;
    const key = (["PageUp", "PageDown", "Home", "End"] as const).find((k) =>
      matchesCombo(e, { key: k }),
    );
    const scroller = scrollerRef.current;
    if (!key || !scroller) return;
    const top = pageJumpTarget(scroller, key);
    e.preventDefault();
    if (top !== null) scroller.scrollTo({ top });
  };

  if (status === "error") {
    return <div className="p-8 text-center text-destructive">{errorMsg}</div>;
  }

  const fit = level === FIT_ZOOM;

  // The zoom control and readout float over the pages, outside the
  // scroller, so they stay put while the document scrolls under them.
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scrollerRef}
        className="relative flex-1 overflow-auto bg-muted/30 outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
        // Names the element that actually scrolls, so a consumer can bring a
        // page into view without reaching through the viewer's class names.
        data-pdf-viewport=""
        data-testid="pdf-pages"
        // Focusable so the keyboard can scroll it (WCAG 2.1.1).
        tabIndex={0}
        role="region"
        aria-label={filesMessages().pdf.pages}
        onKeyDown={onPagesKeyDown}
        // One finger keeps native scrolling; the two-finger pinch is ours.
        style={{ touchAction: "pan-x pan-y" }}
      >
        {status === "loading" && <LoadingOverlay progress={progress} />}
        {/*
          The page column. At Fit width it is the viewer's width capped at
          MAX_PAGE_WIDTH and the pages fill it. At an absolute level it is as
          wide as the widest page and never narrower than the viewer, so a
          narrow page centres and a wide one overflows to the right only —
          the left edge of a zoomed page stays in scroll reach.
        */}
        <div
          className={
            fit
              ? "mx-auto flex w-full flex-col items-stretch px-4 py-4"
              : "flex w-max min-w-full flex-col items-center px-4 py-4"
          }
          style={fit ? { maxWidth: MAX_PAGE_WIDTH } : undefined}
        >
          {pages.map((dim, i) => (
            <PdfPageView
              key={i}
              pdfRef={pdfRef}
              pdfjsRef={pdfjsRef}
              pageNumber={i + 1}
              dim={dim}
              width={fit ? undefined : pageCssWidth(dim, level)}
              overlay={renderPageOverlay?.(i)}
              onActive={onActivePageChange ? () => onActivePageChange(i) : undefined}
            />
          ))}
        </div>
      </div>
      {ready && (
        <div className="absolute bottom-4 right-6 z-10 rounded-lg border bg-background p-0.5 shadow-sm">
          <ZoomControl
            controller={zoom}
            fitLabel={filesMessages().pdf.fitWidth}
          />
        </div>
      )}
      <ZoomToast controller={zoom} fitLabel={filesMessages().pdf.fitWidth} />
    </div>
  );
}

/**
 * The one loading indicator that is deliberately not `<Loader />`: pdf.js
 * reports real byte progress, so the mark fills pocket by pocket with the
 * download and the label carries the percentage. When the server sends no
 * length the progress is unknown (`null`) and the mark pours as `Loader`'s
 * does. Size, gap and label match `Loader`, so the two read as one family.
 */
function LoadingOverlay({ progress }: { progress: number | null }) {
  const pct = progress === null ? null : Math.round(progress * 100);
  return (
    <div
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4"
      role="status"
      aria-live="polite"
    >
      <WaffleLogo size={40} motion="pour" progress={progress ?? undefined} />
      <span className="text-sm text-muted-foreground">
        {pct === null
          ? filesMessages().pdf.loading
          : filesMessages().pdf.loadingProgress(pct)}
      </span>
    </div>
  );
}

function PdfPageView({
  pdfRef,
  pdfjsRef,
  pageNumber,
  dim,
  width,
  overlay,
  onActive,
}: {
  pdfRef: React.RefObject<PDFDocumentProxy | null>;
  pdfjsRef: React.RefObject<PdfjsModule | null>;
  pageNumber: number;
  dim: PageDim;
  /** CSS width at an absolute zoom; omitted at Fit width (fills the column). */
  width?: number;
  overlay?: React.ReactNode;
  onActive?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Bitmap width already rendered; used to skip re-raster unless the page grew.
  const rasteredWidthRef = useRef(0);
  // In-flight pdf.js render, so a wider re-raster can cancel it — pdf.js
  // forbids two concurrent render() calls on one canvas.
  const renderTaskRef = useRef<RenderTaskLike | null>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const textLayerTaskRef = useRef<TextLayerLike | null>(null);
  // The text layer is built at most once per page; a resize only rewrites CSS.
  const textLayerStartedRef = useRef(false);
  // Unrotated page box + rotation, captured when the layer is built, so a
  // later resize can re-place it without going back to pdf.js.
  const textGeomRef = useRef<{
    raw: { width: number; height: number };
    rotation: number;
  } | null>(null);
  // `visible` latches: the text layer is built once and kept. `near` tracks
  // the prefetch margin, and only a near page holds a bitmap.
  const [visible, setVisible] = useState(false);
  const [near, setNear] = useState(false);
  const nearRef = useRef(false);
  nearRef.current = near;
  // Read via ref (not an effect dep) so a parent that passes a fresh inline
  // callback each render doesn't tear down and recreate the observer.
  const onActiveRef = useRef(onActive);
  onActiveRef.current = onActive;

  // Rasterize this page at its current display width × device pixel ratio.
  const raster = useCallback(async () => {
    const pdf = pdfRef.current;
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !wrap || !canvas) return;
    const cssWidth = wrap.clientWidth;
    if (cssWidth <= 0) return;
    const cssHeight = (cssWidth * dim.height) / dim.width;
    // Device pixels per CSS pixel, held under the canvas ceiling.
    const dpr = Math.min(
      window.devicePixelRatio || 1,
      Math.sqrt(MAX_CANVAS_PIXELS / (cssWidth * cssHeight)),
    );
    const targetBitmapWidth = Math.round(cssWidth * dpr);
    if (!shouldRaster(targetBitmapWidth, rasteredWidthRef.current)) return;

    // Cancel a still-running render before starting another.
    renderTaskRef.current?.cancel();

    const page = await pdf.getPage(pageNumber);
    // The page may have left range while pdf.js loaded it, and the release
    // effect has already freed its bitmap; drawing now would undo that.
    if (!nearRef.current) return;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (cssWidth * dpr) / base.width });
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    rasteredWidthRef.current = viewport.width;

    const task = page.render({ canvasContext: ctx, viewport });
    renderTaskRef.current = task;
    try {
      await task.promise;
    } catch (e) {
      // A newer, wider raster cancelled this one — expected; ignore it.
      if ((e as { name?: string } | null)?.name !== "RenderingCancelledException") {
        // Genuine render failure: let a later resize retry this page.
        if (rasteredWidthRef.current === viewport.width) {
          rasteredWidthRef.current = 0;
        }
      }
    } finally {
      if (renderTaskRef.current === task) renderTaskRef.current = null;
    }
  }, [pdfRef, pageNumber, dim.width, dim.height]);

  // Re-place the text layer at the current display width. Four style writes,
  // so it runs undebounced on resize while rasterizing stays debounced —
  // selection tracks the layout as immediately as the CSS-scaled canvas does.
  const syncTextLayer = useCallback(() => {
    const el = textLayerRef.current;
    const geom = textGeomRef.current;
    const wrap = wrapRef.current;
    if (!el || !geom || !wrap) return;
    const cssWidth = wrap.clientWidth;
    if (cssWidth <= 0) return;
    applyTextLayerBox(el, textLayerBox(geom.rotation, cssWidth, geom.raw));
  }, []);

  // Overlay one transparent span per text run, so the page can be selected,
  // copied, and found with the browser's own Ctrl/⌘-F. Rendered once at
  // scale 1: pdf.js positions spans as percentages of the unrotated page box,
  // so every later resize is just `--total-scale-factor`.
  //
  // A page with no text content — a scan — yields no spans. That is correct
  // and silent; giving those pages text is OCR's job (docs/design/ocr.md).
  const buildTextLayer = useCallback(async () => {
    const pdf = pdfRef.current;
    const pdfjs = pdfjsRef.current;
    const container = textLayerRef.current;
    if (!pdf || !pdfjs || !container || textLayerStartedRef.current) return;
    // Latch before the first await so a re-entrant call can't double-render.
    textLayerStartedRef.current = true;
    try {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      // `rawDims` is typed as bare `Object` upstream; it is the unrotated
      // viewBox box that TextLayer itself measures spans against.
      const { pageWidth, pageHeight } = viewport.rawDims as {
        pageWidth: number;
        pageHeight: number;
      };
      textGeomRef.current = {
        raw: { width: pageWidth, height: pageHeight },
        rotation: viewport.rotation,
      };
      syncTextLayer();

      const layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport,
      }) as TextLayerLike;
      textLayerTaskRef.current = layer;
      await layer.render();
      // Construction writes `--min-font-size` onto the container, which feeds
      // the span font size; re-place now that it is known.
      syncTextLayer();
    } catch {
      // Non-fatal by design. A malformed text stream — or an environment with
      // no 2D canvas context for glyph measurement, as under jsdom — must
      // still leave a rasterized, readable page behind.
    }
  }, [pdfRef, pdfjsRef, pageNumber, syncTextLayer]);

  // Cancel any in-flight render on unmount so it can't reject after teardown.
  useEffect(() => {
    return () => {
      renderTaskRef.current?.cancel();
      textLayerTaskRef.current?.cancel();
    };
  }, []);

  // Lazy: mark visible when near the viewport (or eagerly where there's no
  // IntersectionObserver, e.g. jsdom).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          setNear(true);
          onActiveRef.current?.();
        } else {
          setNear(false);
        }
      },
      { rootMargin: PREFETCH_MARGIN },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (near) void raster();
  }, [near, raster]);

  // Release the bitmap of a page that left the prefetch margin. Zoom can make
  // one ~64MB, and a document scrolled through at 400% would keep them all;
  // the page re-rasters when it comes back near.
  useEffect(() => {
    if (near) return;
    const canvas = canvasRef.current;
    if (!canvas || rasteredWidthRef.current === 0) return;
    renderTaskRef.current?.cancel();
    canvas.width = 0;
    canvas.height = 0;
    rasteredWidthRef.current = 0;
  }, [near]);

  useEffect(() => {
    if (visible) void buildTextLayer();
  }, [visible, buildTextLayer]);

  // Re-raster when the page grows (window resize, sidebar expand, zoom in) or
  // shrinks far below its bitmap (zoom out). CSS has already reflowed
  // instantly; this only changes bitmap resolution, and only for a near page.
  useEffect(() => {
    if (!visible) return;
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      // Text first and undebounced: it is pure CSS, and a stale text layer is
      // visibly wrong (selection off the glyphs) where a stale raster is only
      // soft.
      syncTextLayer();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (nearRef.current) void raster();
      }, 150);
    });
    ro.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      ro.disconnect();
    };
  }, [visible, raster, syncTextLayer]);

  return (
    <div
      ref={wrapRef}
      // Names the page a DOM node belongs to, so a consumer can resolve a text
      // selection to a page without the viewer knowing what it is for.
      data-pdf-page={pageNumber - 1}
      className={
        width === undefined
          ? "relative my-4 w-full self-center bg-white shadow"
          : "relative my-4 shrink-0 bg-white shadow"
      }
      style={{
        aspectRatio: `${dim.width} / ${dim.height}`,
        width: width === undefined ? undefined : `${width}px`,
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      {/*
        Between the pixels and the pins, and that order is the whole design.
        `PdfCommentLayer`'s root is `pointer-events-none`, so while idle a drag
        falls through to these spans and selects text; its pins sit above and
        stay clickable. While a comment region is being drawn it mounts a
        `pointer-events-auto` capture surface over this layer, which takes the
        drag instead — so both features share the same pixels untouched.
      */}
      <div
        ref={textLayerRef}
        data-testid="pdf-text-layer"
        className="wb-pdf-text-layer"
      />
      {overlay}
    </div>
  );
}
