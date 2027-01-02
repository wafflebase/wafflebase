import {
  DOCS_HOST_SHORTCUTS,
  initialize,
  type EditorAPI,
  type ThemeMode,
  type PeerCursor,
} from "@wafflebase/docs";
import { getPeerCursorColor } from "@wafflebase/sheets";
import { isImeKeyEvent, matchesAny } from "@wafflebase/core/keymap";
import { modalSurfaceOpen } from "@/components/quick-switcher/mod-k";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { useDocument, Tree } from "@yorkie-js/react";
import { useQuery } from "@tanstack/react-query";
import { Loader } from "@/components/loader";
import { useTheme } from "@/components/theme-provider";
import type { YorkieDocsRoot } from "@/types/docs-document";
import type { CommentAuthor } from "@/types/comments";
import { fetchMeOptional } from "@/api/auth";
import { Button } from "@/components/ui/button";
import { CommentComposer } from "@/components/comments/components/CommentComposer";
import { CommentSheet } from "@/components/comments/components/CommentSheet";
import { CommentSidePanel } from "@/components/comments/components/CommentSidePanel";
import { useWorkspaceMembers } from "@/components/comments/use-workspace-members";
import { OrphanedCard } from "@/components/comments/components/OrphanedCard";
import { YorkieDocStore } from "./yorkie-doc-store";
import {
  clampFontSize,
  useGoogleFontsLink,
} from "@/components/text-formatting/font-catalog";
import { DocsLinkPopover } from "./docs-link-popover";
import { DocsFindBar } from "./docs-find-bar";
import { DocsShortcutsHelp } from "./docs-shortcuts-help";
import { DocsTableContextMenu } from "./docs-table-context-menu";
import { DocsContextMenu } from "./docs-context-menu";
import type { DocAnchor } from "@/components/chat/document-link";
import { docsSendToChatAnchor } from "./docs-chat-anchor";
import { useAnchorParam } from "@/components/chat/use-anchor-param";
import { useSendToChat } from "@/components/chat/use-send-to-chat";
import { DocsCommentPopover } from "./comments/DocsCommentPopover";
import { useDocsComments } from "./comments/docs-comments-controller";
import { registerThumbnailSource } from "@/lib/thumbnail-capture";
import { captureDocThumbnail } from "./docs-thumbnail";
import { useThumbnailAutoCapture } from "@/hooks/use-thumbnail-auto-capture";
import { usePhoneViewport } from "@/hooks/use-phone-viewport";
import { clearPendingImport, peekPendingImport } from "./pending-imports";
import { insertImageFromFile, type DocsImageUpload } from "./image-insert";
import { toast } from "sonner";
import {
  ZoomToast,
  useZoomShortcuts,
  type ZoomController,
} from "@/app/shared/zoom";
import { docsFitLabel, isPhoneViewport, useDocsZoom } from "./docs-zoom";
import {
  getDocsViewMode,
  isBlankDocument,
  isTouchPhone,
  useDocsReading,
  useDocsViewMode,
} from "./docs-view-mode";
import { DocsEditButton } from "./docs-view-options";
import { docsMessages } from "./messages";

export type { EditorAPI } from "@wafflebase/docs";

export interface JumpHandle {
  jumpToPeer: (clientID: string) => void;
}

/**
 * Ensure the Yorkie document has a Tree CRDT for content.
 *
 * This is where the Tree is created for a document that has none —
 * a brand-new one, or a legacy one whose Tree was never persisted.
 * `initialDocsRoot()` deliberately seeds no `content`, because a Tree is
 * only recognized by the SDK copy that owns the document and that module
 * is shared by two of them; the Tree here comes from `@yorkie-js/react`,
 * matching the provider that attached this document.
 *
 * The `clearHistory()` below is load-bearing: it keeps the setup off the
 * undo stack, so a long enough Cmd+Z cannot unwind the Tree creation,
 * destroy the initial block and crash the editor.
 */
function ensureTree(doc: ReturnType<typeof useDocument<YorkieDocsRoot>>["doc"]): boolean {
  if (!doc) return false;
  const root = doc.getRoot();

  // Made before anyone needs it, once: two people adding the first footnote at
  // the same time would each make a tree, and one would replace the other.
  if (typeof root.notes?.getRootTreeNode !== "function") {
    doc.update((r) => {
      r.notes = new Tree({ type: "notes", children: [] });
    });
    doc.clearHistory();
  }

  if (root.content && typeof root.content.getRootTreeNode === "function") {
    return true;
  }

  // Create Tree CRDT with a single empty paragraph block.
  doc.update((r) => {
    r.content = new Tree({
      type: "doc",
      children: [
        {
          type: "block",
          attributes: {
            id: `block-${Date.now()}-0`,
            type: "paragraph",
            alignment: "left",
            lineHeight: "1.5",
            marginTop: "0",
            marginBottom: "8",
            textIndent: "0",
            marginLeft: "0",
          },
          children: [
            {
              type: "inline",
              children: [],
            },
          ],
        },
      ],
    });
  });
  doc.clearHistory();

  return true;
}

