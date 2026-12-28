import { useDocument } from "@yorkie-js/react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  useState,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  Suspense,
} from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { ChunkBoundary } from "@/components/chunk-boundary";
import { fetchMe } from "@/api/auth";
import { fetchDocument } from "@/api/documents";
import { useDocumentRename } from "@/hooks/use-document-rename";
import { Loader } from "@/components/loader";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { useDocumentListPath } from "@/app/files/use-documents-path";
import { HeaderPanelToggle, SiteHeader } from "@/components/site-header";
import { UserPresence } from "@/components/user-presence";
import { ShareDialog } from "@/components/share-dialog";
import { usePresenceUpdater } from "@/hooks/use-presence-updater";
import { IconMessage, IconHistory } from "@tabler/icons-react";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TabBar } from "@/components/tab-bar";
import {
  SHEET_TAB_PANEL_ID,
  sheetTabElementId,
} from "@/components/tab-bar-ids";
import {
  SpreadsheetDocument,
  createWorksheet,
  TabType,
  TabMeta,
  Worksheet,
  initialSpreadsheetDocument,
} from "@/types/worksheet";
import type { UserPresence as UserPresenceType } from "@/types/users";
import type { DataSource } from "@/types/datasource";
import type { LakehouseSource } from "@/types/lakehouse";
import {
  buildTabNameNormalizationPatches,
  generateTabId,
  getNextDefaultSheetName,
  getUniqueTabName,
  isTabNameTaken,
  normalizeTabName,
} from "./tab-name";
import { createLakehouseTabMeta } from "./lakehouse-tab";
import { resolveActiveTabId } from "./active-tab";
import {
  clearPendingImport,
  peekPendingImport,
} from "@/app/spreadsheet/pending-imports";
import type {
  Thread,
  CommentAnchor,
  UndoSelection,
} from "@wafflebase/sheets";
import {
  cellAnchorToSref,
  duplicateTab,
  worksheetAxes,
  type WorksheetAxes,
} from "@wafflebase/sheets";
import { getLocale } from "@wafflebase/core/i18n";
import { randomUuid } from "@wafflebase/core/uuid";
import {
  isJumpableSheetTab,
  type UndoJumpTarget,
} from "@/app/spreadsheet/undo-jump";
import { CollabDocumentProvider } from "@/components/collab-document-provider";
import { CommentSidePanel } from "@/components/comments/components/CommentSidePanel";
import type { SheetCellAnchor } from "@/types/comments";
import { copyThread } from "@/app/spreadsheet/yorkie-worksheet-comments";
import { LazyHistoryPanel as HistoryPanel } from "@/components/history/history-panel-lazy";
import { useRightPanels } from "@/components/use-right-panels";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import type { SheetAnchor } from "@/components/chat/document-link";
import { SheetExportButton } from "@/app/spreadsheet/sheet-export-button";
import { useAnchorParam } from "@/components/chat/use-anchor-param";
import {
  resolveSheetChatAnchor,
  sheetAnchorSelectionType,
} from "@/app/spreadsheet/chat-anchor";
import { ChatPanelToggle, LazyChatPanel } from "@/components/chat/chat-panel-slot";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  EditingChrome,
  PreviewSurface,
} from "@/components/history/preview-surface";
import { setPageTitle } from "@/lib/page-title";
import { documentsMessages } from "./messages";
import { findTabDependents } from "./tab-dependents";
import {
  workspaceDocumentsPath,
  workspaceHomePath,
} from "@/app/workspaces/workspace-paths";

const SheetView = lazyWithRetry(() => import("@/app/spreadsheet/sheet-view"));
// Lazy: `revision-preview.tsx` statically imports all three of
// @wafflebase/sheets, @wafflebase/slides and @wafflebase/notes (it mounts
// whichever engine a preview needs), so an eager import here would pull the
// other two engines' editors into this sheet route's own chunk for a
// feature almost never opened. See the other three `*-detail.tsx` files.
const RevisionPreviewOverlay = lazyWithRetry(() =>
  import("@/components/history/revision-preview").then((module) => ({
    default: module.RevisionPreviewOverlay,
  })),
);
const DataSourceView = lazyWithRetry(() =>
  import("@/app/spreadsheet/datasource-view").then((module) => ({
    default: module.DataSourceView,
  })),
);
const LakehouseView = lazyWithRetry(() =>
  import("./lakehouse-feature").then((module) => ({
    default: module.LakehouseView,
  })),
);
const DataSourceSelector = lazyWithRetry(() =>
  import("@/components/datasource-selector").then((module) => ({
    default: module.DataSourceSelector,
  })),
);
const LakehouseSelector = lazyWithRetry(() =>
  import("./lakehouse-feature").then((module) => ({
    default: module.LakehouseSelector,
  })),
);

