import { useDocument } from "@yorkie-js/react";
import { scrollBehavior } from "@/lib/scroll-behavior";
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IconChevronRight, IconPlus } from "@tabler/icons-react";
import {
  SLIDE_WIDTH,
  SlideRenderer,
  deckSlideHeight,
  initializeEditor,
  onFontsLoaded,
  planSlideStep,
  renderThumbnail,
  sectionAt,
  sectionSpans,
  showContextMenu,
  dismissContextMenu,
  untitledSectionName,
  type ContextMenuItem,
  type SectionSpan,
  type SlidesDocument,
  type SlidesEditor,
} from "@wafflebase/slides";
import { Loader } from "@/components/loader";
import { usePointerSwipe } from "@/hooks/use-pointer-swipe";
import { TOUCH_HANDLE_TOLERANCE } from "@/hooks/use-coarse-pointer";
import { useLongPress, type LongPressPoint } from "@/hooks/use-long-press";
import type { YorkieSlidesRoot } from "@/types/slides-document";
import type { SlidesPresence } from "@/types/users";
import { useSendToChat } from "@/components/chat/use-send-to-chat";
import { sendToChatMenuItems } from "./send-to-chat-items";
import {
  restoreEditorView,
  saveEditorView,
  SlidesMemoryContext,
  useSlidesAnchor,
} from "./slides-view-memory";
import {
  YorkieSlidesStore,
  ensureSlidesRoot,
  seedEmptyDeck,
} from "./yorkie-slides-store";
import { FIT_ZOOM, type ZoomController } from "@/app/shared/zoom/zoom-controller";
import { ZoomToast } from "@/app/shared/zoom/zoom-toast";
import { useZoomShortcuts } from "@/app/shared/zoom/use-zoom-shortcuts";
import { holdPastedFonts, trackDeckFonts } from "./deck-fonts";
import { useGoogleFontsLink } from "@/components/text-formatting/font-catalog";
import { slidesHostSize } from "./slides-zoom";
import {
  attachDoubleTap,
  attachEditorTouchGuard,
  attachSlidesZoomInput,
  zoomSlidesAt,
  type SlidesZoomSurface,
} from "./slides-zoom-input";
import { SlidesCommentLayer } from "./comments/slides-comment-layer";
import { useSlidesCommentsView } from "./comments/use-slides-comments-view";
import { SlidesFitChip } from "./slides-fit-chip";
import { SlidesNotesSheet } from "./slides-notes-sheet";
import { isBlankDeck, type SlidesPhoneMode } from "./slides-phone";
import { attachTypingView } from "./slides-typing-view";
import { slidesMessages } from "./slides.messages";
import { SectionNameDialog } from "./section-name-dialog";

// Default 16:9 aspect for the thumbnail box and as the fit fallback. The
// actual slide fit uses the deck's own aspect (a 4:3 import is taller).
const SLIDE_ASPECT = 16 / 9;

/**
 * Picks the largest box (at `aspect`, default 16:9) that fits inside the
 * available area. Duplicated from `view/present/presenter.ts` and
 * `slides-view.tsx` on purpose — the slides package can't depend on the
 * frontend, and the math is small (see slides-mobile-view design doc).
 */
function computeFitSize(
  availWidth: number,
  availHeight: number,
  aspect: number = SLIDE_ASPECT,
): { width: number; height: number } {
  const widthFit = { width: availWidth, height: availWidth / aspect };
  if (widthFit.height <= availHeight) return widthFit;
  return { width: availHeight * aspect, height: availHeight };
}

/** Deck slide aspect from the store's meta (`SLIDE_WIDTH / height`). */
function deckAspect(store: YorkieSlidesStore): number {
  return SLIDE_WIDTH / deckSlideHeight(store.read().meta);
}

/** What a view-mode double-tap zooms to from Fit (clamped to the range). */
const DOUBLE_TAP_ZOOM = 2;

const noSubscribe = () => () => {};

/**
 * The slide's CSS size: the fit box at Fit, the slide's logical size × N
 * at an absolute zoom (the host then scrolls). Rounded to whole px, as
 * the canvas bitmap needs. No ceiling: the controller's range already
 * keeps the backing store inside the touch canvas budget.
 */
function hostSize(
  fit: { width: number; height: number },
  store: YorkieSlidesStore,
  controller: ZoomController | null,
): { w: number; h: number; fitScale: number } {
  const slideH = deckSlideHeight(store.read().meta);
  const zoom = controller?.get() ?? FIT_ZOOM;
  return slidesHostSize(fit, zoom, slideH, Number.POSITIVE_INFINITY);
}

/** Order-sensitive shallow equality for slide-id arrays. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface MobileSlidesViewProps {
  /**
   * What the visitor may do. `'view'` never writes to the deck and only
   * ever mounts a `SlideRenderer`; it is for shared-link viewers without
   * edit permission. Default `'edit'`.
   */
  mode?: "view" | "edit";
  /**
   * Reading or editing, for a visitor who may do both: the deck opens for
   * reading, and `editing` mounts the full `SlidesEditor` with
   * touch-friendly handle tolerance. A deck with nothing to read asks for
   * `editing` as it loads. Omitted, `mode='edit'` edits from the start.
   */
  phone?: SlidesPhoneMode;
  /**
   * Lift the Yorkie store up to the parent so the SiteHeader's
   * Present button and the SlidesToolbar's undo/redo can wire into
   * it (matches `SlidesView`'s `onStoreReady` on desktop).
   */
  onStoreReady?: (store: YorkieSlidesStore | null) => void;
  /**
   * Lift the SlidesEditor up to the parent. Only fires in `mode='edit'`
   * — view mode mounts a `SlideRenderer` directly, not an editor.
   */
  onEditorReady?: (editor: SlidesEditor | null) => void;
  /**
   * The deck's document id, for "Send to chat" in the editor's long-press
   * menu. Omitted (a share-link mount) means no such entry.
   */
  documentId?: string;
  /**
   * The phone deck's zoom, shared with the toolbar's ⋮ menu. Omitted, the
   * deck stays at Fit and ignores zoom gestures.
   */
  zoomController?: ZoomController | null;
  /**
   * A presentation owns the screen: the zoom shortcuts leave the keys to
   * it rather than zoom the deck hidden behind.
   */
  presenting?: boolean;
}

