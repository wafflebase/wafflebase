import {
  findElementPath,
  formatCombo,
  initializeEditor,
  type Frame,
  type PeerView,
  type Slide,
  type SlidesDocument,
  type SlidesEditor,
} from "@wafflebase/slides";
import {
  DEFAULT_VIEWPORT,
  SYNTHETIC_SLIDE_ID,
  isSectionElement,
  screenToWorld,
  zoomAt,
  type Viewport,
} from "@wafflebase/board";
import { getPeerCursorColor } from "@wafflebase/sheets";
import { useEffect, useRef, useState } from "react";
import { useDocument } from "@yorkie-js/react";
import { toast } from "sonner";
import { isAuthExpiredError } from "@/api/auth";
import { Loader } from "@/components/loader";
import {
  isCoarsePointer,
  TOUCH_HANDLE_TOLERANCE,
} from "@/hooks/use-coarse-pointer";
import type { BoardPresence, YorkieBoardRoot } from "@/types/board-document";
import { holdPastedFonts, trackDeckFonts } from "../slides/deck-fonts";
import { YorkieBoardStore } from "./yorkie-board-store";
import { applyWheelToViewport } from "./board-wheel";
import { attachBoardTouchGestures } from "./board-touch-gestures";
import { attachStickerPlacement, STICKER_CURSOR_CSS } from "./stickers/sticker-placement";
import { createStickerTool, type StickerTool } from "./stickers/sticker-tool";
import { createKeyboardReveal } from "./board-keyboard-reveal";
import { getKeyboardInset } from "@/lib/keyboard-viewport";
import {
  attachBoardPresence,
  type BoardPresenceController,
} from "./board-presence";
import type { BoardFollowBridge } from "./board-follow-bridge";
import { allowClickThroughDismiss } from "./board-click-through";
import { BoardTimerChip } from "./board-collab-controls";
import { BoardFacilitateControls } from "./board-facilitate-controls";
import { isEditableTarget } from "./is-editable-target";
import { BoardToolbar } from "./board-toolbar";
import { BoardToolDock } from "./board-tool-dock";
import {
  STICKY_COLORS,
  dropStickyAt,
  dropStickyAtViewportCenter,
  isStickyElement,
  recolorSelectedStickies,
  visibleWorldRect,
} from "./sticky";
import { attachStickyFlow } from "./sticky-flow";
import { drawStickyAuthor } from "./sticky-author";
import { MAX_PASTED_STICKIES, boardPasteOffset } from "./sticky-paste";
import { stickyKeepsAspect } from "./sticky-format";
import { setupSlidesImagePaths } from "../slides/slides-image-input";
import { insertImageOnSlide } from "../slides/insert-image";
import { makeBoardImageUpload } from "./board-image";
import { BOARD_PLANE_THEME, boardPlaneBackground } from "./board-plane";
import { useTheme } from "@/components/theme-provider";
import {
  boardShortcuts,
  boardShortcutCategories,
  handleBoardToolKey,
  isTextEntryTarget,
} from "./board-shortcuts";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { BoardEmptyHint } from "./board-empty-hint";
import {
  createBoardMinimap,
  defaultMinimapVisible,
  type BoardMinimap,
} from "./board-minimap";
import { centerViewportOnWorld } from "./minimap-geometry";
import {
  SECTION_TOOL_CURSOR_CSS,
  createBoardSections,
  type BoardSections,
} from "./board-sections";
import { paintSections } from "./board-section-paint";
import { renderBoardThumbnail } from "./board-thumbnail";
import { createFitToContentOnce, type FitLatch } from "./fit-to-content";
import {
  BOARD_PAN_CURSOR_CSS,
  claimsPanDrag,
  createHandTool,
  handleBoardSpaceKey,
  panCursor,
  type HandTool,
} from "./board-hand";
import {
  BOARD_STICKY_INSERT_KINDS,
  armInkPen,
  createInkTool,
  inkStroke,
  isInkArmed,
  type InkTool,
} from "./board-ink";
import {
  BOARD_LASER_CURSOR_CSS,
  createBoardDrawingExtras,
  createDrawingTools,
  type DrawingTools,
} from "./board-drawing-extras";
import {
  registerThumbnailSource,
} from "@/lib/thumbnail-capture";
import { useThumbnailAutoCapture } from "@/hooks/use-thumbnail-auto-capture";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import { attachWheelZoom } from "@/app/shared/zoom/use-wheel-zoom";
import { ZoomToast } from "@/app/shared/zoom/zoom-toast";
import { useZoomShortcuts } from "@/app/shared/zoom/use-zoom-shortcuts";
import {
  selectionFitViewport,
  createBoardZoomBinding,
  createBoardZoomController,
} from "./board-zoom";
import {
  applyGridBackground,
  gridStep,
  loadGridKind,
  loadGridSnap,
  saveGridKind,
  saveGridSnap,
  type BoardGridKind,
} from "./board-grid";
import { BoardRituals, type RitualMenus } from "./rituals/board-rituals";
import {
  BoardCommentTool,
  BoardStampTool,
  BoardStampTray,
} from "./rituals/board-ritual-controls";
import { useRitualToolState } from "./rituals/use-ritual-tool-state";
import { useBoardCollab } from "./rituals/board-collab-hook";
import { boardShapeInsertStyle } from "./board-shape-style";
import { selectSimilarMenuItems } from "./board-select-similar";
import { tidyUpSelection } from "./board-tidy";
import { measureOverlayInsets } from "./fit-insets";
import { createViewportSignal, type BoardNav } from "./board-nav";
import { handleBoardUtilityKey } from "./board-utility-keys";
import { BoardFindBox } from "./board-find-box";
import { BoardExportMenu } from "./board-export-menu";
import {
  useBoardExportHandoff,
  type BoardExportTarget,
} from "./board-export-handoff";
import { boardMessages } from "./messages";

interface BoardViewProps {
  /**
   * Document id passed from the route. Not read directly inside the
   * mount effect (Yorkie attach is handled by the surrounding
   * `DocumentProvider` keyed by id, mirroring `SlidesView`) — kept on
   * the prop surface for route parity and stamped onto the host `div`
   * so manual smoke / e2e tooling can target this mount by document.
   */
  documentId: string;
  /**
   * Forwarded to `initializeEditor({ readOnly })`. When true, the
   * reused slides editor still paints (including remote peer edits)
   * but skips every pointer/keyboard binding, so a viewer-role
   * share-link visitor can look at and pan/zoom the board without
   * being able to mutate it. Omitted (undefined → editable) on the
   * owner route (`board-detail.tsx`); `SharedBoardLayout` passes
   * `role === 'viewer'`.
   */
  readOnly?: boolean;
  /**
   * Owning workspace id (from the document metadata). Needed to build
   * the image-upload function (`POST /api/v1/workspaces/:id/images`).
   * Undefined while the document query is loading — the Image button
   * stays disabled until it resolves.
   */
  workspaceId?: string;
  /** Document title, used to name exported files. */
  title?: string;
  /** Lets the header's avatars follow / jump to a peer on this board. */
  followBridge?: BoardFollowBridge;
  /**
   * Hands the host the live store and editor so it can render the export
   * menu in its `SiteHeader` (`BoardExportMenu inHeader`). With it the
   * view draws no floating Download button of its own; without it (the
   * share-link layout, which has no `SiteHeader`) the button floats over
   * the canvas.
   */
  onExportTargetChange?: (target: BoardExportTarget) => void;
}

/**
 * Map raw board presences into the editor's presentation-agnostic
 * `PeerView[]`. Mirrors `mapPresenceToPeerView` in
 * `app/slides/peer-view.ts`, simplified for the board's flatter
 * presence shape:
 *
 * - A board has exactly one plane ({@link SYNTHETIC_SLIDE_ID}), so
 *   unlike slides there is no per-peer `activeSlideId` to read — every
 *   peer with a presence is "on" the board, so it is hardcoded here.
 * - `activeFrames` / `draggingGuide` / `selectedTableCells` have no
 *   board equivalent yet (no live-drag broadcast, no guides-read-path,
 *   no tables) — omitted rather than faked.
 */