const LABEL_VISIBLE_DURATION = 4000;
const CURSOR_UPDATE_THROTTLE = 100;
const HOVER_RADIUS = 10;

interface DocsViewProps {
  onEditorReady?: (editor: EditorAPI | null) => void;
  /**
   * Optional handle exposing imperative peer-jump.
   * The DocsView calls this with a handle on mount and `null` on unmount.
   */
  onJumpHandleReady?: (handle: JumpHandle | null) => void;
  readOnly?: boolean;
  /**
   * Upload a picture of the page for the documents list as it is edited. Off
   * for a form: what is typed there, identity numbers included, would be
   * readable in it. `"later"` while that is not known: edits count, and the
   * picture is taken once it is.
   */
  updatePreview?: boolean | "later";
  /**
   * Controlled state for the comments side panel. Provide this from a
   * parent (e.g. DocsLayout) that owns a topbar toggle button. When
   * omitted, the panel state is internal and only the keyboard
   * shortcut can toggle it.
   */
  commentsPanelOpen?: boolean;
  onCommentsPanelOpenChange?: (open: boolean) => void;
  /**
   * Optional document id used to consume any pending DOCX import that
   * was staged before navigation (see `pending-imports.ts`). When set,
   * the imported `Document` is applied via `store.setDocument()` once
   * the editor finishes mounting.
   */
  documentId?: string;
  /**
   * Workspace owning this document. Sources the `@` mention member list for
   * the comment composers. Omitted on anonymous share-link mounts, which
   * disables the mention dropdown (existing chips still render).
   */
  workspaceId?: string;
  /**
   * Which route a dropped / pasted image file uploads through. Omitted on the
   * owner route, which uses the authenticated default; an anonymous
   * share-link mount passes its editor-token uploader, because the default
   * one 401s and that 401 ejects the visitor to `/login` (issue #1037).
   */
  uploadImage?: DocsImageUpload;
  /**
   * True while a revision preview is open over this mount.
   *
   * The overlay is `absolute inset-0 z-20` inside the same `PreviewSurface`
   * that holds this view, so it contains everything painted below it — but
   * not a `fixed` descendant, which escapes the surface box regardless of its
   * `z-index`. This view has six of them, and every one carries controls that
   * are a write to the LIVE document: the comment popover (Reply / Resolve /
   * Edit / Delete), the insert-comment dialog, the find bar (Replace /
   * Replace All, which drive `FindReplaceState` straight at the store and so
   * never pass through the editor's read-only neutralization), the link
   * popover (Edit / Remove link, which deliberately stays open when the caret
   * moves away and has no outside-click dismissal), and the two context
   * menus (spell corrections, paste, insert link, table row/column ops). All
   * stayed clickable under a banner reading "Viewing a version", with no
   * visible feedback because the canvas that would have shown the change is
   * behind the preview. Covering cannot contain them, so they are withheld,
   * exactly as the host already withholds the panel.
   * Hosts with no version history (the share-link view) omit it.
   */
  previewing?: boolean;
  /**
   * The view's zoom, owned by the host so its toolbar can show the same
   * controller (see `createDocsZoomController`). The editor container
   * becomes the zoom surface: shortcuts, ctrl/⌘+wheel, trackpad and touch
   * pinch zoom the document, and a readout announces the level.
   */
  zoom?: ZoomController | null;
}

/**
 * DocsView mounts the Canvas-based document editor inside a Yorkie
 * DocumentProvider context.  It creates a YorkieDocStore, calls
 * `initialize(container, store, theme)`, and wires remote changes to re-render.
 * It also subscribes to presence changes for peer cursors with label visibility
 * and hover detection.
 */
