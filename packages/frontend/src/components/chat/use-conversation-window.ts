import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  CHAT_PAGE_SIZE,
  fetchContext,
  fetchMessages,
  type ChatContextDto,
  type ChatMessageDto,
} from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import {
  chatKeys,
  lastSeqOf,
  mergeMessages,
  spliceWindow,
  trimWindow,
  windowMeetsTail,
} from "./chat-cache";
import { setChannelExhausted } from "./use-chat";

/** Shown when a link's message cannot be read (gone, or the link is wrong). */
export const MESSAGE_NOT_FOUND =
  "That message couldn't be found. It may have been deleted, or the link is incomplete.";

/**
 * Where a conversation is asked to land: a message (a link), a day (jump to
 * date), or the first unread `seq` of a channel opened with more unread than
 * one page holds. `key` names one navigation, so following the same link
 * twice lands twice.
 */
export type LandingRequest =
  | { kind: "message"; key: string; messageId: string; focus: boolean }
  | { kind: "date"; key: string; at: Date; beginning: boolean }
  | { kind: "unread"; key: string; seq: number };

/** Where a request landed, once both its read and the tail are in. */
export interface Landing {
  key: string;
  kind: LandingRequest["kind"];
  /** The row to show: the linked message, the first of the day, or of the unread. */
  targetId: string | null;
  /** Take focus there (an in-app activation, never a cold load). */
  focus: boolean;
  /** For a date: what was asked. */
  at?: Date;
  beginning?: boolean;
  /** Nothing to land on: the link's message is gone, or the date is past the end. */
  missed?: boolean;
}

interface Edges {
  hasOlder: boolean;
  hasNewer: boolean;
  /** The tail's newest `seq` when the window opened: arrivals after it are "new". */
  tailSeqAtOpen: number;
}

const CLOSED: Edges = { hasOlder: false, hasNewer: false, tailSeqAtOpen: 0 };

/**
 * A conversation's detached view (docs/design/chat-message-links.md § Client
 * state model). The tail (`chatKeys.messages`) keeps its one invariant —
 * contiguous to the newest message — and a landing that does not reach it
 * is held under `chatKeys.window` instead. The conversation is detached
 * exactly while that key holds rows; nothing else stores the mode.
 *
 * A request lands with one context read, fetched alongside the tail's first
 * page. When the two meet (`windowMeetsTail`) the window folds into the
 * tail and no window is kept. The window pages both ways, joins the tail
 * once a newer page crosses it, and is dropped by `leave` (Jump to latest)
 * and on unmount.
 */
