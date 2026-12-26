import { attachPanelResizer } from "./panel-resizer";
import {
  initializeEditor,
  mountThumbnailPanel,
  mountLayoutListPanel,
  mountNotesPanel,
  LayoutEditStore,
  layoutEditSlideId,
  SLIDES_RULER_SIZE,
  SLIDE_WIDTH,
  deckSlideHeight,
  type SlidesEditor,
  type ThumbnailPanelHandle,
  type LayoutListPanelHandle,
  type NotesPanelHandle,
} from "@wafflebase/slides";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDocument } from "@yorkie-js/react";
import { toast } from "sonner";
import { userFacingError } from "@/api/http-error";
import { Loader } from "@/components/loader";
import { useTheme } from "@/components/theme-provider";
import {
  isCoarsePointer,
  TOUCH_HANDLE_TOLERANCE,
  useCoarsePointer,
} from "@/hooks/use-coarse-pointer";
import type { YorkieSlidesRoot } from "@/types/slides-document";
import type { SlidesPresence } from "@/types/users";
import { SlidesShortcutsHelp } from "./slides-shortcuts-help";
import { clearPendingImport, peekPendingImport } from "./pending-imports";
import {
  YorkieSlidesStore,
  ensureSlidesRoot,
  seedEmptyDeck,
} from "./yorkie-slides-store";
import { setupSlidesImagePaths } from "./slides-image-input";
import { holdPastedFonts, trackDeckFonts } from "./deck-fonts";
import { renderDeckThumbnail } from "./slides-thumbnail";
import { registerThumbnailSource } from "@/lib/thumbnail-capture";
import { useThumbnailAutoCapture } from "@/hooks/use-thumbnail-auto-capture";
import { installSlideRenderHook } from "./slide-render-hook";
import { mapPresenceToPeerView } from "./peer-view";
import { FIT_ZOOM, type ZoomController } from "@/app/shared/zoom/zoom-controller";
import { slidesHostSize } from "./slides-zoom";
import {
  attachEditorTouchGuard,
  attachSlidesZoomInput,
} from "./slides-zoom-input";
import { SlidesCommentLayer } from "./comments/slides-comment-layer";
import { useSlidesCommentsView } from "./comments/use-slides-comments-view";
import { SlidesFitChip } from "./slides-fit-chip";
import { attachTypingView } from "./slides-typing-view";
import { useZoomShortcuts } from "@/app/shared/zoom/use-zoom-shortcuts";
import { ZoomToast } from "@/app/shared/zoom/zoom-toast";
import { needsForcedRepaintAfterRefit } from "./refit-repaint";
import { useGoogleFontsLink } from "@/components/text-formatting/font-catalog";
import { useSendToChat } from "@/components/chat/use-send-to-chat";
import { sendToChatMenuItems } from "./send-to-chat-items";
import {
  restoreEditorView,
  saveEditorView,
  SlidesMemoryContext,
  useSlidesAnchor,
} from "./slides-view-memory";
import { slidesMessages } from "./slides.messages";

export type { SlidesEditor } from "@wafflebase/slides";

interface SlidesViewProps {
  /**
   * Document id passed from the route. Currently unused inside the
   * component — Yorkie attach is handled by the surrounding
   * `DocumentProvider` keyed by id — but kept on the prop surface so
   * the parent route can pass it explicitly (matches DocsView).
   */
  documentId?: string;
  /**
   * Reserved for Phase 4b: when true the editor will mount in a
   * non-interactive presenter view. Phase 4a accepts the flag for
   * API parity with `DocsView` but does not act on it yet.
   */
  readOnly?: boolean;
  onEditorReady?: (editor: SlidesEditor | null) => void;
  /**
   * Fires once with the wired-up `YorkieSlidesStore` after the editor
   * mounts, and again with `null` on cleanup. Lets the surrounding
   * shell (theme picker, future side panels) run reads/batches against
   * the same store the editor uses, without each panel building its
   * own Yorkie store wrapper.
   */
  onStoreReady?: (store: YorkieSlidesStore | null) => void;
  /**
   * Invoked when the editor wants to enter present mode — currently
   * driven by Cmd/Ctrl+Enter (from current slide) and Cmd/Ctrl+Shift+
   * Enter (from the first slide). The parent shell owns the present
   * mode UI (Task 7); this prop just routes the editor-level shortcut
   * to it. Captured via a ref so a new callback identity from the
   * parent doesn't remount the editor.
   */
  onStartPresentation?: (from: "current" | "first") => void;
  /**
   * Optional zoom controller. When provided, `refitCanvas` multiplies
   * the fit-to-column size by the controller's value and re-fires
   * whenever it changes. Null / undefined keeps the legacy
   * always-Fit behavior. Owned by the parent shell so the toolbar
   * dropdown and view share state without each rebuilding the other.
   */
  zoomController?: ZoomController | null;
  /**
   * A presentation owns the screen: the zoom shortcuts leave the keys to
   * it rather than zoom the editor hidden behind.
   */
  presenting?: boolean;
  /**
   * Uploads a local image file through the workspace image API and
   * returns its URL + intrinsic size. Supplied by the parent shell
   * (which owns the workspace id + auth). When provided, the canvas
   * gains drag-and-drop and clipboard-paste image input; when omitted
   * (e.g. a read-only share-link mount) those paths stay off.
   */
  uploadImage?: (file: File) => Promise<{ url: string; w: number; h: number }>;
  /**
   * Canvas layout-editing mode (PR3 theme builder). When set to a layout
   * id, the left rail switches from slide thumbnails to a layouts list and
   * the canvas edits that layout's placeholders via a `LayoutEditStore`.
   * `null` (the default) is normal slide editing.
   */
  layoutEditTarget?: string | null;
  /**
   * Report the layout the view wants edited: a layout id when the user
   * picks a different row in the layouts rail, or `null` when the editor
   * is torn down (doc reload / unmount) while a session is active, so the
   * parent's `layoutEditTarget` stays the single source of truth.
   */
  onLayoutEditTargetChange?: (layoutId: string | null) => void;
}

// Default logical slide aspect (1920×1080 = 16:9), used for min-size
// floors and the pre-load initial guess. The actual fit uses the deck's
// own aspect (`SLIDE_WIDTH / deckSlideHeight(meta)`) — a 4:3 import is
// taller — passed into `computeFitSize`.
const SLIDE_ASPECT = 16 / 9;
const MIN_HOST_W = 320;  // floor so very narrow viewports still paint something usable
const MAX_HOST_W = 1600; // ceiling so on ultra-wide displays we don't paint a 4K bitmap
/**
 * Breathing room (px) between the slide edge and the ruler / canvas-
 * area edge. Without this the slide touches the ruler at zoom-to-fit,
 * which:
 *   - lets the slide's 12-px drop-shadow blur into the ruler ticks
 *   - leaves the slide's 1-px hairline outline overlapping the ruler edge
 * Subtracting this from the available width / height shrinks the slide
 * just enough that the flex centering produces equal padding on every
 * side. `SlidesRuler` keeps its `(frame - host) / 2` offset math —
 * tick "0" still lands on the slide's actual left / top edge.
 */
const SLIDE_FRAME_GAP = 12;

function computeFitSize(
  availWidth: number,
  availHeight: number,
  aspect: number = SLIDE_ASPECT,
): {
  width: number;
  height: number;
} {
  // Width-binding fit (typical case — the column is shorter than wide).
  const widthFit = {
    width: availWidth,
    height: availWidth / aspect,
  };
  if (widthFit.height <= availHeight) return widthFit;
  // Height-binding fallback for tall narrow viewports.
  return {
    width: availHeight * aspect,
    height: availHeight,
  };
}

/**
 * SlidesView mounts the vanilla `@wafflebase/slides` editor inside a
 * Yorkie DocumentProvider context. It builds the canvas + overlay +
 * thumbnail + notes DOM hosts into a React-managed container, wires a
 * YorkieSlidesStore to the editor, and broadcasts presence updates on
 * selection / current-slide changes.
 *
 * Mirrors the structure of `docs-view.tsx`: `useDocument` for the
 * Yorkie doc handle, a `didMount` gate to dodge React strict-mode's
 * double mount, and a single mount-time `useEffect` whose cleanup
 * cancels the RAF tick, disposes the thumbnail panel, detaches the
 * editor, unsubscribes presence callbacks, and removes the injected
 * style tag.
 *
 * Fonts embedded in an imported deck are registered while this view is
 * mounted (`trackDeckFonts`), the current slide's first; the editor repaints
 * as they arrive.
 *
 * CJK fonts: the slides text renderer routes inline `fontFamily`
 * values through the docs font registry (see
 * `packages/slides/src/view/canvas/fonts.ts`), which appends
 * `'Noto Sans KR'` to Korean font name fallback chains. No font is
 * fetched here — Canvas relies on the browser's installed fonts plus
 * its own last-resort glyph fallback, matching how the docs editor
 * paints CJK in its live editor today. PDF export (Phase 5b) will
 * preload Noto KR via `document.fonts.load` the same way docs'
 * PDF exporter does.
 */
