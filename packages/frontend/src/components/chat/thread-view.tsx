import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { fetchMe } from "@/api/auth";
import { fetchMessage, fetchMessages } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { chatKeys, withPending } from "./chat-cache";
import { Composer } from "./composer";
import {
  dropBareTombstones,
  groupMessages,
  lastOwnMessage,
} from "./group-messages";
import { MessageGroupView } from "./message-item";
import { conversationMessages } from "./conversation.messages";
import { chatMessages } from "./messages";
import { useIsWorkspaceOwner } from "@/components/moderation/use-moderation";
import { useReactToLastShortcut } from "./react-shortcut";
import { useArrivalAnnouncement } from "./use-arrival-announcement";
import { useFlashMessage } from "./use-flash-message";
import { useLogViewport } from "./use-log-viewport";
import { useTooFarNotice } from "./use-too-far-notice";
import {
  useChannels,
  useJoinChannel,
  usePendingMessages,
  useSendMessage,
  useThreadMessages,
} from "./use-chat";
import { useRovingMessages } from "./use-roving-messages";
import { useMentionableMembers } from "./use-mentionable-members";
import { TypingIndicator } from "./typing-indicator";
import { useComposerBroadcast } from "./use-broadcast";
import { useTypingSignal } from "./use-typing";
import { dmBotIds } from "@/app/workspaces/bots/bot-status";

/** Within this of the end still counts as reading the newest reply. */
const BOTTOM_SLACK_PX = 48;

interface ThreadViewProps {
  workspaceId: string;
  channelId: string;
  rootId: string;
  /** A reply to scroll to and highlight (a deep link). */
  highlightMessageId?: string | null;
  /** That reply's `seq`, when known: opening reads back far enough to load it. */
  targetSeq?: number | null;
}

/**
 * A thread: its root, the replies under it, and a reply box that can also
 * send the reply to the channel. A deleted root still anchors its replies
 * and reads as deleted. Like the channel log it is one tab stop with a
 * separate polite region for arriving replies, and its sends are optimistic.
 */
