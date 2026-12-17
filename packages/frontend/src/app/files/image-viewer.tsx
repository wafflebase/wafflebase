import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/loader";
import { fetchWithAuth } from "@/api/auth";
import { fetchDocument, fetchDocuments } from "@/api/documents";
import { fileUrl } from "@/api/files";
import { filesMessages } from "@/app/files/messages";
import {
  FIT_ZOOM,
  ZOOM_RANGES,
  ZoomToast,
  createZoomController,
  usePersistedZoom,
  usePinchZoom,
  useWheelZoom,
  useZoomShortcuts,
  zoomReadout,
  type PinchPan,
  type ZoomAnchor,
} from "@/app/shared/zoom";
import {
  anchorScrollDelta,
  captureZoomAnchor,
  type ScrollZoomAnchor,
} from "@/app/shared/zoom/zoom-anchor";

/** Float noise allowed when comparing a level with a range end. */
const EPS = 1e-6;

/**
 * The Fit scale for an image of `natural` size in a `view`-sized box:
 * the whole image visible, never enlarged past its own pixels — a small
 * icon stays crisp at 100% rather than blowing up to the window.
 */
function imageFitScale(
  natural: { width: number; height: number },
  view: { width: number; height: number },
): number {
  if (!(natural.width > 0) || !(natural.height > 0)) return 1;
  if (!(view.width > 0) || !(view.height > 0)) return 1;
  return Math.min(1, view.width / natural.width, view.height / natural.height);
}

/**
 * Markup Radix renders for an open dismissable layer: the header's
 * ShareDialog, the mobile sidebar Sheet, the notification Popover, any
 * dropdown/select content. Every one of them closes on Esc from a
 * *document*-level listener and none stops propagation, so an Esc meant for
 * the overlay would otherwise also reach the viewer's key handler and
 * navigate the user out from behind the closing overlay.
 */
const OPEN_OVERLAY_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  // Anything else Radix hosts in a popper (hover card, combobox content).
  // Matched on the *content* element, never the wrapper: the wrapper is also
  // what a tooltip mounts into, and tooltips open on plain hover or keyboard
  // focus — including the sidebar's nav tooltips, which stay invisible on an
  // expanded desktop sidebar (`hidden` on TooltipContent) — so keying off the
  // wrapper would let a hovered nav item silently kill Esc and prev/next.
  // Requiring `data-state="open"` excludes them twice over: a tooltip reports
  // `instant-open`/`delayed-open`, never `open`. It also disarms the guard as
  // soon as a real overlay starts closing, instead of holding it through the
  // exit animation.
  '[data-radix-popper-content-wrapper] > [data-state="open"]:not([data-slot="tooltip-content"])',
].join(",");

function hasOpenOverlay(): boolean {
  return document.querySelector(OPEN_OVERLAY_SELECTOR) !== null;
}