export function SlidesView({
  documentId,
  readOnly,
  onEditorReady,
  onStoreReady,
  onStartPresentation,
  zoomController,
  presenting = false,
  uploadImage,
  layoutEditTarget = null,
  onLayoutEditTargetChange,
}: SlidesViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<SlidesEditor | null>(null);
  // Refs shared with the layout-edit effect below (populated by the mount
  // effect). The real store, the two left-rail hosts, and the live
  // layout-edit session (proxy store + list panel + restore slide id).
  const storeRef = useRef<YorkieSlidesStore | null>(null);
  const thumbsHostRef = useRef<HTMLDivElement | null>(null);
  const layoutListHostRef = useRef<HTMLDivElement | null>(null);
  const layoutEditStoreRef = useRef<LayoutEditStore | null>(null);
  const layoutListHandleRef = useRef<LayoutListPanelHandle | null>(null);
  const prevSlideIdRef = useRef<string | null>(null);
  // Freshest callback for the mount-effect cleanup (which is keyed on
  // [didMount, doc], so it can't list this prop as a dep).
  const onLayoutEditTargetChangeRef = useRef(onLayoutEditTargetChange);
  onLayoutEditTargetChangeRef.current = onLayoutEditTargetChange;
  // The route shell's slide/selection memory (see `slides-view-memory.ts`),
  // through a ref: the mount effect reads it and its cleanup writes it.
  const viewMemory = useContext(SlidesMemoryContext);
  const viewMemoryRef = useRef(viewMemory);
  viewMemoryRef.current = viewMemory;
  const [didMount, setDidMount] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // A layer pinned over the canvas area (built by the mount effect), for
  // the zoom readout and the touch Fit chip: React renders into it through
  // a portal because the area itself is imperative DOM.
  const [zoomUiHost, setZoomUiHost] = useState<HTMLElement | null>(null);
  // The box of the slide itself, for the comment pins.
  const [slideHost, setSlideHost] = useState<HTMLElement | null>(null);
  const coarse = useCoarsePointer();
  const [typingView, setTypingView] = useState(false);
  // Mod+= / Mod+- / Mod+0 zoom the deck while this view is mounted and
  // no presentation covers it.
  useZoomShortcuts(zoomController, { enabled: !presenting });
  const { doc, loading, error } = useDocument<YorkieSlidesRoot, SlidesPresence>();
  // Keep the documents-list preview current while this deck is edited.
  useThumbnailAutoCapture(documentId, { doc, enabled: readOnly !== true });
  const readOnlyMount = readOnly === true;
  // The latest permission, for the mount-effect cleanup: render runs before
  // passive cleanup, so on a viewer downgrade the teardown of the writable
  // editor already reads `true` here and leaves its open text edit
  // uncommitted (see `saveEditorView`).
  const readOnlyRef = useRef(readOnlyMount);
  readOnlyRef.current = readOnlyMount;

  // Capture the resolved (light|dark) app theme into a ref so the mount
  // effect — which doesn't track theme as a dependency — can colour peer
  // cursors for the current mode. It never reaches deck content: a new
  // deck is always seeded in the default theme (`ensureSlidesRoot`).
  const { resolvedTheme } = useTheme();
  const resolvedThemeRef = useRef(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;

  // Capture the latest onStartPresentation in a ref so the editor's
  // Cmd/Ctrl+Enter handler always calls the freshest callback, without
  // adding the prop to the mount effect's deps (which would tear down
  // and rebuild the editor whenever the parent re-renders with a new
  // callback identity).
  const onStartPresentationRef = useRef(onStartPresentation);
  onStartPresentationRef.current = onStartPresentation;

  // Capture the latest uploadImage in a ref so the mount-time drag /
  // paste listeners always call the freshest uploader. The parent's
  // `uploadFn` identity changes once the workspace id finishes loading
  // (it is `useCallback([workspaceId])`); without the ref the listeners
  // would close over the pre-load version that throws "not loaded yet".
  const uploadImageRef = useRef(uploadImage);
  uploadImageRef.current = uploadImage;

  // Stable ref for the toast callback — wired into the editor at mount time.
  // Using sonner's toast.info directly; the ref prevents stale closure issues.
  // "Send to chat" from the canvas and element menus. The editor reads its
  // host menu items when a menu opens, from options captured at mount, so
  // the current sender is kept in a ref rather than remounting the editor.
  const sendToChat = useSendToChat("slides", documentId);
  const sendToChatRef = useRef(sendToChat);
  sendToChatRef.current = sendToChat;
  // The mounted editor as state, for the `?at=` effect below to wait on.
  const [liveEditor, setLiveEditor] = useState<SlidesEditor | null>(null);
  // A document card's `?at=`: select that slide. One deleted since the link
  // was sent leaves the deck where it opened.
  useSlidesAnchor(!loading && liveEditor !== null, (slideId) => {
    const store = storeRef.current;
    if (!liveEditor || !store) return false;
    if (!store.read().slides.some((slide) => slide.id === slideId)) {
      return false;
    }
    liveEditor.setCurrentSlide(slideId);
    return true;
  });

  const [currentSlideId, setCurrentSlideId] = useState<string>();
  useEffect(() => {
    if (!liveEditor) return;
    const refresh = () => setCurrentSlideId(liveEditor.getCurrentSlideId());
    refresh();
    return liveEditor.onCurrentSlideChange(refresh);
  }, [liveEditor]);
  // No comments while the canvas shows a layout, which is not a slide.
  const commentedSlideId = layoutEditTarget ? undefined : currentSlideId;
  const commentItems = useSlidesCommentsView({
    editor: liveEditor,
    slideId: commentedSlideId,
    showSlide: (id) => liveEditor?.setCurrentSlide(id),
  });

  const onToastRef = useRef((msg: string) => toast.info(msg));
  onToastRef.current = (msg: string) => toast.info(msg);

  // Prevent double-initialization in React strict mode / dev HMR.
  useEffect(() => {
    setDidMount(true);
  }, []);

  // Inject the Google Fonts `<link>` for read-only / shared-URL viewers
  // that never mount the toolbar. Idempotent across surfaces.
  useGoogleFontsLink();

  useEffect(() => {
    if (!didMount || !doc) return;
    const container = containerRef.current;
    if (!container) return;

    // Consume any PPTX import staged for this document by the deck list
    // BEFORE ensureSlidesRoot runs. Pushing the imported deck into the
    // Yorkie root preempts the empty-deck initializer (which only fires
    // when `root.meta` is null). We peek-then-clear so a thrown update
    // leaves the entry in place for the next mount to retry.
    if (documentId) {
      const pending = peekPendingImport(documentId);
      if (pending) {
        try {
          doc.update((r) => {
            // Carry every optional field forward — `unit` (Format
            // options unit), `pxPerPt` (deck-DPI font scale set by the
            // PPTX importer from `<p:sldSz>`), and anything Meta gains
            // later. Listing them by name dropped silently before; copy
            // the imported meta wholesale instead.
            r.meta = { ...pending.meta };
            r.themes = pending.themes;
            r.masters = pending.masters;
            r.layouts = pending.layouts as unknown as YorkieSlidesRoot["layouts"];
            r.slides = pending.slides as unknown as YorkieSlidesRoot["slides"];
            r.sections = pending.sections ?? [];
          });
          clearPendingImport(documentId);
        } catch (err) {
          // The error comes out of the CRDT update, not from anything the
          // reader can act on, so it goes to the console and the toast
          // names the recovery: the staged import survives a throw (see
          // above), so a reload retries it.
          console.error("Failed to apply pending PPTX import", err);
          toast.error(
            userFacingError(
              err,
              slidesMessages().importedDeckFailed,
            ),
          );
        }
      }
    }

    // Seed / backfill the root only when this mount may write. On a
    // read-only (share-link viewer) mount `ensureSlidesRoot` would run a
    // `doc.update()` on the CRDT root — the seed for an empty deck, or the
    // themes/masters/guides/`meta.themeId` backfill for an unmigrated
    // pre-v0.5 one — which the Yorkie auth webhook, enforcing by default,
    // refuses at the next `PushPull` and so wedges the viewer's sync. The
    // store's `read()` performs the same backfill in memory, so a viewer
    // still renders an unmigrated deck; the next editor persists it.
    // The same `doc.update()` also repairs an element that arrives with no
    // `frame` or no `data`, so a viewer skips that too — `readElement` and
    // the renderer carry their own fallbacks for exactly that reason.
    // Matches the empty-deck seed gate below and `mobile-slides-view`.
    ensureSlidesRoot(doc, { readOnly: readOnlyMount });

    // Build the canvas + overlay DOM into the container. The slides
    // editor is vanilla DOM, so we hand-build the scaffolding here
    // instead of expressing it as JSX — a future refactor could move
    // this into a `useEditorMount` hook.
    container.innerHTML = "";
    const dpr = window.devicePixelRatio || 1;
    // Whether the primary input is a fingertip. This mount is reached by
    // more touch devices than its name suggests: a tablet takes the
    // desktop path while still being driven by a finger. Read once here
    // rather than through the hook because everything below it is
    // imperative DOM built inside this effect.
    const coarsePointer = isCoarsePointer();

    // Width of the left thumbnail panel — persisted to localStorage so
    // the user's resize preference survives reloads. Clamped on read in
    // case storage holds a stale value from a smaller / larger viewport.
    const STORAGE_KEY = "wfb-slides-left-width";
    const MIN_LEFT_W = 120;
    const MAX_LEFT_W = 480;
    const DEFAULT_LEFT_W = 220;
    let leftWidth = (() => {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        const n = raw ? Number.parseInt(raw, 10) : NaN;
        if (!Number.isFinite(n)) return DEFAULT_LEFT_W;
        return Math.min(MAX_LEFT_W, Math.max(MIN_LEFT_W, n));
      } catch {
        return DEFAULT_LEFT_W;
      }
    })();

    const layout = document.createElement("div");
    layout.style.display = "grid";
    // 3 columns: thumbnails | drag handle | canvas. The handle is its
    // own column (no gap) so the cursor change spans the full gutter.
    layout.style.gridTemplateColumns = `${leftWidth}px 6px 1fr`;
    // minmax(0, 1fr) constrains the row height to the parent's height,
    // letting the left column's overflowY actually scroll instead of
    // expanding the grid to fit all thumbnails. min-height: 0 on the
    // grid items themselves is the standard CSS-grid scrollable-child
    // workaround.
    layout.style.gridTemplateRows = "minmax(0, 1fr)";
    layout.style.gap = "0";
    layout.style.padding = "12px";
    layout.style.boxSizing = "border-box";
    layout.style.height = "100%";

    const left = document.createElement("div");
    left.style.overflowY = "auto";
    left.style.minHeight = "0";
    left.style.paddingRight = "12px";
    const thumbsHost = document.createElement("div");
    left.appendChild(thumbsHost);
    // Sibling host for the layout-edit rail. Hidden until layout-edit
    // mode mounts the layouts list into it; toggling visibility (rather
    // than disposing the thumbnail panel) keeps the store.onChange / rAF
    // handlers below untouched.
    const layoutListHost = document.createElement("div");
    layoutListHost.style.display = "none";
    left.appendChild(layoutListHost);
    thumbsHostRef.current = thumbsHost;
    layoutListHostRef.current = layoutListHost;
    layout.appendChild(left);

    // Drag handle between thumbnail panel and canvas. Visually a thin
    // vertical line that grows on hover; functionally drives the
    // leftWidth state on mousedown + mousemove.
    const resizer = document.createElement("div");
    resizer.style.cursor = "col-resize";
    resizer.style.position = "relative";
    resizer.setAttribute("aria-label", slidesMessages().resizeThumbnails);
    resizer.setAttribute("role", "separator");
    resizer.setAttribute("aria-orientation", "vertical");
    const resizerLine = document.createElement("div");
    resizerLine.style.position = "absolute";
    resizerLine.style.top = "0";
    resizerLine.style.bottom = "0";
    resizerLine.style.left = "50%";
    resizerLine.style.width = "1px";
    resizerLine.style.background = "var(--border, #4444)";
    resizerLine.style.transform = "translateX(-50%)";
    resizerLine.style.transition = "background 120ms";
    resizer.appendChild(resizerLine);
    resizer.addEventListener("mouseenter", () => {
      resizerLine.style.background = "var(--primary)";
      resizerLine.style.width = "2px";
    });
    resizer.addEventListener("mouseleave", () => {
      resizerLine.style.background = "var(--border, #4444)";
      resizerLine.style.width = "1px";
    });
    layout.appendChild(resizer);

    const right = document.createElement("div");
    right.style.paddingLeft = "12px";
    right.style.display = "flex";
    right.style.flexDirection = "column";
    // Gap is 0 so the notes resizer sits flush against the notes panel
    // (mirrors Google Slides' divider treatment). Canvas-area to
    // resizer breathing is provided by the canvas drop shadow itself.
    right.style.gap = "0";
    right.style.minWidth = "0";  // allow the column to shrink + width-fit
    right.style.minHeight = "0";

    // Canvas area: flex-1 column that vertically + horizontally
    // centers the slide canvas inside the remaining space. The rulers
    // sit on the area's top + left edges (NOT around the slide
    // itself), so the slide can drift inside the frame while the
    // ruler stays pinned. Padding-top / padding-left reserve the
    // gutter the ruler occupies before the flex centering kicks in.
    const canvasArea = document.createElement("div");
    canvasArea.style.position = "relative";
    canvasArea.style.flex = "1 1 auto";
    canvasArea.style.minHeight = "0";
    // canvasArea is a positioning container for absolutely-pinned
    // rulers plus an absolutely-sized scroll host. Overflow stays
    // `hidden` so the rulers remain at the viewport edge during scroll
    // — only `scrollHost` (below) gets `overflow: auto`.
    canvasArea.style.overflow = "hidden";
    // The document zoom surface: ctrl/⌘+wheel and pinch here zoom the
    // slide, and a zoom shortcut typed into the text-box editor (which
    // mounts inside) zooms the deck rather than the page.
    canvasArea.dataset.zoomSurface = "";

    // Seed the host dimensions before mounting any DOM that references
    // them. `refitCanvas` will replace these on the first
    // ResizeObserver tick; the seed only avoids a 0×0 flash.
    const initial = computeFitSize(MIN_HOST_W, MIN_HOST_W / SLIDE_ASPECT);
    let hostW = initial.width;
    let hostH = initial.height;

    // Ruler DOM: corner square (top-left), horizontal canvas across
    // the top gutter, vertical canvas down the left gutter. All three
    // are absolute to canvasArea so they hug the frame's edges
    // regardless of where the slide ends up inside the centred
    // content box.
    const rulerCorner = document.createElement("div");
    rulerCorner.style.position = "absolute";
    rulerCorner.style.left = "0";
    rulerCorner.style.top = "0";
    rulerCorner.style.width = `${SLIDES_RULER_SIZE}px`;
    rulerCorner.style.height = `${SLIDES_RULER_SIZE}px`;
    rulerCorner.style.zIndex = "3";
    canvasArea.appendChild(rulerCorner);

    // Canvas elements don't expand to fill their containing block from
    // absolute-position `left/right` alone — they fall back to the
    // bitmap intrinsic size (300×150 default). Set explicit
    // width/height in `refitCanvas` below, and seed an initial value
    // here so the first paint isn't a 0×0 sliver in the corner.
    // Rulers sit at z-index 1 (below canvasWrap's z-index 2) so the
    // permanent guide lines — which extend past the slide bounds into
    // the ruler area — paint on top of the ruler ticks instead of
    // disappearing under them. The corner stays at z-index 3 above
    // both; no guide can cross the corner because guides always sit
    // at slide-x ≥ 0, which after centring + padding maps to a frame
    // x well to the right of the corner's 14×14 footprint.
    // The ruler paints its ticks + labels in the canvas's CSS `color`,
    // so the theme token here is what makes it follow light/dark.
    const hRulerCanvas = document.createElement("canvas");
    hRulerCanvas.className = "text-muted-foreground";
    hRulerCanvas.style.position = "absolute";
    hRulerCanvas.style.left = `${SLIDES_RULER_SIZE}px`;
    hRulerCanvas.style.top = "0";
    hRulerCanvas.style.width = `${hostW}px`;
    hRulerCanvas.style.height = `${SLIDES_RULER_SIZE}px`;
    hRulerCanvas.style.zIndex = "1";
    canvasArea.appendChild(hRulerCanvas);

    const vRulerCanvas = document.createElement("canvas");
    vRulerCanvas.className = "text-muted-foreground";
    vRulerCanvas.style.position = "absolute";
    vRulerCanvas.style.left = "0";
    vRulerCanvas.style.top = `${SLIDES_RULER_SIZE}px`;
    vRulerCanvas.style.width = `${SLIDES_RULER_SIZE}px`;
    vRulerCanvas.style.height = `${hostH}px`;
    vRulerCanvas.style.zIndex = "1";
    canvasArea.appendChild(vRulerCanvas);

    // The canvas can grow beyond the slide rect to cover the empty
    // area inside `scrollHost`. That surrounding band becomes the
    // pasteboard — off-slide shapes stay rendered, visible, and
    // pointer-reachable instead of being clipped by a slide-only
    // canvas. The slide rect itself keeps its fit size; the offsets
    // below center it inside `canvasWrap`.
    //
    // Seeded with the initial host size; lockstep updates land in
    // `refitCanvas` below.
    let canvasFullW = hostW;
    let canvasFullH = hostH;
    let slideOffsetCssX = 0;
    let slideOffsetCssY = 0;

    // Canvas + overlay live inside this wrapper. With the pasteboard,
    // the wrapper/canvas can be bigger than the slide rect; the slide
    // rect itself sits at `(slideOffsetCssX, slideOffsetCssY)` and is
    // the same `hostW × hostH` it always was. Off-slide elements
    // paint into the pasteboard band, where pointer events still
    // reach the canvas so selection works. `z-index: 2` pushes the
    // overlay (and the over-sized permanent guide lines inside it)
    // above the ruler canvases at z-index 1 so guides visually
    // connect through the ruler ticks.
    const canvasWrap = document.createElement("div");
    canvasWrap.style.position = "relative";
    canvasWrap.style.zIndex = "2";
    canvasWrap.style.width = `${canvasFullW}px`;
    canvasWrap.style.height = `${canvasFullH}px`;
    // Pasteboard background is intentionally transparent: the band
    // blends into the surrounding workspace (the `scrollHost` /
    // `canvasArea` parents have no explicit background, so the page
    // bg shows through). The slide rect stays visually distinct via
    // `slideElevation`'s drop shadow + hairline (below).
    canvasWrap.style.background = "transparent";
    // iOS's long-press callout is not a `contextmenu` event, so
    // `preventDefault` cannot reach it; suppressing it is CSS-only.
    // `user-select` needs nothing here: on a coarse pointer the body is
    // already `none` (index.css), and the text-box editor's hidden
    // textarea opts back in there, so a held finger on the slide starts
    // no system selection while typing into a text box still works.
    if (coarsePointer) {
      canvasWrap.style.setProperty("-webkit-touch-callout", "none");
    }

    // Slide elevation: an absolute-positioned transparent div pinned
    // to the slide rect, carrying the 1-px theme-aware hairline and
    // the soft drop shadow as CSS `box-shadow`. Painting the
    // elevation in CSS — rather than as canvas paint inside
    // `drawSlide` — keeps the shadow:
    //   - present in every paint regardless of `slideOffsetLogical`
    //     (so zoom > Fit, with no pasteboard, still shows elevation),
    //   - theme-reactive via the `--foreground` token (the hairline
    //     was load-bearing in dark mode + Simple Dark where the slide
    //     background and workspace background are both near-black),
    //   - constant in CSS-px size regardless of zoom (canvas-painted
    //     shadow would scale with the active `ctx.scale(scale,scale)`).
    //
    // The shadow extends OUTSIDE the elevation div's box — into the
    // pasteboard band — while the canvas (sitting on top in DOM order
    // and opaque inside the slide rect) hides the in-slide portion.
    // Net effect: hairline + drop shadow ring exactly the slide edge.
    const slideElevation = document.createElement("div");
    slideElevation.style.position = "absolute";
    slideElevation.style.left = `${slideOffsetCssX}px`;
    slideElevation.style.top = `${slideOffsetCssY}px`;
    slideElevation.style.width = `${hostW}px`;
    slideElevation.style.height = `${hostH}px`;
    slideElevation.style.pointerEvents = "none";
    slideElevation.style.boxShadow =
      "0 0 0 1px color-mix(in srgb, var(--foreground) 25%, transparent)," +
      " 0 4px 12px rgba(0, 0, 0, 0.08)";
    canvasWrap.appendChild(slideElevation);
    setSlideHost(slideElevation);

    const canvas = document.createElement("canvas");
    canvas.width = canvasFullW * dpr;
    canvas.height = canvasFullH * dpr;
    canvas.style.display = "block";
    canvas.style.width = `${canvasFullW}px`;
    canvas.style.height = `${canvasFullH}px`;
    // The renderer paints the slide background at the slide rect
    // inside the canvas (see `drawSlide` with the
    // `slideOffsetLogicalX/Y` options). Canvas's CSS background stays
    // transparent so the surrounding workspace shows through the
    // off-slide band; slide elevation is owned by `slideElevation`.
    canvas.style.position = "absolute";
    canvas.style.left = "0";
    canvas.style.top = "0";
    canvas.style.background = "transparent";
    canvasWrap.appendChild(canvas);

    const overlay = document.createElement("div");
    overlay.style.position = "absolute";
    overlay.style.left = `${slideOffsetCssX}px`;
    overlay.style.top = `${slideOffsetCssY}px`;
    overlay.style.width = `${hostW}px`;
    overlay.style.height = `${hostH}px`;
    overlay.style.pointerEvents = "none";
    canvasWrap.appendChild(overlay);

    // Scroll host: covers the canvas-area minus the ruler gutter on
    // the top + left edges. The slide canvas (`canvasWrap`) lives
    // inside this host, centered when it fits and scrollable when the
    // user zooms beyond the column. Keeping the scroll boundary here
    // — rather than on `canvasArea` — lets the rulers stay pinned at
    // the viewport edges; the editor mirrors `scrollLeft`/`scrollTop`
    // into the ruler's tick origin so the ticks track the visible
    // portion of the slide.
    const scrollHost = document.createElement("div");
    scrollHost.style.position = "absolute";
    scrollHost.style.top = `${SLIDES_RULER_SIZE}px`;
    scrollHost.style.left = `${SLIDES_RULER_SIZE}px`;
    scrollHost.style.right = "0";
    scrollHost.style.bottom = "0";
    scrollHost.style.overflow = "auto";
    scrollHost.style.display = "flex";
    // `safe center` keeps the slide centered when it fits the host and
    // falls back to flex-start when it overflows. Without `safe`, the
    // left / top overflow becomes unreachable because justify-content:
    // center pushes the scroll origin past the visible area.
    scrollHost.style.justifyContent = "safe center";
    scrollHost.style.alignItems = "safe center";

    /**
     * Hand one-finger drags on the slide surface to the editor; two
     * fingers are ours.
     *
     * With no `touch-action` at all — the state before this — the
     * browser claimed every touch drag as a scroll of `scrollHost` and
     * cancelled the editor's pointer stream mid-gesture, so on a tablet
     * dragging a shape scrolled the page instead of moving the shape.
     *
     * An earlier version of this rule conceded scrolling past Fit (where
     * the canvas outgrows its host and there is genuinely something to
     * scroll to), applying `pan-x pan-y` there. That is worse than it
     * looks: the press still reaches the editor and starts a drag or a
     * resize, and only THEN does the browser take the gesture and fire
     * `pointercancel`, so the drag the user is making is dropped halfway.
     *
     * So: `none` throughout on coarse input, and the browser never scrolls
     * or zooms this surface by itself. A single finger always stays with
     * the editor. Two fingers pinch AND pan the scrolled canvas through
     * `attachSlidesZoomInput` below (the midpoint's travel scrolls
     * `scrollHost`), with `attachEditorTouchGuard` cancelling whatever the
     * first finger had started; the on-canvas Fit chip is the one-tap way
     * back. Never concede a gesture the editor may already be running.
     */
    const applyCanvasTouchAction = (): void => {
      if (!coarsePointer) return;
      canvasWrap.style.touchAction = "none";
    };

    scrollHost.appendChild(canvasWrap);
    canvasArea.appendChild(scrollHost);
    right.appendChild(canvasArea);

    // Notes resizer — horizontal counterpart of the thumbnail-panel
    // divider. Drag up to expand the speaker-notes panel; drag down
    // to shrink it. Visually a hairline at the column edge that
    // thickens on hover, matching the left handle's behavior so the
    // two affordances feel like a set.
    const notesResizer = document.createElement("div");
    notesResizer.style.cursor = "row-resize";
    notesResizer.style.position = "relative";
    notesResizer.style.height = "6px";
    notesResizer.style.flexShrink = "0";
    notesResizer.setAttribute("aria-label", slidesMessages().resizeNotes);
    notesResizer.setAttribute("role", "separator");
    notesResizer.setAttribute("aria-orientation", "horizontal");
    const notesResizerLine = document.createElement("div");
    notesResizerLine.style.position = "absolute";
    notesResizerLine.style.left = "0";
    notesResizerLine.style.right = "0";
    notesResizerLine.style.top = "50%";
    notesResizerLine.style.height = "1px";
    notesResizerLine.style.background = "var(--border, #4444)";
    notesResizerLine.style.transform = "translateY(-50%)";
    notesResizerLine.style.transition = "background 120ms";
    notesResizer.appendChild(notesResizerLine);
    notesResizer.addEventListener("mouseenter", () => {
      notesResizerLine.style.background = "var(--primary)";
      notesResizerLine.style.height = "2px";
    });
    notesResizer.addEventListener("mouseleave", () => {
      notesResizerLine.style.background = "var(--border, #4444)";
      notesResizerLine.style.height = "1px";
    });
    right.appendChild(notesResizer);

    // Notes height is user-controlled and persisted across reloads.
    // Mirrors the thumbnail-panel width persistence so both
    // dimensions of the editor chrome remember the user's choice.
    const NOTES_STORAGE_KEY = "wfb-slides-notes-height";
    const MIN_NOTES_H = 60;
    const DEFAULT_NOTES_H = 120;
    /** Cap so the canvas always gets ≥ 40 % of the column even with
     * notes maxed out. Re-evaluated against the current column height
     * during each drag tick (not just the initial value). */
    const MAX_NOTES_H_RATIO = 0.6;
    let notesHeight = (() => {
      try {
        const raw = window.localStorage.getItem(NOTES_STORAGE_KEY);
        const n = raw ? Number.parseInt(raw, 10) : NaN;
        if (!Number.isFinite(n)) return DEFAULT_NOTES_H;
        return Math.max(MIN_NOTES_H, n);
      } catch {
        return DEFAULT_NOTES_H;
      }
    })();

    const notesHost = document.createElement("div");
    // The speaker notes are the deck's own text input too: a zoom
    // shortcut typed there zooms the deck, never the app chrome.
    notesHost.dataset.zoomSurface = "";
    notesHost.style.height = `${notesHeight}px`;
    notesHost.style.flexShrink = "0";
    notesHost.style.overflow = "auto";
    right.appendChild(notesHost);

    layout.appendChild(right);
    container.appendChild(layout);
    applyCanvasTouchAction();

    // Inject pointer-events for handles (overlay-level CSS). The
    // overlay itself uses pointer-events: none so empty-area clicks
    // pass through to the canvas; handle children opt back in.
    const style = document.createElement("style");
    style.textContent = "[data-handle] { pointer-events: auto !important; }";
    document.head.appendChild(style);

    const store = new YorkieSlidesStore(doc);
    storeRef.current = store;
    // Brand-new presentations land here with `slides: []`; seed the
    // Title slide Google Slides opens a new deck with (see
    // `seedEmptyDeck`). Skipped when this mount is read-only —
    // share-link viewers must never write to the deck, and a viewer
    // arriving before the owner has saved the first slide should see an
    // empty canvas rather than mutating the doc on their behalf.
    if (!readOnlyMount) seedEmptyDeck(store);
    // Late-bound thumbnail handle. `mountThumbnailPanel` runs further
    // down (after the editor and the resize/notes wiring), but the
    // editor's `onFontsLoaded` callback fires from a document.fonts
    // event that can land at any later tick. Capturing a `let` lets
    // that closure read whichever value the assignment below has
    // installed by the time the event arrives.
    let thumbHandle: ThumbnailPanelHandle | null = null;
    let notesHandle: NotesPanelHandle | null = null;
    const chatItems = () =>
      sendToChatMenuItems(
        editorRef.current,
        () => store.read().slides.map((slide) => slide.id),
        sendToChatRef.current,
      );
    const editor = initializeEditor({
      canvas,
      overlay,
      store,
      hostWidth: hostW,
      hostHeight: hostH,
      dpr,
      // Slide offset inside the (potentially bigger) canvas. Seeded
      // to 0; updated on every `refitCanvas` once the scroll host's
      // size is known.
      slideOffsetLogicalX: 0,
      slideOffsetLogicalY: 0,
      readOnly: readOnlyMount,
      // Fingertip-sized hit slack for the 8px handles, on the same
      // coarse-pointer test as the `touch-action` rule above. Left
      // `undefined` for a mouse so precise input keeps precise handles.
      touchHandleTolerance: coarsePointer ? TOUCH_HANDLE_TOLERANCE : undefined,
      hRulerCanvas,
      vRulerCanvas,
      rulerCorner,
      bodyHost: scrollHost,
      onShowShortcutsHelp: () => setHelpOpen(true),
      onStartPresentation: (from) => onStartPresentationRef.current?.(from),
      onToast: (msg) => onToastRef.current(msg),
      // The editor clears the shared cachedMeasureText and repaints the
      // main canvas; we also repaint already-painted thumbnails so
      // their pre-font-load fallback widths stop showing through.
      onFontsLoaded: () => thumbHandle?.refreshContent(),
      holdFonts: holdPastedFonts,
      hostCanvasMenuItems: (at) => [...commentItems({ at }), ...chatItems()],
      hostElementMenuItems: (hit) => [...commentItems(hit), ...chatItems()],
      // onLinkRequest is still intentionally unwired — the link popover
      // needs an on-canvas anchor (it positions off DOM rects, which a
      // text box inside the slide canvas has none of) before it can
      // drive the docs text-box. Cmd+K no-ops at the editor level until
      // then, so *inserting* a link here is not yet possible.
      //
      // *Removing* one is, and has to be: a run can pick up an href
      // without this path — autolink-on-space in the shared docs
      // `TextEditor`, or a PPTX import — and Clear formatting stopped
      // dropping hyperlinks in issue #1051. The text-edit toolbar
      // therefore renders a Remove link button
      // (`toolbar/text-edit-section.tsx`, `showRemoveLink`) wired to the
      // text box's `removeLink()`.
    });
    editorRef.current = editor;
    // Reopen on the slide (and selection) the previous mount — e.g. the
    // phone layout before a fold crossed the breakpoint — left off on.
    // Before the thumbnail panel mounts, so it highlights that slide.
    restoreEditorView(editor, store, viewMemoryRef.current);
    // After the restore, so the fonts of the slide on screen load first.
    const untrackFonts = trackDeckFonts(store, editor);
    setLiveEditor(editor);
    onEditorReady?.(editor);
    onStoreReady?.(store);

    // Drag-and-drop + clipboard-paste image input. Drop fires on the
    // canvas wrapper (cursor target); paste rides the document (matches
    // the editor's document-level keyboard model — see slides-image-
    // input.ts). Both no-op while a text box is being edited. Read-only
    // mounts get no uploader, so the paths stay off. The upload wrapper
    // reads `uploadImageRef` so a late-loading workspace id is picked up.
    const cleanupImagePaths = readOnlyMount
      ? () => {}
      : setupSlidesImagePaths({
          canvasWrap,
          editor,
          store,
          upload: (file) => {
            const fn = uploadImageRef.current;
            if (!fn) return Promise.reject(new Error("Image upload unavailable"));
            return fn(file);
          },
        });

    // Refit canvas to the right column, taking the current notes height
    // into account. Extracted into a function because two paths call
    // it: the ResizeObserver below, and the notes-drag handler (where
    // `notesHeight` changes without `right`'s own size changing).
    let lastFitScale: number | null = null;
    // A text box is being edited above the software keyboard, which leaves
    // no height for the speaker notes.
    let typing = false;
    // The fit-scale report runs AFTER the layout pass, never inside it:
    // it notifies the controller's subscribers, one of which is this
    // refit, and a re-entrant pass in the middle of the outer one would
    // resize the canvas twice. Re-entered from here, the inner pass sees
    // an unchanged size and the same scale, so it stops at once.
    const refitCanvas = () => {
      layoutCanvas();
      zoomController?.setFitScale(lastFitScale);
    };
    const layoutCanvas = () => {
      const rightRect = right.getBoundingClientRect();
      // Re-clamp notesHeight against the live column cap. The drag
      // handler enforces MAX_NOTES_H_RATIO while the divider is being
      // dragged, but a height restored from localStorage or a window
      // resize would otherwise let the notes panel exceed the cap
      // until the next user drag.
      const maxNotesH = Math.max(
        MIN_NOTES_H,
        Math.floor(rightRect.height * MAX_NOTES_H_RATIO),
      );
      if (notesHeight > maxNotesH) {
        notesHeight = maxNotesH;
        notesHost.style.height = `${notesHeight}px`;
      }
      // Notes section reserves its own height + the 6 px resizer.
      const reservedBelow = typing ? 0 : notesHeight + 6;
      const availW = Math.max(MIN_HOST_W, Math.min(MAX_HOST_W, rightRect.width));
      const availH = Math.max(
        MIN_HOST_W / SLIDE_ASPECT,
        rightRect.height - reservedBelow,
      );
      // Reserve the ruler gutter so the slide canvas itself never
      // overflows the right column, plus a SLIDE_FRAME_GAP on both
      // sides so the slide elevation doesn't bleed into the rulers.
      const slideAvailW = Math.max(
        MIN_HOST_W,
        availW - SLIDES_RULER_SIZE - SLIDE_FRAME_GAP * 2,
      );
      const slideAvailH = Math.max(
        MIN_HOST_W / SLIDE_ASPECT,
        availH - SLIDES_RULER_SIZE - SLIDE_FRAME_GAP * 2,
      );
      // Fit and absolute zoom (N %) are two different sizing models:
      //
      //   FIT_ZOOM → the host fills the available column, preserving
      //              the slide aspect. MAX_HOST_W still clamps on
      //              ultra-wide displays so a 4K column does not
      //              allocate a 4K bitmap.
      //
      //   N %      → the host equals the slide's *logical* size times
      //              the zoom factor. 100 % == 1920 × 1080 CSS px
      //              regardless of the column width. canvasArea's
      //              overflow:auto produces horizontal + vertical
      //              scroll when the host exceeds the available area.
      //
      // No MAX_HOST_W clamp at non-Fit zoom — the user is asking for an
      // absolute size and the slide must read at exactly that size.
      // Per-deck logical height / aspect — a 4:3 import is taller than
      // 1080, so both the Fit box and the absolute-zoom host must use the
      // deck's own height rather than the 16:9 constant.
      const slideH = deckSlideHeight(store.read().meta);
      const slideAspect = SLIDE_WIDTH / slideH;
      const userZoom = zoomController?.get() ?? FIT_ZOOM;
      const {
        w: nextW,
        h: nextH,
        fitScale,
      } = slidesHostSize(
        computeFitSize(slideAvailW, slideAvailH, slideAspect),
        userZoom,
        slideH,
        MAX_HOST_W,
      );
      // What Fit would show, for the dropdown's `Fit · N%` and for
      // `zoomIn` / `zoomOut` stepping from Fit. Reported last (see the
      // wrapper below), once this layout pass has committed.
      lastFitScale = fitScale;

      // Pin each ruler canvas to the full frame extent — canvas
      // elements don't pick up a width from `left + right` alone, so
      // they need explicit CSS dimensions. Updated unconditionally so
      // that a notes-drag (canvasArea height changes, host doesn't)
      // still refreshes the vertical ruler.
      const areaRect = canvasArea.getBoundingClientRect();
      const rulerHCss = Math.max(0, Math.round(areaRect.width - SLIDES_RULER_SIZE));
      const rulerVCss = Math.max(0, Math.round(areaRect.height - SLIDES_RULER_SIZE));
      hRulerCanvas.style.width = `${rulerHCss}px`;
      vRulerCanvas.style.height = `${rulerVCss}px`;

      // Pasteboard band: grow `canvasWrap` to fill `scrollHost` when
      // there is surrounding empty area, so off-slide shapes paint
      // into the same canvas the slide does and stay reachable for
      // pointer events. At zoom > Fit the slide overflows
      // `scrollHost`; canvasWrap stays exactly slide-sized so the
      // existing scroll behaviour is preserved (no extra pasteboard,
      // off-slide shapes clipped — acceptable limitation; the user
      // can drop to Fit to recover them).
      const scrollRect = scrollHost.getBoundingClientRect();
      const nextCanvasW = Math.max(nextW, Math.floor(scrollRect.width));
      const nextCanvasH = Math.max(nextH, Math.floor(scrollRect.height));
      // `Math.floor` over `/ 2` so the offset is always an integer CSS
      // px. A fractional offset (e.g. 0.5) would sub-pixel-position
      // both the elevation div and the overlay, AA-blurring the slide
      // hairline and risking 1-px misalignment between canvas paint
      // (browser handles sub-pixel) and absolute children (UA-rounded).
      const nextOffsetX = Math.floor((nextCanvasW - nextW) / 2);
      const nextOffsetY = Math.floor((nextCanvasH - nextH) / 2);
      const sameSlide = nextW === hostW && nextH === hostH;
      const sameCanvas =
        nextCanvasW === canvasFullW && nextCanvasH === canvasFullH;
      // Captured against the *previous* offsets, before the reassignment
      // below, to decide whether `setSlideOffset` will repaint the
      // freshly-cleared bitmap or early-return.
      const offsetChanged =
        nextOffsetX !== slideOffsetCssX || nextOffsetY !== slideOffsetCssY;
      // Resync the ruler even when sizes match: a right-pane resize
      // (devtools open/close, sidebar collapse, notes-pane drag) can
      // shrink scrollHost without changing the canvas, leaving the
      // browser to clamp `scrollLeft` / `scrollTop` silently. No
      // scroll event fires for that clamp, so without this call the
      // ruler tick origin lags behind the actual viewport until the
      // next user scroll.
      editor.setRulerScroll(scrollHost.scrollLeft, scrollHost.scrollTop);
      if (sameSlide && sameCanvas) return;
      hostW = nextW;
      hostH = nextH;
      canvasFullW = nextCanvasW;
      canvasFullH = nextCanvasH;
      slideOffsetCssX = nextOffsetX;
      slideOffsetCssY = nextOffsetY;
      canvas.width = canvasFullW * dpr;
      canvas.height = canvasFullH * dpr;
      canvas.style.width = `${canvasFullW}px`;
      canvas.style.height = `${canvasFullH}px`;
      slideElevation.style.left = `${slideOffsetCssX}px`;
      slideElevation.style.top = `${slideOffsetCssY}px`;
      slideElevation.style.width = `${hostW}px`;
      slideElevation.style.height = `${hostH}px`;
      overlay.style.left = `${slideOffsetCssX}px`;
      overlay.style.top = `${slideOffsetCssY}px`;
      overlay.style.width = `${hostW}px`;
      overlay.style.height = `${hostH}px`;
      canvasWrap.style.width = `${canvasFullW}px`;
      canvasWrap.style.height = `${canvasFullH}px`;
      editor.setHostSize(hostW, hostH);
      const scaleCssPerLogical = hostW / SLIDE_WIDTH;
      editor.setSlideOffset(
        slideOffsetCssX / scaleCssPerLogical,
        slideOffsetCssY / scaleCssPerLogical,
      );
      // Reassigning `canvas.width`/`canvas.height` above wiped the
      // backing store to transparent. On a pasteboard-only resize (canvas
      // grew/shrank while the fitted slide + offset held steady — e.g. the
      // global sidebar collapsing at Fit zoom) both setters early-return
      // and nothing repaints the cleared bitmap, leaving it black until an
      // unrelated event re-dirties the renderer. Force one repaint here.
      //
      // `offsetChanged` is measured in CSS px while `setSlideOffset`
      // compares logical units (cssOffset / scaleCssPerLogical). That is
      // sound only because we skip the forced repaint when the host is
      // unchanged: host-invariant ⇒ `scaleCssPerLogical` invariant, so
      // CSS-offset equality tracks logical-offset equality exactly.
      if (
        needsForcedRepaintAfterRefit({
          canvasChanged: !sameCanvas,
          hostChanged: !sameSlide,
          offsetChanged,
        })
      ) {
        editor.markDirty();
        editor.render();
      }
      // After a size change the browser may or may not emit a scroll
      // event (e.g. shrinking back to Fit clamps scrollLeft to 0
      // implicitly). Sync the ruler explicitly so its tick origin
      // tracks the current scroll position even when no scroll event
      // fires.
      editor.setRulerScroll(scrollHost.scrollLeft, scrollHost.scrollTop);
    };

    // Auto-fit the canvas to the right column. Re-fits on ResizeObserver
    // ticks (window resize, sidebar collapse, devtools open). Caps at
    // MAX_HOST_W so we don't paint a 4K bitmap on ultra-wide displays
    // — the slide is logically 1920×1080 anyway.
    const resizeObserver = new ResizeObserver(() => refitCanvas());
    resizeObserver.observe(right);

    // Re-fit on zoom changes from the toolbar dropdown. The controller
    // identity is stable (parent owns it via ref), so subscribing once
    // at mount is sufficient.
    const unsubscribeZoom =
      zoomController?.subscribe(() => refitCanvas()) ?? (() => {});
    const detachTypingView = zoomController
      ? attachTypingView({
          editor,
          controller: zoomController,
          scroller: scrollHost,
          onTyping: (next) => {
            typing = next;
            setTypingView(next);
            notesHost.style.display = notesResizer.style.display = next ? "none" : "";
            refitCanvas();
          },
        })
      : () => {};

    // Wheel / trackpad / touch zoom about the pointer. The refit above runs
    // synchronously inside `set()`, so the slide rect measured right after
    // already has its new size and the scroll can be corrected at once.
    // On coarse input a two-finger pinch also pans; the guard takes the
    // first finger's half-started edit back from the editor.
    const touchGuard = coarsePointer ? attachEditorTouchGuard(canvasArea) : null;
    const detachZoomInput = zoomController
      ? attachSlidesZoomInput(
          canvasArea,
          zoomController,
          {
            scroller: scrollHost,
            slideRect: () => slideElevation.getBoundingClientRect(),
          },
          { pinch: coarsePointer, onPinchStart: () => touchGuard?.suspend() },
        )
      : () => {};

    // Pinned over the canvas area, above the rulers and the canvas, for
    // the portal-rendered zoom readout and Fit chip. Pointer-transparent;
    // the chip opts back in.
    const zoomUi = document.createElement("div");
    zoomUi.style.position = "absolute";
    zoomUi.style.inset = "0";
    zoomUi.style.pointerEvents = "none";
    zoomUi.style.zIndex = "4";
    canvasArea.appendChild(zoomUi);
    setZoomUiHost(zoomUi);

    // Re-fit when the deck's slide height changes (the "Slide size"
    // control writes meta.slideHeight). No ResizeObserver / zoom event
    // fires for a pure meta edit, so without this the canvas keeps the
    // old aspect until the next resize. Guarded on the height so ordinary
    // edits (which also fire onChange) don't pay a refit.
    // `readMeta` (not `read`) so this per-commit listener doesn't clone the
    // whole presentation just to compare one number on every edit.
    let lastSlideHeightSeen = deckSlideHeight(store.readMeta());
    const unsubscribeHeight = store.onChange(() => {
      const h = deckSlideHeight(store.readMeta());
      if (h !== lastSlideHeightSeen) {
        lastSlideHeightSeen = h;
        refitCanvas();
      }
    });

    // Mirror the scroll host's scroll offset into the editor's ruler.
    // The ruler is pinned at the canvas-area edges (so it stays visible
    // during scroll), but its tick origin needs to track the slide's
    // viewport position — without this the "0" tick stops aligning
    // with the slide's left edge after the user pans.
    const onScrollHostScroll = () => {
      editor.setRulerScroll(scrollHost.scrollLeft, scrollHost.scrollTop);
    };
    scrollHost.addEventListener("scroll", onScrollHostScroll, { passive: true });

    // Drag-to-resize the left column and the notes panel. The pointer
    // wiring lives in `attachPanelResizer`; each gesture here only clamps
    // its own size on move and persists it to localStorage on release.
    let dragStartX = 0;
    let dragStartLeft = 0;
    let dragStartY = 0;
    let dragStartNotesH = 0;
    const disposeResizer = attachPanelResizer(resizer, {
      cursor: "col-resize",
      onStart: (e) => {
        dragStartX = e.clientX;
        dragStartLeft = leftWidth;
      },
      onMove: (e) => {
        const next = Math.min(
          MAX_LEFT_W,
          Math.max(MIN_LEFT_W, dragStartLeft + (e.clientX - dragStartX)),
        );
        if (next === leftWidth) return;
        leftWidth = next;
        layout.style.gridTemplateColumns = `${leftWidth}px 6px 1fr`;
      },
      onEnd: () => {
        try {
          window.localStorage.setItem(STORAGE_KEY, String(leftWidth));
        } catch {
          /* ignore quota / privacy-mode failures */
        }
      },
    });
    const disposeNotesResizer = attachPanelResizer(notesResizer, {
      cursor: "row-resize",
      onStart: (e) => {
        dragStartY = e.clientY;
        dragStartNotesH = notesHeight;
      },
      onMove: (e) => {
        const rightRect = right.getBoundingClientRect();
        // Cap notes at MAX_NOTES_H_RATIO of the column so the canvas
        // always gets the remaining 40 %+. Re-evaluated each tick so
        // dragging works even after a window resize.
        const maxH = Math.max(
          MIN_NOTES_H,
          Math.floor(rightRect.height * MAX_NOTES_H_RATIO),
        );
        // Drag UP (cursor moves up the screen) ⇒ notes grow taller.
        const next = Math.min(
          maxH,
          Math.max(MIN_NOTES_H, dragStartNotesH - (e.clientY - dragStartY)),
        );
        if (next === notesHeight) return;
        notesHeight = next;
        notesHost.style.height = `${notesHeight}px`;
        // The right column's outer height didn't change, so the
        // ResizeObserver won't fire. Re-fit manually so the canvas
        // shrinks / grows in step with the notes panel.
        refitCanvas();
      },
      onEnd: () => {
        try {
          window.localStorage.setItem(NOTES_STORAGE_KEY, String(notesHeight));
        } catch {
          /* ignore quota / privacy-mode failures */
        }
      },
    });

    thumbHandle = mountThumbnailPanel(
      thumbsHost,
      store,
      editor,
      { readOnly: readOnlyMount },
    );
    notesHandle = mountNotesPanel(notesHost, store, editor, {
      readOnly: readOnlyMount,
    });

    // Re-render on ANY store change — local batch commits OR remote
    // changes pushed in by another peer.
    //
    // markDirty before render is required because the renderer's
    // dirty flag is reset after each successful paint, so a remote
    // change wouldn't otherwise trigger a repaint (the editor doesn't
    // know the underlying data shifted under it). markDirty is also
    // safe to call after local edits — the next render is a no-op if
    // the renderer already painted the same frame.
    //
    // thumbHandle.refreshContent() picks up content edits (drag,
    // resize, color, text) on any slide without rebuilding the panel
    // DOM — full refresh() is reserved for structural changes (slide
    // add/remove), driven by the rAF tick's count check below. The
    // distinction matters because every refresh() wipes the canvas
    // bitmaps and the IntersectionObserver, causing a one-frame blank
    // flicker across the whole panel — visible every time the user
    // moves a shape if it's the wrong tool.
    // Push the current set of peers into the editor overlay (selection
    // rings, live drag frames, guide previews). Recomputed from the
    // resolved theme each call so peer colours follow light/dark.
    const pushPeers = () => {
      editor.setPeers(
        mapPresenceToPeerView(store.getPeers(), resolvedThemeRef.current),
      );
    };

    const offChange = store.onChange(() => {
      editor.markDirty();
      editor.render();
      thumbHandle?.refreshContent();
      // A peer's selection rings track elements they (or anyone) moved,
      // so refresh peer chrome on document changes too — not just on the
      // presence channel below.
      pushPeers();
    });

    // Presence rides a separate Yorkie channel from document changes, so
    // subscribe to it explicitly; otherwise a peer selecting / dragging
    // (without mutating the document) would not refresh their rings.
    const offPeers = store.onPresenceChange(pushPeers);
    // Seed once so peers already present at mount render immediately.
    pushPeers();

    // Local presence: broadcast active slide + selection. Yorkie's
    // Presence.set merges (does not replace), so we pass ONLY the
    // slides-specific fields. The username/email/photo were seeded by
    // SlidesDetail via `initialPresence` and stay intact across these
    // partial updates.
    //
    // Silent on a read-only mount. `updatePresence` is a `doc.update()`, so
    // it is a local change the next `PushPull` carries with verb `rw` — which
    // the auth webhook, enforcing by default, refuses for a share-link
    // `viewer`. So a viewer merely clicking through slides would wedge their
    // own sync; the cost of staying quiet is that their avatar carries no
    // slide/selection, which is what a read-only visitor has anyway.
    const broadcast = () => {
      if (readOnlyMount) return;
      // Table cell-range presence: map the editor's local cell selection
      // to the wire shape, or `undefined` to clear it (Presence.set
      // merges, and peers guard on the field — so undefined reads the
      // same as a deleted key). The table id rides as `elementId`.
      const cell = editor.getCellSelection();
      store.updatePresence({
        activeSlideId: editor.getCurrentSlideId(),
        selectedElementIds: editor.getSelection().slice(),
        selectedTableCells: cell
          ? {
              elementId: cell.tableId,
              r0: cell.r0,
              c0: cell.c0,
              r1: cell.r1,
              c1: cell.c1,
            }
          : undefined,
      });
    };
    const offSelection = editor.onSelectionChange(broadcast);
    const offSlide = editor.onCurrentSlideChange(broadcast);
    const offCellSelection = editor.onCellSelectionChange(broadcast);

    // RAF loop so async asset loads (image cache) repaint, and
    // thumbnail count stays in sync with store mutations the panel
    // doesn't observe directly. Use the O(1) `getSlideCount()`
    // accessor for the count comparison — `store.read()` here would
    // JSON-clone the whole presentation 60 times per second, scaling
    // linearly with deck size and stressing the GC at idle.
    let lastSlideCount = store.getSlideCount();
    // Peer ring colours derive from the resolved theme; a light↔dark
    // toggle alone fires no peer/document event, so re-push peers when the
    // theme changes (cheap O(1) compare against the live ref each frame)
    // to recolour them immediately instead of waiting for the next event.
    let lastPeerTheme = resolvedThemeRef.current;
    let raf = 0;
    const tick = () => {
      if (resolvedThemeRef.current !== lastPeerTheme) {
        lastPeerTheme = resolvedThemeRef.current;
        pushPeers();
      }
      editor.render();
      const n = store.getSlideCount();
      if (n !== lastSlideCount) {
        lastSlideCount = n;
        thumbHandle?.refresh();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      // First, while the store and every listener are still wired: commit
      // an in-progress text edit (unless the mount is turning read-only)
      // and remember where the user stood.
      saveEditorView(editor, viewMemoryRef.current, readOnlyRef.current);
      resizeObserver.disconnect();
      detachTypingView();
      unsubscribeZoom();
      detachZoomInput();
      touchGuard?.dispose();
      setZoomUiHost(null);
      setSlideHost(null);
      unsubscribeHeight();
      scrollHost.removeEventListener("scroll", onScrollHostScroll);
      // Ends a drag the user navigated away in the middle of, which also
      // restores the body cursor / selection.
      disposeResizer();
      disposeNotesResizer();
      cancelAnimationFrame(raf);
      cleanupImagePaths();
      offSelection();
      offSlide();
      offCellSelection();
      offChange();
      offPeers();
      thumbHandle?.dispose();
      notesHandle?.dispose();
      // Tear down any active layout-edit session so its store.onChange
      // subscription doesn't outlive the store. If a session was live (the
      // editor is being rebuilt under us, e.g. doc reload), tell the parent
      // to leave layout-edit mode — otherwise the new editor comes up on
      // the real store while the banner/rail still claim layout editing.
      const hadLayoutSession = layoutEditStoreRef.current !== null;
      layoutListHandleRef.current?.dispose();
      layoutListHandleRef.current = null;
      layoutEditStoreRef.current = null;
      if (hadLayoutSession) onLayoutEditTargetChangeRef.current?.(null);
      thumbsHostRef.current = null;
      layoutListHostRef.current = null;
      storeRef.current = null;
      editor.detach();
      untrackFonts();
      store.dispose();
      editorRef.current = null;
      setLiveEditor(null);
      onEditorReady?.(null);
      onStoreReady?.(null);
      style.remove();
    };
    // onEditorReady / onStoreReady are intentionally excluded — re-mounting
    // on every identity change of the parent's setter would tear down the
    // editor.
    //
    // `readOnlyMount` IS listed, and is load-bearing: `initializeEditor()`
    // captures it once (as do the thumbnail / notes panels and the image
    // input paths above), and nothing re-arms it on a mounted editor. A
    // share-link role is no longer fixed for the route's lifetime — the
    // `/shared/:token` view re-resolves its token on an interval
    // (`SHARE_LINK_REVALIDATE_MS` in `app/shared/shared-document.tsx`), so an
    // `editor` → `viewer` downgrade arrives mid-session. Left out of the deps,
    // that visitor kept a fully writable deck over a link that may no longer
    // write it. Listing it rebuilds the editor against the current permission,
    // which is the only place that permission is applied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [didMount, doc, readOnlyMount]);

  // Let the template gallery take this deck's picture when it is published
  // (docs/design/template-gallery.md). Registered from the view because only
  // the view holds the store; the Share dialog knows nothing about decks.
  useEffect(() => {
    if (!documentId) return;
    return registerThumbnailSource(documentId, () => {
      const store = storeRef.current;
      return store ? renderDeckThumbnail(store.read()) : null;
    });
  }, [documentId]);

  // Per-slide, full-resolution capture for `wafflebase slides render`.
  useEffect(
    () =>
      installSlideRenderHook(() => storeRef.current?.read() ?? null),
    [],
  );

  // Drive canvas layout-editing mode off the `layoutEditTarget` prop. The
  // mount effect above owns the editor / store / rail hosts; this effect
  // reacts to enter / switch / exit transitions using the shared refs.
  useEffect(() => {
    const editor = editorRef.current;
    const store = storeRef.current;
    const thumbsHost = thumbsHostRef.current;
    const listHost = layoutListHostRef.current;
    if (!editor || !store || !thumbsHost || !listHost) return;

    if (layoutEditTarget) {
      if (!layoutEditStoreRef.current) {
        // ENTER: swap the editor onto a LayoutEditStore, hide the slide
        // thumbnails, and mount the layouts list.
        prevSlideIdRef.current = editor.getCurrentSlideId() ?? null;
        const les = new LayoutEditStore(store, layoutEditTarget);
        layoutEditStoreRef.current = les;
        editor.enterLayoutEditMode(les);
        thumbsHost.style.display = "none";
        listHost.style.display = "";
        layoutListHandleRef.current = mountLayoutListPanel(listHost, store, {
          selectedLayoutId: layoutEditTarget,
          // Route the pick through the parent so `layoutEditTarget` stays
          // the single source of truth; this effect's SWITCH branch below
          // then re-points the proxy + editor + marker.
          onSelect: (id) => onLayoutEditTargetChange?.(id),
        });
      } else if (layoutEditStoreRef.current.getLayoutId() !== layoutEditTarget) {
        // SWITCH: parent re-pointed the target while the session is live.
        layoutEditStoreRef.current.setLayoutId(layoutEditTarget);
        editor.setCurrentSlide(layoutEditSlideId(layoutEditTarget));
        layoutListHandleRef.current?.setSelectedLayoutId(layoutEditTarget);
      }
    } else if (layoutEditStoreRef.current) {
      // EXIT: dispose the list, restore the thumbnails, and put the
      // editor back on the real store + the slide the user was on.
      layoutListHandleRef.current?.dispose();
      layoutListHandleRef.current = null;
      listHost.style.display = "none";
      thumbsHost.style.display = "";
      const restoreId =
        prevSlideIdRef.current ?? store.read().slides[0]?.id ?? "";
      editor.exitLayoutEditMode(store, restoreId);
      layoutEditStoreRef.current = null;
    }
  }, [layoutEditTarget, didMount, onLayoutEditTargetChange]);

  if (loading) {
    return <Loader />;
  }

  if (error) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <div className="text-destructive">{error.message}</div>
      </div>
    );
  }

  return (
    <>
      <div ref={containerRef} className="relative flex-1 w-full min-h-0" />
      {zoomUiHost &&
        createPortal(
          <>
            <ZoomToast controller={zoomController} />
            <SlidesFitChip controller={zoomController} hidden={!coarse || typingView} />
          </>,
          zoomUiHost,
        )}
      {slideHost &&
        createPortal(<SlidesCommentLayer slideId={commentedSlideId} />, slideHost)}
      <SlidesShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} />
    </>
  );
}

export default SlidesView;