export function ThreadView({
  workspaceId,
  channelId,
  rootId,
  highlightMessageId,
  targetSeq,
}: ThreadViewProps) {
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const meId = me?.id ?? -1;
  const { data: channels } = useChannels(workspaceId);
  const channel = channels?.find((c) => c.id === channelId);
  const members = useMentionableMembers(workspaceId, channel, me?.id);
  const canModerate = useIsWorkspaceOwner(workspaceId, me?.id);
  const addressedBots = dmBotIds(channel);
  const thread = useThreadMessages(workspaceId, channelId, rootId, targetSeq);
  const pending = usePendingMessages(channelId, rootId);
  const sender = useSendMessage(workspaceId, channelId);
  const join = useJoinChannel(workspaceId);
  const [alsoInChannel, setAlsoInChannel] = useState(false);
  const broadcast = useComposerBroadcast(workspaceId, channel, me?.id, {
    thread: true,
    alsoInChannel,
  });
  const onType = useTypingSignal(workspaceId, channelId, rootId);

  // The root normally sits in the channel's cache (observed here, never
  // fetched — the conversation owns that query) or in a thread page that
  // carries it. A deep link into an old thread has neither, so it is looked
  // up on its own.
  const { data: channelMessages } = useQuery({
    queryKey: chatKeys.messages(channelId),
    queryFn: () => fetchMessages(workspaceId, channelId),
    enabled: false,
  });
  const cachedRoot =
    thread.data?.find((m) => m.id === rootId) ??
    channelMessages?.find((m) => m.id === rootId);
  const { data: fetchedRoot } = useQuery({
    queryKey: ["chat", "message", rootId],
    queryFn: () => fetchMessage(workspaceId, rootId),
    enabled: !cachedRoot && !thread.isLoading,
    retry: false,
  });
  const root = cachedRoot ?? fetchedRoot ?? null;
  // A deleted reply is not drawn, unless a link names it.
  const replies = useMemo(
    () =>
      dropBareTombstones(
        (thread.data ?? []).filter((m) => m.id !== rootId),
        highlightMessageId,
      ),
    [thread.data, rootId, highlightMessageId],
  );
  const display = useMemo(
    () => withPending(replies, pending),
    [replies, pending],
  );
  const groups = useMemo(() => groupMessages(display), [display]);
  // Until the thread is read back to its root, the root's own count is the
  // only one that covers the replies not loaded yet.
  const replyCount =
    thread.hasOlder && root
      ? Math.max(root.replyCount, replies.length)
      : replies.length;
  const loadOlder = () =>
    thread
      .loadOlder()
      .catch((err: unknown) =>
        toast.error(
          userFacingError(err, conversationMessages().thread.loadEarlierFailed),
        ),
      );

  const present =
    !!highlightMessageId && replies.some((m) => m.id === highlightMessageId);
  const flashing = useFlashMessage(highlightMessageId, present);
  useTooFarNotice(
    !!highlightMessageId &&
      targetSeq != null &&
      !thread.isLoading &&
      !present &&
      thread.hasOlder &&
      (thread.data?.[0]?.seq ?? -Infinity) > targetSeq,
  );

  // A thread opens at its root, as Slack's does: the root is the context
  // every reply answers. A deep link instead scrolls its reply into view
  // (`useFlashMessage`). After that, a new reply is followed only by a
  // reader already at the end, or by the one who just sent it.
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(false);
  const opened = useRef(false);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK_PX;
  }, []);
  const lastReply = display.at(-1)?.id;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || thread.isLoading) return;
    if (!opened.current) {
      opened.current = true;
      if (!highlightMessageId) el.scrollTop = 0;
    } else if (atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    onScroll();
  }, [lastReply, thread.isLoading, highlightMessageId, onScroll]);

  // Rows grow after layout (a picture or link preview loads) with no new
  // reply and no scroll event: a reader at the end stays there, as in the
  // channel (`conversation.tsx`).
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!content || !el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && !highlightMessageId) {
        el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [content, highlightMessageId]);

  // Optimistic, as in the channel: the reply is drawn at once (and followed
  // to the end), and a failure stays on its row with Retry rather than
  // being thrown back at the composer.
  const reportSendError = useCallback(
    (err: unknown) =>
      toast.error(
        userFacingError(err, conversationMessages().thread.sendFailed),
      ),
    [],
  );
  const send = (body: string) => {
    atBottomRef.current = true;
    sender
      .send({ body, threadRootId: rootId, alsoInChannel })
      .catch(reportSendError);
    setAlsoInChannel(false);
  };
  const retrySend = useCallback(
    (clientId: string) => {
      atBottomRef.current = true;
      sender.retry(clientId)?.catch(reportSendError);
    },
    [sender, reportSendError],
  );

  const composerRef = useRef<HTMLDivElement>(null);
  const focusComposer = useCallback(() => {
    composerRef.current
      ?.querySelector<HTMLElement>("textarea")
      ?.focus({ preventScroll: true });
  }, []);
  useLogViewport({ scrollRef, composerRef, atBottomRef, onScroll });

  // The root is a row too, first in the order. No Escape handler: Esc in
  // a thread belongs to the page, which closes the thread.
  const ids = useMemo(
    () => [...(root ? [root.id] : []), ...display.map((m) => m.id)],
    [root, display],
  );
  const roving = useRovingMessages(scrollRef, ids, { onType: focusComposer });
  useReactToLastShortcut(composerRef, scrollRef);

  const [editingId, setEditingId] = useState<string | null>(null);
  const editFromComposer = useRef(false);
  const startEdit = useCallback((id: string) => {
    editFromComposer.current = false;
    setEditingId(id);
  }, []);
  const endEdit = useCallback(
    (id: string) => {
      setEditingId(null);
      if (editFromComposer.current) focusComposer();
      else roving.focusRow(id);
      editFromComposer.current = false;
    },
    [focusComposer, roving],
  );
  const editLast = useCallback(() => {
    const last = lastOwnMessage(replies, meId);
    if (!last) return;
    editFromComposer.current = true;
    setEditingId(last.id);
  }, [replies, meId]);

  const arrival = useArrivalAnnouncement(replies, meId, !thread.isLoading && !!me);
  const host = {
    workspaceId,
    me: meId,
    members,
    activeId: roving.activeId,
    editingId,
    onEdit: startEdit,
    onEditDone: endEdit,
    onRetry: retrySend,
    onDiscard: sender.discard,
    readOnly: !!channel?.archived,
    canModerate,
  };

  const refreshFailed = !!thread.error && !!thread.data?.length;
  const showsReplies =
    !thread.isLoading &&
    !(thread.error && !thread.data?.length) &&
    display.length > 0;
  const checkboxId = `also-in-channel-${rootId}`;
  // An archived channel gets the composer anyway, disabled with its reason,
  // so a non-member previewing one is told why there is no reply box.
  const canPost = channel
    ? channel.archived || !(channel.kind === "public" && !channel.isMember)
    : true;
  // A public channel's thread is readable before joining; say why there is
  // no reply box, and offer the join — not on an archived channel, which the
  // server refuses to join.
  const joinToReply =
    channel?.kind === "public" && !channel.isMember && !channel.archived;

  const t = conversationMessages().thread;
  const common = chatMessages().common;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        onKeyDown={roving.onKeyDown}
        onFocus={roving.onFocus}
        // Not a region of its own: the column around it is the Thread
        // landmark, and a second one by the same name only doubles it.
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3"
      >
        <div ref={setContent}>
          {root ? (
            // `pt-2` keeps the root's hover toolbar, which rides up over the
            // row's top edge, inside the scroller instead of clipped by it.
            // Replies follow their own divider; only a thread without them
            // closes the root with a rule.
            <ol className={cn("pt-2 pb-2", !showsReplies && "border-b")}>
              <MessageGroupView
                group={{ author: root.author, first: root, rest: [] }}
                {...host}
              />
            </ol>
          ) : null}
          {thread.isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">{t.loading}</p>
          ) : thread.error && !thread.data?.length ? (
            <div className="flex flex-col items-start gap-3 p-4">
              <p role="alert" className="text-sm text-muted-foreground">
                {userFacingError(thread.error, t.loadFailed)}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void thread.retry()}
              >
                {common.retry}
              </Button>
            </div>
          ) : display.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t.noReplies}</p>
          ) : (
            <>
              {/* A hairline divider like the log's day dividers. */}
              <p className="mx-4 mt-3 flex items-center gap-3 text-xs font-medium text-muted-foreground">
                {t.replies(replyCount)}
                <span aria-hidden className="h-px flex-1 bg-border" />
              </p>
              {thread.hasOlder && (
                // Below the root and above the replies it reads in, so the
                // reader's place does not move when they arrive.
                <div className="mx-4 mt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="pointer-coarse:min-h-11"
                    onClick={() => void loadOlder()}
                    disabled={thread.loadingOlder}
                  >
                    {thread.loadingOlder ? common.loading : t.showEarlier}
                  </Button>
                </div>
              )}
              <ol className="flex flex-col">
                {groups.map((g) => (
                  <MessageGroupView
                    key={g.first.id}
                    group={g}
                    {...host}
                    highlightId={flashing}
                  />
                ))}
              </ol>
            </>
          )}
          {refreshFailed && (
            // A failed refetch keeps the replies React Query already holds;
            // replacing them with the error state would throw away the
            // reader's place for a background read they never asked for.
            <div className="mx-4 mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <span>{t.refreshFailed}</span>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs pointer-coarse:min-h-11"
                onClick={() => void thread.retry()}
              >
                {common.retry}
              </Button>
            </div>
          )}
        </div>
      </div>
      <span aria-live="polite" className="sr-only">
        {arrival}
      </span>
      {joinToReply && (
        // Plain padding: the host already clears the home indicator (see
        // the composer note in `Conversation`).
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
          <p className="text-sm text-muted-foreground">
            {t.joinToReply(channel.name ?? "")}
          </p>
          {/* Outline: the conversation beside it offers the same join as
              its primary action. */}
          <Button
            variant="outline"
            onClick={() =>
              join.mutate(channelId, {
                onError: (err) =>
                  toast.error(
                    userFacingError(
                      err,
                      conversationMessages().log.joinFailed,
                    ),
                  ),
              })
            }
            disabled={join.isPending}
          >
            {conversationMessages().log.joinChannel}
          </Button>
        </div>
      )}
      {canPost && (
        // No rule above: the composer draws its own box.
        <div
          ref={composerRef}
          className="px-4 py-3"
        >
          <TypingIndicator
            workspaceId={workspaceId}
            channelId={channelId}
            threadRootId={rootId}
            className="-mt-2 mb-1"
          />
          <Composer
            channelId={`${channelId}:thread:${rootId}`}
            userId={me?.id}
            onSend={send}
            onArrowUpWhenEmpty={editLast}
            members={members}
            addressedBots={addressedBots}
            placeholder={t.replyPlaceholder}
            workspaceId={workspaceId}
            broadcast={broadcast}
            onType={onType}
            autoFocus
            disabledReason={
              channel?.archived
                ? conversationMessages().log.archivedReason
                : undefined
            }
            footer={
              <div className="flex min-w-0 items-center gap-2 pointer-coarse:min-h-11">
                <Checkbox
                  id={checkboxId}
                  checked={alsoInChannel}
                  onCheckedChange={(v) => setAlsoInChannel(v === true)}
                />
                {/* One line: a long channel name truncates instead of
                    folding the label under itself. */}
                <Label
                  htmlFor={checkboxId}
                  className="block min-w-0 truncate text-xs leading-5 font-normal text-muted-foreground"
                >
                  {channel?.kind === "dm"
                    ? t.alsoToConversation
                    : channel?.name
                      ? t.alsoToChannel(channel.name)
                      : t.alsoToTheChannel}
                </Label>
              </div>
            }
          />
        </div>
      )}
    </div>
  );
}