/**
 * Mobile shell for the slides deck. Mounted by `slides-detail.tsx`'s
 * `SlidesLayout` when `usePhoneSlides()` is true, replacing the full
 * desktop chrome (sidebar / site header / toolbar / SlidesView).
 *
 * Reading paints with a `SlideRenderer` and turns pages on a left/right
 * swipe. Editing mounts the
 * full `SlidesEditor` against canvas + overlay, with touch hit
 * tolerance forwarded so fingertips can grab handles. Editing
 * mutations flow through the existing `SlidesStore`, so Yorkie
 * sync and undo/redo are inherited from desktop.
 *
 * Zoom (both modes): two fingers pinch about their midpoint and pan the
 * scrolled slide, pinching back past the fit scale lands on Fit, and an
 * on-canvas Fit chip returns there in one tap. While reading, a
 * double-tap toggles Fit / 200% and one finger scrolls a zoomed slide
 * (swipe navigation pauses until the deck is back at Fit); while editing,
 * one finger stays with the editor.
 */
export function MobileSlidesView({
  mode = "edit",
  phone,
  onStoreReady,
  onEditorReady,
  documentId,
  zoomController = null,
  presenting = false,
}: MobileSlidesViewProps) {
  const { doc, loading, error } = useDocument<
    YorkieSlidesRoot,
    SlidesPresence
  >();

  // Stash the lifted-state callbacks behind refs so the effects below
  // don't re-run whenever the parent renders with a fresh closure for
  // either callback. The parent today passes `setStore`/`setEditor`
  // from useState (referentially stable), but defending the contract
  // here keeps a future inline `(e) => ...` caller from accidentally
  // detaching the editor on every parent render.
  const onStoreReadyRef = useRef(onStoreReady);
  const onEditorReadyRef = useRef(onEditorReady);
  useEffect(() => {
    onStoreReadyRef.current = onStoreReady;
  }, [onStoreReady]);
  useEffect(() => {
    onEditorReadyRef.current = onEditorReady;
  }, [onEditorReady]);
  // The route shell's slide/selection memory (see `slides-view-memory.ts`),
  // through a ref: the mount effect reads it and its cleanup writes it.
  const viewMemory = useContext(SlidesMemoryContext);
  const viewMemoryRef = useRef(viewMemory);
  viewMemoryRef.current = viewMemory;
  // The latest mode, for the editor-effect cleanup: render runs before
  // passive cleanup, so when a share link downgrades `edit` → `view` the
  // outgoing editor already reads `true` here and leaves its open text
  // edit uncommitted — a viewer write is refused by the auth webhook.
  const readOnlyRef = useRef(mode === "view");
  readOnlyRef.current = mode === "view";
  // What this mount does now, as against what `mode` permits.
  const active = mode === "edit" && (phone?.editing ?? true) ? "edit" : "view";
  const phoneRef = useRef(phone);
  phoneRef.current = phone;

  // Build the store once per `doc`. The parent owns the Present button
  // (in SiteHeader) and the toolbar's undo/redo, so we expose the
  // store via `onStoreReady` as soon as it's built and clear it on
  // cleanup. Disposed in cleanup either way.
  const [store, setStore] = useState<YorkieSlidesStore | null>(null);
  useEffect(() => {
    if (!doc) return;
    // `mode="view"` is the share-link viewer path, which must not write the
    // CRDT root: the seed/backfill `doc.update()` inside `ensureSlidesRoot`
    // is refused by the Yorkie auth webhook (enforcing by default) and takes
    // the viewer's sync down with it. See `slides-view.tsx` for the desktop
    // twin and why skipping the write still renders an unmigrated deck.
    ensureSlidesRoot(doc, { readOnly: mode === "view" });
    const s = new YorkieSlidesStore(doc);
    // A brand-new deck first opened on a phone gets the same Title slide
    // the desktop mount seeds. Edit mode only: `view` is the share-link
    // viewer, which must never write.
    if (mode === "edit") {
      seedEmptyDeck(s);
      if (isBlankDeck(s.read())) phoneRef.current?.setEditing(true);
    }
    setStore(s);
    onStoreReadyRef.current?.(s);
    return () => {
      s.dispose();
      setStore(null);
      onStoreReadyRef.current?.(null);
    };
  }, [doc, mode]);

  // Snapshot of the slide list the mobile shell renders. Refreshed
  // whenever the store fires `onChange` so the footer indicator and
  // navigation arrows track remote peer edits.
  const [snapshot, setSnapshot] = useState<{
    slideIds: string[];
    sections: SectionSpan[];
  }>({ slideIds: [], sections: [] });

  useEffect(() => {
    if (!store) return;
    const refresh = () => {
      const deck = store.read();
      const slideIds = deck.slides.map((s) => s.id);
      const sections = sectionSpans(deck);
      setSnapshot((prev) => {
        const sameSlides = sameIds(prev.slideIds, slideIds);
        if (sameSlides && JSON.stringify(prev.sections) === JSON.stringify(sections)) {
          return prev;
        }
        return { slideIds: sameSlides ? prev.slideIds : slideIds, sections };
      });
    };
    refresh();
    return store.onChange(refresh);
  }, [store]);

  const [currentSlideId, setCurrentSlideId] = useState<string>("");
  useEffect(() => {
    if (snapshot.slideIds.length === 0) {
      setCurrentSlideId("");
      return;
    }
    // No current slide yet (first load, or it was deleted): prefer the one
    // the previous layout left off on before falling back to the first.
    const remembered = viewMemoryRef.current?.slideId;
    setCurrentSlideId((id) =>
      snapshot.slideIds.includes(id)
        ? id
        : remembered && snapshot.slideIds.includes(remembered)
          ? remembered
          : snapshot.slideIds[0],
    );
  }, [snapshot.slideIds]);

  // Keep the shell's memory on the slide shown here, for the layout that
  // mounts next. Covers view mode, which has no editor to save on teardown.
  useEffect(() => {
    const memory = viewMemoryRef.current;
    if (memory && currentSlideId && memory.slideId !== currentSlideId) {
      memory.slideId = currentSlideId;
      memory.selection = [];
    }
  }, [currentSlideId]);

  // A document card's `?at=`: show that slide. Declared after the effect
  // above so its pick of the first slide cannot override this one.
  useSlidesAnchor(!loading && snapshot.slideIds.length > 0, (slideId) => {
    if (!snapshot.slideIds.includes(slideId)) return false;
    setCurrentSlideId(slideId);
    return true;
  });

  // "Send to chat" in the editor's long-press menu; read when the menu
  // opens, through a ref, like the desktop view.
  const sendToChat = useSendToChat("slides", documentId);
  const sendToChatRef = useRef(sendToChat);
  sendToChatRef.current = sendToChat;

  const [liveEditor, setLiveEditor] = useState<SlidesEditor | null>(null);
  const commentItems = useSlidesCommentsView({
    editor: liveEditor,
    slideId: currentSlideId || undefined,
    showSlide: setCurrentSlideId,
  });

  const currentIndex = useMemo(
    () => snapshot.slideIds.indexOf(currentSlideId),
    [snapshot.slideIds, currentSlideId],
  );

  const nextSlide = useCallback(() => {
    if (currentIndex < 0 || currentIndex >= snapshot.slideIds.length - 1) return;
    setCurrentSlideId(snapshot.slideIds[currentIndex + 1]);
  }, [currentIndex, snapshot.slideIds]);

  const prevSlide = useCallback(() => {
    if (currentIndex <= 0) return;
    setCurrentSlideId(snapshot.slideIds[currentIndex - 1]);
  }, [currentIndex, snapshot.slideIds]);

  // Append a blank slide and jump to it. Mirrors `SlideGroup.onAddBlankSlide`
  // on desktop; surfaced from the thumbnail strip on mobile so the
  // toolbar can drop the redundant `+` button.
  const addBlankSlide = useCallback(() => {
    if (!store) return;
    let newId = "";
    store.batch(() => {
      newId = store.addSlide("blank");
    });
    if (newId) setCurrentSlideId(newId);
  }, [store]);

  // The slide on screen, for the strip menu's Delete, which runs after
  // the render that built it.
  const currentSlideIdRef = useRef(currentSlideId);
  currentSlideIdRef.current = currentSlideId;

  /** The section whose name the dialog is asking for. */
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);

  // A held section label's menu. Like the slide menu below, it outlives the
  // deck it was opened on, so each action looks the section up again.
  const openSectionMenu = useCallback(
    (id: string, point: LongPressPoint) => {
      if (!store) return;
      const msg = slidesMessages();
      const position = () => (store.read().sections ?? []).findIndex((s) => s.id === id);
      const count = store.read().sections?.length ?? 0;
      const at = position();
      if (at === -1) return;
      const move = (step: -1 | 1) => {
        const from = position();
        if (from === -1 || from + step < 0) return;
        store.batch(() => store.moveSection(id, from + step));
      };
      showContextMenu(
        document.body,
        [
          {
            label: msg.renameSection,
            run: () => {
              const section = store.read().sections?.[position()];
              if (section) setNaming({ id, name: section.name });
            },
          },
          { label: msg.moveSectionLeft, disabled: at === 0, run: () => move(-1) },
          { label: msg.moveSectionRight, disabled: at === count - 1, run: () => move(1) },
          { label: "---", run: () => undefined },
          {
            label: msg.removeSection,
            run: () => {
              if (position() !== -1) store.batch(() => store.removeSection(id));
            },
          },
        ],
        point.x,
        point.y,
      );
    },
    [store],
  );

  // A held thumbnail's menu: the slide actions the desktop filmstrip menu
  // offers that make sense on a phone (no layout picker; the strip has no
  // multi-select, so each acts on the held slide alone). The menu lives in
  // document.body outside React, so a peer can change the deck while it is
  // open: each action re-reads the live slide list when it runs.
  const openSlideMenu = useCallback(
    (id: string, point: LongPressPoint) => {
      if (!store) return;
      const ids = snapshot.slideIds;
      if (!ids.includes(id)) return;
      const msg = slidesMessages();
      const liveIds = () => store.read().slides.map((s) => s.id);
      const move = (step: -1 | 1) => {
        const plan = planSlideStep(store.read(), [id], step === -1 ? "up" : "down");
        if (!plan) return;
        store.batch(() => store.moveSlide(id, plan.toIndex, plan.sectionId));
        setCurrentSlideId(id);
      };
      const canMove = (direction: "up" | "down") =>
        planSlideStep(store.read(), [id], direction) !== undefined;
      const items: ContextMenuItem[] = [
        {
          label: msg.duplicateSlide,
          run: () => {
            if (!liveIds().includes(id)) return;
            let newId = "";
            store.batch(() => {
              newId = store.duplicateSlide(id);
            });
            if (newId) setCurrentSlideId(newId);
          },
        },
        {
          label: msg.moveSlideLeft,
          disabled: !canMove("up"),
          run: () => move(-1),
        },
        {
          label: msg.moveSlideRight,
          disabled: !canMove("down"),
          run: () => move(1),
        },
        {
          label: msg.addSection,
          run: () => {
            if (!liveIds().includes(id)) return;
            const name = untitledSectionName();
            let sectionId = "";
            store.batch(() => {
              sectionId = store.addSection(id, name);
            });
            setNaming({ id: sectionId, name });
          },
        },
        { label: "---", run: () => undefined },
        {
          label: msg.deleteSlide,
          // A deck keeps at least one slide, as on desktop.
          disabled: ids.length <= 1,
          run: () => {
            const live = liveIds();
            const at = live.indexOf(id);
            if (at === -1 || live.length <= 1) return;
            // Deleting the slide on screen lands on its neighbour rather
            // than jumping back to the first.
            if (id === currentSlideIdRef.current) {
              setCurrentSlideId(live[at + 1] ?? live[at - 1]);
            }
            store.batch(() => store.removeSlide(id));
          },
        },
      ];
      showContextMenu(document.body, items, point.x, point.y);
    },
    [store, snapshot.slideIds],
  );

  // The menu's actions hold this store: close it when the store goes —
  // unmount, or a share link dropping edit → view rebuilds the store.
  useEffect(() => {
    if (!store) return;
    return () => dismissContextMenu();
  }, [store]);

  const canvasHostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<SlidesEditor | null>(null);
  /** A text box is being edited above the software keyboard. */
  const [typing, setTyping] = useState(false);

  // The zoom level as React state, for the pieces that branch on it
  // (touch-action, swipe). The canvas sizing below reads the controller.
  const zoom = useSyncExternalStore(
    zoomController ? zoomController.subscribe : noSubscribe,
    () => zoomController?.get() ?? FIT_ZOOM,
  );
  const zoomed = zoom !== FIT_ZOOM;

  // Swipe nav is only enabled in `view` mode, and only at Fit. In `edit`
  // mode the editor owns horizontal pointer (drag-to-move), and any tap
  // that crosses the swipe threshold would compete with the drag; past
  // Fit a horizontal drag scrolls the zoomed slide instead.
  const swipeOptions = useMemo(
    () =>
      active === "view" && !zoomed
        ? { onSwipeLeft: nextSlide, onSwipeRight: prevSlide }
        : { onSwipeLeft: () => {}, onSwipeRight: () => {} },
    [active, zoomed, nextSlide, prevSlide],
  );
  usePointerSwipe(canvasHostRef, swipeOptions);

  // The web fonts decks are painted with. No other part of this layout
  // requests them.
  useGoogleFontsLink();

  // Fonts embedded in an imported deck, for the canvas and the strip.
  const slideListenersRef = useRef(new Set<() => void>());
  useEffect(() => {
    if (!store) return;
    const listeners = slideListenersRef.current;
    return trackDeckFonts(store, {
      getCurrentSlideId: () => currentSlideIdRef.current,
      onCurrentSlideChange: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    });
  }, [store]);
  useEffect(() => {
    slideListenersRef.current.forEach((cb) => cb());
  }, [currentSlideId]);

  // View mode — read-only SlideRenderer (Phase A). A single
  // SlideRenderer is bound to the current host size; on resize it's
  // rebuilt (cheap constructor) inside a RAF-coalesced ResizeObserver
  // callback. Repaint triggers on slide id changes or store.onChange.
  useEffect(() => {
    if (active !== "view") return;
    const canvas = canvasRef.current;
    const host = canvasHostRef.current;
    if (!canvas || !host || !store) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;

    let renderer: SlideRenderer | null = null;
    let lastDoc: SlidesDocument = store.read();
    let repaintRaf: number | null = null;
    // Set on cleanup. A background image still loading when the effect
    // re-runs keeps this renderer's onAssetLoad subscribed in the image
    // cache; the flag makes that stale callback a no-op instead of
    // scheduling a RAF the (already-run) cleanup can no longer cancel.
    let cancelled = false;

    function paint(): void {
      if (!renderer) return;
      const slide = lastDoc.slides.find((s) => s.id === currentSlideId);
      if (!slide) return;
      renderer.markDirty();
      renderer.render(slide, lastDoc);
    }

    // View mode has no per-frame RAF loop, so a background/element image
    // that finishes decoding after the first paint would stay blank until
    // an unrelated event (slide change, store.onChange) re-ran paint().
    // Schedule a coalesced repaint when the renderer reports an async load.
    function scheduleRepaint(): void {
      if (cancelled || repaintRaf !== null) return;
      repaintRaf = requestAnimationFrame(() => {
        repaintRaf = null;
        paint();
      });
    }

    function applyFit(): void {
      const rect = host!.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const fit = computeFitSize(rect.width, rect.height, deckAspect(store));
      const { w: cssW, h: cssH, fitScale } = hostSize(fit, store!, zoomController);
      lastFitScale = fitScale;
      canvas!.width = Math.round(cssW * dpr);
      canvas!.height = Math.round(cssH * dpr);
      canvas!.style.width = `${cssW}px`;
      canvas!.style.height = `${cssH}px`;
      renderer = new SlideRenderer(ctx!, {
        hostWidth: cssW,
        hostHeight: cssH,
        dpr,
        onAssetLoad: scheduleRepaint,
      });
      paint();
    }

    // The fit scale is reported after the resize, never inside it: the
    // report notifies the controller's subscribers, one of which is the
    // resize itself (same rule as `SlidesView`'s refit).
    let lastFitScale: number | null = null;
    const refit = () => {
      applyFit();
      if (lastFitScale !== null) zoomController?.setFitScale(lastFitScale);
    };

    let resizeRaf: number | null = null;
    const ro = new ResizeObserver(() => {
      if (resizeRaf !== null) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        refit();
      });
    });
    ro.observe(host);
    refit();
    // Synchronous, so a gesture that zooms can measure the resized slide
    // straight away and scroll to keep its anchor in place.
    const offZoom = zoomController?.subscribe(refit) ?? (() => {});

    const unsubscribe = store.onChange(() => {
      lastDoc = store.read();
      paint();
    });
    const offFonts = onFontsLoaded(scheduleRepaint);

    return () => {
      ro.disconnect();
      offZoom();
      unsubscribe();
      offFonts();
      cancelled = true;
      // Cancel both pending RAFs so neither an asset-load repaint nor a
      // resize-driven applyFit() (which would recreate the renderer) fires
      // after teardown.
      if (repaintRaf !== null) cancelAnimationFrame(repaintRaf);
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      renderer = null;
    };
  }, [active, store, currentSlideId, zoomController]);

  // Edit mode — mount the full SlidesEditor. Reuses the desktop
  // editor's programmatic surface (`enterTextEditing`, `setSelection`,
  // `setCurrentSlide`, `store.*`). The Pointer Events migration in
  // the slides package makes touch drag/resize/rotate work; the
  // `touchHandleTolerance` option expands the 8px visual handles to
  // ~44px touch targets without growing the handles themselves.
  useEffect(() => {
    if (active !== "edit") return;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    const host = canvasHostRef.current;
    if (!canvas || !overlay || !host || !store) return;
    const dpr = window.devicePixelRatio || 1;

    // Handles render with [data-handle] inside an overlay whose
    // own pointer-events is `none` (so empty-area taps fall through
    // to the canvas). The handles opt back in via this style.
    const styleTag = document.createElement("style");
    styleTag.textContent =
      "[data-handle] { pointer-events: auto !important; }";
    document.head.appendChild(styleTag);

    let hostW = 0;
    let hostH = 0;
    let lastFitScale: number | null = null;

    function applyFit(): boolean {
      const rect = host!.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const fit = computeFitSize(rect.width, rect.height, deckAspect(store));
      const size = hostSize(fit, store!, zoomController);
      hostW = size.w;
      hostH = size.h;
      lastFitScale = size.fitScale;
      canvas!.width = hostW * dpr;
      canvas!.height = hostH * dpr;
      canvas!.style.width = `${hostW}px`;
      canvas!.style.height = `${hostH}px`;
      overlay!.style.width = `${hostW}px`;
      overlay!.style.height = `${hostH}px`;
      return true;
    }

    if (!applyFit()) {
      hostW = 1;
      hostH = 1;
    }

    // `SharedSlidesLayout` mounts this component in `mode="edit"` only
    // for share-link *editors*; read-only viewers get `mode="view"`
    // (the read-only `SlideRenderer` path above), so this editor mount
    // is never read-only and needs no `readOnly` plumbing here.
    const chatItems = () =>
      sendToChatMenuItems(
        editorRef.current,
        () => store.read().slides.map((slide) => slide.id),
        sendToChatRef.current,
      );
    // No per-frame render loop here (unlike `SlidesView`), so whatever
    // changes the picture after a paint has to ask for the next one.
    let renderRaf: number | null = null;
    let detached = false;
    const scheduleRender = () => {
      if (detached || renderRaf !== null) return;
      renderRaf = requestAnimationFrame(() => {
        renderRaf = null;
        editor.render();
      });
    };

    const editor = initializeEditor({
      canvas,
      overlay,
      store,
      hostWidth: hostW,
      hostHeight: hostH,
      dpr,
      touchHandleTolerance: TOUCH_HANDLE_TOLERANCE,
      onAssetLoad: scheduleRender,
      holdFonts: holdPastedFonts,
      hostCanvasMenuItems: (at) => [...commentItems({ at }), ...chatItems()],
      hostElementMenuItems: (hit) => [...commentItems(hit), ...chatItems()],
    });
    editorRef.current = editor;
    setLiveEditor(editor);
    onEditorReadyRef.current?.(editor);

    if (currentSlideId) editor.setCurrentSlide(currentSlideId);
    // Reopen on the slide and selection the previous layout left off on.
    restoreEditorView(editor, store, viewMemoryRef.current);
    editor.render();

    // A peer's edit, or one made outside the editor. `markDirty` also
    // refreshes the selection overlay and drops an edit whose element is gone.
    const offStoreChange = store.onChange(() => {
      editor.markDirty();
      scheduleRender();
    });

    // Resize to the current column and zoom. The fit-scale report runs
    // after the resize, never inside it (it re-enters through `subscribe`).
    const relayout = () => {
      const rect = host!.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const fit = computeFitSize(rect.width, rect.height, deckAspect(store));
        const { w: nextW, h: nextH, fitScale } = hostSize(fit, store!, zoomController);
        lastFitScale = fitScale;
        if (nextW !== hostW || nextH !== hostH) {
          hostW = nextW;
          hostH = nextH;
          canvas!.width = hostW * dpr;
          canvas!.height = hostH * dpr;
          canvas!.style.width = `${hostW}px`;
          canvas!.style.height = `${hostH}px`;
          overlay!.style.width = `${hostW}px`;
          overlay!.style.height = `${hostH}px`;
          editor.setHostSize(hostW, hostH);
        }
      }
      if (lastFitScale !== null) zoomController?.setFitScale(lastFitScale);
    };

    let rafScheduled = false;
    const ro = new ResizeObserver(() => {
      if (rafScheduled) return;
      rafScheduled = true;
      requestAnimationFrame(() => {
        rafScheduled = false;
        relayout();
      });
    });
    ro.observe(host);
    if (lastFitScale !== null) zoomController?.setFitScale(lastFitScale);
    // Synchronous, like the view-mode path, for anchored gesture zoom.
    const offZoom = zoomController?.subscribe(relayout) ?? (() => {});
    const detachTypingView = zoomController
      ? attachTypingView({
          editor,
          controller: zoomController,
          scroller: host,
          fillWidth: true,
          onTyping: setTyping,
        })
      : () => {};

    // Mirror editor-driven slide changes back into React state so the
    // footer indicator updates if anything other than the arrows
    // changes the current slide.
    // Functional setState avoids a stale-closure compare: the outer
    // effect intentionally omits `currentSlideId` from its dep list
    // (so footer-arrow taps don't tear down the editor), which would
    // otherwise freeze `currentSlideId` at mount time inside this
    // callback. The prev-state reducer always sees the latest value.
    const offSlideChange = editor.onCurrentSlideChange(() => {
      const id = editor.getCurrentSlideId();
      if (!id) return;
      setCurrentSlideId((prev) => (prev === id ? prev : id));
    });

    return () => {
      offSlideChange();
      detached = true;
      if (renderRaf !== null) cancelAnimationFrame(renderRaf);
      offStoreChange();
      // Commit an in-progress text edit (unless the mount is turning
      // read-only) and remember the slide and selection before detach,
      // for the layout that mounts next.
      saveEditorView(editor, viewMemoryRef.current, readOnlyRef.current);
      detachTypingView();
      ro.disconnect();
      offZoom();
      // detach() drops the editor's document-level pointer/key
      // listeners, tears down the text-box editor if mounted, and
      // cancels any in-flight RAF. Without it, every mode='edit'
      // mount cycle leaks listeners — matches the desktop teardown
      // in slides-view.tsx:479.
      editor.detach();
      editorRef.current = null;
      setLiveEditor(null);
      onEditorReadyRef.current?.(null);
      styleTag.remove();
    };
    // currentSlideId is intentionally NOT a dep: it would tear down
    // the editor on every footer-arrow tap. The cross-direction
    // sync from React → editor lives in its own effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, store, zoomController]);

  // Zoom gestures on the slide host. Two fingers pinch and pan in both
  // modes — the guard first takes back whatever the first finger started
  // (an editor drag, a swipe). A view-mode double-tap toggles Fit / 200%
  // about the tap; in edit mode a tap is the editor's. The host only
  // exists once the loader has given way to the deck, so that re-runs
  // this effect too.
  const hostMounted = !loading && !error;
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host || !zoomController) return;
    const surface: SlidesZoomSurface = {
      scroller: host,
      slideRect: () =>
        canvasRef.current?.getBoundingClientRect() ?? {
          left: 0,
          top: 0,
          width: 0,
          height: 0,
        },
    };
    const guard = attachEditorTouchGuard(host);
    const detachInput = attachSlidesZoomInput(host, zoomController, surface, {
      pinch: true,
      onPinchStart: () => guard.suspend(),
    });
    const detachDoubleTap =
      active === "view"
        ? attachDoubleTap(host, (at) => {
            const next =
              zoomController.get() === FIT_ZOOM ? DOUBLE_TAP_ZOOM : FIT_ZOOM;
            zoomSlidesAt(zoomController, next, at, surface, "tap");
          })
        : () => {};
    return () => {
      detachDoubleTap();
      detachInput();
      guard.dispose();
    };
  }, [active, zoomController, hostMounted]);

  // Mod+= / Mod+- / Mod+0 zoom the deck: a desktop window narrower than
  // the phone breakpoint, or a tablet in split view, gets this layout.
  useZoomShortcuts(zoomController, { enabled: !presenting });

  // Push React-side slide changes (footer arrows) into the editor so
  // the canvas re-paints without an editor teardown.
  useEffect(() => {
    if (active !== "edit") return;
    const editor = editorRef.current;
    if (!editor || !currentSlideId) return;
    if (editor.getCurrentSlideId() !== currentSlideId) {
      editor.setCurrentSlide(currentSlideId);
    }
  }, [active, currentSlideId]);

  const msg = slidesMessages();
  if (loading) {
    return <Loader />;
  }
  if (error) {
    return (
      <div role="alert" className="p-4 text-sm text-destructive">
        {msg.loadDeckFailed}
      </div>
    );
  }

  return (
    // On its side a phone has width to spare and no height: the strip goes
    // down the left edge.
    <div className="flex min-h-0 flex-1 flex-col [@media(max-height:500px)]:flex-row-reverse">
      {/* The letterbox around the slide is chrome, so it takes the muted
          tonal step of the theme rather than a pure black that reads as a
          hole in a light UI. The slide keeps its own background. */}
      {/* Positioned frame for the zoom readout and the Fit chip, which must
          not scroll with the zoomed slide. The host inside is the
          scroller; `safe center` centres the slide while it fits and keeps
          its top-left edge reachable once it overflows. */}
      <div className="relative flex min-h-0 min-w-0 flex-1">
      <div
        ref={canvasHostRef}
        data-zoom-surface=""
        className="flex min-w-0 flex-1 overflow-auto bg-muted"
        style={{
          minHeight: 0,
          justifyContent: "safe center",
          alignItems: "safe center",
          // The browser never pinches or double-tap-zooms this host: the
          // pinch is ours (`attachSlidesZoomInput`). edit: one finger is
          // the editor's (drag-to-move), so the browser gets nothing.
          // view: one finger pans vertically at Fit (swipe nav owns the
          // horizontal), and in both axes once zoomed past Fit.
          touchAction:
            active === "edit" ? "none" : zoomed ? "pan-x pan-y" : "pan-y",
          // iOS long-press callout (text/image preview) is NOT a
          // contextmenu event — onContextMenu can't block it. The
          // CSS combo below is what stops it from appearing on top
          // of the editor's own selection / context menu. Both modes:
          // a held finger in view mode used to raise the browser's
          // image menu ("Save image") over the slide canvas.
          WebkitTouchCallout: "none",
          WebkitUserSelect: "none",
          userSelect: "none",
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* Wrapper holds canvas + overlay aligned by absolute positioning.
            The mount effects write both their CSS sizes. */}
        <div style={{ position: "relative", flexShrink: 0 }}>
          <canvas
            ref={canvasRef}
            aria-label={msg.slideOf(Math.max(currentIndex + 1, 0), snapshot.slideIds.length)}
            style={{ display: "block" }}
          />
          {active === "edit" && (
            <div
              ref={overlayRef}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                // pointer-events:none so empty-area taps fall
                // through to canvas; handle children opt back in
                // via the injected `[data-handle]` style.
                pointerEvents: "none",
              }}
            />
          )}
          <SlidesCommentLayer slideId={currentSlideId || undefined} />
        </div>
      </div>
      <ZoomToast controller={zoomController} />
      <SlidesFitChip controller={zoomController} hidden={typing} />
      </div>

      <ThumbnailStrip
        hidden={typing}
        store={store}
        slideIds={snapshot.slideIds}
        sections={snapshot.sections}
        currentSlideId={currentSlideId}
        onSelectSlide={setCurrentSlideId}
        onAddSlide={active === "edit" ? addBlankSlide : undefined}
        onSlideMenu={active === "edit" ? openSlideMenu : undefined}
        onSectionMenu={active === "edit" ? openSectionMenu : undefined}
      />
      {naming && (
        <SectionNameDialog
          initialName={naming.name}
          onClose={() => setNaming(null)}
          onSave={(name) => {
            if (store?.read().sections?.some((s) => s.id === naming.id)) {
              store.batch(() => store.renameSection(naming.id, name));
            }
          }}
        />
      )}
      {phone?.notesOpen && store && currentSlideId && (
        <SlidesNotesSheet
          store={store}
          slideId={currentSlideId}
          editable={active === "edit"}
          onClose={() => phone.setNotesOpen(false)}
        />
      )}
    </div>
  );
}

