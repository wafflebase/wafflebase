import {
  safeWorksheetRecordValues,
  initialize,
  Spreadsheet,
  Grid,
  Cell,
  CellStyle,
  Ref,
  Sref,
  getWorksheetCell,
  buildMergeCoverMap,
  cellAnchorAt,
  sparseAxes,
  worksheetAxes,
  parseRef,
  toSref,
  type MergeSpan,
  type Thread,
  type CommentAuthor,
  type CommentAnchor,
  LinkCardAttribute,
  type LinkHoverInfo,
  type UndoSelection,
  type ChartPatch,
  applyChartPatch,
  SHEET_KEYS,
} from "@wafflebase/sheets";
import { isImeKeyEvent, matchesAny } from "@wafflebase/core/keymap";
import {
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { ChunkBoundary } from "@/components/chunk-boundary";
import { useQuery } from "@tanstack/react-query";
import { fetchMeOptional } from "@/api/auth";
import { Loader } from "@/components/loader";
import { FormattingToolbar } from "@/components/formatting-toolbar";
import { useTheme } from "@/components/theme-provider";
import {
  shouldApplyUndoJump,
  type UndoJumpTarget,
} from "@/app/spreadsheet/undo-jump";
import { useDocument } from "@yorkie-js/react";
import type { SheetImage, SheetShape } from "@wafflebase/sheets";
import { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { WHOLE_CHART, type ChartTarget } from "./charts/chart-target";
import { duplicateChart } from "./charts/chart-duplicate";
import { uploadImageFile } from "./image-upload";
import { applyShapePatch } from "./shape-object-utils";
import { selectionToA1 } from "./rule-panel-utils";
import "./sheet-fonts";
import { YorkieStore } from "./yorkie-store";
import { needsRecalc } from "./remote-change-utils";
import { UserPresence } from "@/types/users";
import { useMobileSheetGestures } from "@/hooks/use-mobile-sheet-gestures";
import { ZoomToast } from "@/app/shared/zoom/zoom-toast";
import { bindSheetZoom, useSheetZoom } from "./sheet-zoom";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  MobileEditPanel,
  type MobileEditPanelHandle,
} from "@/components/mobile-edit-panel";
import { useKeyboardOffset } from "@/hooks/use-keyboard-offset";
import { usePhoneViewport } from "@/hooks/use-phone-viewport";
import { SheetContextMenu } from "@/components/sheet-context-menu";
import { useSendToChat } from "@/components/chat/use-send-to-chat";
import { sheetSendToChatAnchor } from "./chat-anchor";
import { FindBar } from "@/components/find-bar";
import { toast } from "sonner";
import {
  chartAfter,
  computeNewChartPlacement,
  detectChartSourceLayout,
  getDefaultChartColumns,
  getDefaultChartTitle,
} from "./chart-utils";
import { CommentPopover } from "./components/comments/CommentPopover";
import { SheetLinkPopover } from "./components/SheetLinkPopover";
import { useWorkspaceMembers } from "@/components/comments/use-workspace-members";
import { copyThread } from "./yorkie-worksheet-comments";
import { SheetsShortcutsHelp } from "./sheets-shortcuts-help";
import { renderSheetThumbnail } from "./sheet-thumbnail";
import { registerThumbnailSource } from "@/lib/thumbnail-capture";
import { useThumbnailAutoCapture } from "@/hooks/use-thumbnail-auto-capture";
import { spreadsheetMessages } from "./messages";

function newChartId(): string {
  return `chart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function isDefaultLikeStyle(style: CellStyle | undefined): boolean {
  if (!style) {
    return true;
  }

  const isFalseOrUnset = (value: boolean | undefined) => value === undefined || value === false;
  const isDefaultTextAlign = style.al === undefined || style.al === "left";
  const isDefaultVerticalAlign = style.va === undefined || style.va === "top";
  const isDefaultNumberFormat = style.nf === undefined || style.nf === "plain";
  const isDefaultDecimalPlaces = style.dp === undefined || style.dp === 2;
  const isDefaultTextColor = style.tc === undefined || style.tc === "";
  const isDefaultBackgroundColor = style.bg === undefined || style.bg === "";
  const isDefaultCurrency = style.cu === undefined || style.cu === "";

  return (
    isFalseOrUnset(style.b) &&
    isFalseOrUnset(style.i) &&
    isFalseOrUnset(style.u) &&
    isFalseOrUnset(style.st) &&
    isFalseOrUnset(style.bt) &&
    isFalseOrUnset(style.br) &&
    isFalseOrUnset(style.bb) &&
    isFalseOrUnset(style.bl) &&
    isDefaultTextColor &&
    isDefaultBackgroundColor &&
    isDefaultTextAlign &&
    isDefaultVerticalAlign &&
    isDefaultNumberFormat &&
    isDefaultDecimalPlaces &&
    isDefaultCurrency
  );
}

const ChartObjectLayer = lazyWithRetry(() =>
  import("./chart-object-layer").then((module) => ({
    default: module.ChartObjectLayer,
  })),
);
const ChartEditorPanel = lazyWithRetry(() =>
  import("./chart-editor-panel").then((module) => ({
    default: module.ChartEditorPanel,
  })),
);
const ConditionalFormatPanel = lazyWithRetry(() =>
  import("./conditional-format-panel").then((module) => ({
    default: module.ConditionalFormatPanel,
  })),
);
const DataValidationPanel = lazyWithRetry(() =>
  import("./data-validation-panel").then((module) => ({
    default: module.DataValidationPanel,
  })),
);
const PivotEditorPanel = lazyWithRetry(() =>
  import("./pivot/pivot-editor-panel").then((module) => ({
    default: module.PivotEditorPanel,
  })),
);
const ImageObjectLayer = lazyWithRetry(() =>
  import("./image-object-layer").then((module) => ({
    default: module.ImageObjectLayer,
  })),
);
// Pulls the slides canvas renderer, so it loads only for a tab with shapes.
const ShapeObjectLayer = lazyWithRetry(() =>
  import("./shape-object-layer").then((module) => ({
    default: module.ShapeObjectLayer,
  })),
);

/**
 * Renders the SheetView component.
 */
export function SheetView({
  tabId,
  readOnly = false,
  peerJumpTarget = null,
  commentJumpTarget = null,
  undoJumpTarget = null,
  onUndoJump,
  addPivotTab,
  workspaceId,
  documentId,
  zoomId,
  previewing = false,
  activeTabIdRef,
  onToggleCommentsPanel,
  onSwitchTab,
}: {
  tabId: string;
  readOnly?: boolean;
  peerJumpTarget?: {
    activeCell: NonNullable<UserPresence["activeCell"]>;
    targetTabId?: UserPresence["activeTabId"];
    requestId: number;
  } | null;
  commentJumpTarget?: {
    sref: string;
    requestId: number;
  } | null;
  /**
   * An undo or redo replayed a step in a different tab. Set once the host has
   * switched to it, so this mount can restore the selection it named.
   */
  undoJumpTarget?: UndoJumpTarget | null;
  /**
   * Reports an undo or redo whose step belonged to another tab. The host
   * switches tabs and hands the selection back through `undoJumpTarget`.
   *
   * Both hosts that can reach undo pass it — `DocumentLayout` and the
   * share-link view, which is read-only only for the `viewer` role and so
   * lets an editor undo. Omitting it on a host that *can* undo would put
   * cross-tab undo back in the state this exists to fix: applied to the
   * CRDT, invisible on screen.
   */
  onUndoJump?: (selection: UndoSelection) => void;
  addPivotTab?: (sourceTabId: string, sourceRange: string) => void;
  workspaceId?: string;
  /**
   * Enables comment notification reports. Omitted (the anonymous share-link
   * view) simply means no reports.
   */
  documentId?: string;
  /**
   * What this viewer's zoom is remembered under when there is no
   * `documentId`: the share-link view passes its token. Defaults to
   * `documentId`.
   */
  zoomId?: string;
  /**
   * True while a revision preview is open over this mount.
   *
   * The preview overlay covers this view, which contains every control
   * painted inside the grid — but not the comment popover, which is
   * `absolute z-30` against the overlay's `z-20` and so paints *above* it,
   * fully clickable, with Reply / Resolve / Edit / Delete all writing to the
   * live document behind the preview. Covering cannot contain it, so this
   * withholds it: while a preview is open, no editing control is both
   * rendered and reachable (`preview-surface.tsx`). Hosts with no version
   * history (the share-link view) omit it.
   */
  previewing?: boolean;
  /**
   * The host's current tab. A tab with a view of its own (datasource,
   * lakehouse) unmounts this one, whose props cannot tell that from the
   * document closing; without this, a phone draft is lost on that switch.
   */
  activeTabIdRef?: { readonly current: string | null };
  onToggleCommentsPanel?: () => void;
  /**
   * Switches to the previous (`-1`) or next (`+1`) sheet tab, for Alt+Up /
   * Alt+Down — Google Sheets' tab chords. The tabs belong to the host;
   * without it the chords do nothing.
   */
  onSwitchTab?: (delta: -1 | 1) => void;
}) {
  const { resolvedTheme: theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  // The grid plus everything laid over it (charts, images, popovers): where
  // ctrl+wheel and a tablet pinch zoom the grid.
  const zoomSurfaceRef = useRef<HTMLDivElement>(null);
  const [didMount, setDidMount] = useState(false);
  const [sheetRenderVersion, setSheetRenderVersion] = useState(0);
  const [selectedChartId, setSelectedChartId] = useState<string | null>(null);
  /** The part of the selected chart that is selected. */
  const [chartTarget, setChartTarget] = useState<ChartTarget>(WHOLE_CHART);
  useLayoutEffect(() => setChartTarget(WHOLE_CHART), [selectedChartId]);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [chartEditorOpen, setChartEditorOpen] = useState(false);
  /** Above 0 when the keyboard opened the editor, which then takes focus. */
  const [chartEditorFocus, setChartEditorFocus] = useState(0);
  const [conditionalFormatOpen, setConditionalFormatOpen] = useState(false);
  const [dataValidationOpen, setDataValidationOpen] = useState(false);

  // Comment popover state. The pinned axis-ID anchor is what makes the popover
  // resilient to remote renders: notifySelectionChange fires on every render
  // (including remote-change repaints), so comparing axis IDs lets us tell
  // "user moved to a new cell" apart from "remote tick on the same cell".
  const [commentPopoverOpen, setCommentPopoverOpen] = useState(false);
  // A revision preview withholds the popover rather than covering it (see
  // `previewing`). Every popover surface — the element and both of its
  // placement effects — keys off this one value, so a popover left open when
  // the preview opened disappears and re-measures its position when the
  // preview closes, instead of reappearing at coordinates measured against a
  // grid that may have moved underneath it.
  const commentPopoverVisible = commentPopoverOpen && !previewing;
  const [activeCellForComment, setActiveCellForComment] = useState<Ref | null>(null);
  const commentPopoverOpenRef = useRef(false);
  const popoverAnchorRef = useRef<{ rowId: string; colId: string } | null>(null);
  const { data: currentUserData } = useQuery({
    queryKey: ["me", "optional"],
    queryFn: fetchMeOptional,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const commentAuthor = useMemo<CommentAuthor | null>(
    () =>
      currentUserData
        ? {
            userId: String(currentUserData.id),
            username: currentUserData.username,
            photo: currentUserData.photo || undefined,
          }
        : null,
    [currentUserData],
  );
  const mentionMembers = useWorkspaceMembers(workspaceId);
  const [paintFormatActive, setPaintFormatActive] = useState(false);
  const [paintFormatSourceRef, setPaintFormatSourceRef] = useState<Ref | null>(
    null,
  );
  const [paintFormatSourceIndicatorVisible, setPaintFormatSourceIndicatorVisible] =
    useState(false);
  const [findBarOpen, setFindBarOpen] = useState(false);
  // Bumped per Cmd/Ctrl+F so an already-open find bar refocuses its query.
  const [findFocusRequest, setFindFocusRequest] = useState(0);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const isMobile = useIsMobile();
  const [mobileEditState, setMobileEditState] = useState<{
    cellRef: string;
    /** The stored value; a draft equal to it is not written back. */
    value: string;
    /** What the panel opens with: `value`, or a function just picked. */
    text: string;
    session: number;
  } | null>(null);
  // Mirrors `mobileEditState` for effects that must read the open draft
  // without re-running whenever it changes (the viewport-switch effect).
  const mobileEditStateRef = useRef(mobileEditState);
  mobileEditStateRef.current = mobileEditState;
  const mobileEditValueRef = useRef<string>("");
  const mobileEditOpenedAtRef = useRef<number>(0);
  const mobileEditSessionRef = useRef(0);
  /**
   * The edited cell by axis id. A collaborator inserting a row above moves it
   * under the open panel, and its draft must follow.
   */
  const mobileEditAnchorRef = useRef<{ rowId?: string; colId?: string }>({});
  /**
   * Returns stepping to the next row, which is not leaving the edit. A count:
   * a value typed ahead starts its step before the previous one has settled.
   */
  const mobileEditAdvancesRef = useRef(0);
  const mobileEditHandleRef = useRef<MobileEditPanelHandle>(null);
  const mobileEditPanelRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [bottomInset, setBottomInset] = useState(0);
  /** The top edge of the phone comment sheet, in client px. */
  const [commentSheetTop, setCommentSheetTop] = useState<number | null>(null);
  const phoneViewport = usePhoneViewport();
  const keyboardOffset = useKeyboardOffset();
  const isMobileRef = useRef(isMobile);
  useEffect(() => {
    isMobileRef.current = isMobile;
  }, [isMobile]);
  // Hyperlink hover card (docs/design/sheets/sheet-hyperlink.md §5).
  const [linkHover, setLinkHover] = useState<LinkHoverInfo | null>(null);
  const linkHoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const cancelLinkHoverClose = useCallback(() => {
    if (linkHoverCloseTimerRef.current !== null) {
      clearTimeout(linkHoverCloseTimerRef.current);
      linkHoverCloseTimerRef.current = null;
    }
  }, []);
  // Long enough to cross the few pixels between the cell and the card, which
  // belong to neither and so read to the engine as "the pointer left".
  const scheduleLinkHoverClose = useCallback(() => {
    cancelLinkHoverClose();
    linkHoverCloseTimerRef.current = setTimeout(() => {
      linkHoverCloseTimerRef.current = null;
      setLinkHover(null);
    }, 250);
  }, [cancelLinkHoverClose]);
  useEffect(() => cancelLinkHoverClose, [cancelLinkHoverClose]);

  const lastHandledPeerJumpRequestIdRef = useRef(0);
  const lastHandledCommentJumpRequestIdRef = useRef(0);
  const lastHandledUndoJumpRequestIdRef = useRef(0);
  // Held in a ref rather than read inside the mount effect: that effect
  // registers this on the engine, and depending on the prop would rebuild the
  // whole sheet whenever the host re-renders.
  const onUndoJumpRef = useRef(onUndoJump);
  onUndoJumpRef.current = onUndoJump;
  const onSwitchTabRef = useRef(onSwitchTab);
  onSwitchTabRef.current = onSwitchTab;
  // Same reason: the engine subscriptions below are registered once, in the
  // mount effect, and have to read today's value rather than the one that
  // was current when the sheet was built.
  const previewingRef = useRef(previewing);
  previewingRef.current = previewing;
  const sheetRef = useRef<Spreadsheet | undefined>(undefined);
  const hasChartsRef = useRef(false);
  const hasImagesRef = useRef(false);
  const hasShapesRef = useRef(false);
  const paintFormatActiveRef = useRef(false);
  const paintFormatPointerDownRef = useRef(false);
  const paintFormatApplyPendingRef = useRef(false);
  const paintFormatApplyingRef = useRef(false);
  const paintFormatUseDefaultStyleRef = useRef(false);
  const paintFormatSourceIndicatorVisibleRef = useRef(false);
  const paintFormatStyleRef = useRef<Partial<CellStyle> | undefined>(undefined);
  const storeRef = useRef<YorkieStore | undefined>(undefined);
  const { doc, loading, error } = useDocument<
    SpreadsheetDocument,
    UserPresence
  >();
  // Keep the documents-list preview current while this sheet is edited.
  useThumbnailAutoCapture(documentId, { doc, enabled: !readOnly });
  // The grid container only exists once the document has loaded; the input
  // hooks attach when it does.
  const gridMounted = !loading && !error;
  const zoomController = useSheetZoom({
    surfaceRef: zoomSurfaceRef,
    sheetRef,
    docId: zoomId ?? documentId,
    enabled: gridMounted,
  });
  useMobileSheetGestures({
    containerRef,
    // Charts, images and shapes sit beside the grid container, inside this
    // surface: a phone swipe that starts on one still pans the grid.
    surfaceRef: zoomSurfaceRef,
    sheetRef,
    zoomController,
    enabled: gridMounted,
  });

  const [pivotEditorOpen, setPivotEditorOpen] = useState(false);
  const root = doc?.getRoot();
  const hasCharts = !!root && safeWorksheetRecordValues(root.sheets[tabId]?.charts).length > 0;
  const hasImages = !!root && Object.keys(root.sheets[tabId]?.images || {}).length > 0;
  const hasShapes = !!root && Object.keys(root.sheets[tabId]?.shapes || {}).length > 0;
  const selectedChart =
    root && selectedChartId ? root.sheets[tabId]?.charts?.[selectedChartId] : undefined;

  // Detect whether the active tab is a pivot sheet via TabMeta.kind
  // (avoids reading deeply nested pivotTable from Yorkie CRDT proxy)
  const isPivotTab = root?.tabs[tabId]?.kind === "pivot";

  // Derive the comment anchor (stable rowId/colId) for the active cell
  const activeCellCommentAnchor = useMemo((): CommentAnchor | null => {
    if (!root || !activeCellForComment) return null;
    const ws = root.sheets[tabId];
    if (!ws) return null;
    const anchor = cellAnchorAt(ws, activeCellForComment);
    if (!anchor) return null;
    return { kind: 'sheet-cell', tabId, ...anchor };
  }, [root, tabId, activeCellForComment]);

  // Open threads for the active cell (unresolved only). Detach via copyThread
  // so React consumers see plain numbers for createdAt / editedAt instead of
  // the bigint values Yorkie returns from its Long primitives (see Issue B).
  const activeCellThreads = useMemo((): Thread[] => {
    if (!root || !activeCellCommentAnchor) return [];
    const ws = root.sheets[tabId];
    if (!ws?.comments) return [];
    return Object.values(ws.comments as Record<string, Thread>)
      .filter(
        (t) =>
          !t.resolved &&
          t.anchor.rowId === activeCellCommentAnchor.rowId &&
          t.anchor.colId === activeCellCommentAnchor.colId,
      )
      .map((t) => copyThread(t as Thread));
  }, [root, tabId, activeCellCommentAnchor]);

  useEffect(() => {
    // Auto-open pivot editor when switching to a pivot tab
    if (isPivotTab) {
      setPivotEditorOpen(true);
    } else {
      setPivotEditorOpen(false);
    }
  }, [isPivotTab, tabId]);

  useEffect(() => {
    hasChartsRef.current = hasCharts;
  }, [hasCharts]);

  useEffect(() => {
    hasImagesRef.current = hasImages;
  }, [hasImages]);

  useEffect(() => {
    hasShapesRef.current = hasShapes;
  }, [hasShapes]);

  const clearPaintFormatState = useCallback(() => {
    paintFormatActiveRef.current = false;
    paintFormatPointerDownRef.current = false;
    paintFormatApplyPendingRef.current = false;
    paintFormatApplyingRef.current = false;
    paintFormatUseDefaultStyleRef.current = false;
    paintFormatSourceIndicatorVisibleRef.current = false;
    paintFormatStyleRef.current = undefined;
    setPaintFormatActive(false);
    setPaintFormatSourceRef(null);
    setPaintFormatSourceIndicatorVisible(false);
  }, []);

  useEffect(() => {
    paintFormatActiveRef.current = paintFormatActive;
  }, [paintFormatActive]);

  useEffect(() => {
    paintFormatSourceIndicatorVisibleRef.current = paintFormatSourceIndicatorVisible;
  }, [paintFormatSourceIndicatorVisible]);

  // Keep ref in sync so the selection-change handler can read it without stale closure.
  // Clearing the pinned anchor on every close means the next open recomputes it from
  // the active cell rather than carrying over stale axis IDs from a prior session.
  useEffect(() => {
    commentPopoverOpenRef.current = commentPopoverOpen;
    if (!commentPopoverOpen) {
      popoverAnchorRef.current = null;
    }
  }, [commentPopoverOpen]);

  useEffect(() => {
    if (!paintFormatActive) return;

    const handlePointerUp = () => {
      if (!paintFormatPointerDownRef.current) return;
      paintFormatPointerDownRef.current = false;
      paintFormatApplyPendingRef.current = true;
      paintFormatSourceIndicatorVisibleRef.current = false;
      setPaintFormatSourceIndicatorVisible(false);
    };

    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);

    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [paintFormatActive]);

  const handleTogglePaintFormat = useCallback(async () => {
    const sheet = sheetRef.current;
    if (readOnly || !sheet) return;

    if (paintFormatActiveRef.current) {
      clearPaintFormatState();
      return;
    }

    const sourceStyle = await sheet.getActiveStyle();
    const useDefaultStyle = isDefaultLikeStyle(sourceStyle);
    const sourceRef = sheet.getActiveCell();
    if (!sourceRef) {
      return;
    }

    paintFormatStyleRef.current = useDefaultStyle
      ? undefined
      : { ...sourceStyle };
    paintFormatPointerDownRef.current = false;
    paintFormatApplyPendingRef.current = false;
    paintFormatApplyingRef.current = false;
    paintFormatUseDefaultStyleRef.current = useDefaultStyle;
    paintFormatSourceIndicatorVisibleRef.current = false;
    paintFormatActiveRef.current = true;
    setPaintFormatActive(true);
    setPaintFormatSourceRef({ ...sourceRef });
    setPaintFormatSourceIndicatorVisible(false);
    setSelectedChartId(null);
    setChartEditorOpen(false);
    setConditionalFormatOpen(false);
    setDataValidationOpen(false);
  }, [clearPaintFormatState, readOnly]);

  const handleInsertChart = useCallback(() => {
    if (readOnly) return;
    const sheet = sheetRef.current;
    if (!doc || !sheet) return;

    if (sheet.getSelectionType() !== "cell") {
      toast.error(spreadsheetMessages().selectRangeForChart);
      return;
    }

    const range = sheet.getSelectionRangeOrActiveCell();
    if (!range) {
      toast.error(spreadsheetMessages().selectRangeForChart);
      return;
    }

    const rowCount = range[1].r - range[0].r + 1;
    const colCount = range[1].c - range[0].c + 1;
    if (rowCount < 2 || colCount < 2) {
      toast.error(spreadsheetMessages().chartNeedsRange);
      return;
    }

    const chartId = newChartId();
    const sourceRange = `${toSref(range[0])}:${toSref(range[1])}`;
    const parsed = [range[0], range[1]] as const;
    const current = doc.getRoot();
    const defaults = getDefaultChartColumns(
      parsed,
      detectChartSourceLayout(current.sheets[tabId], parsed),
    );
    const columns = {
      sourceTabId: tabId,
      sourceRange,
      xAxisColumn: defaults.xAxisColumn ?? undefined,
      seriesColumns: defaults.seriesColumns,
    };
    const size = { width: 420, height: 260 };
    // Beside the data, never on top of it (Google Sheets parity).
    const placement = computeNewChartPlacement(sheet, parsed, size);
    const title = getDefaultChartTitle(current, columns);

    doc.update((root) => {
      const ws = root.sheets[tabId];
      if (!ws.charts) {
        ws.charts = {};
      }

      ws.charts[chartId] = {
        id: chartId,
        type: "bar",
        title,
        ...columns,
        ...placement,
        ...size,
      } as SheetChart;
    });

    setSelectedChartId(chartId);
    setChartEditorOpen(true);
    setConditionalFormatOpen(false);
    setDataValidationOpen(false);
  }, [doc, readOnly, tabId]);

  const handleUpdateChart = useCallback(
    (chartId: string, patch: ChartPatch) => {
      if (readOnly || !doc) return;

      doc.update((root) => {
        const chart = root.sheets[tabId]?.charts?.[chartId];
        if (chart) applyChartPatch(chart, patch);
      });
    },
    [doc, readOnly, tabId],
  );

  const handleDuplicateChart = useCallback(
    (chartId: string) => {
      if (readOnly || !doc) return;
      const chart = doc.getRoot().sheets[tabId]?.charts?.[chartId];
      if (!chart) return;
      const copy = duplicateChart(chart, newChartId());
      doc.update((root) => {
        const charts = root.sheets[tabId]?.charts;
        if (charts) charts[copy.id] = copy;
      });
      setSelectedChartId(copy.id);
    },
    [doc, readOnly, tabId],
  );

  const handleDeleteChart = useCallback(
    (chartId: string) => {
      if (readOnly || !doc) return;

      doc.update((root) => {
        const ws = root.sheets[tabId];
        if (!ws?.charts?.[chartId]) return;
        delete ws.charts[chartId];
      });

      if (selectedChartId === chartId) {
        setSelectedChartId(null);
        setChartEditorOpen(false);
      }
    },
    [doc, readOnly, selectedChartId, tabId],
  );

  const handleEditChart = useCallback((chartId: string, byKeyboard = false) => {
    setSelectedChartId(chartId);
    setChartEditorOpen(true);
    setChartEditorFocus((n) => (byKeyboard ? n + 1 : 0));
    setConditionalFormatOpen(false);
    setDataValidationOpen(false);
  }, []);

  const handleSelectChart = useCallback(
    (chartId: string | null) => {
      setSelectedChartId(chartId);
      if (chartId) {
        setSelectedImageId(null);
        setSelectedShapeId(null);
      } else {
        setChartEditorOpen(false);
      }
    },
    [],
  );

  const handleCloseChartEditor = useCallback(() => {
    setChartEditorOpen(false);
    sheetRef.current?.returnFocusToGrid();
  }, []);

  /** The way to the charts without a pointer: the first, then the next. */
  const selectNextChart = useCallback(() => {
    const root = doc?.getRoot();
    const charts = safeWorksheetRecordValues(root?.sheets[tabId]?.charts);
    if (charts.length === 0) return;
    const next = chartAfter(charts, selectedChartId);
    handleSelectChart(next.id);
    // Brings it into view; the grid keeps the keyboard for the chart.
    if (next.cell) void sheetRef.current?.focusCell(next.cell);
  }, [doc, handleSelectChart, selectedChartId, tabId]);

  const handleSelectImage = useCallback(
    (imageId: string | null) => {
      setSelectedImageId(imageId);
      if (imageId) {
        setSelectedChartId(null);
        setSelectedShapeId(null);
        setChartEditorOpen(false);
      }
    },
    [],
  );

  const handleSelectShape = useCallback(
    (shapeId: string | null) => {
      setSelectedShapeId(shapeId);
      if (shapeId) {
        setSelectedChartId(null);
        setSelectedImageId(null);
        setChartEditorOpen(false);
      }
    },
    [],
  );

  const handleInsertImage = useCallback(
    async (file: File, dropPoint?: { clientX: number; clientY: number }) => {
      if (readOnly || !doc || !workspaceId) return;
      try {
        const result = await uploadImageFile(file, workspaceId);
        const sheet = sheetRef.current;
        let anchor: string;
        let offsetX = 8;
        let offsetY = 8;

        if (dropPoint && sheet) {
          const ref = sheet.cellRefFromPoint(dropPoint.clientX, dropPoint.clientY);
          anchor = ref ? toSref(ref) : 'A1';
          if (ref) {
            const rect = sheet.getCellRectInScrollableViewport(ref);
            if (rect) {
              offsetX = dropPoint.clientX - rect.left;
              offsetY = dropPoint.clientY - rect.top;
            }
          }
        } else {
          const activeCell = sheet?.getActiveCell();
          anchor = activeCell ? toSref(activeCell) : 'A1';
        }
        const imageId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        doc.update((root) => {
          const ws = root.sheets[tabId];
          if (!ws.images) {
            ws.images = {};
          }
          ws.images[imageId] = {
            id: imageId,
            src: result.url,
            anchor,
            offsetX,
            offsetY,
            width: Math.min(result.width, 400),
            height: Math.min(result.width, 400) * (result.height / result.width),
            originalWidth: result.width,
            originalHeight: result.height,
          } as SheetImage;
        });

        handleSelectImage(imageId);
      } catch (err) {
        // `uploadImageFile` throws a plain `Error` with reader text for every
        // refusal it explains (type, size, the server's reason); anything else
        // — a `TypeError` from `fetch`, a decode failure — is developer text.
        toast.error(
          err instanceof Error && err.name === 'Error' && err.message
            ? err.message
            : spreadsheetMessages().imageInsertFailed,
        );
      }
    },
    [doc, handleSelectImage, readOnly, tabId, workspaceId],
  );

  const handleUpdateImage = useCallback(
    (imageId: string, patch: Partial<SheetImage>) => {
      if (readOnly || !doc) return;
      doc.update((root) => {
        const image = root.sheets[tabId]?.images?.[imageId];
        if (!image) return;
        if (patch.anchor !== undefined) image.anchor = patch.anchor;
        if (patch.offsetX !== undefined) image.offsetX = patch.offsetX;
        if (patch.offsetY !== undefined) image.offsetY = patch.offsetY;
        if (patch.width !== undefined) image.width = patch.width;
        if (patch.height !== undefined) image.height = patch.height;
      });
    },
    [doc, readOnly, tabId],
  );

  const handleDeleteImage = useCallback(
    (imageId: string) => {
      if (readOnly || !doc) return;
      doc.update((root) => {
        const ws = root.sheets[tabId];
        if (!ws?.images?.[imageId]) return;
        delete ws.images[imageId];
      });
      if (selectedImageId === imageId) {
        setSelectedImageId(null);
      }
    },
    [doc, readOnly, selectedImageId, tabId],
  );

  const handleUpdateShape = useCallback(
    (shapeId: string, patch: Partial<SheetShape>) => {
      if (readOnly || !doc) return;
      doc.update((root) => {
        const shape = root.sheets[tabId]?.shapes?.[shapeId];
        if (!shape) return;
        applyShapePatch(shape, patch);
      });
    },
    [doc, readOnly, tabId],
  );

  const handleDeleteShape = useCallback(
    (shapeId: string) => {
      if (readOnly || !doc) return;
      doc.update((root) => {
        const ws = root.sheets[tabId];
        if (!ws?.shapes?.[shapeId]) return;
        delete ws.shapes[shapeId];
      });
      if (selectedShapeId === shapeId) {
        setSelectedShapeId(null);
      }
    },
    [doc, readOnly, selectedShapeId, tabId],
  );

  const handleDragOver = useCallback((e: ReactDragEvent) => {
    if (readOnly) return;
    const hasImage = Array.from(e.dataTransfer.items).some((item) =>
      item.type.startsWith('image/'),
    );
    if (hasImage) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, [readOnly]);

  const handleDrop = useCallback(
    (e: ReactDragEvent) => {
      if (readOnly) return;
      e.preventDefault();
      const file = Array.from(e.dataTransfer.files).find((f) =>
        f.type.startsWith('image/'),
      );
      if (!file) return;
      void handleInsertImage(file, { clientX: e.clientX, clientY: e.clientY });
    },
    [readOnly, handleInsertImage],
  );

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (readOnly) return;

      // Don't intercept paste when editing a cell, formula bar, or dialog input.
      const target = e.target;
      if (target instanceof Element) {
        const grid = document.querySelector("[data-sheet-container]");
        if (!grid?.contains(target)) {
          return;
        }
      }

      const imageFile = Array.from(e.clipboardData?.items || [])
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .find((f): f is File => f !== null);

      if (imageFile) {
        e.preventDefault();
        void handleInsertImage(imageFile);
      }
    };

    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
  }, [readOnly, handleInsertImage]);

  const handleOpenConditionalFormat = useCallback(() => {
    setConditionalFormatOpen(true);
    setChartEditorOpen(false);
    setDataValidationOpen(false);
  }, []);

  const handleOpenDataValidation = useCallback(() => {
    setDataValidationOpen(true);
    setConditionalFormatOpen(false);
    setChartEditorOpen(false);
  }, []);

  const handleInsertPivotTable = useCallback(() => {
    if (readOnly || !addPivotTab) return;
    const sheet = sheetRef.current;
    if (!sheet) return;

    if (sheet.getSelectionType() !== "cell") {
      toast.error(spreadsheetMessages().selectRangeForPivot);
      return;
    }

    const range = sheet.getSelectionRangeOrActiveCell();
    if (!range) {
      toast.error(spreadsheetMessages().selectRangeForPivot);
      return;
    }

    const rowCount = range[1].r - range[0].r + 1;
    const colCount = range[1].c - range[0].c + 1;
    if (rowCount < 2 || colCount < 1) {
      toast.error(spreadsheetMessages().pivotNeedsRange);
      return;
    }

    const sourceRange = `${toSref(range[0])}:${toSref(range[1])}`;
    addPivotTab(tabId, sourceRange);
  }, [addPivotTab, readOnly, tabId]);

  const getSelectionRange = useCallback(() => {
    const sheet = sheetRef.current;
    return sheet ? selectionToA1(sheet) : null;
  }, []);

  const handleGridPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (
        paintFormatActiveRef.current &&
        event.pointerType === "mouse" &&
        paintFormatSourceRef
      ) {
        paintFormatSourceIndicatorVisibleRef.current = true;
        setPaintFormatSourceIndicatorVisible(true);
      }
      if (paintFormatActiveRef.current) {
        if (event.pointerType !== "mouse") {
          paintFormatSourceIndicatorVisibleRef.current = false;
          setPaintFormatSourceIndicatorVisible(false);
        }
        paintFormatPointerDownRef.current = true;
        paintFormatApplyPendingRef.current = false;
      }
      if (selectedChartId !== null) {
        setSelectedChartId(null);
      }
      if (selectedImageId !== null) {
        setSelectedImageId(null);
      }
      if (selectedShapeId !== null) {
        setSelectedShapeId(null);
      }
      if (chartEditorOpen) {
        setChartEditorOpen(false);
      }
      if (conditionalFormatOpen) {
        setConditionalFormatOpen(false);
      }
      if (dataValidationOpen) {
        setDataValidationOpen(false);
      }
    },
    [
      chartEditorOpen,
      conditionalFormatOpen,
      dataValidationOpen,
      paintFormatSourceRef,
      selectedChartId,
      selectedImageId,
      selectedShapeId,
    ],
  );

  // Phone-only engine chrome and editing: no formula bar or autofill handle,
  // touch selection handles, and a double-tap that opens `MobileEditPanel`
  // instead of the inline editor. It follows `isMobile` live — a foldable
  // crosses the breakpoint on every fold — on the mounted engine, so the
  // selection, scroll and any half-typed state survive the switch.
  /** Where the edited cell is now; null once a collaborator deleted it. */
  const resolveMobileEditRef = useCallback((): Ref | null => {
    const draft = mobileEditStateRef.current;
    if (!draft) return null;
    const { r, c } = parseRef(draft.cellRef);
    const { rowId, colId } = mobileEditAnchorRef.current;
    const sheetData = doc?.getRoot().sheets[tabId];
    if (!sheetData) return null;
    const { rows, cols } = worksheetAxes(sheetData);
    const row = rowId ? rows.indexOf(rowId) : r;
    const col = colId ? cols.indexOf(colId) : c;
    return row && col ? { r: row, c: col } : null;
  }, [doc, tabId]);

  /** Closes the panel, writing its draft to the cell it was opened on. */
  const closeMobileEdit = useCallback(
    (sheet: Spreadsheet) => {
      const draft = mobileEditStateRef.current;
      if (!draft) return;
      const currentValue = mobileEditValueRef.current;
      const ref = resolveMobileEditRef();
      if (ref && currentValue !== draft.value) {
        sheet.commitExternalEdit(currentValue, ref).catch((error) => {
          console.error("Failed to commit the mobile edit draft", error);
        });
      }
      // The engine may report the same move again before React re-renders.
      mobileEditStateRef.current = null;
      setMobileEditState(null);
    },
    [resolveMobileEditRef],
  );

  // Switching to another sheet rebuilds the engine without unmounting this
  // view, so a draft left open would be written to the next tab; switching to
  // any other kind of tab unmounts it and would lose the draft. Its own engine is still up
  // here: this cleanup runs before that of the effect that made it.
  const tabIdRef = useRef(tabId);
  tabIdRef.current = tabId;
  useEffect(
    () => () => {
      if ((activeTabIdRef ?? tabIdRef).current === tabId) return;
      if (sheetRef.current && !previewingRef.current) {
        closeMobileEdit(sheetRef.current);
      }
      mobileEditStateRef.current = null;
      setMobileEditState(null);
    },
    [activeTabIdRef, closeMobileEdit, tabId],
  );

  const applyMobileMode = useCallback(
    (sheet: Spreadsheet, mobile: boolean) => {
      sheet.setMobileMode(mobile).catch((error) => {
        console.error("Failed to switch the sheet's mobile mode", error);
      });
      sheet.setMobileEditCallback(
        mobile && !readOnly
          ? (cellRef, value, draft) => {
              const text = draft ?? value;
              const { r, c } = parseRef(cellRef);
              const sheetData = doc?.getRoot().sheets[tabId];
              const axes = sheetData && worksheetAxes(sheetData);
              mobileEditAnchorRef.current = {
                rowId: axes?.rows.idAt(r),
                colId: axes?.cols.idAt(c),
              };
              mobileEditValueRef.current = text;
              if (!mobileEditStateRef.current) {
                mobileEditOpenedAtRef.current = Date.now();
              }
              mobileEditSessionRef.current += 1;
              setMobileEditState({
                cellRef,
                value,
                text,
                session: mobileEditSessionRef.current,
              });
              sheet.previewExternalEdit(text);
            }
          : null,
      );
    },
    [doc, readOnly, tabId],
  );

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    // The panel renders only on a phone, so a draft left open would vanish
    // and then resurface, stale, on the next fold. Commit it the way moving
    // off the cell does — unless a revision preview is withholding it, where
    // a commit would write to the live sheet; that branch keeps it as is.
    // The commit runs here, not in a state updater (StrictMode may call one
    // twice), and before `setMobileMode`, so it targets the active cell
    // ahead of the engine's queued finishEditing and re-prime.
    if (!isMobile && !previewingRef.current) closeMobileEdit(sheet);
    applyMobileMode(sheet, isMobile);
  }, [applyMobileMode, closeMobileEdit, isMobile]);

  const mobileEditShown = isMobile && !!mobileEditState && !previewing;

  // While the panel is up, a tapped cell or a picked function is its to take
  // first: a formula waiting for a reference gets one.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!mobileEditShown || !sheet) return;
    sheet.setExternalEditor({
      insertReference: (reference) =>
        // iOS sends mouse events after the double-tap that opened the panel,
        // preventDefault or not. Those are no tap on a cell.
        Date.now() - mobileEditOpenedAtRef.current < 500 ||
        (mobileEditHandleRef.current?.insertReference(reference) ?? false),
      insertFunction: (name) => mobileEditHandleRef.current?.insertFunction(name),
    });
    return () => sheet.setExternalEditor(null);
  }, [mobileEditShown]);

  useEffect(() => {
    if (!commentPopoverVisible) setCommentSheetTop(null);
  }, [commentPopoverVisible]);
  const commentCover =
    phoneViewport && commentPopoverVisible ? commentSheetTop : null;
  const commentCovers = commentCover !== null;

  // The edit panel and the phone comment sheet are `fixed` over the bottom of
  // the grid. Give up that much of the column to them, so the cell they are
  // about can be scrolled into what is left.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = mobileEditPanelRef.current;
    if (!root || (!commentCovers && !(mobileEditShown && panel))) {
      setBottomInset(0);
      return;
    }
    const measure = () => {
      const top = Math.min(
        commentCover ?? Infinity,
        panel?.getBoundingClientRect().top ?? Infinity,
      );
      const overlap = root.getBoundingClientRect().bottom - top;
      setBottomInset(Math.max(0, Math.round(overlap)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (panel) observer.observe(panel);
    measure();
    return () => observer.disconnect();
  }, [mobileEditShown, commentCover, commentCovers, keyboardOffset]);

  // The engine keeps an edited cell in view through a resize; a commented one
  // is only selected, so ask for it, now and as the keyboard comes and goes.
  useEffect(() => {
    const container = containerRef.current;
    if (!commentCovers || !container) return;
    const observer = new ResizeObserver(() =>
      sheetRef.current?.revealActiveCell(),
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [commentCovers]);

  const handleMobileEditCommit = useCallback(
    async (value: string) => {
      const sheet = sheetRef.current;
      const ref = resolveMobileEditRef();
      // A value the cell's validation rejects stays in the panel to fix.
      if (sheet && ref && !(await sheet.commitExternalEdit(value, ref))) return;
      // Nothing is left to commit if the selection moves before the re-render.
      mobileEditStateRef.current = null;
      setMobileEditState(null);
    },
    [resolveMobileEditRef],
  );

  const handleMobileEditCommitAndNext = useCallback(
    async (value: string) => {
      const sheet = sheetRef.current;
      if (!sheet) return false;
      const ref = resolveMobileEditRef();
      if (!ref) {
        // The cell is gone, and what was typed for it with it.
        mobileEditStateRef.current = null;
        setMobileEditState(null);
        return false;
      }
      mobileEditAdvancesRef.current += 1;
      try {
        return await sheet.commitExternalEditAndAdvance(value, ref);
      } finally {
        mobileEditAdvancesRef.current -= 1;
      }
    },
    [resolveMobileEditRef],
  );

  const handleMobileEditCancel = useCallback(() => {
    // A selection move before the re-render would commit what was cancelled.
    mobileEditStateRef.current = null;
    setMobileEditState(null);
  }, []);

  const handleMobileEditValueChange = useCallback((value: string) => {
    mobileEditValueRef.current = value;
    sheetRef.current?.previewExternalEdit(value);
  }, []);

  const handleContextMenuCopy = useCallback(async () => {
    await sheetRef.current?.copy();
  }, []);

  const handleContextMenuCut = useCallback(async () => {
    await sheetRef.current?.cut();
  }, []);

  const handleContextMenuPaste = useCallback(async () => {
    await sheetRef.current?.paste();
  }, []);

  const handleContextMenuPasteValues = useCallback(async () => {
    await sheetRef.current?.pasteValues();
  }, []);

  const handleContextMenuDelete = useCallback(async () => {
    await sheetRef.current?.removeData();
  }, []);

  const handleInsertBefore = useCallback(async () => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const sel = sheet.getSelectedIndices();
    if (!sel) return;
    const count = sel.to - sel.from + 1;
    if (sel.axis === "row") {
      await sheet.insertRows(sel.from, count);
    } else {
      await sheet.insertColumns(sel.from, count);
    }
  }, []);

  const handleInsertAfter = useCallback(async () => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const sel = sheet.getSelectedIndices();
    if (!sel) return;
    const count = sel.to - sel.from + 1;
    if (sel.axis === "row") {
      await sheet.insertRows(sel.to + 1, count);
    } else {
      await sheet.insertColumns(sel.to + 1, count);
    }
  }, []);

  const handleDeleteRowCol = useCallback(async () => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const sel = sheet.getSelectedIndices();
    if (!sel) return;
    const count = sel.to - sel.from + 1;
    if (sel.axis === "row") {
      await sheet.deleteRows(sel.from, count);
    } else {
      await sheet.deleteColumns(sel.from, count);
    }
  }, []);

  // "Send to chat": a link to the selection, anchored by the axis ids of its
  // top-left cell (`chat-anchor.ts`). Selecting already grew the axis to
  // cover it wherever this mount may write, so this only reads; where the
  // ids are missing (a viewer past the written area) the link goes out
  // document-level rather than pointing at the wrong cells.
  const sendToChat = useSendToChat("sheet", documentId);
  const handleSendToChat = useCallback(() => {
    if (!sendToChat) return;
    sendToChat(sheetSendToChatAnchor(sheetRef.current, doc?.getRoot(), tabId));
  }, [sendToChat, doc, tabId]);

  // Open the comment popover/composer for the currently active cell,
  // even if the cell has no existing threads yet. Pin activeCellForComment
  // here too — onSelectionChange may not have fired yet (e.g., right after
  // load when A1 is the default selection and no click happened), and the
  // popover needs that ref to compute its anchor and position. Also seed
  // axis IDs for the active cell so addThread has a stable anchor.
  const openCommentComposerForActiveCell = useCallback(() => {
    if (readOnly) return;
    // `ensureAxisOrder` below is a `doc.update()` on the LIVE root, and the
    // shortcut that reaches here is normally stopped by `RevisionPreview`'s
    // capture-phase suppressor — which only exists once that lazy chunk has
    // mounted. Between opening a preview and the chunk resolving nothing is
    // painted and nothing is suppressed, so refuse here too.
    if (previewing) return;
    const sheet = sheetRef.current;
    const activeCell = sheet?.getActiveCell();
    if (activeCell) {
      storeRef.current?.ensureAxisOrder(activeCell.r, activeCell.c);
      setActiveCellForComment({ ...activeCell });
      // Pin the (rowId, colId) at open time so subsequent remote renders or
      // structural edits (row/col insert/delete) can be told apart from real
      // selection moves. Read directly from the Yorkie doc — ensureAxisOrder
      // above just seeded any missing IDs, so they are guaranteed to resolve.
      const ws = doc?.getRoot().sheets[tabId];
      const anchor = ws && cellAnchorAt(ws, activeCell);
      if (anchor) {
        popoverAnchorRef.current = anchor;
      }
    }
    setCommentPopoverOpen(true);
  }, [readOnly, previewing, doc, tabId]);

  const openFindBar = useCallback(() => {
    setFindBarOpen(true);
    setFindFocusRequest((n) => n + 1);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // A surface that consumed the key (the docked chat's own Mod+/, a
      // panel's Esc) calls preventDefault; an IME keydown is not a chord.
      if (e.defaultPrevented || isImeKeyEvent(e)) return;
      if (matchesAny(e, SHEET_KEYS.find)) {
        e.preventDefault();
        // The bar is withheld below while a preview is open, and Replace /
        // Replace All on it write the LIVE sheet while find/findNext move
        // the live selection and republish presence. Bound on `window`, so
        // the preview's capture-phase suppressor only covers it once that
        // lazy chunk has mounted; refuse here too rather than flip state
        // nothing will render.
        if (previewing) return;
        openFindBar();
      }
      if (!readOnly && !previewing && matchesAny(e, SHEET_KEYS.selectChart)) {
        e.preventDefault();
        selectNextChart();
      }
      // Open-only (Esc closes via Radix) matches the Slides binding;
      // `e.repeat` is filtered so auto-repeat on a held chord doesn't
      // flicker the dialog.
      if (matchesAny(e, SHEET_KEYS.showShortcuts) && !e.repeat) {
        e.preventDefault();
        setShortcutsHelpOpen(true);
      }
      // Matched on the physical key too: Option+M types `µ` on a Mac.
      if (matchesAny(e, SHEET_KEYS.insertComment)) {
        e.preventDefault();
        openCommentComposerForActiveCell();
      }
      if (matchesAny(e, SHEET_KEYS.toggleCommentsPanel)) {
        e.preventDefault();
        // The keyboard twin of the header toggle, which the host withholds
        // inside `EditingChrome` while a preview is open — because flipping
        // `commentsPanelOpen` there would mean closing the preview no longer
        // gives the panel back. A shortcut that writes the same state is the
        // same bug, and it is bound on `window`, so the preview's own
        // capture-phase suppressor only covers it once that lazy chunk has
        // mounted. Refuse here too.
        if (previewing) return;
        onToggleCommentsPanel?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    openCommentComposerForActiveCell,
    onToggleCommentsPanel,
    openFindBar,
    previewing,
    readOnly,
    selectNextChart,
  ]);

  const handleFindBarClose = useCallback(() => {
    setFindBarOpen(false);
  }, []);

  // The shortcut sheet opens from a keyboard chord, so it has no trigger for
  // Radix to hand focus back to and the keyboard would land on <body>.
  // Return it to the grid, on the cell that was selected.
  const handleShortcutsHelpOpenChange = useCallback((open: boolean) => {
    setShortcutsHelpOpen(open);
    if (!open) sheetRef.current?.returnFocusToGrid();
  }, []);

  // Withholding the find bar unmounts it, and its query lives in its own
  // component state — so the match highlights it already pushed onto the
  // engine (`setSearchHighlights`) would outlive the bar that explains them,
  // painted on the live grid with nothing left to clear them. Its own Close
  // does both; do the same here. `clearFind` only drops the highlight list
  // and repaints the overlay — it moves no selection, so nothing is
  // published from a document the user is no longer looking at.
  useEffect(() => {
    if (!previewing) return;
    setFindBarOpen(false);
    sheetRef.current?.clearFind();
  }, [previewing]);

  // Comment action handlers — delegate to YorkieStore via storeRef.
  // Throw on guard-failure so the composer keeps the user's draft visible
  // instead of silently clearing on a no-op submit.
  const handleCommentAddThread = useCallback(
    async (body: string) => {
      const t = spreadsheetMessages().comments;
      if (!commentAuthor) throw new Error(t.signInRequired);
      if (!activeCellCommentAnchor) {
        throw new Error(t.selectCellFirst);
      }
      const store = storeRef.current;
      if (!store) throw new Error(t.notReady);
      await store.addThread(activeCellCommentAnchor, body, commentAuthor, {
        documentId,
      });
    },
    [activeCellCommentAnchor, commentAuthor, documentId],
  );

  const handleCommentReply = useCallback(
    async (threadId: string, body: string) => {
      const t = spreadsheetMessages().comments;
      if (!commentAuthor) throw new Error(t.signInToReply);
      const store = storeRef.current;
      if (!store) throw new Error(t.notReady);
      await store.addReply(threadId, body, commentAuthor, { documentId });
    },
    [commentAuthor, documentId],
  );

  const handleCommentResolve = useCallback(
    async (threadId: string) => {
      if (!commentAuthor) return;
      const store = storeRef.current;
      await store?.setThreadResolved(threadId, true, commentAuthor, {
        documentId,
      });
      // Only close the popover if no other unresolved threads remain on this cell.
      // The just-resolved thread may still appear in activeCellThreads at call time,
      // so we exclude it explicitly when counting remaining open threads.
      const remaining = activeCellThreads.filter(
        (t) => t.id !== threadId && !t.resolved,
      );
      if (remaining.length === 0) {
        setCommentPopoverOpen(false);
      }
    },
    [commentAuthor, activeCellThreads, documentId],
  );

  const handleCommentEdit = useCallback(
    async (threadId: string, commentId: string, body: string) => {
      await storeRef.current?.editComment(threadId, commentId, body);
    },
    [],
  );

  const handleCommentDelete = useCallback(
    async (threadId: string, commentId: string) => {
      await storeRef.current?.deleteComment(threadId, commentId);
    },
    [],
  );

  useEffect(() => {
    setSelectedChartId(null);
    setSelectedImageId(null);
    setSelectedShapeId(null);
    setChartEditorOpen(false);
    setConditionalFormatOpen(false);
    setDataValidationOpen(false);
    setFindBarOpen(false);
    setCommentPopoverOpen(false);
    clearPaintFormatState();
  }, [clearPaintFormatState, tabId]);

  // NOTE(hackerwins): To prevent initialization of the spreadsheet
  // twice in development.
  useEffect(() => {
    setDidMount(true);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!didMount || !container || !doc) {
      return;
    }

    let sheet: Awaited<ReturnType<typeof initialize>> | undefined;
    const unsubs: Array<() => void> = [];
    let cancelled = false;
    let recalcInFlight = false;
    let recalcPending = false;
    let selectionFrame: number | null = null;
    let overlayFrame: number | null = null;
    let recalcFrame: number | null = null;

    const store = new YorkieStore(doc, tabId, readOnly);
    storeRef.current = store;
    initialize(container, {
      theme,
      store,
      readOnly,
      hideFormulaBar: isMobileRef.current,
      hideAutofillHandle: isMobileRef.current,
      showMobileHandles: isMobileRef.current,
      // A read-only viewer here is reading a document, so a plain click opens
      // the link under it (docs/design/sheets/sheet-hyperlink.md §5). The
      // engine's other read-only mounts — the datasource and lakehouse result
      // grids, the revision preview — are grids you click to select in, and
      // opt out by leaving this unset.
      openLinksOnClick: true,
    }).then((s) => {
      if (cancelled) {
        s.cleanup();
        return;
      }

      sheet = s;
      sheetRef.current = s;
      setSheetRenderVersion((v) => v + 1);

      // Zoom is per viewer, not per engine: a tab switch or theme toggle
      // remounts the engine at the level the controller holds. Every zoom
      // change re-measures the React layers anchored to cells (charts,
      // images, the comment and link popovers).
      unsubs.push(bindSheetZoom(s, zoomController));
      unsubs.push(s.onZoomChange(() => setSheetRenderVersion((v) => v + 1)));

      // Announce this tab's selection: a tab switch mounts the engine afresh
      // and `YorkieStore` moves only `activeTabId`, so until now presence
      // still carries the previous tab's selection
      // (docs/design/sheets/axis-id-selection.md). It runs after the
      // `cancelled` guard above on purpose — a mount torn down mid-initialize
      // (a fast tab switch, a theme toggle) must not write presence for a tab
      // the user has already left.
      s.publishSelection();

      // Surface data-validation rejections (e.g. a value that isn't in a
      // reject-mode dropdown list) as a toast.
      s.onValidationError((message) => {
        toast.error(message);
      });

      // Surface refused gestures (e.g. a drag-move that would corrupt a merged
      // block) so they don't look like the drag simply did nothing.
      s.onNotice((message) => {
        toast.error(message);
      });

      // Hyperlink hover card. The engine reports `null` once the pointer leaves
      // the cell for anywhere but the card (the wrapper carries
      // `LinkCardAttribute`), so closing is deferred to let the pointer cross
      // the gap, and the card cancels it on enter.
      s.onLinkHover((info) => {
        if (info) {
          cancelLinkHoverClose();
          setLinkHover(info);
        } else {
          scheduleLinkHoverClose();
        }
      });

      // An undo can replay a step that belongs to another tab — Yorkie's
      // history is per document, this engine is per tab. Without this the
      // undo lands correctly in the CRDT and looks like it did nothing.
      s.onUndoTabJump((selection) => {
        onUndoJumpRef.current?.(selection);
      });

      s.onSwitchSheet((delta) => {
        onSwitchTabRef.current?.(delta);
      });

      // The options above were read when `initialize` started; the viewport
      // may have crossed the phone breakpoint while it was awaited.
      applyMobileMode(s, isMobileRef.current);

      // Track sheet render cycles (scroll/selection/edits) so floating chart
      // objects stay aligned with the canvas viewport.
      unsubs.push(
        s.onSelectionChange(() => {
          if (
            (hasChartsRef.current || hasImagesRef.current || hasShapesRef.current || paintFormatSourceIndicatorVisibleRef.current || isMobileRef.current) &&
            selectionFrame === null
          ) {
            selectionFrame = requestAnimationFrame(() => {
              selectionFrame = null;
              setSheetRenderVersion((v) => v + 1);
            });
          }

          if (
            !paintFormatActiveRef.current ||
            !paintFormatApplyPendingRef.current ||
            paintFormatApplyingRef.current
          ) {
            return;
          }

          paintFormatApplyPendingRef.current = false;
          if (s.getSelectionType() !== "cell") {
            return;
          }

          paintFormatApplyingRef.current = true;
          const styleToApply = paintFormatStyleRef.current;
          const applyPromise = paintFormatUseDefaultStyleRef.current
            ? s.applyDefaultStyle()
            : styleToApply
              ? s.applyStyle(styleToApply)
              : s.applyDefaultStyle();
          void applyPromise.finally(() => {
            clearPaintFormatState();
          });
        }),
      );

      unsubs.push(
        s.onSelectionChange(() => {
          if (!mobileEditStateRef.current) return;
          // Withholding `MobileEditPanel` hides the draft; it does not
          // neutralize it. This fires on every render tick — remote-change
          // repaints keep arriving during a preview — and `commitExternalEdit`
          // is a write to the LIVE sheet. Hold the draft untouched instead,
          // so closing the preview gives the panel back exactly as it was.
          if (previewingRef.current || mobileEditAdvancesRef.current > 0) return;
          // Only a move off the cell ends the edit; the same cell is a repaint.
          const active = s.getActiveCell();
          const edited = resolveMobileEditRef();
          if (
            active &&
            edited &&
            active.r === edited.r &&
            active.c === edited.c
          ) {
            return;
          }
          closeMobileEdit(s);
        }),
      );

      // Track active cell for comment popover; auto-open when cell has comments.
      // notifySelectionChange fires on every render (worksheet.setOnRender),
      // so this runs on remote-change repaints too. We compare axis IDs
      // against the popover's pinned anchor to distinguish a real selection
      // move from a render tick on the same logical cell — otherwise typing
      // in the composer would be force-cancelled by any remote change.
      unsubs.push(
        s.onSelectionChange(() => {
          const activeCell = s.getActiveCell();
          if (!activeCell) return;
          setActiveCellForComment({ ...activeCell });

          const wsNow = doc.getRoot().sheets[tabId];
          if (!wsNow) return;
          const anchor = cellAnchorAt(wsNow, activeCell);

          if (commentPopoverOpenRef.current) {
            const pinned = popoverAnchorRef.current;
            // Same logical cell (axis IDs unchanged) → keep popover open even
            // if {r,c} shifted because of a remote row/col insert/delete.
            if (
              pinned &&
              anchor?.rowId === pinned.rowId &&
              anchor.colId === pinned.colId
            ) {
              return;
            }
            // Either user moved to a different cell, or the pinned row/col
            // was deleted remotely — close the popover.
            setCommentPopoverOpen(false);
            return;
          }

          // Popover is closed — auto-open if the new cell has unresolved threads.
          if (!anchor) return;
          if (!wsNow.comments) return;
          const hasThreads = Object.values(
            wsNow.comments as Record<string, Thread>,
          ).some(
            (t) =>
              !t.resolved &&
              t.anchor.rowId === anchor.rowId &&
              t.anchor.colId === anchor.colId,
          );
          if (hasThreads) {
            popoverAnchorRef.current = anchor;
            setCommentPopoverOpen(true);
          }
        }),
      );

      const runRemoteSync = (needsRecalc: boolean) => {
        if (cancelled || !sheet) return;
        if (recalcInFlight) {
          recalcPending = true;
          return;
        }

        recalcInFlight = true;
        sheet
          .reloadDimensions()
          .then(() => {
            if (cancelled || !sheet) return;
            if (needsRecalc) {
              return sheet.recalculateCrossSheetFormulas();
            }
            sheet.render();
          })
          .finally(() => {
            recalcInFlight = false;
            if (recalcPending) {
              recalcPending = false;
              queueMicrotask(() => runRemoteSync(needsRecalc));
            }
          });
      };

      const scheduleRemoteSync = (needsRecalc: boolean) => {
        if (cancelled || recalcFrame !== null) return;
        recalcFrame = requestAnimationFrame(() => {
          recalcFrame = null;
          runRemoteSync(needsRecalc);
        });
      };

      const scheduleOverlayRender = () => {
        if (overlayFrame !== null) return;
        overlayFrame = requestAnimationFrame(() => {
          overlayFrame = null;
          if (!cancelled && sheet) {
            sheet.renderOverlay();
          }
        });
      };

      // Wire up cross-sheet formula resolver
      s.setGridResolver(
        (sheetName: string, refs: Set<Sref>): Grid | undefined => {
          const root = doc.getRoot();
          // Find a worksheet tab by name (case-insensitive).
          const targetTabId = root.tabOrder.find((candidateTabId: string) => {
            const tab = root.tabs[candidateTabId];
            return (
              tab?.type === "sheet" &&
              tab.name.toUpperCase() === sheetName
            );
          });
          if (!targetTabId) return undefined;

          const ws = root.sheets[targetTabId];
          if (!ws) return undefined;

          // The merge map is a plain CRDT field, so this walk is spent against
          // the same budget `Sheet.rebuildMergeCoverMap` spends — one shared
          // reader (`buildMergeCoverMap`), which also survives a key that is
          // not a cell reference and a span that is not two positive integers.
          // A clamp only the engine applied would leave this resolver hanging
          // the tab on a map the engine itself refuses to walk.
          const { coverToAnchor } = buildMergeCoverMap(
            Object.entries(ws.merges ?? {}) as Array<[Sref, MergeSpan]>,
          );

          const grid: Grid = new Map();
          const axes = sparseAxes(ws);
          for (const localRef of refs) {
            const ref = parseRef(localRef);
            const sref = toSref(ref);
            const anchorSref = coverToAnchor.get(sref) || sref;
            const cellData = getWorksheetCell(ws, parseRef(anchorSref), axes);
            if (cellData) {
              grid.set(localRef, cellData as Cell);
            }
          }
          return grid;
        },
      );

      // Wire up FormulaResolver for cross-sheet cycle detection
      const currentTabName = doc.getRoot().tabs[tabId]?.name ?? '';
      s.setFormulaResolver(
        (sheetName: string): Map<string, string> | undefined => {
          const root = doc.getRoot();
          const targetTabId = root.tabOrder.find((candidateTabId: string) => {
            const tab = root.tabs[candidateTabId];
            return (
              tab?.type === "sheet" &&
              tab.name.toUpperCase() === sheetName
            );
          });
          if (!targetTabId) return undefined;

          const ws = root.sheets[targetTabId];
          if (!ws?.cells) return undefined;

          const formulas = new Map<string, string>();
          for (const [rowStr, cols] of Object.entries(ws.cells)) {
            if (!cols || typeof cols !== 'object') continue;
            for (const [colStr, cellData] of Object.entries(
              cols as Record<string, unknown>,
            )) {
              const cell = cellData as { f?: string } | undefined;
              if (cell?.f) {
                const r = parseInt(rowStr, 10);
                const c = parseInt(colStr, 10);
                formulas.set(toSref({ r, c }), cell.f);
              }
            }
          }
          return formulas;
        },
        currentTabName,
      );

      // Recalculate cross-sheet formulas on initial load (tab switch)
      // so that any changes made in other sheets are reflected immediately.
      //
      // Never on a read-only mount: the recalc pass persists each formula's
      // new cached value through the store, so a share-link viewer's mount
      // would write the CRDT root — a write the Yorkie auth webhook (now
      // enforcing by default) refuses, wedging the viewer's sync. Passing
      // `false` keeps the dimension reload + repaint and drops only the
      // write; `Spreadsheet.recalculateCrossSheetFormulas` refuses it at the
      // engine too, so neither this call site nor a future one can leak it.
      // That engine gate is the tested one
      // (`packages/sheets/test/view/spreadsheet-readonly-recalc.test.ts`),
      // which is what makes this gate an optimization — it saves a viewer the
      // wasted dependency pass — rather than the boundary itself.
      //
      // The cost is that a viewer renders the *persisted* cached value, which
      // is stale for as long as nobody recalculates it; the engine method's doc
      // comment states that trade-off and why recalculating in memory without
      // persisting was rejected.
      runRemoteSync(!readOnly);

      // Re-render on any remote change. Cell/merge/tab-name changes also
      // trigger cross-sheet formula recalculation; all other changes
      // (styles, dimensions, charts, filters, etc.) only reload state and
      // re-render without the expensive recalc pass.
      unsubs.push(
        doc.subscribe((e) => {
          // A `snapshot` replaced the whole root and carries no operations
          // to inspect, so it always takes the recalc path.
          if (e.type === "snapshot") {
            scheduleRemoteSync(!readOnly);
            return;
          }
          if (e.type !== "remote-change") return;
          const ops = (
            e as { value?: { operations?: Array<{ path?: string }> } }
          ).value?.operations;
          // Same read-only rule as the initial pass above: a remote edit
          // must repaint a viewer's grid, not make them write it back.
          scheduleRemoteSync(readOnly ? false : needsRecalc(ops));
        }),
      );
      unsubs.push(doc.subscribe("presence", scheduleOverlayRender));
    });

    return () => {
      cancelled = true;
      if (sheet) {
        sheet.cleanup();
      }
      sheetRef.current = undefined;
      // The engine this card belongs to is going away. `tabId` is in this
      // effect's deps, so a tab switch rebuilds the Spreadsheet without
      // unmounting SheetView — leaving a card anchored by cell reference to
      // the *new* tab's cell of the same name, still listing the old tab's
      // URLs.
      setLinkHover(null);
      storeRef.current = undefined;
      if (selectionFrame !== null) {
        cancelAnimationFrame(selectionFrame);
      }
      if (overlayFrame !== null) {
        cancelAnimationFrame(overlayFrame);
      }
      if (recalcFrame !== null) {
        cancelAnimationFrame(recalcFrame);
      }

      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [
    applyMobileMode,
    cancelLinkHoverClose,
    closeMobileEdit,
    resolveMobileEditRef,
    clearPaintFormatState,
    didMount,
    containerRef,
    doc,
    tabId,
    readOnly,
    scheduleLinkHoverClose,
    theme,
    zoomController,
  ]);

  // The sheet's picture for the template gallery
  // (docs/design/template-gallery.md): this tab's used range, painted by a
  // second, offscreen, read-only engine in the light theme. Photographing the
  // live grid carried the author's theme (a black grid from a dark-mode
  // session), their selection, and their viewport — on a large screen a
  // wide expanse of empty cells with the data a speck in one corner.
  useEffect(() => {
    if (!documentId || !doc) return;
    return registerThumbnailSource(documentId, () => {
      const worksheet = doc.getRoot().sheets?.[tabId];
      return worksheet ? renderSheetThumbnail(worksheet) : null;
    });
  }, [documentId, doc, tabId]);

  useEffect(() => {
    if (!selectedChartId) return;
    if (!root?.sheets[tabId]?.charts?.[selectedChartId]) {
      setSelectedChartId(null);
      setChartEditorOpen(false);
    }
  }, [root, selectedChartId, tabId]);

  useEffect(() => {
    if (!selectedImageId) return;
    if (!root?.sheets[tabId]?.images?.[selectedImageId]) {
      setSelectedImageId(null);
    }
  }, [root, selectedImageId, tabId]);

  useEffect(() => {
    if (!selectedShapeId) return;
    if (!root?.sheets[tabId]?.shapes?.[selectedShapeId]) {
      setSelectedShapeId(null);
    }
  }, [root, selectedShapeId, tabId]);

  useEffect(() => {
    if (!peerJumpTarget) return;
    // The hosts stop handing us new targets while a preview is open, but one
    // staged just before it opened would otherwise land under the banner —
    // `focusCell` moves the live selection and publishes it as presence.
    // Dropped, not deferred: consuming the request id keeps it from firing
    // whenever the preview closes, possibly much later, to wherever the peer
    // was at an unrelated moment.
    if (previewing) {
      lastHandledPeerJumpRequestIdRef.current = peerJumpTarget.requestId;
      return;
    }
    if (peerJumpTarget.targetTabId && peerJumpTarget.targetTabId !== tabId) {
      return;
    }
    if (peerJumpTarget.requestId === lastHandledPeerJumpRequestIdRef.current) {
      return;
    }

    const sheet = sheetRef.current;
    if (!sheet) return;

    lastHandledPeerJumpRequestIdRef.current = peerJumpTarget.requestId;
    setSelectedChartId(null);
    setChartEditorOpen(false);
    setConditionalFormatOpen(false);
    setDataValidationOpen(false);

    try {
      void sheet.focusCell(parseRef(peerJumpTarget.activeCell));
    } catch {
      // Ignore malformed presence values from remote peers.
    }
  }, [peerJumpTarget, previewing, sheetRenderVersion, tabId]);

  useEffect(() => {
    // Same containment as the peer jump above: `focusUndoSelection` moves the
    // live selection behind the preview banner, so a target staged just before
    // the preview opened is dropped rather than deferred — the undo step it
    // names may no longer exist by the time the preview closes.
    if (undoJumpTarget && previewing) {
      lastHandledUndoJumpRequestIdRef.current = undoJumpTarget.requestId;
      return;
    }
    if (
      !shouldApplyUndoJump(
        undoJumpTarget,
        tabId,
        lastHandledUndoJumpRequestIdRef.current,
      )
    ) {
      return;
    }
    // Narrowed by the guard above; re-stated for the type checker.
    if (!undoJumpTarget) return;

    const sheet = sheetRef.current;
    if (!sheet) return;

    lastHandledUndoJumpRequestIdRef.current = undoJumpTarget.requestId;
    sheet.focusUndoSelection(undoJumpTarget.selection);
  }, [undoJumpTarget, previewing, sheetRenderVersion, tabId]);

  useEffect(() => {
    if (!commentJumpTarget) return;
    // The panel that stages these is withheld while a preview is open, but one
    // staged just before it opened would still move the live selection — and
    // publish it as presence — under the banner. Consuming the request id also
    // keeps it from firing whenever the preview closes, by which time the
    // thread may have been resolved or its anchor moved.
    if (previewing) {
      lastHandledCommentJumpRequestIdRef.current = commentJumpTarget.requestId;
      return;
    }
    if (commentJumpTarget.requestId === lastHandledCommentJumpRequestIdRef.current) {
      return;
    }

    const sheet = sheetRef.current;
    if (!sheet) return;

    lastHandledCommentJumpRequestIdRef.current = commentJumpTarget.requestId;
    setSelectedChartId(null);
    setChartEditorOpen(false);
    setConditionalFormatOpen(false);
    setDataValidationOpen(false);

    try {
      void sheet.focusCell(parseRef(commentJumpTarget.sref));
    } catch {
      // Ignore malformed sref values.
    }
  }, [commentJumpTarget, previewing, sheetRenderVersion]);

  const paintFormatSourceIndicator = (() => {
    if (!paintFormatSourceIndicatorVisible || !paintFormatSourceRef) {
      return null;
    }
    const sheet = sheetRef.current;
    if (!sheet) return null;

    try {
      const viewport = sheet.getGridViewportRect();
      const sourceRect = sheet.getCellRect(paintFormatSourceRef);
      return (
        <div
          className="absolute pointer-events-none rounded-[2px]"
          style={{
            left: viewport.left + sourceRect.left,
            top: viewport.top + sourceRect.top,
            width: sourceRect.width,
            height: sourceRect.height,
            boxShadow: "inset 0 0 0 2px var(--color-primary)",
            zIndex: 12,
          }}
        />
      );
    } catch {
      return null;
    }
  })();

  // Comment popover placement — see docs/design/sheets/comments.md §6.5.
  // Preference order: right of cell → left of cell → stacked below/above.
  // Side modes keep the popover top-aligned with the cell, flipping up if
  // the bottom would overflow. Stacked mode clamps horizontally. In every
  // mode the active cell stays uncovered.
  const commentPopoverWrapperRef = useRef<HTMLDivElement>(null);
  const [commentPopoverPos, setCommentPopoverPos] = useState<{
    left: number;
    top: number;
  } | null>(null);

  // Reset position whenever the popover closes so the next open re-measures
  // before paint (avoids flashing at the previous cell's coords).
  useEffect(() => {
    if (!commentPopoverVisible) setCommentPopoverPos(null);
  }, [commentPopoverVisible]);

  useLayoutEffect(() => {
    if (!commentPopoverVisible || !activeCellForComment) return;
    const wrapper = commentPopoverWrapperRef.current;
    const sheet = sheetRef.current;
    if (!wrapper || !sheet) return;
    const parent = wrapper.parentElement;
    if (!parent) return;

    let cellRect;
    let viewport;
    try {
      viewport = sheet.getGridViewportRect();
      cellRect = sheet.getCellRect(activeCellForComment);
    } catch {
      return;
    }

    const popoverRect = wrapper.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    const popoverW = popoverRect.width;
    const popoverH = popoverRect.height;
    // Bail out if the wrapper hasn't rendered its child yet (first paint
    // before CommentPopover mounts); we'll re-run once it has dimensions.
    if (popoverW === 0 || popoverH === 0) return;

    const GAP = 4;
    const PAD = 8;
    const parentW = parentRect.width;
    const parentH = parentRect.height;

    const cellLeft = viewport.left + cellRect.left;
    const cellTop = viewport.top + cellRect.top;
    const cellRight = cellLeft + cellRect.width;
    const cellBottom = cellTop + cellRect.height;

    const fitsRight = cellRight + GAP + popoverW <= parentW - PAD;
    const fitsLeft = cellLeft - GAP - popoverW >= PAD;

    let left: number;
    let stacked = false;
    if (fitsRight) {
      left = cellRight + GAP;
    } else if (fitsLeft) {
      left = cellLeft - GAP - popoverW;
    } else {
      stacked = true;
      left = Math.max(PAD, Math.min(parentW - PAD - popoverW, cellLeft));
    }

    let top: number;
    if (!stacked) {
      // Top-aligned with cell, flip up if bottom overflows.
      if (cellTop + popoverH <= parentH - PAD) {
        top = Math.max(PAD, cellTop);
      } else {
        top = Math.max(PAD, cellBottom - popoverH);
      }
    } else if (cellBottom + GAP + popoverH <= parentH - PAD) {
      top = cellBottom + GAP;
    } else if (cellTop - GAP - popoverH >= PAD) {
      top = cellTop - GAP - popoverH;
    } else {
      top = Math.max(PAD, parentH - PAD - popoverH);
    }

    setCommentPopoverPos((prev) =>
      prev && prev.left === left && prev.top === top ? prev : { left, top },
    );
  }, [
    commentPopoverVisible,
    activeCellForComment,
    activeCellThreads.length,
    sheetRenderVersion,
  ]);

  // Link card placement: under the cell, flipping above when the bottom would
  // overflow, clamped horizontally. Unlike the comment popover it may cover
  // the cell it belongs to — the card is what you came to read.
  const linkPopoverWrapperRef = useRef<HTMLDivElement>(null);
  const [linkPopoverPos, setLinkPopoverPos] = useState<{
    left: number;
    top: number;
  } | null>(null);

  // A preview withholds the card (see the render gate below). Close it rather
  // than just hide it, so the engine is told the card is gone and the card does
  // not come back, unasked, when the preview closes.
  useEffect(() => {
    if (!previewing) return;
    cancelLinkHoverClose();
    setLinkHover(null);
  }, [previewing, cancelLinkHoverClose]);

  useEffect(() => {
    if (linkHover) return;
    setLinkPopoverPos(null);
    // The engine keeps its hover while the pointer is in the card; once the
    // card is gone it has to let go of it, or a repaint of the cell would
    // reopen a card nobody is pointing at.
    sheetRef.current?.releaseLinkCardHover();
  }, [linkHover]);

  useLayoutEffect(() => {
    if (!linkHover) return;
    const wrapper = linkPopoverWrapperRef.current;
    const sheet = sheetRef.current;
    if (!wrapper || !sheet) return;
    const parent = wrapper.parentElement;
    if (!parent) return;

    let cellRect;
    let viewport;
    try {
      viewport = sheet.getGridViewportRect();
      cellRect = sheet.getCellRect(parseRef(linkHover.sref));
    } catch {
      return;
    }

    const popoverRect = wrapper.getBoundingClientRect();
    if (popoverRect.width === 0 || popoverRect.height === 0) return;
    const parentRect = parent.getBoundingClientRect();

    const GAP = 2;
    const PAD = 8;
    const cellLeft = viewport.left + cellRect.left;
    const cellBottom = viewport.top + cellRect.top + cellRect.height;
    const cellTop = viewport.top + cellRect.top;

    const left = Math.max(
      PAD,
      Math.min(parentRect.width - PAD - popoverRect.width, cellLeft),
    );
    const top =
      cellBottom + GAP + popoverRect.height <= parentRect.height - PAD
        ? cellBottom + GAP
        : Math.max(PAD, cellTop - GAP - popoverRect.height);

    setLinkPopoverPos((prev) =>
      prev && prev.left === left && prev.top === top ? prev : { left, top },
    );
  }, [linkHover, sheetRenderVersion]);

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
    <div ref={rootRef} className="flex h-full w-full flex-col">
      {!readOnly && (
        // Typing a comment on a phone leaves the grid only a sliver between
        // the header and the sheet; the toolbar's row goes to the cell.
        <div className={commentCovers ? "in-data-keyboard:hidden" : undefined}>
          <FormattingToolbar
            spreadsheet={sheetRef.current}
            isPivotTab={isPivotTab}
            onInsertChart={handleInsertChart}
            onOpenDataValidation={handleOpenDataValidation}
            onInsertImage={handleInsertImage}
            onOpenConditionalFormat={handleOpenConditionalFormat}
            onTogglePaintFormat={() => {
              void handleTogglePaintFormat();
            }}
            paintFormatActive={paintFormatActive}
            zoomController={zoomController}
            onOpenShortcuts={() => setShortcutsHelpOpen(true)}
            onOpenFind={openFindBar}
          />
        </div>
      )}
      <div ref={zoomSurfaceRef} className="relative min-h-0 flex-1 w-full">
        <SheetContextMenu
          spreadsheet={sheetRef.current}
          readOnly={readOnly}
          structureLocked={isPivotTab}
          // Its content is a `document.body` portal at `z-50`, so it leaves
          // this surface box entirely and outranks the overlay — Cut, Paste,
          // Insert, Delete and Insert comment all write the LIVE sheet. The
          // wrapper cannot be dropped (that would remount the canvas
          // container it wraps), so the trigger is disabled in place.
          disabled={previewing}
          onCopy={handleContextMenuCopy}
          onCut={handleContextMenuCut}
          onPaste={handleContextMenuPaste}
          onPasteValues={handleContextMenuPasteValues}
          onDeleteCellData={handleContextMenuDelete}
          onInsertBefore={handleInsertBefore}
          onInsertAfter={handleInsertAfter}
          onDeleteRowCol={handleDeleteRowCol}
          onInsertPivotTable={addPivotTab ? handleInsertPivotTable : undefined}
          selectedImageId={selectedImageId}
          onDeleteImage={() => {
            if (selectedImageId) {
              handleDeleteImage(selectedImageId);
            }
          }}
          onInsertComment={readOnly ? undefined : openCommentComposerForActiveCell}
          onSendToChat={sendToChat ? handleSendToChat : undefined}
          onOpenDataValidation={readOnly ? undefined : handleOpenDataValidation}
        >
          <div className="relative h-full w-full">
            <div
              ref={containerRef}
              className="h-full w-full select-none"
              data-sheet-container
              // Shortcuts typed into the cell editor and formula bar inside
              // it zoom the grid, not the page.
              data-zoom-surface
              // One finger scrolls natively; a pinch is the grid's own zoom
              // (`useSheetZoom`), never the page's. A phone sets `none`
              // while `useMobileSheetGestures` owns every touch.
              style={{ touchAction: "pan-x pan-y", WebkitTouchCallout: "none" }}
              onPointerDown={handleGridPointerDown}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
            />
            {root && hasImages && (
              <ChunkBoundary fallback={null}>
                <ImageObjectLayer
                  spreadsheet={sheetRef.current}
                  root={root}
                  tabId={tabId}
                  readOnly={readOnly}
                  selectedImageId={selectedImageId}
                  onSelectImage={handleSelectImage}
                  onUpdateImage={handleUpdateImage}
                  onDeleteImage={handleDeleteImage}
                  renderVersion={sheetRenderVersion}
                />
              </ChunkBoundary>
            )}
            {root && hasShapes && (
              <ChunkBoundary fallback={null}>
                <ShapeObjectLayer
                  spreadsheet={sheetRef.current}
                  root={root}
                  tabId={tabId}
                  readOnly={readOnly}
                  selectedShapeId={selectedShapeId}
                  onSelectShape={handleSelectShape}
                  onUpdateShape={handleUpdateShape}
                  onDeleteShape={handleDeleteShape}
                  renderVersion={sheetRenderVersion}
                />
              </ChunkBoundary>
            )}
          </div>
        </SheetContextMenu>
        {/* Covering does not contain this one either. The overlay takes the
            pointer, but not the focus the bar's input already holds — so a
            bar left open when the preview opened still answers Enter with
            `findNext`, which moves the LIVE selection and republishes
            presence, and its Replace / Replace All write the live sheet.
            Withhold it; the effect above clears the highlights it leaves. */}
        {findBarOpen && !previewing && (
          <FindBar
            spreadsheet={sheetRef.current}
            focusRequest={findFocusRequest}
            onClose={handleFindBarClose}
          />
        )}
        <SheetsShortcutsHelp
          open={shortcutsHelpOpen}
          onOpenChange={handleShortcutsHelpOpenChange}
        />
        {paintFormatSourceIndicator}
        <ZoomToast controller={zoomController} />
        {root && hasCharts && (
          <ChunkBoundary fallback={null}>
            <ChartObjectLayer
              spreadsheet={sheetRef.current}
              root={root}
              tabId={tabId}
              readOnly={readOnly}
              selectedChartId={selectedChartId}
              onSelectChart={handleSelectChart}
              onRequestEditChart={handleEditChart}
              onDeleteChart={handleDeleteChart}
              onDuplicateChart={handleDuplicateChart}
              target={chartTarget}
              onTargetChange={setChartTarget}
              onUpdateChart={handleUpdateChart}
              renderVersion={sheetRenderVersion}
            />
          </ChunkBoundary>
        )}
        {root && !readOnly && chartEditorOpen && (
          <ChunkBoundary fallback={null}>
            <ChartEditorPanel
              root={root}
              chart={selectedChart}
              open={chartEditorOpen}
              focusRequest={chartEditorFocus}
              onClose={handleCloseChartEditor}
              onPan={(px) => {
                const sheet = sheetRef.current;
                sheet?.panBy(0, px / sheet.getZoom());
              }}
              onUpdateChart={handleUpdateChart}
              currentTabId={tabId}
              target={chartTarget}
              onTargetChange={setChartTarget}
              getSelectionRange={getSelectionRange}
            />
          </ChunkBoundary>
        )}
        {!readOnly && conditionalFormatOpen && (
          <ChunkBoundary fallback={null}>
            <ConditionalFormatPanel
              spreadsheet={sheetRef.current}
              open={conditionalFormatOpen}
              onClose={() => setConditionalFormatOpen(false)}
              getSelectionRange={getSelectionRange}
            />
          </ChunkBoundary>
        )}
        {!readOnly && dataValidationOpen && (
          <ChunkBoundary fallback={null}>
            <DataValidationPanel
              spreadsheet={sheetRef.current}
              open={dataValidationOpen}
              onClose={() => setDataValidationOpen(false)}
              getSelectionRange={getSelectionRange}
            />
          </ChunkBoundary>
        )}
        {!readOnly && isPivotTab && !pivotEditorOpen && (
          <button
            type="button"
            className="absolute right-4 top-4 z-10 flex items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-xs font-medium shadow-sm hover:bg-muted"
            onClick={() => setPivotEditorOpen(true)}
          >
            {spreadsheetMessages().editPivotTable}
          </button>
        )}
        {!readOnly && doc && isPivotTab && pivotEditorOpen && (
          <ChunkBoundary fallback={null}>
            <PivotEditorPanel
              doc={doc}
              tabId={tabId}
              onClose={() => setPivotEditorOpen(false)}
              onRefresh={() => {
                const sheet = sheetRef.current;
                if (sheet) {
                  sheet.invalidateStore();
                  sheet.reloadDimensions().then(() => {
                    sheet.render();
                    setSheetRenderVersion((v) => v + 1);
                  });
                }
              }}
            />
          </ChunkBoundary>
        )}
        {/* `fixed inset-x-0 z-50` — it escapes this surface's box entirely
            and outranks the overlay's `z-20`, so a cell editor opened on a
            touch device before the preview opened would stay on screen above
            it, and its commit is a write to the LIVE sheet. Covering cannot
            contain it either; withhold it with the rest. `mobileEditState`
            is untouched, so closing the preview returns the draft. */}
        {isMobile && mobileEditState && !previewing && (
          <MobileEditPanel
            ref={mobileEditHandleRef}
            panelRef={mobileEditPanelRef}
            session={mobileEditState.session}
            cellRef={mobileEditState.cellRef}
            initialValue={mobileEditState.text}
            onCommit={handleMobileEditCommit}
            onCommitAndNext={handleMobileEditCommitAndNext}
            onCancel={handleMobileEditCancel}
            onValueChange={handleMobileEditValueChange}
          />
        )}
        {commentPopoverVisible && activeCellForComment && (
          <div
            ref={commentPopoverWrapperRef}
            className="absolute z-30"
            style={{
              left: commentPopoverPos?.left ?? 0,
              top: commentPopoverPos?.top ?? 0,
              visibility: commentPopoverPos ? "visible" : "hidden",
            }}
          >
            <CommentPopover
              threads={activeCellThreads}
              currentUser={commentAuthor}
              // A read-only mount reads threads and writes none. Without
              // this the popover only disabled its write affordances for an
              // *anonymous* visitor (`currentUser === null`), so a signed-in
              // non-member on a viewer-role share link got the full compose /
              // reply / resolve / edit / delete UI, every button of which is
              // a `doc.update()` on the CRDT root.
              readOnly={readOnly}
              members={mentionMembers}
              onAddThread={handleCommentAddThread}
              onReply={handleCommentReply}
              onResolve={handleCommentResolve}
              onEditComment={handleCommentEdit}
              onDeleteComment={handleCommentDelete}
              onClose={() => setCommentPopoverOpen(false)}
              onCover={setCommentSheetTop}
            />
          </div>
        )}
        {/* Also `absolute z-30` against the overlay's `z-20`, so a hover card
            left open when the preview opened paints above it — a link read
            off the live grid, offered for opening, on top of a banner saying
            the user is looking at an old version. */}
        {linkHover && !previewing && (
          <div
            ref={linkPopoverWrapperRef}
            // Tells the engine the pointer moving in here has not left the
            // cell, so it keeps the hover — and can still close the card on a
            // scroll — while the pointer rests in it.
            {...{ [LinkCardAttribute]: "true" }}
            className="absolute z-30"
            style={{
              left: linkPopoverPos?.left ?? 0,
              top: linkPopoverPos?.top ?? 0,
              visibility: linkPopoverPos ? "visible" : "hidden",
            }}
          >
            <SheetLinkPopover
              urls={linkHover.urls}
              onPointerEnter={() => {
                cancelLinkHoverClose();
                // However the pointer got here — straight from the cell, or
                // through the gap where the engine already let the hover go —
                // the card's cell is what is hovered now.
                sheetRef.current?.holdLinkCardHover(linkHover);
              }}
              onPointerLeave={scheduleLinkHoverClose}
            />
          </div>
        )}
      </div>
      {bottomInset > 0 && (
        <div aria-hidden className="shrink-0" style={{ height: bottomInset }} />
      )}
    </div>
  );
}

export default SheetView;