export function DocsView({
  onEditorReady,
  onJumpHandleReady,
  readOnly,
  updatePreview = true,
  commentsPanelOpen,
  onCommentsPanelOpenChange,
  documentId,
  workspaceId,
  uploadImage,
  previewing = false,
  zoom = null,
}: DocsViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // State-mirrored handle on the same DOM node, so effects that depend
  // on the container (the comments controller's click handler) re-bind
  // when the element actually mounts instead of relying on a follow-up
  // re-render triggered by mountedEditor.
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const setContainerNode = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    setContainerEl(el);
  }, []);
  const editorRef = useRef<EditorAPI | null>(null);
  const storeRef = useRef<YorkieDocStore | null>(null);
  // Read through a ref by `onImageFileDrop`, which is registered once in the
  // editor's mount effect: re-mounting the whole editor because an uploader
  // identity changed would tear down the Yorkie store with it. Kept current in
  // an effect rather than during render — a ref written in render can be set by
  // a render React then abandons — and the handler only reads it when a drop
  // actually happens, long after effects have flushed.
  const uploadImageRef = useRef(uploadImage);
  useEffect(() => {
    uploadImageRef.current = uploadImage;
  }, [uploadImage]);
  const [mountedEditor, setMountedEditor] = useState<EditorAPI | null>(null);
  const [didMount, setDidMount] = useState(false);

  // Zoom. The device class is read synchronously (`useIsMobile` reports
  // `false` on its first render): a phone hides rulers at a shrinking Fit
  // width, a desktop always shows them.
  const phone = isPhoneViewport();
  // Before the zoom, which is the text's scale in one view and the page's in
  // the other.
  const viewMode = useDocsViewMode();
  useEffect(() => {
    mountedEditor?.setViewMode?.(viewMode);
  }, [mountedEditor, viewMode]);
  const reading = useDocsReading(mountedEditor);
  const viewOnly = readOnly || reading;
  useDocsZoom(mountedEditor, zoom, containerEl, { phone, enabled: !previewing });
  // Route-scoped, never focus-scoped: owned while this view is mounted.
  useZoomShortcuts(zoom, { enabled: !previewing });
  const [findBarOpen, setFindBarOpen] = useState(false);
  const [findBarShowReplace, setFindBarShowReplace] = useState(false);
  // The open find bar's step function, for Mod+G / Mod+Shift+G pressed in
  // the editor.
  const findStepRef = useRef<((direction: 1 | -1) => void) | null>(null);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [linkInputRequest, setLinkInputRequest] = useState<{
    initialUrl: string;
    position: { x: number; y: number; height: number };
  } | null>(null);
  const { doc, loading, error } = useDocument<YorkieDocsRoot>();
  // Keep the documents-list preview current while this document is edited.
  useThumbnailAutoCapture(documentId, {
    doc,
    enabled: !readOnly && updatePreview !== false,
    hold: updatePreview === "later",
  });
  const { resolvedTheme } = useTheme();

  const { data: me } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMeOptional,
    staleTime: 5 * 60 * 1000,
  });
  const currentUser = useMemo<CommentAuthor | null>(() => {
    if (!me) return null;
    return {
      userId: String(me.id),
      username: me.username,
      photo: me.photo || undefined,
    };
  }, [me]);
  const mentionMembers = useWorkspaceMembers(workspaceId);

  const comments = useDocsComments({
    doc: doc ?? null,
    editor: mountedEditor,
    container: containerEl,
    currentUser,
    readOnly: Boolean(readOnly),
    documentId,
    panelOpen: commentsPanelOpen,
    onPanelOpenChange: onCommentsPanelOpenChange,
  });

  // "Send to chat": the selection's first block, or the block right-clicked
  // (`docs-chat-anchor.ts`).
  const sendToChat = useSendToChat("doc", documentId);
  const handleSendToChat = useCallback(
    (point: { x: number; y: number }) => {
      const editor = mountedEditor;
      if (!sendToChat || !editor) return;
      sendToChat(docsSendToChatAnchor(editor, point));
    },
    [sendToChat, mountedEditor],
  );

  // A document card's `?at=`: caret at the start of its block, scrolled into
  // view. Presence follows, as for any caret move. A block deleted since the
  // link was sent (still missing after the retry window) leaves the editor
  // where it opened. The caret is placed without focusing the editor, which
  // would pull focus from the chat panel the same link opens.
  useAnchorParam<DocAnchor>("doc", !loading && !!mountedEditor && !previewing, (anchor) => {
    const editor = mountedEditor;
    if (!editor || !editor.getDoc().findBlock(anchor.blockId)) return false;
    const pos = { blockId: anchor.blockId, offset: 0 };
    editor.restoreLocalCursor(pos, null);
    editor.render();
    storeRef.current?.updateCursorPos(pos, null);
    // `scrollToPosition` is a no-op until the first paint has measured the
    // canvas, which a freshly mounted editor may not have done yet.
    requestAnimationFrame(() => {
      if (!editor.isDisposed()) editor.scrollToPosition(pos);
    });
    return true;
  });

  const peerLabelTimers = useRef<Map<string, number>>(new Map());
  const prevPeerCursorPos = useRef<Map<string, string>>(new Map());
  const visiblePeerLabels = useRef<Set<string>>(new Set());
  const hoveredPeerClientID = useRef<string | null>(null);
  const lastCursorUpdate = useRef<number>(0);
  const cursorTrailingTimer = useRef<number | undefined>(undefined);
  const themeRef = useRef(resolvedTheme);

  // Keep theme ref in sync so callbacks always see the latest value.
  themeRef.current = resolvedTheme;

  // Prevent double-initialization in React strict mode / dev HMR.
  useEffect(() => {
    setDidMount(true);
  }, []);

  // Inject the Google Fonts `<link>` for read-only / shared-URL viewers
  // that never mount the toolbar. Idempotent across surfaces.
  useGoogleFontsLink();

  const buildPeerCursors = useCallback((): PeerCursor[] => {
    const store = storeRef.current;
    if (!store) return [];

    const theme = (themeRef.current === "dark" ? "dark" : "light") as "light" | "dark";
    const presences = store.getPresences();
    return presences
      .filter((p) => p.presence.activeCursorPos)
      .map((p) => {
        const username = p.presence.username || docsMessages().anonymous;
        const sel = p.presence.activeSelection;
        return {
          clientID: p.clientID,
          position: p.presence.activeCursorPos!,
          color: getPeerCursorColor(theme, p.clientID),
          username,
          labelVisible:
            visiblePeerLabels.current.has(p.clientID) ||
            hoveredPeerClientID.current === p.clientID,
          selection: sel ? { anchor: sel.anchor, focus: sel.focus, tableCellRange: sel.tableCellRange } : undefined,
        };
      });
  }, []);

  const jumpToPeer = useCallback((clientID: string) => {
    const store = storeRef.current;
    const editor = editorRef.current;
    if (!store || !editor) return;

    const peer = store.getPresences().find((p) => p.clientID === clientID);
    const pos = peer?.presence.activeCursorPos;
    if (!pos) return;

    editor.scrollToPosition(pos);

    // Reset and restart the label visibility timer so the user can
    // confirm whose position they landed at.
    const existing = peerLabelTimers.current.get(clientID);
    if (existing) clearTimeout(existing);
    visiblePeerLabels.current.add(clientID);
    const timer = window.setTimeout(() => {
      visiblePeerLabels.current.delete(clientID);
      peerLabelTimers.current.delete(clientID);
      editorRef.current?.setPeerCursors(buildPeerCursors());
    }, LABEL_VISIBLE_DURATION);
    peerLabelTimers.current.set(clientID, timer);

    editor.setPeerCursors(buildPeerCursors());
  }, [buildPeerCursors]);

  useEffect(() => {
    if (!onJumpHandleReady) return;
    onJumpHandleReady({ jumpToPeer });
    return () => {
      onJumpHandleReady(null);
    };
  }, [onJumpHandleReady, jumpToPeer]);

  const handlePresenceChange = useCallback(() => {
    const store = storeRef.current;
    const editor = editorRef.current;
    if (!store || !editor) return;

    const presences = store.getPresences();
    const currentPeerIds = new Set<string>();

    for (const { clientID, presence } of presences) {
      currentPeerIds.add(clientID);
      if (!presence.activeCursorPos) continue;

      const posKey = `${presence.activeCursorPos.blockId}:${presence.activeCursorPos.offset}`;
      const prevKey = prevPeerCursorPos.current.get(clientID);

      if (posKey !== prevKey) {
        prevPeerCursorPos.current.set(clientID, posKey);

        const existingTimer = peerLabelTimers.current.get(clientID);
        if (existingTimer) clearTimeout(existingTimer);

        visiblePeerLabels.current.add(clientID);

        const timer = window.setTimeout(() => {
          visiblePeerLabels.current.delete(clientID);
          peerLabelTimers.current.delete(clientID);
          editorRef.current?.setPeerCursors(buildPeerCursors());
        }, LABEL_VISIBLE_DURATION);

        peerLabelTimers.current.set(clientID, timer);
      }
    }

    for (const clientID of [...prevPeerCursorPos.current.keys()]) {
      if (!currentPeerIds.has(clientID)) {
        prevPeerCursorPos.current.delete(clientID);
        visiblePeerLabels.current.delete(clientID);
        const timer = peerLabelTimers.current.get(clientID);
        if (timer) clearTimeout(timer);
        peerLabelTimers.current.delete(clientID);
      }
    }

    editor.setPeerCursors(buildPeerCursors());
  }, [buildPeerCursors]);

  useEffect(() => {
    const container = containerRef.current;
    if (!didMount || !container || !doc) return;

    // Repair/seed the Tree on writable docs only, mirroring `notes-view`. A
    // viewer has no write permission, and this runs before any of the editor's
    // read-only machinery exists — so without the gate a share-link viewer
    // wrote to the shared document just by opening it, and the branch that
    // replaces a `content` it does not recognize would overwrite whatever was
    // there. A viewer renders what is actually stored; `YorkieDocStore`
    // answers `{ blocks: [] }` for a missing tree and every mutator
    // early-returns, so an absent tree is a blank page rather than a crash.
    if (!readOnly && !ensureTree(doc)) return;

    // `readOnly` here silences *presence*: this component publishes the local
    // caret on the raw store (`onCursorMove` below, and the remote-change
    // handler's `publishResolvedLocalCursor`), which `readOnlyDocStore` inside
    // the engine never sees. A presence write is a `doc.update()`, so the next
    // `PushPull` carries verb `rw` and the auth webhook — enforcing by default
    // — refuses it for a share-link viewer, wedging their own sync on the
    // first click. The store keeps anchoring the caret locally, so a viewer's
    // selection still survives a peer's edit.
    const store = new YorkieDocStore(doc, Boolean(readOnly));
    storeRef.current = store;
    const theme = (resolvedTheme === "dark" ? "dark" : "light") as ThemeMode;
    const phoneReading = !readOnly && isTouchPhone();
    const editor: EditorAPI = initialize(container, store, theme, readOnly, {
      viewMode: getDocsViewMode(),
      reading: phoneReading,
    });
    editorRef.current = editor;

    setMountedEditor(editor);
    onEditorReady?.(editor);

    // If a DOCX import was staged for this document before navigation,
    // apply it now that the store and editor are ready. The editor's
    // cursor currently points to the initial empty-doc block id which
    // no longer exists after setDocument; resetAfterDocumentReplace
    // resets the cursor, clears the selection, and invalidates layout.
    //
    // Peek (rather than take) the pending entry so that a failing apply
    // leaves the import in the registry. It will be retried on the next
    // mount (e.g. after an HMR reload) instead of being silently lost.
    if (documentId) {
      const pending = peekPendingImport(documentId);
      if (pending) {
        try {
          store.setDocument(pending);
          // setDocument succeeded; the document is now persisted. Clear pending
          // immediately so a subsequent reset failure doesn't cause re-apply.
          clearPendingImport(documentId);
          editor.resetAfterDocumentReplace();
        } catch (err) {
          console.error("Failed to apply pending DOCX import", err);
          // If setDocument itself threw, pending is still in peek state and
          // will be retried on next mount. If reset threw, it was already
          // cleared above — just the editor state is stale, which the user
          // can recover from with a reload.
        }
      }
    }

    if (phoneReading && isBlankDocument(editor)) editor.startEditing();

    if (import.meta.env.DEV) {
      (window as Record<string, unknown>).__docsEditor = editor;
    }

    // Re-render the editor whenever a remote peer modifies the document.
    // refresh() updates the Doc's cached document from the store, then
    // render() repaints the canvas with the latest content.
    store.onRemoteChange = () => {
      const resolvedLocalCursor = store.resolveAnchoredLocalCursor();
      // A click-selected image is held as a `(blockId, offset)` coordinate,
      // not a handle on the inline itself, so any edit that shifts offsets
      // leaves it naming whichever inline slid into that slot. Local
      // mutations all funnel through the editor's own
      // `clearImageSelectionForMutation()`; a remote peer's edit is the one
      // mutation source that never touches it, so the clear has to happen
      // here. Deliberately unconditional — the store hands us no diff to tell
      // an edit before the image from one after it, and dropping the
      // selection is the safe side of that ambiguity. It runs before
      // `refresh()` so its repaint still matches the document currently laid
      // out, and no-ops (no repaint) when no image was selected, which is the
      // common case.
      editor.clearImageSelection();
      editor.getDoc().refresh();
      editor.restoreLocalCursor(
        resolvedLocalCursor.cursor,
        resolvedLocalCursor.selection,
      );
      if (resolvedLocalCursor.compositionStart && editor.isComposing()) {
        editor.updateCompositionStartPosition(resolvedLocalCursor.compositionStart);
      }
      store.publishResolvedLocalCursor({
        cursor: resolvedLocalCursor.cursor,
        selection: resolvedLocalCursor.selection,
      });
      editor.validateCursorPosition();
      editor.render();
    };

    editor.onCompositionStart((startPos) => {
      store.setCompositionStart(startPos);
    });
    editor.onCompositionEnd(() => {
      store.setCompositionStart(null);
    });

    const unsubPresence = doc.subscribe("others", () => {
      handlePresenceChange();
    });

    editor.onCursorMove((pos, sel) => {
      const now = Date.now();
      if (cursorTrailingTimer.current) clearTimeout(cursorTrailingTimer.current);
      if (now - lastCursorUpdate.current >= CURSOR_UPDATE_THROTTLE) {
        lastCursorUpdate.current = now;
        store.updateCursorPos(pos, sel);
      } else {
        const remaining = Math.max(
          0,
          CURSOR_UPDATE_THROTTLE - (now - lastCursorUpdate.current),
        );
        cursorTrailingTimer.current = window.setTimeout(() => {
          lastCursorUpdate.current = Date.now();
          store.updateCursorPos(pos, sel);
          cursorTrailingTimer.current = undefined;
        }, remaining);
      }
    });

    editor.onFindRequest(() => {
      setFindBarOpen(true);
      setFindBarShowReplace(false);
    });
    editor.onFindReplaceRequest(() => {
      setFindBarOpen(true);
      setFindBarShowReplace(true);
    });
    // Mod+G / Mod+Shift+G step the open bar's matches, or open the bar.
    editor.onFindStepRequest((direction) => {
      if (findStepRef.current) {
        findStepRef.current(direction);
        return;
      }
      setFindBarOpen(true);
      setFindBarShowReplace(false);
    });

    editor.onFontSizeStepRequest((delta) => {
      editor.stepSelectionFontSize(delta, clampFontSize);
    });

    editor.onLinkRequest(() => {
      const pos = editor.getCursorScreenRect();
      if (!pos) return;
      const existingHref = editor.getLinkAtCursor() ?? "";
      setLinkInputRequest({ initialUrl: existingHref, position: pos });
    });

    // Drag-and-drop + clipboard paste of image files. The docs
    // package only knows how to intercept the raw File; upload + URL
    // resolution + insert all live in the frontend because they
    // depend on auth cookies and the `/images` endpoint.
    editor.onImageFileDrop((file, pos) => {
      void insertImageFromFile(editor, file, pos, uploadImageRef.current);
    });

    // Busy indicator for pastes big enough to block the tab (thousands of
    // blocks). Deliberately indeterminate: the work is a short run of
    // synchronous store writes with no interruption point, and splitting
    // them to report a fraction would reintroduce the per-block cost this
    // was fixed to remove. The editor waits for a painted frame after this
    // returns, which is what lets the toast appear at all.
    editor.onLargePaste(() => {
      const id = toast.loading(docsMessages().pastingLarge);
      return () => toast.dismiss(id);
    });

    const handleMouseMove = (e: MouseEvent) => {
      const ed = editorRef.current;
      if (!ed) return;

      // Peer pixels are document px; the pointer is screen px at the zoom.
      const containerRect = container.getBoundingClientRect();
      const scale = ed.getScaleFactor() || 1;
      const mouseX = (e.clientX - containerRect.left + container.scrollLeft) / scale;
      const mouseY = (e.clientY - containerRect.top + container.scrollTop) / scale;

      const peerPixels = ed.getPeerCursorPixels();
      let newHoveredID: string | null = null;

      for (const peer of peerPixels) {
        if (
          Math.abs(mouseX - peer.x) < HOVER_RADIUS &&
          mouseY >= peer.y - HOVER_RADIUS &&
          mouseY <= peer.y + peer.height + HOVER_RADIUS
        ) {
          newHoveredID = peer.clientID;
          break;
        }
      }

      if (newHoveredID !== hoveredPeerClientID.current) {
        hoveredPeerClientID.current = newHoveredID;
        ed.setPeerCursors(buildPeerCursors());
      }
    };

    const handleMouseLeave = () => {
      const ed = editorRef.current;
      if (!ed || hoveredPeerClientID.current == null) return;
      hoveredPeerClientID.current = null;
      ed.setPeerCursors(buildPeerCursors());
    };

    container.addEventListener("mousemove", handleMouseMove);
    container.addEventListener("mouseleave", handleMouseLeave);

    // Capture refs in local variables so the cleanup closure is stable.
    const labelTimers = peerLabelTimers.current;
    const prevPos = prevPeerCursorPos.current;
    const visibleLabels = visiblePeerLabels.current;

    return () => {
      for (const timer of labelTimers.values()) {
        clearTimeout(timer);
      }
      labelTimers.clear();
      prevPos.clear();
      visibleLabels.clear();
      hoveredPeerClientID.current = null;
      if (cursorTrailingTimer.current) {
        clearTimeout(cursorTrailingTimer.current);
        cursorTrailingTimer.current = undefined;
      }

      container.removeEventListener("mousemove", handleMouseMove);
      container.removeEventListener("mouseleave", handleMouseLeave);
      unsubPresence();
      editor.dispose();
      editorRef.current = null;
      setMountedEditor(null);
      // Release the store's `doc.subscribe` before dropping the reference.
      // The Yorkie document belongs to the enclosing `DocumentProvider` and
      // outlives this effect, so a store left subscribed would keep handling
      // `remote-change` — refreshing, restoring the cursor into and
      // publishing presence from the editor this cleanup just disposed.
      store.dispose();
      storeRef.current = null;
      onEditorReady?.(null);
    };
    // `readOnly` is load-bearing here, not incidental: `initialize()` captures
    // it once — it decides whether the store is wrapped in `readOnlyDocStore`
    // and gates every write path inside the editor — and nothing re-arms it on
    // a mounted editor. Left out of the deps, a session that *loses* write
    // authority while open kept a fully writable editor over a document it may
    // no longer write. Listing it rebuilds the editor (and its store, hence
    // the `dispose()` above) against the current permission, which is the only
    // place that permission is applied. The one route that flips `readOnly`
    // mid-session is `/shared/:token`, which re-resolves its share link on an
    // interval so an `editor` → `viewer` downgrade actually reaches here
    // (`SHARE_LINK_REVALIDATE_MS` in `app/shared/shared-document.tsx`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [didMount, doc, readOnly]);

  // Update the editor theme when the user toggles light/dark mode.
  useEffect(() => {
    if (editorRef.current) {
      const mode = (resolvedTheme === "dark" ? "dark" : "light") as ThemeMode;
      editorRef.current.setTheme(mode);
      editorRef.current.setPeerCursors(buildPeerCursors());
    }
  }, [resolvedTheme, buildPeerCursors]);

  // Keyboard shortcuts for comments.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const compose = matchesAny(e, [DOCS_HOST_SHORTCUTS.comment]);
      const panel = matchesAny(e, [DOCS_HOST_SHORTCUTS.commentsPanel]);
      if (!compose && !panel) return;
      // Both arms reach a surface a preview withholds — the panel the host
      // closes with `commentsPanelOpen && !previewing`, and the compose
      // dialog above. Bound on `window`, so the preview's capture-phase
      // suppressor only covers them once that lazy chunk has mounted;
      // refuse here too rather than flip state nothing will render.
      if (previewing) return;
      if (panel) {
        e.preventDefault();
        comments.togglePanel();
      } else if (comments.beginCompose()) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [comments, previewing]);

  // Withholding the find bar unmounts it, and its query lives in its own
  // component state — so the highlights it already pushed onto the editor
  // (`setSearchMatches`) would outlive the bar that explains them, painted on
  // the live document with nothing left to clear them. Its own Close does
  // both; do the same here, which also drops any link-edit request that was
  // staged but never handed to the withheld popover, so closing the preview
  // cannot reopen it at coordinates measured before it opened.
  //
  // Deliberately not applied to the comments panel: that toggle is a
  // preference the user set, and a preview must give it back. The find bar's
  // transient state is lost to the unmount either way.
  useEffect(() => {
    if (!previewing) return;
    setFindBarOpen(false);
    setLinkInputRequest(null);
    // Without `moveCursorToActive`, unlike the bar's own Close: moving the
    // caret to the last match would publish presence from a document the
    // user is no longer looking at.
    editorRef.current?.clearSearchMatches();
  }, [previewing]);

  // Cmd/Ctrl+/ toggles the shortcuts help modal, like the notes and shell
  // sheets. The docs text-editor doesn't bind "/" so the event bubbles to
  // window unhindered. An event something else already handled (the docked
  // chat opens its own sheet) or an IME keydown is left alone, and the
  // sheet never opens on top of another dialog or menu
  // (docs/design/keyboard-shortcuts.md). `e.repeat` is filtered so
  // auto-repeat on a held chord doesn't flicker the dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || isImeKeyEvent(e)) return;
      if (matchesAny(e, [DOCS_HOST_SHORTCUTS.showShortcuts])) {
        e.preventDefault();
        setShortcutsHelpOpen((open) => (open ? false : !modalSurfaceOpen()));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The document's picture for the template gallery
  // (docs/design/template-gallery.md): the canvas this editor already
  // painted, in the light theme — see `captureDocThumbnail`.
  useEffect(() => {
    if (!documentId) return;
    return registerThumbnailSource(documentId, () =>
      captureDocThumbnail(
        editorRef.current,
        containerRef.current,
        themeRef.current === "dark" ? "dark" : "light",
      ),
    );
  }, [documentId]);

  const phoneSheets = usePhoneViewport();
  // A comment on the last lines needs somewhere to scroll to. A layout effect,
  // so the room is there before the sheet first asks for it; half the screen
  // is the most a sheet covers.
  const sheetOpen = phoneSheets && !previewing && (!!comments.active || comments.composeOpen);
  useLayoutEffect(() => {
    if (!mountedEditor || !sheetOpen) return;
    mountedEditor.setBottomRoom?.(window.innerHeight / 2);
    return () => {
      if (!mountedEditor.isDisposed()) mountedEditor.setBottomRoom?.(0);
    };
  }, [mountedEditor, sheetOpen]);
  /** Keep the text being commented on above the sheet, whose top is `top`. */
  const revealCommented = useCallback((top: number) => {
    const at = editorRef.current?.getCursorScreenRect();
    const container = containerRef.current;
    if (!at || !container) return;
    container.scrollTop += Math.max(0, at.y + at.height + 16 - top);
  }, []);
  const newCommentComposer = (
    <CommentComposer
      submitLabel={docsMessages().commentSubmit}
      autoFocus
      members={mentionMembers}
      onSubmit={comments.submitNewComment}
      onCancel={comments.closeCompose}
      disabled={!currentUser}
    />
  );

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
    <div
      ref={setContainerNode}
      className="relative flex-1 w-full min-h-0"
      // The browser keeps one-finger scrolling while a two-finger pinch
      // zooms the document, never the page. No `data-zoom-surface` here:
      // the comment box, find bar and link field render inside this
      // container and keep the browser's keys; the engine marks its own
      // IME textarea instead, so the shortcuts still fire while typing.
      style={zoom ? { touchAction: "pan-x pan-y" } : undefined}
    >
      {zoom && (
        // `fixed`: this container is the scroller, and an absolute
        // readout would scroll away with the page.
        <ZoomToast controller={zoom} fitLabel={docsFitLabel()} className="fixed" />
      )}
      <DocsShortcutsHelp
        open={shortcutsHelpOpen}
        onOpenChange={setShortcutsHelpOpen}
      />
      {!previewing && (
        <DocsLinkPopover
          editor={mountedEditor}
          containerRef={containerRef}
          editRequest={linkInputRequest}
          onEditRequestHandled={() => setLinkInputRequest(null)}
          readOnly={viewOnly}
        />
      )}
      {findBarOpen && !previewing && (
        <DocsFindBar
          editor={mountedEditor}
          showReplace={findBarShowReplace}
          onShowReplace={() => setFindBarShowReplace(true)}
          onClose={() => setFindBarOpen(false)}
          containerRef={containerRef}
          readOnly={viewOnly}
          stepRef={findStepRef}
        />
      )}
      {!previewing && (
        <DocsTableContextMenu
          editor={mountedEditor}
          containerRef={containerRef}
          readOnly={viewOnly}
          canComment={comments.canComment}
          onInsertComment={() => {
            comments.beginCompose();
          }}
          onSendToChat={sendToChat ? handleSendToChat : undefined}
        />
      )}
      {!previewing && (
        <DocsContextMenu
          editor={mountedEditor}
          containerRef={containerRef}
          readOnly={viewOnly}
          canComment={comments.canComment}
          onInsertComment={() => {
            comments.beginCompose();
          }}
          onSendToChat={sendToChat ? handleSendToChat : undefined}
        />
      )}
      {comments.active && !previewing && (
        <DocsCommentPopover
          thread={comments.active.thread}
          anchorRect={comments.active.anchorRect}
          currentUser={currentUser ?? undefined}
          readOnly={readOnly}
          members={mentionMembers}
          onReply={(body) => comments.reply(comments.active!.thread.id, body)}
          onResolveToggle={() => comments.toggleResolved(comments.active!.thread)}
          onEdit={(commentId, body) =>
            comments.editComment(comments.active!.thread.id, commentId, body)
          }
          onDelete={(commentId) =>
            comments.deleteComment(comments.active!.thread.id, commentId)
          }
          onDismiss={comments.dismissPopover}
        />
      )}
      {reading && !readOnly && !previewing && mountedEditor && (
        <DocsEditButton editor={mountedEditor} />
      )}
      {comments.composeOpen && !previewing && phoneSheets && (
        <CommentSheet
          label={docsMessages().insertComment}
          onClose={comments.closeCompose}
          onCover={revealCommented}
        >
          {newCommentComposer}
        </CommentSheet>
      )}
      {comments.composeOpen && !previewing && !phoneSheets && (
        <div
          role="dialog"
          aria-label={docsMessages().insertComment}
          data-comments-overlay=""
          className="fixed left-1/2 top-[calc((100dvh-var(--keyboard-inset))/3)] z-50 w-80 -translate-x-1/2 rounded-md border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          {newCommentComposer}
        </div>
      )}
      {comments.panelOpen && (
        <div data-comments-overlay="" className="absolute right-0 top-0 z-40 h-full">
          <CommentSidePanel
            threads={[...comments.state.open, ...comments.state.resolved]}
            orphanedThreads={comments.state.orphaned}
            onJumpTo={(t) => {
              comments.jumpToThread(t);
            }}
            onClose={comments.closePanel}
            renderAnchorLabel={(t) =>
              t.anchor.quotedText ? (
                <span className="italic">
                  &ldquo;{t.anchor.quotedText.slice(0, 40)}
                  {t.anchor.quotedText.length > 40 ? "…" : ""}&rdquo;
                </span>
              ) : null
            }
            renderOrphan={(t) => (
              <OrphanedCard
                quotedText={t.anchor.quotedText}
                root={t.comments[0]}
                commentCount={t.comments.length}
                trailing={
                  !readOnly && currentUser ? (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 text-2xs"
                        onClick={() => {
                          void comments.toggleResolved(t);
                        }}
                      >
                        {t.resolved ? docsMessages().reopen : docsMessages().resolve}
                      </Button>
                    </div>
                  ) : null
                }
              />
            )}
          />
        </div>
      )}
    </div>
  );
}

export default DocsView;