/** Mobile horizontal scroll strip showing every slide as a mini canvas.
 * Replaces the desktop side panel for navigation on phones — tap to
 * jump, current slide outlined, repaint debounced via `store.onChange`. */
const THUMB_W = 64;
const THUMB_H = Math.round(THUMB_W / SLIDE_ASPECT);
// Debounce paint to coalesce the per-keystroke onChange events that
// fire while the user is editing a text box — without this, every
// character would force renderThumbnail() on every slide.
const THUMB_REPAINT_MS = 120;

interface ThumbnailStripProps {
  hidden: boolean;
  store: YorkieSlidesStore | null;
  slideIds: string[];
  sections: SectionSpan[];
  currentSlideId: string;
  onSelectSlide: (id: string) => void;
  onAddSlide?: () => void;
  /** A held (or right-clicked) thumbnail; omitted where nothing may edit. */
  onSlideMenu?: (id: string, point: LongPressPoint) => void;
  /** The same for a section's label. */
  onSectionMenu?: (id: string, point: LongPressPoint) => void;
}

function ThumbnailStrip({
  hidden,
  store,
  slideIds,
  sections,
  currentSlideId,
  onSelectSlide,
  onAddSlide,
  onSlideMenu,
  onSectionMenu,
}: ThumbnailStripProps) {
  const msg = slidesMessages();
  const canvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Folded sections are this viewer's own view. The section of a slide that
  // becomes current unfolds.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const currentSection = sectionAt(sections, slideIds.indexOf(currentSlideId))?.id;
  useEffect(() => {
    if (!currentSection) return;
    setCollapsed((prev) =>
      prev.has(currentSection)
        ? new Set([...prev].filter((id) => id !== currentSection))
        : prev,
    );
  }, [currentSlideId, currentSection]);

  // Per-deck thumbnail height: a 4:3 import is taller than the 16:9
  // default, so derive from the deck's own height instead of THUMB_H.
  const thumbH = store
    ? Math.round((THUMB_W * deckSlideHeight(store.read().meta)) / SLIDE_WIDTH)
    : THUMB_H;

  // Single subscription painting every thumbnail on each store change.
  // ref callbacks attach by the time the debounce timer fires, so newly
  // added slides paint on their first commit without a separate path.
  useEffect(() => {
    if (!store) return;
    const dpr = window.devicePixelRatio || 1;

    const paint = () => {
      const doc = store.read();
      for (const slide of doc.slides) {
        const canvas = canvasRefs.current.get(slide.id);
        if (!canvas) continue;
        canvas.width = THUMB_W * dpr;
        canvas.height = thumbH * dpr;
        canvas.style.width = `${THUMB_W}px`;
        canvas.style.height = `${thumbH}px`;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        renderThumbnail(ctx, slide, doc, {
          hostWidth: THUMB_W,
          hostHeight: thumbH,
          dpr,
        }, schedulePaint);
      }
    };

    let timer: ReturnType<typeof setTimeout> | null = null;
    // An image still loading at teardown keeps its callback.
    let disposed = false;
    const schedulePaint = () => {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        paint();
      }, THUMB_REPAINT_MS);
    };

    // Paint once on next frame so the first render's ref callbacks
    // have attached the canvases.
    const raf = requestAnimationFrame(paint);
    const off = store.onChange(schedulePaint);
    const offFonts = onFontsLoaded(schedulePaint);

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      cancelAnimationFrame(raf);
      off();
      offFonts();
    };
    // `slideIds` arrives a commit after `store`, so the first frame can fall
    // before any canvas is mounted. It keeps its identity across content
    // edits (see `snapshot`), so those still go through the debounce.
    // An unfolded section mounts canvases that have never been painted.
  }, [store, slideIds, thumbH, collapsed]);

  // Auto-scroll the active thumbnail into view when the current slide
  // changes from anywhere (footer tap, swipe, remote peer, editor).
  useEffect(() => {
    const el = itemRefs.current.get(currentSlideId);
    if (!el) return;
    el.scrollIntoView({
      behavior: scrollBehavior(),
      inline: "center",
      block: "nearest",
    });
  }, [currentSlideId]);

  const renderThumb = (id: string, idx: number) => {
    const isActive = id === currentSlideId;
    return (
      <StripThumb
        key={id}
        buttonRef={(el) => {
          if (el) itemRefs.current.set(id, el);
          else itemRefs.current.delete(id);
        }}
        canvasRef={(el) => {
          if (el) canvasRefs.current.set(id, el);
          else canvasRefs.current.delete(id);
        }}
        label={msg.slideN(idx + 1)}
        number={idx + 1}
        active={isActive}
        thumbH={thumbH}
        onSelect={() => onSelectSlide(id)}
        onMenu={onSlideMenu && ((point) => onSlideMenu(id, point))}
      />
    );
  };

  return (
    <div
      hidden={hidden}
      className="flex shrink-0 items-center gap-2 overflow-x-auto border-t bg-background px-2 py-2 [@media(max-height:500px)]:flex-col [@media(max-height:500px)]:overflow-x-hidden [@media(max-height:500px)]:overflow-y-auto [@media(max-height:500px)]:border-t-0 [@media(max-height:500px)]:border-r [&[hidden]]:hidden"
      style={{ scrollbarWidth: "thin" }}
    >
      {sections.length === 0
        ? slideIds.map(renderThumb)
        : sections.map((section) => (
            <Fragment key={section.id}>
              <StripSection
                section={section}
                collapsed={collapsed.has(section.id)}
                onToggle={() =>
                  setCollapsed((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(section.id)) next.add(section.id);
                    return next;
                  })
                }
                onMenu={onSectionMenu && ((point) => onSectionMenu(section.id, point))}
              />
              {!collapsed.has(section.id) &&
                slideIds
                  .slice(section.start, section.start + section.count)
                  .map((id, i) => renderThumb(id, section.start + i))}
            </Fragment>
          ))}
      {onAddSlide && (
        <button
          type="button"
          onClick={onAddSlide}
          disabled={!store}
          aria-label={msg.addSlide}
          className="flex shrink-0 flex-col items-center gap-1 rounded-sm border-2 border-transparent p-0.5 disabled:opacity-50"
        >
          <div
            className="flex items-center justify-center rounded-sm border border-dashed text-muted-foreground"
            style={{ width: THUMB_W, height: thumbH }}
          >
            <IconPlus size={20} />
          </div>
          <span className="text-2xs tabular-nums text-muted-foreground">
            +
          </span>
        </button>
      )}
    </div>
  );
}