export function useConversationWindow({
  workspaceId,
  channelId,
  tail,
  tailLoaded,
  request,
  onThread,
}: {
  workspaceId: string;
  channelId: string;
  /** The tail's first page is in (or failed): a landing may decide. */
  /** The tail as the conversation draws it (its cache). */
  tail: ChatMessageDto[];
  tailLoaded: boolean;
  request: LandingRequest | null;
  /** A link named a thread-only reply: open its thread at that reply. */
  onThread?: (rootId: string, replyId: string, replySeq: number | null) => void;
}) {
  const queryClient = useQueryClient();
  const tailKey = useMemo(() => chatKeys.messages(channelId), [channelId]);
  const windowKey = useMemo(() => chatKeys.window(channelId), [channelId]);

  // Observed, never fetched: rows are written by landing and paging.
  const { data: rows } = useQuery({
    queryKey: windowKey,
    queryFn: () =>
      queryClient.getQueryData<ChatMessageDto[]>(windowKey) ?? [],
    enabled: false,
    staleTime: Infinity,
  });
  const detached = rows !== undefined;
  const [edges, setEdges] = useState<Edges>(CLOSED);
  const [landing, setLanding] = useState<Landing | null>(null);
  /** The last request that landed (or gave up); `landing` may since be cleared. */
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const settle = useCallback((next: Landing) => {
    setLanding(next);
    setSettledKey(next.key);
  }, []);
  /** The read answered for the current request, waiting for the tail. */
  const [answer, setAnswer] = useState<{
    key: string;
    ctx: ChatContextDto | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);

  const current = useRef<string | null>(null);
  const requestRef = useRef(request);
  requestRef.current = request;
  const tailRef = useRef(tail);
  tailRef.current = tail;
  const onThreadRef = useRef(onThread);
  onThreadRef.current = onThread;

  const dropWindow = useCallback(() => {
    // Reset, not remove: an observer keeps a removed query's data.
    void queryClient.resetQueries({ queryKey: windowKey, exact: true });
    setEdges(CLOSED);
  }, [queryClient, windowKey]);

  // Unmounting (a channel switch, closing the panel) forgets the window:
  // re-entering a channel opens at its tail unless a link says otherwise.
  useEffect(
    () => () => {
      current.current = null;
      queryClient.removeQueries({ queryKey: windowKey, exact: true });
    },
    [queryClient, windowKey],
  );

  // A new request: land at once on a row already loaded, else read.
  const requestKey = request?.key ?? null;
  useEffect(() => {
    const req = requestRef.current;
    if (!req) return;
    current.current = req.key;
    setAnswer(null);
    if (req.kind === "message") {
      const has = (key: readonly unknown[]) =>
        queryClient
          .getQueryData<ChatMessageDto[]>(key)
          ?.some((m) => m.id === req.messageId);
      if (tailRef.current.some((m) => m.id === req.messageId) || has(windowKey)) {
        setBusy(false);
        settle({
          key: req.key,
          kind: "message",
          targetId: req.messageId,
          focus: req.focus,
        });
        return;
      }
    }
    setBusy(true);
    fetchContext(
      workspaceId,
      channelId,
      req.kind === "message"
        ? { message: req.messageId }
        : req.kind === "unread"
          ? { around: req.seq }
          : { at: req.at },
    ).then(
      (ctx) => {
        if (current.current === req.key) setAnswer({ key: req.key, ctx });
      },
      (err: unknown) => {
        if (current.current !== req.key) return;
        setBusy(false);
        toast.error(userFacingError(err, "Couldn't load messages."));
        // The tail is still there to read.
        settle({ key: req.key, kind: req.kind, targetId: null, focus: false, missed: true });
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, workspaceId, channelId, queryClient]);

  // Both the read and the tail are in: decide by the meeting rule.
  useEffect(() => {
    const req = requestRef.current;
    if (!answer || !req || answer.key !== req.key || !tailLoaded) return;
    setAnswer(null);
    setBusy(false);
    const { ctx } = answer;
    const base = {
      key: req.key,
      kind: req.kind,
      // Opening a channel is not an activation: the composer keeps focus.
      focus: req.kind === "message" ? req.focus : req.kind === "date",
      ...(req.kind === "date" ? { at: req.at, beginning: req.beginning } : {}),
    };
    if (!ctx || !ctx.anchor) {
      // A link to a message that is not there, or a date past the end:
      // the tail is the place.
      dropWindow();
      if (req.kind === "message") toast.error(MESSAGE_NOT_FOUND);
      settle({ ...base, targetId: null, missed: true });
      return;
    }
    if (req.kind === "message" && ctx.anchor.threadRootId) {
      onThreadRef.current?.(
        ctx.anchor.threadRootId,
        req.messageId,
        ctx.anchor.targetSeq,
      );
    }
    const tail = tailRef.current;
    if (windowMeetsTail(ctx.messages, ctx.hasNewer, tail)) {
      if ((ctx.messages[0]?.seq ?? Infinity) < (tail?.[0]?.seq ?? Infinity)) {
        // The tail now starts where the window did.
        setChannelExhausted(channelId, !ctx.hasOlder);
      }
      queryClient.setQueryData<ChatMessageDto[]>(tailKey, (old) =>
        spliceWindow(old, ctx.messages),
      );
      dropWindow();
    } else {
      setEdges({
        hasOlder: ctx.hasOlder,
        hasNewer: true,
        tailSeqAtOpen: lastSeqOf(tail) ?? 0,
      });
      queryClient.setQueryData<ChatMessageDto[]>(windowKey, ctx.messages);
    }
    settle({ ...base, targetId: ctx.anchor.messageId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, tailLoaded]);

  /** Back to the present: drop the window (the tail is already cached). */
  const leave = useCallback(() => {
    dropWindow();
    setLanding(null);
  }, [dropWindow]);

  /** The page before the window's oldest row; resolves to whether it prepended. */
  const loadOlder = useCallback(async (): Promise<boolean> => {
    const now = queryClient.getQueryData<ChatMessageDto[]>(windowKey);
    if (!now?.length || loadingOlder) return false;
    setLoadingOlder(true);
    try {
      const page = await fetchMessages(workspaceId, channelId, {
        before: now[0].seq,
      });
      const latest = queryClient.getQueryData<ChatMessageDto[]>(windowKey);
      if (!latest) return false;
      const run = trimWindow(
        {
          messages: mergeMessages(latest, page),
          hasOlder: page.length >= CHAT_PAGE_SIZE,
          hasNewer: true,
        },
        "older",
      );
      queryClient.setQueryData<ChatMessageDto[]>(windowKey, run.messages);
      setEdges((e) => ({ ...e, hasOlder: run.hasOlder, hasNewer: true }));
      return run.messages[0]?.id !== latest[0]?.id;
    } finally {
      setLoadingOlder(false);
    }
  }, [queryClient, workspaceId, channelId, loadingOlder, windowKey]);

  /**
   * The page after the window's newest row. A page that crosses the tail's
   * oldest row, or comes back short (it reached the end), joins the tail
   * and ends detached mode; resolves to whether it did.
   */
  const loadNewer = useCallback(async (): Promise<boolean> => {
    const now = queryClient.getQueryData<ChatMessageDto[]>(windowKey);
    if (!now?.length || loadingNewer) return false;
    setLoadingNewer(true);
    try {
      const page = await fetchMessages(workspaceId, channelId, {
        after: lastSeqOf(now)!,
      });
      const latest = queryClient.getQueryData<ChatMessageDto[]>(windowKey);
      if (!latest) return false;
      const merged = mergeMessages(latest, page);
      const reachedEnd = page.length < CHAT_PAGE_SIZE;
      const tail = tailRef.current;
      if (windowMeetsTail(merged, !reachedEnd, tail)) {
        if ((merged[0]?.seq ?? Infinity) < (tail?.[0]?.seq ?? Infinity)) {
          setChannelExhausted(channelId, !edges.hasOlder);
        }
        queryClient.setQueryData<ChatMessageDto[]>(tailKey, (old) =>
          spliceWindow(old, merged),
        );
        dropWindow();
        // Back at the present: the target stops being "where you are".
        setLanding(null);
        return true;
      }
      const run = trimWindow(
        { messages: merged, hasOlder: edges.hasOlder, hasNewer: true },
        "newer",
      );
      queryClient.setQueryData<ChatMessageDto[]>(windowKey, run.messages);
      setEdges((e) => ({ ...e, hasOlder: run.hasOlder }));
      return false;
    } finally {
      setLoadingNewer(false);
    }
  }, [
    queryClient,
    workspaceId,
    channelId,
    loadingNewer,
    edges,
    dropWindow,
    windowKey,
    tailKey,
  ]);

  return {
    /** The window's rows while detached; undefined at the tail. */
    rows,
    detached,
    hasOlder: detached && edges.hasOlder,
    hasNewer: detached && edges.hasNewer,
    tailSeqAtOpen: edges.tailSeqAtOpen,
    /** A request is being read: show "Loading messages…", not the tail. */
    landingBusy: busy,
    landing,
    settledKey,
    leave,
    loadOlder,
    loadingOlder,
    loadNewer,
    loadingNewer,
  };
}