type PeerJumpTarget = {
  activeCell: NonNullable<UserPresenceType["activeCell"]>;
  targetTabId?: UserPresenceType["activeTabId"];
  requestId: number;
};

type CommentJumpTarget = {
  sref: string;
  requestId: number;
};

function TabNameList({ names }: { names: string[] }) {
  return (
    <ul className="list-disc pl-5">
      {names.map((name) => (
        <li key={name}>{name}</li>
      ))}
    </ul>
  );
}

function DocumentLayout({ documentId }: { documentId: string }) {
  usePresenceUpdater();

  // Clean up stale pointer-events on body left by Radix Sheet from a
  // previous route (e.g. Layout's mobile sidebar unmounting mid-animation).
  useEffect(() => {
    document.body.style.removeProperty("pointer-events");
    return () => {
      document.body.style.removeProperty("pointer-events");
    };
  }, []);

  const {
    doc,
    root: docRoot,
    loading: docLoading,
  } = useDocument<SpreadsheetDocument, UserPresenceType>();
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const [showDsSelector, setShowDsSelector] = useState(false);
  const [showLakehouseSelector, setShowLakehouseSelector] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    tabId: string;
    pivotNames: string[];
    chartTabNames: string[];
  } | null>(null);
  const deletesPivots =
    pendingDelete !== null && pendingDelete.pivotNames.length > 0;
  const [peerJumpTarget, setPeerJumpTarget] = useState<PeerJumpTarget | null>(
    null,
  );
  // Comments, history and chat share the right-hand slot; see
  // `useRightPanels`.
  const {
    commentsOpen: commentsPanelOpen,
    setCommentsOpen: setCommentsPanelOpen,
    historyOpen,
    setHistoryOpen,
    chatOpen,
    setChatOpen,
  } = useRightPanels(useIsMobile());
  const [commentJumpTarget, setCommentJumpTarget] = useState<CommentJumpTarget | null>(null);
  const [undoJumpTarget, setUndoJumpTarget] = useState<UndoJumpTarget | null>(null);
  const commentJumpSeq = useRef(0);
  const jumpRequestSeq = useRef(0);
  const undoJumpSeq = useRef(0);

  /**
   * Yorkie's undo history is per document while a sheet engine is mounted on
   * one tab, so an undo can replay a step the user cannot see. Follow it to
   * the tab it landed in, then hand the selection to that tab's mount — the
   * same two-step the peer jump above uses, because the engine for the target
   * tab does not exist until the switch has rendered.
   */
  const handleUndoJump = useCallback(
    (selection: UndoSelection) => {
      if (!isJumpableSheetTab(doc?.getRoot()?.tabs?.[selection.tabId])) return;
      undoJumpSeq.current += 1;
      setActiveTabId(selection.tabId);
      setUndoJumpTarget({ selection, requestId: undoJumpSeq.current });
    },
    [doc],
  );

  const [previewRevisionId, setPreviewRevisionId] = useState<string | null>(null);
  // Bumped on restore to remount the active tab's view, dropping its local
  // selection/caret state. `doc.clearHistory()` (below) separately drops the
  // Yorkie undo stack — a restore replaces the whole root, so neither piece
  // of state describes a document that still exists.
  const [historyResetToken, setHistoryResetToken] = useState(0);
  const handleHistoryRestored = useCallback(() => {
    try {
      doc?.clearHistory();
    } catch {
      // Best-effort: the document may already be detached.
    }
    // A pending undo jump describes a step in the stack that was just thrown
    // away, so it cannot be followed. Dropping it here is also what keeps it
    // from being followed *twice*: `historyResetToken` remounts `SheetView`,
    // which resets the mount-local ref that remembers the request was already
    // handled.
    setUndoJumpTarget(null);
    // A peer jump is the same shape: the remount forgets it was handled, and
    // the cell it names comes from presence that predates the restore.
    setPeerJumpTarget(null);
    // So is a comment jump: its `sref` was resolved from the row/column order
    // the restore just replaced, so it may now name an unrelated cell.
    setCommentJumpTarget(null);
    setHistoryResetToken((t) => t + 1);
  }, [doc]);

  const navigate = useNavigate();

  const {
    data: documentData,
    isError: isDocumentError,
  } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  // Re-reads the same cached ["me"] entry DocumentDetail already populated
  // (react-query dedupes on the key), matching the pattern DocsView uses for
  // the same purpose rather than threading the id down as a prop.
  const { data: currentUser } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  // One flag for every surface a preview has to contain, as in `docs-detail`:
  // wired to two conditions that could disagree, the overlay could paint while
  // a control it is meant to replace was never withheld.
  const previewing = Boolean(previewRevisionId && currentUser);

  useEffect(() => {
    setPageTitle(
      documentData?.title
        ? `${documentData.title} — Wafflebase`
        : "Wafflebase",
    );
  }, [documentData?.title]);

  useEffect(() => {
    if (!doc) return;

    const pending = peekPendingImport(documentId);
    if (!pending) return;

    const firstTabId = pending.tabOrder[0];
    if (!firstTabId || Object.keys(pending.tabs).length === 0) {
      clearPendingImport(documentId);
      return;
    }

    try {
      doc.update((r) => {
        r.tabs = pending.tabs;
        r.tabOrder = pending.tabOrder;
        r.sheets = pending.sheets;
      });
      setActiveTabId(firstTabId);
    } catch (error) {
      console.error("Failed to apply pending XLSX import", error);
      toast.error(
        error instanceof Error
          ? documentsMessages().detail.importFailedWith(error.message)
          : documentsMessages().detail.importFailed,
      );
    } finally {
      clearPendingImport(documentId);
    }
  }, [doc, documentId]);

  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });

  const currentWorkspace = workspaces.find(
    (w) => w.id === documentData?.workspaceId,
  );
  const workspaceSlug = currentWorkspace?.slug;
  // Where a phone's Back goes from a deep link (`SiteHeader` `backTo`).
  const documentsPath = useDocumentListPath(documentData);

  const fallbackSlug = workspaceSlug ?? workspaces[0]?.slug;

  useEffect(() => {
    if (isDocumentError) {
      toast.error(documentsMessages().detail.notFound);
      navigate(
        fallbackSlug ? workspaceDocumentsPath(fallbackSlug) : "/documents",
        { replace: true },
      );
    }
  }, [isDocumentError, navigate, fallbackSlug]);

  const items = useWorkspaceNavItems(workspaceSlug);

  const handleWorkspaceChange = useCallback(
    (slug: string) => {
      navigate(workspaceHomePath(slug));
    },
    [navigate],
  );

  const handleRenameDocument = useDocumentRename(documentId);

  // Aggregate all comment threads across all sheet tabs for the side panel.
  // docRoot is the reactive root from useDocument — it updates on every local
  // or remote change, so the memo re-runs automatically without a manual
  // docVersion counter.
  const allThreads = useMemo<Thread[]>(() => {
    if (!docRoot?.sheets) return [];
    return Object.values(
      docRoot.sheets as Record<string, { comments?: Record<string, Thread> }>,
    ).flatMap((ws) =>
      Object.values(ws.comments ?? {}).map((t) => copyThread(t as Thread)),
    );
  }, [docRoot]);

  // Each tab's axes, resolved once per root change however many threads the
  // panel labels.
  const commentAxes = useMemo(() => {
    const cache = new Map<string, WorksheetAxes>();
    return (tabId: string): WorksheetAxes | undefined => {
      const ws = docRoot?.sheets?.[tabId];
      if (!ws) return undefined;
      let axes = cache.get(tabId);
      if (!axes) cache.set(tabId, (axes = worksheetAxes(ws)));
      return axes;
    };
  }, [docRoot]);

  // Jump to the anchor cell: switch tab if needed, then signal SheetView to focus the cell.
  const handleJumpToCell = useCallback(
    (anchor: CommentAnchor) => {
      if (!doc) return;
      const root = doc.getRoot();
      const ws = root.sheets?.[anchor.tabId];
      if (!ws) return;

      const sref = cellAnchorToSref(
        { rowId: anchor.rowId, colId: anchor.colId },
        worksheetAxes(ws),
      );
      if (!sref) return;

      // Switch to the target tab if it differs from the current one.
      if (anchor.tabId !== activeTabId) {
        setActiveTabId(anchor.tabId);
      }

      commentJumpSeq.current += 1;
      setCommentJumpTarget({ sref, requestId: commentJumpSeq.current });
    },
    [doc, activeTabId],
  );

  // Re-evaluated on every root change (`docRoot`), not only while nothing is
  // selected: a peer's delete or a revision restore can remove the tab being
  // viewed, and the stale id would leave the store reading a missing sheet.
  // Not before `doc` is set: until attach finishes, `docRoot` is the seed
  // `initialRoot` (`tab-1` only), and selecting it here would stick on load
  // to wherever `tab-1` sits in the real workbook instead of the first tab.
  useEffect(() => {
    if (!doc || !docRoot) return;
    const next = resolveActiveTabId(
      docRoot.tabOrder,
      docRoot.tabs,
      activeTabId,
    );
    if (next !== activeTabId) setActiveTabId(next);
  }, [doc, docRoot, activeTabId]);

  // A document card's `?at=`: switch to its tab and select its range, through
  // the same two-step hand-off an undo into another tab uses (the target
  // tab's engine does not exist until the switch has rendered). Waits for the
  // document to finish loading — before that the root is still the empty
  // initial one, with no tab to find — and for the first tab to be resolved
  // so that resolution cannot overwrite the switch.
  // A tab, row or column deleted since the link was sent leaves the editor
  // where it opened.
  // Not while a revision preview is open, either: `SheetView` drops (and
  // marks handled) a jump that arrives then, which is right for an undo step
  // the preview may outlive but would lose an anchor that still names a
  // place in the live document. Held back here, it is resolved against the
  // document the preview closes onto — including one a restore replaced.
  useAnchorParam<SheetAnchor>(
    "sheet",
    !docLoading && !!docRoot && activeTabId !== null && !previewing,
    (anchor) => {
      const root = doc?.getRoot();
      if (!root || !isJumpableSheetTab(root.tabs?.[anchor.tabId])) return false;
      const ws = root.sheets?.[anchor.tabId];
      if (!ws) return false;
      const { rows, cols } = worksheetAxes(ws);
      const range = resolveSheetChatAnchor(anchor, rows, cols);
      if (!range) return false;
      undoJumpSeq.current += 1;
      setActiveTabId(anchor.tabId);
      setUndoJumpTarget({
        selection: {
          tabId: anchor.tabId,
          otherTab: false,
          selectionType: sheetAnchorSelectionType(anchor),
          range,
        },
        requestId: undoJumpSeq.current,
      });
      return true;
    },
  );

  // Backfill old documents that may already contain duplicate tab names.
  useEffect(() => {
    if (!doc) return;

    let normalizing = false;

    const normalizeTabNames = () => {
      if (normalizing) return;
      const root = doc.getRoot();
      const patches = buildTabNameNormalizationPatches(root.tabOrder, root.tabs);
      if (patches.length === 0) return;

      normalizing = true;
      doc.update((r) => {
        for (const patch of patches) {
          if (r.tabs[patch.tabId]) {
            r.tabs[patch.tabId].name = patch.name;
          }
        }
      });
      normalizing = false;
    };

    normalizeTabNames();

    return doc.subscribe((event) => {
      if (
        event.type === "local-change" ||
        event.type === "remote-change" ||
        event.type === "snapshot"
      ) {
        normalizeTabNames();
      }
    });
  }, [doc]);

  const addSheetTab = useCallback(() => {
    if (!doc) return;
    const root = doc.getRoot();
    const tabId = generateTabId();
    const tabName = getNextDefaultSheetName(root.tabs);

    doc.update((r) => {
      r.tabs[tabId] = {
        id: tabId,
        name: tabName,
        type: "sheet",
      } as TabMeta;
      r.tabOrder.push(tabId);
      r.sheets[tabId] = createWorksheet();
    });
    setActiveTabId(tabId);
  }, [doc]);

  const addPivotTab = useCallback(
    (sourceTabId: string, sourceRange: string) => {
      if (!doc) return;
      const tabId = generateTabId();
      // Persisted in the creator's language.
      const tabName = getUniqueTabName(
        doc.getRoot().tabs,
        documentsMessages().detail.pivotTableFirst,
        documentsMessages().detail.pivotTable,
      );

      doc.update((r: SpreadsheetDocument) => {
        r.tabs[tabId] = {
          id: tabId,
          name: tabName,
          type: "sheet",
          kind: "pivot",
        };
        r.tabOrder.push(tabId);
        r.sheets[tabId] = createWorksheet({
          pivotTable: {
            id: randomUuid(),
            sourceTabId,
            sourceRange,
            rowFields: [],
            columnFields: [],
            valueFields: [],
            filterFields: [],
            showTotals: { rows: true, columns: true },
            // Pins "Grand Total" and the other headers to the creator's
            // language, whoever recalculates the pivot later.
            locale: getLocale(),
          },
        });
      });
      setActiveTabId(tabId);
    },
    [doc],
  );

  const addDataSourceTab = useCallback(
    (ds: DataSource) => {
      if (!doc) return;
      const root = doc.getRoot();
      const tabId = generateTabId();
      const tabName = getUniqueTabName(
        root.tabs,
        ds.name,
        documentsMessages().detail.dataSource,
      );

      doc.update((r) => {
        r.tabs[tabId] = {
          id: tabId,
          name: tabName,
          type: "datasource",
          datasourceId: ds.id,
          query: "",
        } as TabMeta;
        r.tabOrder.push(tabId);
      });
      setActiveTabId(tabId);
    },
    [doc],
  );

  const addLakehouseTab = useCallback(
    (source: LakehouseSource) => {
      if (!doc) return;
      const root = doc.getRoot();
      const tabId = generateTabId();
      const tab = createLakehouseTabMeta(root.tabs, tabId, source);

      doc.update((r) => {
        r.tabs[tabId] = tab;
        r.tabOrder.push(tabId);
      });
      setActiveTabId(tabId);
    },
    [doc],
  );

  const handleAddTab = useCallback(
    (type: TabType) => {
      if (type === "datasource") {
        setShowDsSelector(true);
        return;
      }
      if (type === "lakehouse") {
        setShowLakehouseSelector(true);
        return;
      }
      addSheetTab();
    },
    [addSheetTab],
  );

  const handleRenameTab = useCallback(
    (tabId: string, name: string): boolean => {
      if (!doc) return false;
      const root = doc.getRoot();
      if (!root.tabs[tabId]) return false;

      const normalizedName = normalizeTabName(name);
      if (!normalizedName) return false;

      if (isTabNameTaken(root.tabs, normalizedName, tabId)) {
        toast.error(documentsMessages().detail.tabNameTaken(normalizedName));
        return false;
      }

      doc.update((r) => {
        if (r.tabs[tabId]) {
          r.tabs[tabId].name = normalizedName;
        }
      });
      return true;
    },
    [doc],
  );

  const deleteTabWithDependents = useCallback(
    (tabId: string, dependentPivotIds: string[]) => {
      if (!doc) return;
      const root = doc.getRoot();

      const allToDelete = [tabId, ...dependentPivotIds];
      const idx = root.tabOrder.indexOf(tabId);
      doc.update((r) => {
        for (const id of allToDelete) {
          delete r.tabs[id];
          if (r.sheets[id]) {
            delete r.sheets[id];
          }
          const orderIdx = r.tabOrder.indexOf(id);
          if (orderIdx !== -1) {
            r.tabOrder.splice(orderIdx, 1);
          }
        }
      });

      if (dependentPivotIds.length > 0) {
        toast.info(
          documentsMessages().detail.deletedPivots(dependentPivotIds.length),
        );
      }

      // Switch to an adjacent tab if active tab was deleted.
      if (allToDelete.includes(activeTabId)) {
        const newRoot = doc.getRoot();
        const newIdx = Math.min(idx, newRoot.tabOrder.length - 1);
        setActiveTabId(newRoot.tabOrder[newIdx]);
      }
    },
    [doc, activeTabId],
  );

  const handleDeleteTab = useCallback(
    (tabId: string) => {
      if (!doc) return;
      const root = doc.getRoot();
      if (root.tabOrder.length <= 1) return;

      const dependents = findTabDependents(root, tabId);
      const namesOf = (ids: string[]) =>
        ids.map((id) => root.tabs[id]?.name ?? id);

      if (dependents.pivots.length > 0 || dependents.charts.length > 0) {
        // Ensure at least one tab remains after cascade deletion.
        if (root.tabOrder.length <= dependents.pivots.length + 1) {
          toast.error(documentsMessages().detail.cannotDelete);
          return;
        }
        const pending = {
          tabId,
          pivotNames: namesOf(dependents.pivots),
          chartTabNames: namesOf(dependents.charts),
        };
        // Once the tab menu has closed: both trap the focus, and would take it
        // from each other without end.
        setTimeout(() => setPendingDelete(pending), 0);
        return;
      }

      deleteTabWithDependents(tabId, []);
    },
    [doc, deleteTabWithDependents],
  );

  const confirmPendingDelete = useCallback(() => {
    if (!pendingDelete || !doc) return;
    const root = doc.getRoot();

    // Re-collect dependents (state may have changed).
    const { pivots } = findTabDependents(root, pendingDelete.tabId);
    deleteTabWithDependents(pendingDelete.tabId, pivots);
    setPendingDelete(null);
  }, [pendingDelete, doc, deleteTabWithDependents]);

  const handleMoveTab = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (!doc) return;
      doc.update((r) => {
        const [moved] = r.tabOrder.splice(fromIndex, 1);
        r.tabOrder.splice(toIndex, 0, moved);
      });
    },
    [doc],
  );

  // The same copy the v1 `.../tabs/:tabId/duplicate` route makes, via the
  // shared `duplicateTab`. The worksheet is detached from the CRDT proxy
  // first: assigning a proxy into another key would store Yorkie's `toJSON`
  // string rather than a grid.
  const handleDuplicateTab = useCallback(
    (tabId: string) => {
      if (!doc) return;
      const worksheet = doc.getRoot().sheets?.[tabId];
      if (!worksheet) return;
      let snapshot: Worksheet;
      try {
        const toJS = (worksheet as { toJS?: () => Worksheet }).toJS;
        snapshot =
          typeof toJS === "function"
            ? toJS.call(worksheet)
            : structuredClone(worksheet);
      } catch {
        toast.error(documentsMessages().detail.duplicateFailed);
        return;
      }
      let newTabId: string | undefined;
      doc.update((r) => {
        newTabId = duplicateTab(r, tabId, snapshot).id;
      });
      if (newTabId) setActiveTabId(newTabId);
    },
    [doc],
  );

  const handleSelectPeer = useCallback(
    (clientID: string) => {
      if (!doc) return;
      const peer = doc
        .getOthersPresences()
        .find((p) => p.clientID === clientID);
      const activeCell = peer?.presence?.activeCell as
        | NonNullable<UserPresenceType["activeCell"]>
        | undefined;
      const peerActiveTabId = peer?.presence?.activeTabId as
        | UserPresenceType["activeTabId"]
        | undefined;
      if (!activeCell) return;

      const root = doc.getRoot();
      const activeTab = peerActiveTabId ? root.tabs[peerActiveTabId] : undefined;
      let targetTabId: string | undefined;
      if (activeTab?.type === "sheet") {
        targetTabId = peerActiveTabId;
      } else {
        const currentTab = activeTabId ? root.tabs[activeTabId] : undefined;
        if (currentTab?.type === "sheet") {
          targetTabId = activeTabId;
        } else {
          targetTabId = root.tabOrder.find(
            (id: string) => root.tabs[id]?.type === "sheet",
          );
        }
      }
      if (!targetTabId) return;

      if (targetTabId !== activeTabId) {
        setActiveTabId(targetTabId);
      }
      jumpRequestSeq.current += 1;
      setPeerJumpTarget({
        activeCell,
        targetTabId,
        requestId: jumpRequestSeq.current,
      });
    },
    [doc, activeTabId],
  );

  const getJumpHint = useCallback(
    (clientID: string) => {
      const peer = doc
        ?.getOthersPresences()
        .find((p) => p.clientID === clientID);
      const activeCell = peer?.presence?.activeCell as string | undefined;
      return activeCell;
    },
    [doc],
  );

  // Render the chrome (sidebar + header) immediately and show the loader
  // inside the content area only — matching the docs/slides layouts, where
  // the spinner is scoped to the content slot rather than the whole route.
  const ready = Boolean(doc && activeTabId);
  const root = doc && activeTabId ? doc.getRoot() : null;
  const tabs: TabMeta[] = root
    ? root.tabOrder.map((id: string) => root.tabs[id]).filter(Boolean)
    : [];
  const activeTab = root && activeTabId ? root.tabs[activeTabId] : undefined;

  return (
    <ChatPanelProvider
      workspaceId={documentData?.workspaceId}
      open={chatOpen}
      onOpenChange={setChatOpen}
      available={!previewing}
    >
    <SidebarProvider>
      <AppSidebar
        variant="inset"
        items={items}
        workspaces={workspaces}
        currentWorkspace={currentWorkspace}
        onWorkspaceChange={handleWorkspaceChange}
      />
      <SidebarInset>
        {/* The title is the last editing control in this header: clicking it
            opens an input whose commit is a `PATCH /documents/:id` on the
            LIVE document — renaming the thing the user is looking at a past
            version of, with no visible feedback. Neither containment
            mechanism reaches the header's left half, so the rename is
            withheld the way the peer jump below is: `editable={false}` drops
            the button role, the pointer affordance and the keyboard entry,
            and the missing `onRename` neutralizes an input that was already
            open when the preview opened. */}
        <SiteHeader
          title={documentData?.title ?? documentsMessages().detail.loading}
          backTo={documentsPath}
          editable={!previewing}
          syncStatus
          onRename={previewing ? undefined : handleRenameDocument}
          actions={{
            // The toggle goes with the panel, as it does in docs. Left
            // rendered it would still report `aria-pressed` for a panel that
            // is not there, and clicking it would flip `commentsPanelOpen`
            // to false with nothing on screen to show for it — so closing
            // the preview would NOT give the panel back, which is the whole
            // promise of withholding it rather than closing it.
            comments: (
              <EditingChrome previewing={previewing}>
                <HeaderPanelToggle
                  icon={IconMessage}
                  panel="comments"
                  pressed={commentsPanelOpen}
                  onPressedChange={setCommentsPanelOpen}
                  // The sheet view binds it (sheets shortcuts catalog).
                  shortcut="Mod+Alt+Shift+M"
                />
              </EditingChrome>
            ),
            history: (
              <HeaderPanelToggle
                icon={IconHistory}
                panel="history"
                pressed={historyOpen}
                onPressedChange={setHistoryOpen}
              />
            ),
            // Withheld during a preview like comments: "Send to chat" reads
            // the live selection the preview is covering.
            chat: (
              <EditingChrome previewing={previewing}>
                <ChatPanelToggle workspaceId={documentData?.workspaceId} documentId={documentId} />
              </EditingChrome>
            ),
            // Withheld during a preview: it would export the live workbook,
            // not the version on screen.
            export: (
              <EditingChrome previewing={previewing}>
                <SheetExportButton
                  root={root}
                  activeTabId={activeTabId}
                  title={documentData?.title ?? ""}
                />
              </EditingChrome>
            ),
            share: <ShareDialog documentId={documentId} />,
            // Who is here is read-only, so the avatars stay. The *jump* is
            // not: it moves the LIVE grid behind the preview and publishes
            // this user's selection from a document they are not looking
            // at — the same live `doc.update()` the comments panel was
            // withheld for. Omitting the two callbacks is what
            // `UserPresence` documents as "non-clickable" (it disables the
            // trigger and drops the "Click to jump to…" hint), so the
            // control is not reachable rather than merely inert.
            presence: (
              <UserPresence
                onSelectPeer={previewing ? undefined : handleSelectPeer}
                getJumpHint={previewing ? undefined : getJumpHint}
              />
            ),
          }}
        />
        <div className="flex flex-1 overflow-hidden">
          {/* The tab bar lives INSIDE the preview surface. A preview that
              covered only the grid left it live below, so "Delete sheet"
              and tab rename still reached the real workbook while the user
              believed they were looking at a past version — with no visible
              feedback, because the grid that would have shown the change
              was behind the preview. The comments and history panels stay
              OUTSIDE, so the version list is still reachable. */}
          {/* `flex-col`: this surface is the grid column, so the tab bar it
              contains stacks under the grid. Slides and notes take the
              row-flex default. */}
          <PreviewSurface
            className="flex-col"
            preview={
              previewing && previewRevisionId && currentUser ? (
                <ChunkBoundary fallback={null}>
                  <RevisionPreviewOverlay
                    revisionId={previewRevisionId}
                    type="sheet"
                    userId={currentUser.id}
                    onClose={() => setPreviewRevisionId(null)}
                    onRestored={handleHistoryRestored}
                  />
                </ChunkBoundary>
              ) : null
            }
          >
            <div className="@container/main flex flex-1 flex-col gap-2">
              <div
                className="relative flex flex-col h-full"
                role="tabpanel"
                id={SHEET_TAB_PANEL_ID}
                aria-labelledby={
                  activeTabId ? sheetTabElementId(activeTabId) : undefined
                }
              >
                <Suspense fallback={<Loader />}>
                  {!ready || !activeTabId ? (
                    <Loader />
                  ) : activeTab?.type === "datasource" ? (
                    <DataSourceView
                      key={historyResetToken}
                      tabId={activeTabId}
                    />
                  ) : activeTab?.type === "lakehouse" ? (
                    <LakehouseView
                      key={`${activeTabId}-${historyResetToken}`}
                      tabId={activeTabId}
                    />
                  ) : (
                    <SheetView
                      key={historyResetToken}
                      tabId={activeTabId}
                      activeTabIdRef={activeTabIdRef}
                      // Alt+↑/↓: the neighbouring tab in tab order, stopping at the ends
                      // like Google Sheets.
                      onSwitchTab={(delta) => {
                        const next = tabs[tabs.findIndex((t) => t.id === activeTabId) + delta];
                        if (next) setActiveTabId(next.id);
                      }}
                      peerJumpTarget={peerJumpTarget}
                      commentJumpTarget={commentJumpTarget}
                      undoJumpTarget={undoJumpTarget}
                      onUndoJump={handleUndoJump}
                      addPivotTab={addPivotTab}
                      workspaceId={documentData?.workspaceId}
                      documentId={documentId}
                      // The popover is `z-30` inside this surface and the
                      // overlay is `z-20`, so covering does not contain it.
                      // `SheetView` withholds it instead.
                      previewing={previewing}
                      onToggleCommentsPanel={() => setCommentsPanelOpen((v) => !v)}
                    />
                  )}
                </Suspense>
              </div>
            </div>
            {ready && activeTabId && (
              <TabBar
                tabs={tabs}
                activeTabId={activeTabId}
                onSelectTab={setActiveTabId}
                onAddTab={handleAddTab}
                onRenameTab={handleRenameTab}
                onDeleteTab={handleDeleteTab}
                onMoveTab={handleMoveTab}
                onDuplicateTab={handleDuplicateTab}
              />
            )}
          </PreviewSurface>
          {/* The panel is a sibling of the surface, so a preview never covers
              it, and its Jump-to-comment moves the LIVE grid behind the
              preview and opens the live popover over it — every control of
              which is a `doc.update()` on the current document. Withholding it
              applies `preview-surface.tsx`'s rule instead: while a preview is
              open, no editing control is both rendered and reachable. The
              user's choice survives — `commentsPanelOpen` is untouched, so
              closing the preview restores the panel. Same fix docs made. */}
          {commentsPanelOpen && !previewing && (
            <CommentSidePanel<SheetCellAnchor>
              threads={allThreads}
              onJumpTo={(t) => handleJumpToCell(t.anchor)}
              onClose={() => setCommentsPanelOpen(false)}
              renderAnchorLabel={(t) => {
                const axes = commentAxes(t.anchor.tabId);
                if (!axes) return null;
                const sref = cellAnchorToSref(
                  { rowId: t.anchor.rowId, colId: t.anchor.colId },
                  axes,
                );
                return sref ? <span>{sref}</span> : null;
              }}
            />
          )}
          {historyOpen && currentUser && (
            <HistoryPanel
              userId={currentUser.id}
              onClose={() => setHistoryOpen(false)}
              onPreview={setPreviewRevisionId}
              onRestored={handleHistoryRestored}
              refreshKey={historyResetToken}
            />
          )}
          {chatOpen && !previewing && documentData && (
            <LazyChatPanel
              workspaceId={documentData.workspaceId}
              documentId={documentId}
            />
          )}
        </div>
      </SidebarInset>

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{documentsMessages().detail.deleteTab}</DialogTitle>
          </DialogHeader>
          {/* One description, so that a screen reader reads both lists. */}
          <DialogDescription asChild>
            <div className="space-y-2">
              {deletesPivots && (
                <>
                  <p>
                    {documentsMessages().detail.referencedBy(
                      pendingDelete.pivotNames.length,
                    )}
                  </p>
                  <TabNameList names={pendingDelete.pivotNames} />
                </>
              )}
              {pendingDelete && pendingDelete.chartTabNames.length > 0 && (
                <>
                  <p>{documentsMessages().detail.chartsLoseData}</p>
                  <TabNameList names={pendingDelete.chartTabNames} />
                </>
              )}
            </div>
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>
              {documentsMessages().cancel}
            </Button>
            <Button variant="destructive" onClick={confirmPendingDelete}>
              {deletesPivots
                ? documentsMessages().detail.deleteAll
                : documentsMessages().detail.deleteTab}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showDsSelector && documentData?.workspaceId && (
        <ChunkBoundary fallback={null}>
          <DataSourceSelector
            workspaceId={documentData.workspaceId}
            open={showDsSelector}
            onOpenChange={setShowDsSelector}
            onSelect={addDataSourceTab}
          />
        </ChunkBoundary>
      )}
      {showLakehouseSelector && documentData?.workspaceId && (
        <ChunkBoundary fallback={null}>
          <LakehouseSelector
            workspaceId={documentData.workspaceId}
            open={showLakehouseSelector}
            onOpenChange={setShowLakehouseSelector}
            onSelect={addLakehouseTab}
          />
        </ChunkBoundary>
      )}
    </SidebarProvider>
    </ChatPanelProvider>
  );
}

/**
 * Renders the DocumentDetail component.
 */
export function DocumentDetail() {
  const { id } = useParams();

  const {
    data: currentUser,
    isLoading,
  } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  if (isLoading) {
    return <Loader />;
  }

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  // Ensure all user data is available
  if (!currentUser.username || !currentUser.email) {
    return <Loader />;
  }

  // NOTE(hackerwins): Fetch the document from the server using the id.
  // NOTE(hackerwins): instead of using the document id, consider using hash-based key.
  return (
    <CollabDocumentProvider
      docKey={`sheet-${id}`}
      initialRoot={initialSpreadsheetDocument()}
      initialPresence={{
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo || "",
        readsSparseAxis: true,
      }}
      enableDevtools={import.meta.env.DEV}
    >
      <DocumentLayout documentId={id!} />
    </CollabDocumentProvider>
  );
}

export default DocumentDetail;
