import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Document } from "@yorkie-js/react";

import type { BoardAnchor, CommentAuthor, Thread } from "@/types/comments";
import type { YorkieBoardRoot } from "@/types/board-document";
import { useCommentThreads } from "@/components/comments/use-comment-threads";
import { useWorkspaceMembers } from "@/components/comments/use-workspace-members";
import { BoardCommentStore } from "./board-comment-store";
import { createRitualTool, type RitualTool } from "./ritual-tool";
import {
  BoardCollabContext,
  type BoardCollabUser,
  type BoardCollabValue,
  type PendingBoardComment,
} from "./board-collab-hook";

function topLevelIds(doc: Document<YorkieBoardRoot>): Set<string> {
  const ids = new Set<string>();
  const elements = doc.getRoot().elements;
  if (!elements) return ids;
  for (const el of Array.from(elements)) if (el?.id) ids.add(el.id);
  return ids;
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * Board comments + the ritual tool state, shared between the header (the
 * Comments toggle), the side panel and the canvas. Mirrors
 * `PdfCollabStateProvider`: one `BoardCommentStore` over the attached
 * document, threads re-read on content changes (`useCommentThreads`), and every write's
 * notifications reported by the store (`updateWithCommentNotifications`).
 */
export function BoardCollabProvider({
  doc,
  documentId,
  workspaceId,
  currentUser,
  readOnly = false,
  panel,
  children,
}: {
  doc: Document<YorkieBoardRoot> | undefined;
  documentId: string;
  workspaceId?: string;
  currentUser?: { id: number; username: string; photo?: string } | null;
  readOnly?: boolean;
  /**
   * The comments panel's open flag, when the host keeps it — the editor
   * does, in `useRightPanels`, so comments share the right-hand slot with
   * history and chat. Kept here otherwise (a share-link viewer).
   */
  panel?: readonly [boolean, (open: boolean) => void];
  children: ReactNode;
}) {
  const store = useMemo(() => (doc ? new BoardCommentStore(doc) : null), [doc]);
  useEffect(() => () => store?.dispose(), [store]);

  const toolRef = useRef<RitualTool | null>(null);
  if (toolRef.current === null) toolRef.current = createRitualTool();
  const tool = toolRef.current;

  const members = useWorkspaceMembers(workspaceId);
  const [liveIds, setLiveIds] = useState<ReadonlySet<string>>(() => new Set());
  const localPanel = useState(false);
  const [panelOpen, setPanelOpen] = panel ?? localPanel;
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingBoardComment | null>(null);
  const focusAnchorRef = useRef<((anchor: BoardAnchor) => void) | null>(null);

  const refreshIds = useCallback(() => {
    if (!doc) return;
    const ids = topLevelIds(doc);
    setLiveIds((prev) => (sameIds(prev, ids) ? prev : ids));
  }, [doc]);
  useEffect(() => {
    if (!store) return;
    refreshIds();
    return store.subscribe(refreshIds);
  }, [store, refreshIds]);

  const user = useMemo<BoardCollabUser | null>(() => {
    if (!currentUser) return null;
    const author: CommentAuthor = {
      userId: String(currentUser.id),
      username: currentUser.username,
    };
    if (currentUser.photo) author.photo = currentUser.photo;
    return { key: `u${currentUser.id}`, name: currentUser.username, author };
  }, [currentUser]);

  const { threads, addThread, addReply, setResolved, editComment, deleteComment } =
    useCommentThreads({ store, author: user?.author ?? null, readOnly, documentId });

  const openThread = useCallback((thread: Thread<BoardAnchor>) => {
    setActiveThreadId(thread.id);
    setPanelOpen(true);
    focusAnchorRef.current?.(thread.anchor);
  }, [setPanelOpen]);

  const value: BoardCollabValue = {
    documentId,
    readOnly,
    user,
    members,
    tool,
    threads,
    liveIds,
    panelOpen,
    setPanelOpen,
    activeThreadId,
    setActiveThreadId,
    pending,
    setPending,
    addThread,
    addReply,
    setResolved,
    editComment,
    deleteComment,
    focusAnchorRef,
    openThread,
  };

  return (
    <BoardCollabContext.Provider value={value}>
      {children}
    </BoardCollabContext.Provider>
  );
}