export function ImageViewer({
  documentId,
  token,
  onClose,
  onImageLoaded,
}: {
  documentId: string;
  token?: string;
  /**
   * Hands the downloaded original to the host — `/f/:id` makes a missing
   * list preview from it, so the bytes are not fetched a second time.
   */
  onImageLoaded?: (blob: Blob) => void;
  /**
   * Leaves the viewer for the documents list on Esc. Omitted by the
   * anonymous share-link mount, which has no list to return to.
   */
  onClose?: () => void;
}) {
  const navigate = useNavigate();
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const downloadName = useRef<string>("image");
  const scrollerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(
    null,
  );

  // One controller per image, so prev/next opens the next image at its own
  // remembered level (or Fit) rather than inheriting this one's. Fit is the
  // opening view and `Mod+0`; 100% is the image's natural pixels.
  const zoom = useMemo(
    () => createZoomController({ range: ZOOM_RANGES.image, supportsFit: true }),
    // The deps are the identity of the image, not inputs to the factory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentId, token],
  );
  usePersistedZoom(zoom, { docType: "image", docId: token ?? documentId });
  useZoomShortcuts(zoom);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => zoom.subscribe(rerender), [zoom]);

  // Report the Fit scale for the current box, so Fit reads `Fit · 43%` and
  // a step from Fit starts at the size on screen.
  const measureFit = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !natural) return;
    zoom.setFitScale(
      imageFitScale(natural, {
        width: scroller.clientWidth,
        height: scroller.clientHeight,
      }),
    );
  }, [zoom, natural]);
  useEffect(() => {
    measureFit();
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measureFit);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [measureFit]);

  // A wheel or pinch holds the image point under the pointer still: record
  // it before the level changes, then scroll it back once the new size has
  // laid out (before paint, so the image never visibly jumps). A pinch also
  // pans: the spot under the previous midpoint lands under the new one.
  const pendingAnchor = useRef<ScrollZoomAnchor | null>(null);
  const zoomAbout = (
    factor: number,
    at: ZoomAnchor,
    source: "wheel" | "pinch",
    pan: PinchPan = { dx: 0, dy: 0 },
  ) => {
    const img = imgRef.current;
    const scroller = scrollerRef.current;
    const before = zoom.get();
    pendingAnchor.current = img
      ? {
          ...captureZoomAnchor(img.getBoundingClientRect(), {
            clientX: at.clientX - pan.dx,
            clientY: at.clientY - pan.dy,
          }),
          clientX: at.clientX,
          clientY: at.clientY,
        }
      : null;
    zoom.set(zoom.effective() * factor, source);
    // No new level (a range end): no layout pass will consume the anchor,
    // so drop it rather than let it re-scroll the next button zoom, and
    // apply the pan directly.
    if (zoom.get() === before || !pendingAnchor.current) {
      pendingAnchor.current = null;
      if (scroller) {
        scroller.scrollLeft -= pan.dx;
        scroller.scrollTop -= pan.dy;
      }
    }
  };
  const level = zoom.get();
  useLayoutEffect(() => {
    const anchor = pendingAnchor.current;
    pendingAnchor.current = null;
    const img = imgRef.current;
    const scroller = scrollerRef.current;
    if (!anchor || !img || !scroller) return;
    const { dx, dy } = anchorScrollDelta(img.getBoundingClientRect(), anchor);
    scroller.scrollLeft += dx;
    scroller.scrollTop += dy;
  }, [level]);
  useWheelZoom(scrollerRef, (factor, at) => zoomAbout(factor, at, "wheel"));
  // Two fingers also pan, as they do on any photo viewer.
  usePinchZoom(scrollerRef, {
    onPinch: (factor, mid, pan) => zoomAbout(factor, mid, "pinch", pan),
  });

  // Read through a ref so a new callback identity does not re-download.
  const onImageLoadedRef = useRef(onImageLoaded);
  useEffect(() => {
    onImageLoadedRef.current = onImageLoaded;
  }, [onImageLoaded]);

  // Load the current image bytes via the authed endpoint → object URL. A
  // share token (anonymous viewer) rides along in the URL so the backend's
  // OptionalJwtAuthGuard route can authorize the read without a session.
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    setSrc(null);
    setError(false);
    setNatural(null);
    (async () => {
      try {
        const res = await fetchWithAuth(fileUrl(documentId, token));
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
        onImageLoadedRef.current?.(blob);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId, token]);

  // Workspace prev/next navigation calls fully JWT-gated documents
  // endpoints (no share-token fallback), so an anonymous share viewer
  // can't reach them — disable both queries rather than firing a request
  // that 401s and forces a login redirect. The viewer just sees the image
  // without the arrows.
  const { data: current } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
    staleTime: 5 * 60 * 1000,
    enabled: !token,
  });
  useEffect(() => {
    if (!current?.title) return;
    const ext = current.fileId?.split(".").pop();
    downloadName.current =
      ext && !current.title.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
        ? `${current.title}.${ext}`
        : current.title;
  }, [current?.title, current?.fileId]);

  // Sibling images in the same folder, stably ordered, for prev/next. Scoped
  // to the folder and not just the workspace, so the arrows stay inside the
  // folder this image lives in — stepping into another folder's images would
  // also change where the back button returns to, since that destination is
  // derived from whichever image is on screen.
  const { data: allDocs = [] } = useQuery({
    queryKey: ["documents"],
    queryFn: fetchDocuments,
    enabled: !token,
  });
  const siblings = useMemo(() => {
    if (!current) return [] as string[];
    return allDocs
      .filter(
        (d) =>
          d.type === "image" &&
          d.workspaceId === current.workspaceId &&
          // Absent and null both mean the workspace root.
          (d.folderId ?? null) === (current.folderId ?? null),
      )
      .sort((a, b) =>
        a.title === b.title
          ? String(a.id).localeCompare(String(b.id))
          : a.title.localeCompare(b.title),
      )
      .map((d) => String(d.id));
  }, [allDocs, current]);

  const index = siblings.indexOf(documentId);
  const prevId = index > 0 ? siblings[index - 1] : undefined;
  const nextId =
    index >= 0 && index < siblings.length - 1
      ? siblings[index + 1]
      : undefined;

  const go = useCallback(
    (id?: string) => id && navigate(`/f/${id}`),
    [navigate],
  );

  // Registered in the capture phase on purpose: an overlay can only be
  // recognised as open *before* Radix's own document-level handler unmounts
  // it, and window-capture runs ahead of document-bubble.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      ) {
        return;
      }
      // The keystroke belongs to whatever is layered over the viewer.
      if (hasOpenOverlay()) return;
      if (e.key === "ArrowLeft") go(prevId);
      else if (e.key === "ArrowRight") go(nextId);
      else if (e.key === "Escape" && onClose) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [go, prevId, nextId, onClose]);

  // Absolute size, from the image's own pixels: Fit uses the reported fit
  // scale, any other level multiplies the natural size directly. Until the
  // image has loaded its size is unknown and CSS keeps it inside the box.
  const scale = zoom.effective();
  const sized = natural
    ? {
        width: `${Math.round(natural.width * scale)}px`,
        height: `${Math.round(natural.height * scale)}px`,
      }
    : undefined;
  const atFit = level === FIT_ZOOM;

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-muted/30">
      {/*
        The scroller. `safe` centring centres an image smaller than the box
        and start-aligns one larger than it, so a zoomed image overflows to
        the end only and its top and left edges stay in scroll reach — plain
        `center` splits the overflow and strands the start edge off-screen.
        `pan-x pan-y` keeps one-finger scrolling native and leaves the
        two-finger pinch to `usePinchZoom`.
      */}
      <div
        ref={scrollerRef}
        style={{ touchAction: "pan-x pan-y" }}
        className="absolute inset-0 flex items-center-safe justify-center-safe overflow-auto"
      >
        {error ? (
          <p className="text-sm text-muted-foreground">
            {filesMessages().image.loadFailed}
          </p>
        ) : src ? (
          <img
            ref={imgRef}
            src={src}
            alt={downloadName.current}
            onLoad={(e) =>
              setNatural({
                width: e.currentTarget.naturalWidth,
                height: e.currentTarget.naturalHeight,
              })
            }
            style={sized}
            className={
              sized
                ? "block max-w-none shrink-0"
                : "max-h-full max-w-full object-contain"
            }
          />
        ) : (
          <Loader />
        )}
      </div>

      {prevId && (
        <Button
          variant="secondary"
          size="icon"
          aria-label={filesMessages().image.previous}
          className="absolute left-4 top-1/2 -translate-y-1/2"
          onClick={() => go(prevId)}
        >
          <ChevronLeft className="h-5 w-5" />
        </Button>
      )}
      {nextId && (
        <Button
          variant="secondary"
          size="icon"
          aria-label={filesMessages().image.next}
          className="absolute right-4 top-1/2 -translate-y-1/2"
          onClick={() => go(nextId)}
        >
          <ChevronRight className="h-5 w-5" />
        </Button>
      )}

      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg border bg-background p-1 shadow-sm">
        <Button
          variant="ghost"
          size="icon"
          aria-label={filesMessages().image.zoomOut}
          disabled={scale <= zoom.range.min + EPS}
          onClick={() => zoom.zoomOut("menu")}
        >
          <ZoomOut className="h-4 w-4" />
        </Button>
        {/* The level, and the way between the two views that matter: from
            Fit to the image's own pixels, and from anywhere back to Fit. */}
        <Button
          variant="ghost"
          size="sm"
          data-testid="image-zoom-level"
          aria-label={
            atFit
              ? filesMessages().image.showActualSize(zoomReadout(zoom))
              : filesMessages().image.fitToWindowLabel(zoomReadout(zoom))
          }
          title={
            atFit
              ? filesMessages().image.actualSize
              : filesMessages().image.fitToWindow
          }
          className="min-w-16 px-2 text-xs tabular-nums"
          onClick={() => zoom.set(atFit ? 1 : FIT_ZOOM, "menu")}
        >
          {zoomReadout(zoom)}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={filesMessages().image.zoomIn}
          disabled={scale >= zoom.range.max - EPS}
          onClick={() => zoom.zoomIn("menu")}
        >
          <ZoomIn className="h-4 w-4" />
        </Button>
      </div>
      {/* Above the level pill, which already shows the level for its own
          buttons; this one speaks for the shortcut, wheel and pinch. */}
      <ZoomToast controller={zoom} className="bottom-20" />
    </div>
  );
}