function mapBoardPeers(
  peers: readonly { clientID: string; presence: BoardPresence }[],
  theme: "light" | "dark",
): PeerView[] {
  const views: PeerView[] = [];
  for (const { clientID, presence } of peers) {
    if (!presence) continue;
    views.push({
      clientID,
      color: getPeerCursorColor(theme, clientID),
      label: presence.username || boardMessages().anonymous,
      activeSlideId: SYNTHETIC_SLIDE_ID,
      selectedElementIds: presence.selectedElementIds,
      // No `cursor`: the board draws peer cursors on its own layer
      // (`board-peer-layer.ts`, peer cursors v2), not the slides dots.
    });
  }
  return views;
}

/**
 * BoardView mounts the reused `@wafflebase/slides` editor as an
 * infinite canvas: one unbounded plane instead of a fitted slide rect,
 * driven by a host-owned pan/zoom `Viewport` (Task 5) rather than the
 * slides "fit to column" sizing. Structurally this mirrors
 * `SlidesView` — `useDocument` for the Yorkie doc handle, a `didMount`
 * gate to dodge React strict-mode's double mount, a single mount-time
 * `useEffect` building the canvas + overlay DOM and wiring
 * `initializeEditor`, and the same store-change / presence-change /
 * RAF-render plumbing — with the slide-fitting, thumbnail/notes/ruler
 * panels, and layout-edit machinery dropped (a board has none of
 * those concepts).
 *
 * Presence READS go straight off the Yorkie `doc` — board's
 * `YorkieBoardStore` does not expose `getPeers`/`onPresenceChange`
 * (those are `YorkieSlidesStore`-only conveniences, not part of the
 * shared `SlidesStore` interface), so this view uses the underlying
 * `getOthersPresences()` / `subscribe('others', ...)` directly.
 *
 * Presence WRITES must NOT: they go through `store.updatePresence()`,
 * which the board store does expose. A raw `doc.update` here can nest
 * inside the one `store.batch()` holds open (the selection listener
 * fires synchronously from an insert commit) and reissue that change's
 * `clientSeq`, which strands the document — see the class comment on
 * `YorkieBoardStore.activePresence`. The local pointer, viewport, cursor
 * chat and emotes are published, and peer cursors drawn, by
 * `attachBoardPresence` (`board-presence.ts`) — a bare selection ring is
 * not enough to locate a collaborator working off-screen on an unbounded
 * plane.
 */