/** The label before a section's thumbnails: a tap folds it, a hold opens its menu. */
function StripSection({
  section,
  collapsed,
  onToggle,
  onMenu,
}: {
  section: SectionSpan;
  collapsed: boolean;
  onToggle: () => void;
  onMenu?: (point: LongPressPoint) => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const hold = useLongPress((point) => {
    if (!onMenu || !ref.current) return;
    if (point) return onMenu(point);
    const r = ref.current.getBoundingClientRect();
    onMenu({ x: r.left, y: r.top });
  }, !!onMenu);
  return (
    <button
      ref={ref}
      type="button"
      {...hold}
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-label={slidesMessages().sectionLabel(section.name, section.count)}
      className="flex h-11 max-w-32 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-medium text-muted-foreground"
    >
      <IconChevronRight
        size={14}
        className={collapsed ? "shrink-0" : "shrink-0 rotate-90"}
      />
      <span className="truncate">{section.name}</span>
      <span className="tabular-nums">{section.count}</span>
    </button>
  );
}

/**
 * One thumbnail of the strip. A hold opens the slide menu (`useLongPress`:
 * the strip's horizontal scroll moves the finger past the slop and
 * cancels it, and the lifted finger's click does not also jump slides).
 */
function StripThumb({
  buttonRef,
  canvasRef,
  label,
  number,
  active,
  thumbH,
  onSelect,
  onMenu,
}: {
  buttonRef: (el: HTMLButtonElement | null) => void;
  canvasRef: (el: HTMLCanvasElement | null) => void;
  label: string;
  number: number;
  active: boolean;
  thumbH: number;
  onSelect: () => void;
  onMenu?: (point: LongPressPoint) => void;
}) {
  const ownRef = useRef<HTMLButtonElement | null>(null);
  const hold = useLongPress((point) => {
    const el = ownRef.current;
    if (!onMenu || !el) return;
    if (point) return onMenu(point);
    const r = el.getBoundingClientRect();
    onMenu({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }, !!onMenu);
  return (
    <button
      ref={(el) => {
        ownRef.current = el;
        buttonRef(el);
      }}
      type="button"
      {...hold}
      onClick={onSelect}
      aria-label={label}
      aria-current={active ? "true" : undefined}
      className={`flex shrink-0 flex-col items-center gap-1 rounded-sm border-2 p-0.5 ${
        active ? "border-primary" : "border-transparent"
      }`}
    >
      <canvas
        ref={canvasRef}
        className="block bg-white"
        style={{ width: THUMB_W, height: thumbH }}
      />
      <span className="text-2xs tabular-nums text-muted-foreground">
        {number}
      </span>
    </button>
  );
}