export function BoardView({
  documentId,
  readOnly,
  workspaceId,
  title,
  followBridge,
  onExportTargetChange,
}: BoardViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Toolbar + canvas: what counts as "the board" for its tool keys.
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<SlidesEditor | null>(null);
  // Live pan/zoom state. A ref (not React state) because it updates on
  // every wheel tick / pointer-drag frame — routing that through
  // `setState` would re-render the whole component tree for a value
  // only the imperative canvas mount below ever reads.
  const vp = useRef<Viewport>(DEFAULT_VIEWPORT);
  // One-shot "frame the content on open" latch. A ref, not effect-local
  // state, so it outlives a mount-effect re-run (e.g. `workspaceId`
  // resolving after the first render) — re-framing then would yank a
  // viewport the user has already panned. See `createFitToContentOnce`.
  const fitLatch = useRef<FitLatch>({ done: false });
  // Assigned inside the mount effect once store/editor exist; lets the
  // toolbar trigger a sticky drop that reads the live viewport + host size.
  const stickyInserterRef = useRef<((colorValue: string) => void) | null>(null);
  // Assigned inside the mount effect (editable + workspace-known only);
  // lets the toolbar's Image button and the board's paste/drop paths
  // funnel through the same insert call, centered on the live viewport.
  const imageInserterRef = useRef<((file: File) => void) | null>(null);
  const [didMount, setDidMount] = useState(false);
  // Stamps / voting / comment pins (`rituals/`): their context-menu entries
  // and a handle to centre the viewport on a world point, both filled by
  // the mount effect / the ritual layer.
  const ritualMenusRef = useRef<RitualMenus | null>(null);
  const navigateRef = useRef<((world: { x: number; y: number }) => void) | null>(null);
  const collab = useBoardCollab();
  const ritualTool = useRitualToolState();
  const [helpOpen, setHelpOpen] = useState(false);
  // Drives the first-run hint; true only once the store says so, so a
  // board that is still loading never flashes it.
  const [isEmpty, setIsEmpty] = useState(false);
  // Lifted into React state (in addition to `editorRef`) purely so the
  // toolbar can re-render with a live `editor` reference once the mount
  // effect creates it — `editorRef` alone wouldn't trigger a re-render
  // of `<BoardToolbar>` when the editor becomes available.
  const [editor, setEditor] = useState<SlidesEditor | null>(null);
  // Lifted for the same reason as `editor`: the toolbar's contextual
  // controls and Undo/Redo read element data through the store, so
  // `<BoardToolbar>` must re-render once the mount effect creates it.
  const [store, setStore] = useState<YorkieBoardStore | null>(null);
  // Peer cursors, follow, spotlight, cursor chat and emotes — lifted for
  // the toolbar's Spotlight toggle (see `board-presence.ts`).
  const [presenceCtl, setPresenceCtl] = useState<BoardPresenceController | null>(null);
  // The zoom VALUE holder (label/intent channel only — `vp` above stays
  // the single source of truth for scale). Ref-held so it survives
  // mount-effect re-runs (e.g. `workspaceId` resolving after the first
  // render), which would otherwise reset the readout. Lazily initialized:
  // `useRef(createBoardZoomController())` would re-run the factory on
  // EVERY render and throw the result away.
  const zoomValueRef = useRef<ZoomController | null>(null);
  if (zoomValueRef.current === null) {
    zoomValueRef.current = createBoardZoomController();
  }
  const zoomValue = zoomValueRef.current;
  // The hand tool, shared by the toolbar toggle and the `H` key. Ref-held
  // and lazily created for the same reasons as `zoomValue`.
  const handRef = useRef<HandTool | null>(null);
  if (handRef.current === null) handRef.current = createHandTool();
  const hand = handRef.current;
  // The marker / highlighter pen choice, shared by the toolbar, the
  // M / Shift+M keys and the editor's `getInkStroke` (`board-ink.ts`).
  const inkRef = useRef<InkTool | null>(null);
  if (inkRef.current === null) inkRef.current = createInkTool();
  const ink = inkRef.current;
  // Laser pointer + lasso select toggles (`board-drawing-extras.ts`).
  const drawingToolsRef = useRef<DrawingTools | null>(null);
  if (drawingToolsRef.current === null) drawingToolsRef.current = createDrawingTools();
  const drawingTools = drawingToolsRef.current;
  // The Sticker tool (`stickers/`), shared by the dock and the placement.
  const stickerToolRef = useRef<StickerTool | null>(null);
  if (stickerToolRef.current === null) stickerToolRef.current = createStickerTool();
  const stickerTool = stickerToolRef.current;
  // Read at mount by the drawing extras, which disarm the ritual tools.
  const ritualToolRef = useRef(collab?.tool ?? null);
  ritualToolRef.current = collab?.tool ?? null;
  // That value holder bound to the actions it drives (see
  // `createBoardZoomBinding`). Built inside the mount effect — it closes
  // over the live viewport, host size and minimap — and lifted into
  // state for the same reason as `editor`/`store`: so the toolbar
  // re-renders once it exists.
  const [zoomController, setZoomController] = useState<ZoomController | null>(
    null,
  );
  // Mod+= / Mod+- / Mod+0 for the whole route, like every document type
  // (docs/design/document-zoom.md); a crop owns the keyboard, so it stands
  // the chords down.
  useZoomShortcuts(zoomController, {
    shouldHandle: () => editorRef.current?.isCropping() !== true,
  });
  // Board sections (Shift+S); lifted for the toolbar like `editor`.
  const [sections, setSections] = useState<BoardSections | null>(null);
  const { doc, loading, error } = useDocument<YorkieBoardRoot, BoardPresence>();
  // Keep the documents-list preview current while this board is edited.
  useThumbnailAutoCapture(documentId, { doc, enabled: readOnly !== true });
  // The section tool and the ritual tools (stamp / comment) come from two
  // features that each disarm the hand and insert modes; this makes them
  // disarm each other too, so exactly one board tool is ever live.
  const ritualToolHandle = collab?.tool ?? null;
  useEffect(() => {
    if (!ritualToolHandle || !sections) return;
    const offRitual = ritualToolHandle.subscribe(() => {
      if (ritualToolHandle.get().mode !== "none") sections.tool.set(false);
    });
    const offSection = sections.tool.subscribe(() => {
      if (sections.tool.get()) ritualToolHandle.setMode("none");
    });
    return () => {
      offRitual();
      offSection();
    };
  }, [ritualToolHandle, sections]);
  // Find on board (Mod+F). `findFocus` is bumped on every Mod+F so a find
  // pressed while the box is open re-focuses its query.
  const [findOpen, setFindOpen] = useState(false);
  const [findFocus, setFindFocus] = useState(0);
  // The viewport as the floating tools (find) see it; built in the mount
  // effect around `commitViewport`.
  const [nav, setNav] = useState<BoardNav | null>(null);

  // Held so the grid-mode effect can repaint the minimap's viewport frame
  // without waiting for a pan.
  const minimapRef = useRef<BoardMinimap | null>(null);

  // Background grid mode. React state so the toolbar's dropdown reflects
  // it, mirrored into a ref for the same reason as the theme above — the
  // mount effect's viewport closures must read the CURRENT mode without
  // the whole board remounting whenever it changes.
  const [gridKind, setGridKind] = useState<BoardGridKind>(loadGridKind);
  // The plane dims in dark mode (`board-plane.ts`); everything painted ON it
  // keeps the light theme. Mirrored into a ref so the mount effect builds
  // the minimap with the current colour without remounting on a toggle.
  const { resolvedTheme } = useTheme();
  const planeBackground = boardPlaneBackground(resolvedTheme);
  const planeBackgroundRef = useRef(planeBackground);
  planeBackgroundRef.current = planeBackground;
  const gridKindRef = useRef(gridKind);
  gridKindRef.current = gridKind;

  // Snap to grid. A SEPARATE toggle from the mode above (`none` still
  // snaps), mirrored into a ref because the editor reads it through a
  // `getSnapGrid` callback built once inside the mount effect.
  const [gridSnap, setGridSnap] = useState<boolean>(loadGridSnap);
  const gridSnapRef = useRef(gridSnap);
  gridSnapRef.current = gridSnap;
  // The context-menu item lives in the slides editor (built at mount) but
  // has to drive React state the toolbar renders from. A ref-held setter
  // keeps that closure current without re-running the mount effect.
  const setGridSnapRef = useRef<(next: boolean) => void>(() => {});
  setGridSnapRef.current = (next: boolean) => {
    setGridSnap(next);
    saveGridSnap(next);
  };

  // Prevent double-initialization in React strict mode / dev HMR.
  useEffect(() => {
    setDidMount(true);
  }, []);

  useEffect(() => {
    if (!didMount || !doc) return;
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = "";
    container.style.position = "relative";
    container.style.overflow = "hidden";
    container.style.touchAction = "none";
    // A press on the canvas closes an open toolbar popover AND acts, instead
    // of being swallowed by the modal layer (see `board-click-through.ts`).
    allowClickThroughDismiss(container);

    const dpr = window.devicePixelRatio || 1;

    const canvas = document.createElement("canvas");
    canvas.style.position = "absolute";
    canvas.style.left = "0";
    canvas.style.top = "0";
    canvas.style.display = "block";
    canvas.style.background = "transparent";
    container.appendChild(canvas);

    const overlay = document.createElement("div");
    overlay.style.position = "absolute";
    overlay.style.left = "0";
    overlay.style.top = "0";
    overlay.style.pointerEvents = "none";
    // Above the ritual layer (stamps, vote dots, comment pins — a later,
    // unstacked sibling): those annotate content, so a selection's frame
    // and handles must draw over them, not be covered by a stamp sitting
    // on the element's corner. Still under the laser (3) and the canvas
    // chrome (5).
    overlay.style.zIndex = "2";
    container.appendChild(overlay);

    // Inject pointer-events for handles (overlay-level CSS). The
    // overlay itself uses pointer-events: none so empty-area clicks
    // pass through to the canvas; handle children opt back in.
    const style = document.createElement("style");
    style.textContent =
      "[data-handle] { pointer-events: auto !important; }" + BOARD_PAN_CURSOR_CSS + BOARD_LASER_CURSOR_CSS +
      SECTION_TOOL_CURSOR_CSS + STICKER_CURSOR_CSS;
    document.head.appendChild(style);

    const store = new YorkieBoardStore(doc);
    setStore(store);
    // Fonts that came with elements pasted from a deck.
    const untrackFonts = trackDeckFonts(store);
    // The name a new sticky records as its author; none on an anonymous
    // board. Read at creation time, so a rename mid-session is picked up.
    const stickyAuthor = (): string | undefined =>
      store.isAnonymous()
        ? undefined
        : (doc.getMyPresence() as BoardPresence | undefined)?.username || undefined;

    // Host fills the container edge-to-edge — there is no fitted slide
    // rect to center, unlike SlidesView's `computeFitSize`/`refitCanvas`.
    const initialRect = container.getBoundingClientRect();
    let hostW = Math.max(1, Math.round(initialRect.width));
    let hostH = Math.max(1, Math.round(initialRect.height));

    const sizeCanvas = (w: number, h: number) => {
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      overlay.style.width = `${w}px`;
      overlay.style.height = `${h}px`;
    };
    sizeCanvas(hostW, hostH);

    // Sections: editor host options + the section tool. Its closures read
    // `editor` and `fitElement`, declared below; they only run after mount.
    const sections = createBoardSections({
      store,
      container,
      readOnly: readOnly === true,
      getEditor: () => editor,
      getViewport: () => vp.current,
      fitElement: (id) => fitElement(id),
      isSceneTarget: (t) =>
        t === canvas || (t instanceof Node && overlay.contains(t)),
      onTitleEditingChange: () => keyboardReveal.sync(),
    });
    setSections(sections);

    // Live ink, laser, lasso and smart shapes; attached once the editor exists.
    const drawing = createBoardDrawingExtras({
      doc,
      store,
      readOnly: readOnly === true,
      ink,
      tools: drawingTools,
      getEditor: () => editor,
    });

    const editor = initializeEditor({
      ...sections.editorOptions,
      ...drawing.editorOptions,
      holdFonts: holdPastedFonts,
      onFontsLoaded: () => minimapRef.current?.repaintScene(),
      canvas,
      overlay,
      store,
      hostWidth: hostW,
      hostHeight: hostH,
      dpr,
      // Board-specific: an explicit pan/zoom transform instead of the
      // slides fixed fit-scale, plus AABB culling since the plane is
      // unbounded and only the visible screen rect needs painting.
      viewport: vp.current,
      cull: true,
      // A board has no slides — drop "Change layout…" (and any future
      // slide-scoped item) from the empty-canvas context menu; it maps
      // to a `notSupported()` throw on `YorkieBoardStore`.
      suppressSlideChrome: true,
      // Viewer-role share-link visitors get a read-only mount: the
      // editor still paints (including remote peer edits) but accepts
      // no pointer/keyboard input.
      readOnly,
      // Fingertip-sized hit slack for the 8px selection handles. Keyed
      // on the pointer being coarse rather than on viewport width: a
      // tablet, and a phone in landscape, are both wide enough to take
      // this mount and are both driven by a finger.
      touchHandleTolerance: isCoarsePointer()
        ? TOUCH_HANDLE_TOLERANCE
        : undefined,
      // "Fit to content" in the empty-canvas context menu. Wrapped in an
      // arrow because the zoom binding is created below (it needs the
      // minimap) — the call only ever happens after mount, so the
      // declaration order stays readable without hoisting.
      onFitToContent: () => zoom.fit(),
      // Mod+/ — the board's own sheet (`board-shortcuts.ts`), not the
      // slides one, half of which speaks of slides.
      onShowShortcutsHelp: () => setHelpOpen(true),
      // Snap move/resize onto the grid the user can see: the same
      // `gridStep(zoom)` ladder that paints it. Read per gesture frame,
      // so a zoom mid-drag changes the step under the cursor exactly as
      // it changes the painted lines.
      getSnapGrid: () =>
        gridSnapRef.current ? gridStep(vp.current.zoom) : null,
      // The board's own object leads the menu's "Insert …" group, dropped
      // where the user pointed — Miro and FigJam both offer it here.
      // Nothing to insert on a read-only mount.
      hostInsertMenuItems: (at) =>
        readOnly
          ? []
          : [
              {
                label: boardMessages().menu.insertSticky,
                run: () => {
                  dropStickyAt({
                    store,
                    editor,
                    at,
                    colorValue: STICKY_COLORS[0].value,
                    occupied: readStickyObstacles(),
                    visible: visibleWorldRect(vp.current, hostW, hostH),
                    author: stickyAuthor(),
                    reveal: revealBox,
                  });
                },
              },
              ...sections.insertMenuItems(at),
            ],
      // A new rectangle / ellipse starts as a light tint, not the slides
      // accent block that hides the stickies under it.
      shapeInsertStyle: boardShapeInsertStyle,
      // Right-click the empty canvas → the same toggle the toolbar has.
      // This is where Miro puts it, and it is the only place a user
      // deep in a drag-heavy flow will look.
      // Marker and eraser stay armed stroke after stroke (FigJam), and
      // draw with the pen picked in the toolbar.
      stickyInsertKinds: BOARD_STICKY_INSERT_KINDS,
      getInkStroke: () => inkStroke(ink.get()),
      hostCanvasMenuItems: (at) => [
        { label: "---", run: () => undefined },
        {
          label: boardMessages().menu.snapToGrid,
          selected: gridSnapRef.current,
          run: () => setGridSnapRef.current(!gridSnapRef.current),
        },
        // A board-wide document setting, so a read-only viewer cannot
        // flip it.
        ...(readOnly
          ? []
          : [
              {
                label: boardMessages().menu.hideStickyAuthors,
                selected: store.isAnonymous(),
                run: () => store.batch(() => store.setAnonymous(!store.isAnonymous())),
              },
            ]),
        ...sections.canvasMenuItems(at),
        ...(ritualMenusRef.current?.canvasItems(at) ?? []),
      ],
      // Element menu, one group per feature: section actions, select
      // similar + Tidy up (for a multi-selection), then the rituals'
      // "Comment". Spelled out because a key here would otherwise override
      // the one `sections.editorOptions` spreads in above. Nothing on a
      // read-only mount (no menu opens).
      hostElementMenuItems: (ctx) => [
        ...(sections.editorOptions.hostElementMenuItems?.(ctx) ?? []),
        ...selectSimilarMenuItems(readTopLevel(), ctx, (ids) =>
          editor.setSelection(ids),
        ),
        ...(ctx.selectedIds.length >= 2
          ? [{ label: boardMessages().menu.tidyUp, run: () => tidyUpSelection(editor, store) }]
          : []),
        ...(ritualMenusRef.current?.elementItems(ctx.at) ?? []),
      ],
      // Sticky notes: the author tag at the bottom edge, square stickies
      // that stay square on a corner drag, and a paste or duplicate that
      // lands on screen when its source is not.
      decorateElement: (ctx, element) =>
        drawStickyAuthor(ctx, element, store.isAnonymous()),
      lockAspectRatio: (element) =>
        isStickyElement(element) && stickyKeepsAspect(element),
      pasteOffset: (bounds) =>
        boardPasteOffset(bounds, visibleWorldRect(vp.current, hostW, hostH)),
    });
    editorRef.current = editor;
    setEditor(editor);
    // Before the pan / touch claims below, so a laser drag wins over both.
    const detachDrawing = drawing.attach({
      container,
      canvas,
      overlay,
      getViewport: () => vp.current,
      getHost: () => ({ w: hostW, h: hostH }),
      getCanvasRect: () => canvasRect,
      dpr,
      hand,
      sectionTool: sections.tool,
      ritualTool: ritualToolRef.current,
    });

    const minimap: BoardMinimap = createBoardMinimap({
      store,
      dpr,
      initialVisible: defaultMinimapVisible(),
      coarsePointer: isCoarsePointer(),
      getTheme: () => BOARD_PLANE_THEME,
      planeBackground: planeBackgroundRef.current,
      // A hidden section is covered on the minimap too.
      paintAfterElements: (ctx, slide, zoom) =>
        paintSections(ctx, slide.elements, zoom, { titles: false }),
      getHostSize: () => ({ w: hostW, h: hostH }),
      // Forward reference to `commitViewport`, declared below: the
      // dependency is circular (it repaints this minimap), so one side has
      // to be deferred. Safe past the TDZ because `createBoardMinimap`
      // only stores the callback — it fires on a click, long after mount.
      onNavigate: (worldCenter) => {
        commitViewport(
          centerViewportOnWorld(vp.current, worldCenter, { w: hostW, h: hostH }),
        );
      },
    });
    container.appendChild(minimap.element);
    minimapRef.current = minimap;
    minimap.repaintScene();
    minimap.repaintViewport(vp.current);

    // Every element's frame — the scene bounds a fit is resolved from.
    const readTopLevel = () => {
      const snapshot = store.read() as SlidesDocument;
      const slide = snapshot.slides[0] as Slide | undefined;
      return slide ? slide.elements : [];
    };
    const readFrames = (): Frame[] => readTopLevel().map((e) => e.frame);
    // What a new sticky steps off. A section is a container, not an
    // obstacle: counting it would push every sticky dropped inside one
    // out past its edge.
    const readStickyObstacles = (): Frame[] =>
      readTopLevel()
        .filter((e) => !isSectionElement(e))
        .map((e) => e.frame);
    // Chrome floating over the canvas (minimap, find box, download button)
    // that a fit keeps content out from under.
    const getInsets = () => measureOverlayInsets(container, { w: hostW, h: hostH });
    // "The viewport just changed", by any path — the zoom readout leaves
    // "Fit" on it and the find box's outline follows it.
    const viewportSignal = createViewportSignal();
    // Set once the zoom binding exists (below); the open-time fit can run
    // before it does.
    let markFitted: (fitted: Viewport) => void = () => {};

    // THE viewport chokepoint. Every pan/zoom path — minimap navigate,
    // fit-to-content, the zoom dropdown, wheel, space/middle-drag — goes
    // through here, so a consumer of the viewport (the renderer, the
    // minimap's viewport rect, the background grid) only has to be wired
    // once. These used to be three statements copy-pasted at each call
    // site, which is exactly how the grid would have been forgotten on one
    // of them.
    let stickyFlow: { refresh: () => void; dispose: () => void } | null = null;
    let presence: BoardPresenceController | null = null;
    const commitViewport = (next: Viewport) => {
      vp.current = next;
      editor.setViewport(vp.current);
      minimap.repaintViewport(vp.current);
      stickyFlow?.refresh();
      sections.onViewportCommitted();
      presence?.onViewportCommitted();
      applyGridBackground(
        container,
        gridKindRef.current,
        vp.current,
        BOARD_PLANE_THEME,
      );
      viewportSignal.emit(vp.current);
    };

    // Initial grid paint. NOT redundant with the mode/theme effect below:
    // that effect's first run can land before this container exists (the
    // component renders a loader until the document resolves), and it does
    // not re-run when the document arrives. Nor can the initial paint be
    // left to `commitViewport` — an empty board never commits one, because
    // `fitToContentOnce` has no content to frame.
    applyGridBackground(
      container,
      gridKindRef.current,
      vp.current,
      BOARD_PLANE_THEME,
    );

    // Open ON the board's content instead of at the world origin. Boards sit
    // far from (0, 0) — a Miro import especially — so `DEFAULT_VIEWPORT` shows
    // a magnified empty corner and the user has to hunt for their own content.
    // Runs at mount AND on every store change until it succeeds once: the
    // Yorkie document has usually not synced yet at mount, so there is nothing
    // to frame. Read-only (share-link) mounts fit too — an unnavigable board is
    // just as useless to a viewer. Once it fires it never runs again.
    const fitToContentOnce = createFitToContentOnce({
      latch: fitLatch.current,
      getFrames: readFrames,
      getHostSize: () => ({ w: hostW, h: hostH }),
      getInsets,
      apply: (fitted) => {
        markFitted(fitted);
        commitViewport(fitted);
      },
    });

    // The zoom dropdown's actions (and the context menu's repeatable Fit
    // to content, which is NOT the one-shot latch above). Applying lives
    // in the binding, so a label-only write-back never re-commits a
    // viewport — see `createBoardZoomBinding`.
    const zoom = createBoardZoomBinding(zoomValue, {
      getViewport: () => vp.current,
      getHost: () => ({ w: hostW, h: hostH }),
      getFrames: readFrames,
      commit: commitViewport,
      getInsets,
    });
    setZoomController(zoom.controller);
    navigateRef.current = (world) =>
      commitViewport(centerViewportOnWorld(vp.current, world, { w: hostW, h: hostH }));

    // Bring an off-screen world box (a sticky placed past the screen
    // edge, which then enters text edit) into view, centred.
    const revealBox = (box: Frame) =>
      commitViewport(
        centerViewportOnWorld(
          vp.current,
          { x: box.x + box.w / 2, y: box.y + box.h / 2 },
          { w: hostW, h: hostH },
        ),
      );
    // Frame one element (the sections list's go-to), like Shift+2.
    const fitElement = (id: string) => {
      const fitted = selectionFitViewport(readTopLevel(), [id], { w: hostW, h: hostH });
      if (!fitted) return;
      commitViewport(fitted);
      zoom.reportViewportZoom(fitted.zoom);
    };
    markFitted = zoom.markFitted;
    const offZoomNote = viewportSignal.subscribe(zoom.noteViewport);
    // Only now, with the binding listening: an open-time fit that lands
    // here records its scale (the `Fit · N%` label, and what `Mod+=`
    // steps from) and is not mistaken for leaving Fit.
    fitToContentOnce();
    setNav({
      getViewport: () => vp.current,
      getHost: () => ({ w: hostW, h: hostH }),
      getInsets,
      commit: commitViewport,
      subscribe: viewportSignal.subscribe,
    });

    stickyInserterRef.current = (colorValue: string) => {
      hand.set(false);
      sections.tool.set(false);
      stickerTool.set(false);
      // A sticky is its own tool: it ends a marker / eraser (which stay
      // armed stroke after stroke) or any other armed insert, which in
      // turn disarms the ritual tools.
      editor.setInsertMode(null);
      dropStickyAtViewportCenter({
        store,
        editor,
        viewport: vp.current,
        hostWidth: hostW,
        hostHeight: hostH,
        colorValue,
        occupied: readStickyObstacles(),
        author: stickyAuthor(),
        reveal: revealBox,
      });
    };

    // Sticky-first flow: Mod+Enter / Tab adjacent stickies, plain-text
    // paste as stickies, "+" handles round a selected sticky.
    stickyFlow = attachStickyFlow({
      container,
      store,
      editor,
      readOnly: readOnly === true,
      getViewport: () => vp.current,
      getHostSize: () => ({ w: hostW, h: hostH }),
      reveal: revealBox,
      author: stickyAuthor,
      isBoardTarget: (target) =>
        target === document.body ||
        (target instanceof Node && rootRef.current?.contains(target) === true),
      onPasteTruncated: (dropped) =>
        toast.info(
          boardMessages().pasteTruncated(MAX_PASTED_STICKIES, dropped),
        ),
    });

    // Image input: paste + drag-drop + toolbar button, all funneling to
    // insertImageOnSlide, centered on the current viewport. Disabled in
    // read-only mode and until the workspace id resolves (upload needs it).
    let disposeImagePaths: (() => void) | undefined;
    if (!readOnly && workspaceId) {
      const upload = makeBoardImageUpload(workspaceId);
      const center = () => screenToWorld(vp.current, { x: hostW / 2, y: hostH / 2 });
      disposeImagePaths = setupSlidesImagePaths({
        canvasWrap: container,
        editor,
        store,
        upload,
        center,
      });
      imageInserterRef.current = (file: File) => {
        void insertImageOnSlide({
          store,
          slideId: SYNTHETIC_SLIDE_ID,
          file,
          upload,
          center: center(),
        }).catch((err) => {
          // Auth expiry triggers a login redirect; a stale failure toast
          // would flash on the way out — swallow it (same as the paste/drop
          // handler and the rest of the app's mutation error paths).
          if (isAuthExpiredError(err)) return;
          // Mirrors the paste/drop path's failure handling
          // (`setupSlidesImagePaths`'s internal `insert()`) and the
          // slides toolbar's `handleImagePick` — `insertImageOnSlide`
          // itself never toasts, so the toolbar-click caller must.
          console.error("Failed to insert image", err);
          toast.error(boardMessages().imageInsertFailed);
        });
      };
    }

    // Cached canvas rect for the pointer/wheel hot paths below — a bare
    // `canvas.getBoundingClientRect()` forces a synchronous layout
    // reflow, and onWheel fires on every wheel tick. Refreshed here on
    // every ResizeObserver callback (which also covers the "no size
    // change but position shifted" case since the callback always
    // re-reads it, not just on the early-return branch below); the host
    // fills its flex parent edge-to-edge with no page-level scroll, so
    // resize is the only geometry change that matters.
    let canvasRect = canvas.getBoundingClientRect();
    const keyboardReveal = createKeyboardReveal({
      isTextEditing: () => editor.isTextEditing() || sections.getTitleInput() !== null,
      readBox: () => {
        const field = editor.getActiveTextEditor()?.container ?? sections.getTitleInput();
        const box = field?.getBoundingClientRect();
        if (!box) return null;
        const id = editor.getEditingElementId();
        const el = id ? findElementPath(readTopLevel(), id)?.at(-1) : undefined;
        return {
          rect: {
            x: box.left - canvasRect.left,
            y: box.top - canvasRect.top,
            w: box.width,
            h: box.height,
          },
          overflow: el?.type === "text" ? "end" : "center",
        };
      },
      keyboardOpen: () => getKeyboardInset() > 0,
      getViewport: () => vp.current,
      getHost: () => ({ w: hostW, h: hostH }),
      getInsets,
      commit: commitViewport,
    });
    let offCursorMove: (() => void) | undefined;
    const offTextEditing = editor.onTextEditingChange(() => {
      offCursorMove?.();
      // A growing text box pushes its last line under the keyboard.
      offCursorMove = editor.getActiveTextEditor()?.onCursorMove(() => keyboardReveal.sync());
      keyboardReveal.sync();
    });
    const resizeObserver = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (w !== hostW || h !== hostH) {
        hostW = w;
        hostH = h;
        sizeCanvas(hostW, hostH);
        editor.setHostSize(hostW, hostH);
      }
      canvasRect = canvas.getBoundingClientRect();
      minimap.repaintViewport(vp.current);
      keyboardReveal.sync();
    });
    resizeObserver.observe(container);

    // Peer cursors v2, follow / spotlight, cursor chat and emotes. All
    // presence writes inside go through `store.updatePresence`, none on a
    // read-only mount; see `board-presence.ts`.
    presence = attachBoardPresence({
      container,
      doc,
      store,
      readOnly: readOnly === true,
      editor,
      getViewport: () => vp.current,
      getHost: () => ({ w: hostW, h: hostH }),
      getCanvasRect: () => canvasRect,
      commitViewport,
      isBoardTarget: (target) =>
        target === document.body ||
        (target instanceof Node && rootRef.current?.contains(target) === true),
      theme: BOARD_PLANE_THEME,
      minimap,
    });
    setPresenceCtl(presence);
    followBridge?.attach(presence);

    // --- presence: peers ---
    //
    // `getOthersPresences()` / `subscribe('others', ...)` mirror
    // `YorkieSlidesStore.getPeers()` / `onPresenceChange()` verbatim —
    // read directly off `doc` since `YorkieBoardStore` doesn't wrap them
    // (see class doc comment).
    const pushPeers = () => {
      const peers = doc.getOthersPresences().map((p) => ({
        clientID: String(p.clientID),
        presence: p.presence as BoardPresence,
      }));
      editor.setPeers(mapBoardPeers(peers, BOARD_PLANE_THEME));
    };
    const offPeers = doc.subscribe("others", () => pushPeers());
    pushPeers();

    // Re-render on ANY store change — local batch commits OR remote
    // changes pushed in by another peer. Also refreshes peer chrome
    // (a peer's selection ring tracks elements anyone moved).
    const offChange = store.onChange(() => {
      // Before the repaints below: this is the change that first brings the
      // synced content in, and the minimap viewport rect painted afterwards
      // must reflect the framed viewport, not the stale origin one.
      fitToContentOnce();
      editor.markDirty();
      editor.render();
      pushPeers();
      minimap.repaintScene();
      minimap.repaintViewport(vp.current);
    });

    // Local presence: broadcast selection. `Presence.set` merges, so
    // only the board-specific field is passed — identity fields
    // (username/email/photo) are seeded once by BoardDetail's
    // `initialPresence` and stay intact across this partial update,
    // exactly like SlidesView's `broadcast()`.
    //
    // This is the listener the "presence writes go through the store"
    // rule in the file header exists for: it fires synchronously from
    // inside `store.batch()` when an insert commit selects the element
    // it just added.
    //
    // Silent on a read-only mount, for the same reason the pointer listeners
    // above are not even attached: `updatePresence` is a `doc.update()`, so
    // it is a local change the next `PushPull` carries with verb `rw`, which
    // the Yorkie auth webhook (enforcing by default) refuses for a share-link
    // `viewer` — wedging the viewer's own sync the first time they click an
    // element.
    const offSelection = editor.onSelectionChange(() => {
      if (readOnly) return;
      store.updatePresence({
        selectedElementIds: editor.getSelection().slice(),
      });
    });

    // --- wheel: ctrl/cmd zoom-at-cursor, plain pan ---
    //
    // Bound to `container`, not `canvas`: the overlay injects
    // `[data-handle] { pointer-events: auto }` so selection/resize
    // handles are hit-testable above the canvas, which means a wheel
    // tick while the cursor sits over a handle targets the handle
    // element and bubbles through `overlay`/`container` — never
    // reaching a canvas-bound listener (zoom/pan would silently stop,
    // and `preventDefault()` would never run, over a handle). `canvas`
    // and `overlay` both fill `container` exactly (no border/padding),
    // so the cached `canvasRect` below remains the correct reference
    // rect for the cursor→world offset math regardless of which
    // descendant the event originated on.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Same predicate `applyWheelToViewport` branches on: only a
      // ctrl/cmd tick zooms, a plain tick pans.
      const zoomed = e.ctrlKey || e.metaKey;
      const next = applyWheelToViewport(vp.current, {
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        shiftKey: e.shiftKey,
        pageWidth: hostW,
        pageHeight: hostH,
        offsetX: e.clientX - canvasRect.left,
        offsetY: e.clientY - canvasRect.top,
      });
      // Reflect wheel/pinch zoom in the toolbar readout. LABEL-ONLY:
      // `reportViewportZoom` writes the value channel and nothing else,
      // so this scale — applied below, anchored at the CURSOR — is never
      // re-resolved and re-committed about the host centre. Reported
      // BEFORE the commit so the first tick out of Fit carries the
      // `wheel` source (the readout flashes); after it, `noteViewport`
      // would already have moved the label as a plain `program` write.
      // Skipped on a pan tick, which changes no scale; leaving "Fit" after
      // a pan is `zoom.noteViewport`'s job (via `commitViewport`).
      if (zoomed) zoom.reportViewportZoom(next.zoom, "wheel");
      commitViewport(next);
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    // Safari / the Tauri macOS app (WKWebView) send a trackpad pinch as
    // `gesture*` events, never as ctrl+wheel; the kit turns them into
    // incremental factors. `wheel: false` — the listener above owns it.
    const detachGestureZoom = attachWheelZoom(
      container,
      (factor, at) => {
        const next = zoomAt(
          vp.current,
          { x: at.clientX - canvasRect.left, y: at.clientY - canvasRect.top },
          factor,
        );
        zoom.reportViewportZoom(next.zoom, "pinch");
        commitViewport(next);
      },
      { wheel: false },
    );

    // --- space-drag / middle-drag pan ---
    let spaceDown = false;
    let panning = false;
    let panPointerId: number | null = null;
    let panLastX = 0;
    let panLastY = 0;

    // One writer for the pan cursor, so Space, the hand tool, a viewer's
    // drag and a live pan cannot disagree about it (see `panCursor`).
    const syncPanCursor = () => {
      const next = panCursor({
        panning,
        spaceDown,
        hand: hand.get(),
        readOnly: readOnly === true,
      });
      for (const el of [canvas, overlay]) {
        if (next) el.dataset.boardPan = next;
        else delete el.dataset.boardPan;
      }
    };
    syncPanCursor();
    // Arming the hand drops any armed insert tool; arming an insert tool
    // (toolbar or key) drops the hand, so exactly one tool is ever live.
    // Arming it also drops the selection: its handles sit in the overlay,
    // and a hand drag is a pan wherever it starts.
    const offHand = hand.subscribe(() => {
      if (hand.get()) {
        sections.tool.set(false);
        editor.setInsertMode(null);
        if (editor.isTextEditing()) editor.exitTextEditing();
        editor.clearSelectionAndScope();
      }
      syncPanCursor();
    });
    // The pan claim above takes `pointerdown`, but the editor's `dblclick`
    // (enter text edit / crop) is a separate event it never saw. While a
    // left-drag pans, two quick grabs on a sticky must stay a pan.
    const onDoubleClick = (e: MouseEvent) => {
      if (!hand.get() && !spaceDown) return;
      e.preventDefault();
      e.stopPropagation();
    };
    container.addEventListener("dblclick", onDoubleClick, { capture: true });
    const offInsertMode = editor.onInsertModeChange(() => {
      if (editor.getInsertMode() !== null) {
        hand.set(false);
        sections.tool.set(false);
      }
    });
    // The section tool is one more exclusive tool, with its own cursor.
    const offSectionTool = sections.tool.subscribe(() => {
      const on = sections.tool.get();
      if (on) {
        hand.set(false);
        editor.setInsertMode(null);
        if (editor.isTextEditing()) editor.exitTextEditing();
        editor.clearSelectionAndScope();
      }
      for (const el of [canvas, overlay]) {
        if (on) el.dataset.boardSectionTool = "";
        else delete el.dataset.boardSectionTool;
      }
    });

    // Space-to-pan. Capture phase so it beats the slides editor's
    // type-to-edit (Space on a selected sticky would otherwise open a
    // text edit); `handleBoardSpaceKey` leaves Space to editable fields
    // (the SiteHeader rename input, the Share dialog, a focused toolbar
    // button), menus and dialogs, and a live text edit.
    const onKeyDown = (e: KeyboardEvent) => {
      handleBoardSpaceKey(e, {
        isTextEditing: () => editor.isTextEditing(),
        isEditableTarget: (target) =>
          isEditableTarget(target) || isTextEntryTarget(target),
        setSpaceDown: (on) => {
          if (spaceDown === on) return;
          spaceDown = on;
          syncPanCursor();
        },
      });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      spaceDown = false;
      syncPanCursor();
    };
    // If Space is held and the window loses focus (tab away, switch
    // app) before `keyup` fires, `spaceDown` would otherwise latch
    // true forever — the cursor stays stuck at "grab" and the next
    // drag pans instead of selecting. `blur` is the only reliable
    // signal here (no `keyup` is guaranteed to follow).
    const onWindowBlur = () => {
      spaceDown = false;
      syncPanCursor();
    };
    // Single-key tools (FigJam's V / H / T / S / R / O / L / X) and the
    // view keys (Shift+1 / Shift+2); the gates live in
    // `handleBoardToolKey`. Capture phase, so the view keys win over the
    // editor's type-to-edit on a selection — see that function.
    const onToolKey = (e: KeyboardEvent) => {
      handleBoardToolKey(e, {
        editor,
        readOnly: readOnly === true,
        fit: () => zoom.fit(),
        fitSelection: () => {
          const fitted = selectionFitViewport(
            readTopLevel(),
            editor.getSelection(),
            { w: hostW, h: hostH },
            getInsets(),
          );
          if (!fitted) return;
          commitViewport(fitted);
          zoom.reportViewportZoom(fitted.zoom);
        },
        zoomActual: () => zoom.controller.set(1),
        // Mirrors the slides editor's type-to-edit gate: one selected
        // text box or shape (stickies are shapes) takes a typed letter.
        selectionTakesTyping: () => {
          const ids = editor.getSelection();
          if (ids.length !== 1) return false;
          const path = findElementPath(readTopLevel(), ids[0]);
          const el = path?.[path.length - 1];
          return el?.type === "text" || el?.type === "shape";
        },
        setHand: (on) => hand.set(on),
        setSection: (on) => sections.tool.set(on),
        dropSticky: () => stickyInserterRef.current?.(STICKY_COLORS[0].value),
        armInk: (pen) => armInkPen(editor, ink, pen),
        setLaser: readOnly ? undefined : (on) => drawingTools.laser.set(on),
        setLasso: (on) => drawingTools.lasso.set(on),
        isBoardTarget: (target) =>
          target === document.body ||
          (target instanceof Node && rootRef.current?.contains(target) === true),
      });
    };
    // Mod+F (find on board), Alt+Shift+T (tidy up) and FigJam's
    // Mod+G / Mod+Shift+G / Mod+] / Mod+[.
    const onUtilityKey = (e: KeyboardEvent) => {
      handleBoardUtilityKey(e, {
        editor,
        readOnly: readOnly === true,
        isBoardTarget: (target) =>
          target === document.body ||
          (target instanceof Node && rootRef.current?.contains(target) === true),
        openFind: () => {
          setFindOpen(true);
          setFindFocus((n) => n + 1);
        },
        tidyUp: () => tidyUpSelection(editor, store),
      });
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keydown", onToolKey, true);
    document.addEventListener("keydown", onUtilityKey, true);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);

    const onPointerDown = (e: PointerEvent) => {
      // Which drags pan is `claimsPanDrag`'s call. Touch never does here:
      // on a tablet with a keyboard folio, Space held plus a finger down
      // would otherwise satisfy this AND the touch gesture below, and both
      // would pan (its `stopPropagation` does not stop a listener on the
      // same node), doubling the travel.
      const claimed = claimsPanDrag({
        button: e.button,
        pointerType: e.pointerType,
        spaceDown,
        hand: hand.get(),
        readOnly: readOnly === true,
        onScene: e.target instanceof Node && (e.target === canvas || overlay.contains(e.target)),
      });
      if (!claimed) return;
      e.preventDefault();
      // Registered on `container` (an ancestor of both the reused
      // editor's canvas and overlay) in the CAPTURE phase, and only
      // once we've decided to actually claim the gesture: this halts
      // dispatch before the event ever reaches the editor's own
      // canvas/overlay pointerdown listeners, so a space/middle-drag
      // pan never also starts a marquee-select or deselect underneath
      // it. `stopPropagation()` on a bubble-phase listener attached
      // directly to `canvas` would be too late for this — the editor's
      // listener is registered on that same element earlier (inside
      // `initializeEditor`) and same-element listeners always fire in
      // registration order regardless of the `capture` flag. A normal
      // click/drag (neither branch above) falls through untouched, so
      // element selection/drag/resize still reach the editor.
      e.stopPropagation();
      panning = true;
      panPointerId = e.pointerId;
      panLastX = e.clientX;
      panLastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      syncPanCursor();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!panning || e.pointerId !== panPointerId) return;
      const dx = e.clientX - panLastX;
      const dy = e.clientY - panLastY;
      panLastX = e.clientX;
      panLastY = e.clientY;
      commitViewport({
        ...vp.current,
        panX: vp.current.panX + dx,
        panY: vp.current.panY + dy,
      });
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!panning || e.pointerId !== panPointerId) return;
      panning = false;
      panPointerId = null;
      canvas.releasePointerCapture(e.pointerId);
      syncPanCursor();
    };
    container.addEventListener("pointerdown", onPointerDown, { capture: true });
    // After the pan claim, so Space / middle-drag still pan with it armed.
    const detachSections = sections.attach();
    const detachStickers = readOnly
      ? undefined
      : attachStickerPlacement({
          container,
          canvas,
          overlay,
          store,
          editor,
          tool: stickerTool,
          getViewport: () => vp.current,
          getCanvasRect: () => canvasRect,
          // On an empty board the first sticker is also the first content,
          // which the fit-on-open would frame, moving it off the pointer.
          beforePlace: () => {
            fitLatch.current.done = true;
          },
          hand,
          sectionTool: sections.tool,
          laser: drawingTools.laser,
          lasso: drawingTools.lasso,
          ritualTool: ritualToolRef.current,
        });
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);

    // --- touch: one-finger pan, two-finger pinch zoom ---
    //
    // Every pan path above needs hardware touch cannot produce — a
    // keyboard for Space, a third button for the middle-drag, a wheel —
    // and `container`'s `touch-action: none` denies the browser its own
    // pan on top of that. So until this, a board was unreachable by
    // finger past whatever happened to be on screen at open.
    //
    // Registered AFTER the space/middle handler above, on the same
    // element and phase, so the two run in registration order. They
    // cannot both claim: that one returns unless a middle button or
    // Space is involved, neither of which exists in a touch stream.
    let selectionBeforePress: readonly string[] = [];
    const detachTouch = attachBoardTouchGestures(container, {
      getViewport: () => vp.current,
      commit: commitViewport,
      // The editor answers "is anything under this point" — it owns the
      // hit-test and the group drill-in scope the answer depends on.
      //
      // A read-only mount answers "nothing, anywhere": it binds no
      // pointer handlers at all, so conceding a press over an element
      // would hand it to nobody and leave a viewer unable to pan off
      // whatever their finger happened to land on.
      // The hand tool answers the same way: a finger on content pans. So
      // does the sticker tool, whose tap places one there instead.
      hasContentAt: readOnly
        ? () => false
        : (x, y) => !hand.get() && !stickerTool.get() && editor.hasContentAt(x, y),
      toCanvasPoint: (x, y) => ({
        x: x - canvasRect.left,
        y: y - canvasRect.top,
      }),
      // The empty-canvas press was intercepted before the editor could
      // run its own path, which is where a click on nothing clears the
      // selection AND pops any group drill-in. `setSelection([])` would
      // only do the first half, leaving a scope no finger could ever
      // exit — and a group whose frame was never refit on the way out.
      onEmptyTap: () => {
        // The editor commits an open text box on a press outside it,
        // from the same handler our claim intercepted — so the host has
        // to replay that too, or a tap on empty canvas would leave the
        // caret live in a sticky the user has visibly left.
        if (editor.isTextEditing()) editor.exitTextEditing();
        editor.clearSelectionAndScope();
      },
      // The board's canvas menu carries Paste, the insert entries and
      // "Snap to grid" — a finger has no other way to reach any of them.
      // Suppressed on a read-only mount, where every entry it would open
      // is either a mutation or disabled.
      // Returns whether a menu opened: on a read-only mount none does,
      // and the press must stay eligible to become a pan rather than
      // ending in a mode that blocks navigation for a viewer.
      onLongPress: readOnly
        ? () => false
        : (x, y) => {
            stickerTool.set(false);
            editor.openContextMenuAt(x, y);
            return true;
          },
      onZoomChange: (z) => zoom.reportViewportZoom(z, "pinch"),
      // A finger on the canvas draws / erases while those tools are
      // armed; a second finger takes the gesture back as a pinch.
      isInkArmed: readOnly ? () => false : () => isInkArmed(editor.getInsertMode()),
      onInkInterrupted: () => editor.cancelInkStroke(),
      onEditorPress: () => {
        selectionBeforePress = editor.getSelection().slice();
      },
      // The first finger selected what it landed on. An id inside a group
      // cannot be selected again once the press popped the group's scope.
      onEditorInterrupted: () => {
        const topLevel = new Set(readTopLevel().map((e) => e.id));
        if (selectionBeforePress.every((id) => topLevel.has(id))) {
          editor.setSelection(selectionBeforePress);
        } else {
          editor.clearSelectionAndScope();
        }
      },
    }, {
      // The minimap is a child of `container` too, and its own
      // drag-to-navigate is a plain bubble-phase listener that a claim
      // here would swallow.
      isSceneSurface: (target) => target === canvas || target === overlay,
      // Selection handles and the open text box.
      isEditorChrome: (target) =>
        !readOnly && target instanceof Node && target !== overlay && overlay.contains(target),
    });

    // RAF loop so async asset loads (e.g. the image cache backing image
    // elements) repaint — mirrors SlidesView's render loop.
    //
    // `render()` short-circuits at idle: it returns BEFORE calling
    // `store.read()` when the renderer is clean and no text-edit or
    // crop session is active. That guard is load-bearing here — a board
    // is one unbounded slide, so `YorkieBoardStore.read()` deep-unwraps
    // the entire document (a `JSON.parse` per element `frame`/`data`).
    //
    // An earlier version of this comment claimed the loop was already
    // cheap "because render() no-ops when the renderer isn't dirty".
    // That was false: the no-op lived inside `SlideRenderer.render()`,
    // i.e. *after* the read. An idle board with ~3000 elements burnt
    // ~65 ms and ~12.6k `JSON.parse` calls per frame (≈15 fps).
    let raf = 0;
    const tick = () => {
      editor.render();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      resizeObserver.disconnect();
      offTextEditing();
      offCursorMove?.();
      container.removeEventListener("wheel", onWheel);
      detachGestureZoom();
      container.removeEventListener("pointerdown", onPointerDown, { capture: true });
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      detachTouch();
      detachStickers?.();
      offHand();
      offInsertMode();
      offSectionTool();
      detachSections();
      detachDrawing();
      sections.tool.set(false);
      delete canvas.dataset.boardSectionTool;
      delete overlay.dataset.boardSectionTool;
      setSections(null);
      container.removeEventListener("dblclick", onDoubleClick, { capture: true });
      delete canvas.dataset.boardPan;
      delete overlay.dataset.boardPan;
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keydown", onToolKey, true);
      document.removeEventListener("keydown", onUtilityKey, true);
      offZoomNote();
      setNav(null);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
      cancelAnimationFrame(raf);
      followBridge?.attach(null);
      presence?.dispose();
      presence = null;
      setPresenceCtl(null);
      offSelection();
      offChange();
      offPeers();
      minimap.dispose();
      minimapRef.current = null;
      editor.detach();
      untrackFonts();
      store.dispose();
      editorRef.current = null;
      setEditor(null);
      setStore(null);
      setZoomController(null);
      stickyInserterRef.current = null;
      stickyFlow?.dispose();
      navigateRef.current = null;
      disposeImagePaths?.();
      imageInserterRef.current = null;
      style.remove();
    };
    // `zoomValue` is a ref-held singleton with a stable identity for the
    // component's lifetime, so listing it never re-runs this effect — it
    // is here only to satisfy exhaustive-deps.
  }, [didMount, doc, readOnly, workspaceId, zoomValue, hand, followBridge, ink, drawingTools, stickerTool]);

  // Repaint the grid when the MODE changes — the one input that moves
  // without the viewport moving (the plane never follows the app theme,
  // see `board-plane.ts`). Pan/zoom is covered by
  // `commitViewport`, and the initial paint by the mount effect.
  // Deliberately a separate effect: listing `gridKind` on the mount effect
  // would tear down and rebuild the whole editor on every toggle.
  useEffect(() => {
    minimapRef.current?.setPlaneBackground(planeBackground);
  }, [planeBackground]);

  // The header's export menu reads the same store and editor as the view.
  const exportInHeader = useBoardExportHandoff(onExportTargetChange, store, editor);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    applyGridBackground(container, gridKind, vp.current, BOARD_PLANE_THEME);
    minimapRef.current?.repaintViewport(vp.current);
  }, [gridKind]);

  useEffect(() => {
    if (!store) return;
    const check = () =>
      setIsEmpty((store.read().slides[0]?.elements.length ?? 0) === 0);
    check();
    return store.onChange(check);
  }, [store]);

  // The board's picture for the template gallery
  // (docs/design/template-gallery.md): the whole board, framed on its content
  // and rendered offscreen by the same path "Download as PNG" takes. Not a
  // photograph of the canvas — that carried the author's viewport (wide
  // empty margins, or content cut off at the edge) and, in a dark-mode
  // session, the dimmed plane. The plane is the deck theme's own background,
  // as every export is.
  useEffect(() => {
    if (!store) return;
    return registerThumbnailSource(documentId, () =>
      renderBoardThumbnail(store.read()),
    );
  }, [documentId, store]);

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
    // `min-w-0` because this root is a flex item of `PreviewSurface`'s row:
    // with the default `min-width: auto` it grows to the toolbar's unwrapped
    // width, the row's `overflow-hidden` clips the strip at the right edge of
    // a phone, and the toolbar never becomes the scroller it is built to be.
    <div ref={rootRef} className="flex h-full w-full min-h-0 min-w-0 flex-col">
      {/* Toolbar sits ABOVE the canvas host as a sibling, not a wrapper —
          the mount effect measures `containerRef.getBoundingClientRect()`
          for canvas sizing and `canvas.getBoundingClientRect()` for
          pointer→world mapping, so the toolbar must not add to (or live
          inside) that measured box. Hidden entirely for viewer-role
          share-link visitors, matching every other insert affordance. */}
      {!readOnly && (
        <BoardToolbar
          editor={editor}
          store={store}
          zoomController={zoomController}
          gridKind={gridKind}
          onGridKindChange={(kind) => {
            setGridKind(kind);
            saveGridKind(kind);
          }}
          gridSnap={gridSnap}
          onGridSnapChange={(next) => setGridSnapRef.current(next)}
          sections={sections}
          collabControls={
            <BoardFacilitateControls
              store={store}
              editor={editor}
              presence={presenceCtl}
              laser={drawingTools.laser}
              disabled={!workspaceId}
            />
          }
        />
      )}
      <div className="relative flex-1 w-full min-h-0">
        <div
          ref={containerRef}
          data-document-id={documentId}
          // The editor's own text inputs (a sticky being typed into) live in
          // here, so `Mod+=` there zooms the board, not the page.
          data-zoom-surface=""
          className="relative w-full h-full"
          style={{ backgroundColor: planeBackground }}
        />
        <BoardRituals
          editor={editor}
          store={store}
          hand={hand}
          containerRef={containerRef}
          vpRef={vp}
          readOnly={readOnly === true}
          menuRef={ritualMenusRef}
          navigateRef={navigateRef}
          isBoardTarget={(target) =>
            target === document.body ||
            (target instanceof Node && rootRef.current?.contains(target) === true)
          }
        />
        {isEmpty && !readOnly && <BoardEmptyHint workspaceId={workspaceId} />}
        {/* The insert tools, floating bottom-centre (FigJam, Miro); hidden
            for viewers like the toolbar. See `board-tool-dock.tsx`. */}
        {!readOnly && (
          <BoardToolDock
            editor={editor}
            hand={hand}
            ink={ink}
            drawingTools={drawingTools}
            stickerTool={stickerTool}
            sections={sections}
            disabled={!workspaceId}
            onInsertSticky={(color) => stickyInserterRef.current?.(color)}
            onInsertImage={(file) => imageInserterRef.current?.(file)}
            recolorSelectedStickies={(color) => recolorSelectedStickies(editor, store, color)}
            stampTool={<BoardStampTool store={store} disabled={!workspaceId} />}
            stampTray={<BoardStampTray store={store} disabled={!workspaceId} />}
            commentTool={<BoardCommentTool disabled={!workspaceId} />}
            ritualMode={ritualTool?.mode ?? "none"}
            disarmExtraTools={() => collab?.tool.setMode("none")}
          />
        )}
        {!exportInHeader && (
          <BoardExportMenu store={store} editor={editor} title={title || boardMessages().fallbackTitle} />
        )}
        {findOpen && nav && store && (
          <BoardFindBox
            nav={nav}
            readElements={() => store.read().slides[0]?.elements ?? []}
            focusRequest={findFocus}
            onClose={() => setFindOpen(false)}
          />
        )}
        <BoardTimerChip store={store} />
        {/* Top-centre: the tool dock owns the bottom centre. */}
        <ZoomToast controller={zoomController} className="top-4 bottom-auto" />
      </div>
      <ShortcutsHelpDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        title={boardMessages().keyboardShortcuts}
        shortcuts={boardShortcuts()}
        categoryOrder={boardShortcutCategories()}
        formatCombo={formatCombo}
      />
    </div>
  );
}

export default BoardView;
