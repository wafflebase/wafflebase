import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { IconArchive, IconArrowDown } from '@tabler/icons-react';
import { toast } from 'sonner';

import { fetchMe } from '@/api/auth';
import { CHAT_PAGE_SIZE } from '@/api/chat';
import { userFacingError } from '@/api/http-error';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ChannelIntro } from './channel-intro';
import { withPending, type ChatLine } from './chat-cache';
import { useChatConnection } from './chat-connection';
import { Composer } from './composer';
import { dayLabel } from './format-time';
import { conversationMessages } from './conversation.messages';
import { chatMessages } from './messages';
import {
  dropBareTombstones,
  groupMessages,
  lastOwnMessage,
  type MessageGroup,
} from './group-messages';
import { MessageGroupView } from './message-item';
import { useIsWorkspaceOwner } from '@/components/moderation/use-moderation';
import { useReactToLastShortcut } from './react-shortcut';
import {
  countNewSince,
  countsAsUnread,
  findUnreadDivider,
  type UnreadRange,
} from './unread-marker';
import { useArrivalAnnouncement } from './use-arrival-announcement';
import { useFlashMessage } from './use-flash-message';
import { useLogViewport } from './use-log-viewport';
import {
  useChannelMessages,
  useChannels,
  useJoinChannel,
  useMarkRead,
  usePendingMessages,
  useSendMessage,
} from './use-chat';
import { useRovingMessages } from './use-roving-messages';
import { useMarkChannelsRead, useMarkUnread } from './use-read-controls';
import { setOpenChatChannel } from './use-chat-stream';
import { useMentionableMembers } from './use-mentionable-members';
import { TypingIndicator } from './typing-indicator';
import { useComposerBroadcast } from './use-broadcast';
import { useTypingSignal } from './use-typing';
import { dmBotIds } from '@/app/workspaces/bots/bot-status';
import { DayDividerMenu, JumpToDatePicker } from './jump-to-date-menu';
import {
  dateLandingNote,
  linkLandingNote,
  presetInstant,
  type JumpPreset,
} from './jump-to-date';
import {
  useConversationWindow,
  type LandingRequest,
} from './use-conversation-window';
import { rowTopIn, topVisibleRow } from './visible-row';

/** Within this many pixels of the end counts as "at the bottom". */
const BOTTOM_SLACK_PX = 48;
/** Room left above the divider when the view opens at it. */
const DIVIDER_MARGIN_PX = 8;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface ConversationProps {
  workspaceId: string;
  channelId: string;
  onOpenThread: (rootId: string) => void;
  /** A message to scroll to and highlight (a deep link). */
  highlightMessageId?: string | null;
  /** The composer's placeholder, e.g. "Message #general". */
  placeholder?: string;
  /**
   * Bumped when a draft was put in the draft store from outside (the editor
   * panel's "Send to chat"): the composer alone remounts to read it, so the
   * log keeps its scroll and roving position.
   */
  draftSeed?: number;
  /**
   * Names one navigation to `highlightMessageId` (the location key), so
   * following the same link again lands again.
   */
  targetKey?: string;
  /** Move focus to the landed message: an in-app activation, not a cold load. */
  focusTarget?: boolean;
  /** A link named a thread-only reply: open its thread at that reply. */
  onOpenThreadAt?: (
    rootId: string,
    replyId: string,
    replySeq: number | null,
  ) => void;
  /** The reader went back to the present: drop the link from the URL. */
  onLeaveTarget?: () => void;
  /** Bumped to open the jump-to-date picker from outside (a header menu). */
  datePickerSignal?: number;
  /** Offered by the intro at the start of history, when the reader may. */
  onAddPeople?: () => void;
  onEditTopic?: () => void;
  /** The ways forward an empty default channel's intro links to. */
  inviteHref?: string;
  documentsHref?: string;
  /**
   * A thread covers the log (one pane at a time): it stays mounted to keep
   * the reader's place, but nothing in it counts as read meanwhile.
   */
  covered?: boolean;
}

/**
 * A channel's message log and composer, with no page chrome — the Chat page
 * wraps it in its own header, and P2's editor panel is meant to reuse it.
 *
 * It sticks to the bottom as messages arrive only while the reader is
 * already there, so scrolling back through history is never yanked away, and
 * it advances the read position when the newest message is in view. Mount it
 * with `key={channelId}` so each channel starts at its own newest message.
 *
 * Opening a channel with unread messages draws a "New messages" divider
 * above the first of them and opens there when it is out of view; more
 * unread than a page holds is read around the first of them instead of
 * behind Load older. Older history reads in as the top nears. Scrolled
 * away from the end, a "Jump to latest" pill counts what arrived since.
 *
 * The log is a labelled region, not a live one — a live log reads the whole
 * history out on load — and a separate polite region speaks only messages
 * from others landing at the end. It is one tab stop: ↑/↓ move between
 * messages (`useRovingMessages`). Sends are optimistic (`useSendMessage`).
 */
export function Conversation({
  workspaceId,
  channelId,
  onOpenThread,
  highlightMessageId,
  placeholder,
  draftSeed,
  targetKey,
  focusTarget = false,
  onOpenThreadAt,
  onLeaveTarget,
  datePickerSignal,
  onAddPeople,
  onEditTopic,
  inviteHref,
  documentsHref,
  covered = false,
}: ConversationProps) {
  const { data: me, isPending: mePending } = useQuery({
    queryKey: ['me'],
    queryFn: fetchMe,
  });
  const meId = me?.id ?? -1;
  const { data: channels } = useChannels(workspaceId);
  const channel = channels?.find((c) => c.id === channelId);
  const members = useMentionableMembers(workspaceId, channel, me?.id);
  const canModerate = useIsWorkspaceOwner(workspaceId, me?.id);
  const addressedBots = dmBotIds(channel);
  const broadcast = useComposerBroadcast(workspaceId, channel, me?.id);
  const onType = useTypingSignal(workspaceId, channelId, null);
  const {
    messages,
    isLoading,
    error,
    hasOlder,
    loadingOlder,
    loadOlder,
    retry: retryLoad,
  } = useChannelMessages(workspaceId, channelId);

  // Where to land: a link (`highlightMessageId`, once per navigation) or a
  // day from the jump-to-date menu. The window hook reads it in one request
  // and either folds it into the tail or holds it as a detached window.
  const linkKey = highlightMessageId
    ? `${targetKey ?? ''}\n${highlightMessageId}`
    : null;
  const linkRequest = (): LandingRequest | null =>
    highlightMessageId && linkKey
      ? {
          kind: 'message',
          key: linkKey,
          messageId: highlightMessageId,
          focus: focusTarget,
        }
      : null;
  // Seeded on mount so a cold link never draws the tail first.
  const [request, setRequest] = useState<LandingRequest | null>(linkRequest);
  useEffect(() => {
    const next = linkRequest();
    if (next) setRequest((prev) => (prev?.key === next.key ? prev : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkKey]);
  const dateJumps = useRef(0);
  const jumpToDate = useCallback((at: Date, beginning = false) => {
    dateJumps.current += 1;
    setRequest({
      kind: 'date',
      key: `date-${dateJumps.current}`,
      at,
      beginning,
    });
  }, []);
  const view = useConversationWindow({
    workspaceId,
    channelId,
    tail: messages,
    tailLoaded: !isLoading,
    request,
    onThread: onOpenThreadAt,
  });
  const detached = view.detached;
  // While detached the log is the window; the tail keeps growing unseen.
  // A deleted message nothing hangs off is not drawn, unless a link names it.
  const linkedId = request?.kind === 'message' ? request.messageId : null;
  const shown = useMemo(
    () => dropBareTombstones(view.rows ?? messages, linkedId),
    [view.rows, messages, linkedId],
  );
  const pending = usePendingMessages(channelId, null);
  const display = useMemo<ChatLine[]>(
    // Pending sends only ever sit at the tail.
    () => (view.rows ? shown : withPending(shown, pending)),
    [view.rows, shown, pending],
  );
  const landing = view.landing;
  const landingKey = landing?.key ?? null;
  // A link whose message is already on screen needs no read, so it is not
  // waited for; anything else shows "Loading messages…", never the tail
  // followed by a jump.
  const awaitingLanding =
    !!request &&
    view.settledKey !== request.key &&
    !(
      request.kind === 'message' &&
      display.some((m) => m.id === request.messageId)
    );
  // The tail's first page failed. A detached window does not need it, so
  // it stays drawn; Jump to latest leads back to the error and its Retry.
  const tailFailed = !!error && !detached;
  const sender = useSendMessage(workspaceId, channelId);
  const join = useJoinChannel(workspaceId);
  const markRead = useMarkRead(workspaceId, channelId);
  const unreadMark = useMarkUnread(workspaceId, channelId);
  const readChannels = useMarkChannelsRead(workspaceId);

  useEffect(() => {
    setOpenChatChannel({ workspaceId, channelId });
    return () => setOpenChatChannel(null);
  }, [workspaceId, channelId]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);
  // The day being read once its divider has scrolled away: a chip over the
  // log's top keeps it (and the jump-to-date menu) in view, as Slack does.
  const [stuckDay, setStuckDay] = useState<string | null>(null);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const next =
      el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK_PX;
    atBottomRef.current = next;
    setAtBottom(next);
    setStuckDay(dayAboveTop(el));
  }, []);

  // What was unread when the channel opened, taken the first time the
  // summary is there — reading moves the read position in the cache, so it
  // is captured before it can. The divider derives from it, so it stays put
  // while the channel is open and resets with the remount a channel switch
  // brings. Null for a non-member, who has nothing unread.
  const [unreadAtOpen, setUnreadAtOpen] = useState<
    UnreadRange | null | undefined
  >(undefined);
  if (unreadAtOpen === undefined && channel) {
    const range =
      channel.isMember && channel.lastReadSeq !== null
        ? { readSeq: channel.lastReadSeq, lastSeq: channel.lastSeq }
        : null;
    setUnreadAtOpen(range);
    // More unread than a page holds opens at the first unread message
    // (chat-message-links.md, Rollout step 4), not on the newest page with
    // the rest behind Load older. `seq` counts thread replies too, so this
    // may over-ask; a read that meets the tail folds into it, no window.
    if (range && !request && range.lastSeq - range.readSeq > CHAT_PAGE_SIZE) {
      const seq = range.readSeq + 1;
      const tailReaches =
        !isLoading && (!hasOlder || (messages[0]?.seq ?? Infinity) <= seq);
      if (!tailReaches) setRequest({ kind: 'unread', key: 'unread', seq });
    }
  }
  const anyUnreadAtOpen =
    !!unreadAtOpen && unreadAtOpen.lastSeq > unreadAtOpen.readSeq;
  const newestSeq = messages.at(-1)?.seq;
  // Which messages are the reader's own decides where the divider goes, so
  // none is drawn until that is known.
  const dividerId = useMemo(
    () =>
      anyUnreadAtOpen && unreadAtOpen && me
        ? findUnreadDivider(shown, unreadAtOpen, me.id)
        : null,
    [shown, unreadAtOpen, anyUnreadAtOpen, me],
  );

  // The newest message the reader has been at the bottom for; what arrived
  // after it is what the "Jump to latest" pill counts. Detached, it counts
  // what reached the tail since the window opened.
  const [seenSeq, setSeenSeq] = useState(0);
  useEffect(() => {
    if (atBottomRef.current && newestSeq !== undefined) setSeenSeq(newestSeq);
  }, [atBottom, newestSeq]);
  const newCount = detached
    ? countNewSince(messages, view.tailSeqAtOpen, meId)
    : atBottom
      ? 0
      : countNewSince(messages, seenSeq, meId);

  // Keep the reader's place when older messages are prepended: the content
  // above grows, so shift by exactly the height it grew.
  const prependAnchor = useRef<{ height: number; top: number } | null>(null);
  // Keep one row still when a window pages newer: rows may also drop off
  // its top (the cap), so the shift is measured on a row, not the height.
  const rowAnchor = useRef<{ id: string; top: number } | null>(null);
  // After Jump to latest leaves a window, scroll once the tail is drawn.
  const scrollEndAfterLeave = useRef<ScrollBehavior | null>(null);
  const firstId = shown[0]?.id;
  // The drawn tail, so the reader's own pending send is followed too.
  const lastId = display.at(-1)?.id;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const anchor = prependAnchor.current;
    if (anchor) {
      el.scrollTop = anchor.top + (el.scrollHeight - anchor.height);
      prependAnchor.current = null;
      return;
    }
    const kept = rowAnchor.current;
    if (kept) {
      rowAnchor.current = null;
      const row = el.querySelector(`[data-message-id="${CSS.escape(kept.id)}"]`);
      if (row) el.scrollTop += rowTopIn(el, row) - kept.top;
      return;
    }
    const end = scrollEndAfterLeave.current;
    if (end && !detached) {
      scrollEndAfterLeave.current = null;
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: end });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      onScroll();
      return;
    }
    if (atBottomRef.current && !highlightMessageId && !detached) {
      el.scrollTop = el.scrollHeight;
    }
  }, [firstId, lastId, highlightMessageId, detached, onScroll]);

  // Rows grow after they are laid out — a picture or link preview decodes,
  // a thread summary arrives — without a scroll event or a new tail row. A
  // reader who was at the end stays there, as the effect above keeps them
  // for a new message. `atBottomRef` still holds the last scroll's verdict:
  // growth below the viewport does not move `scrollTop`, so it is not
  // re-measured until the reader scrolls. A prepend never lands here as a
  // jump: its layout effect has already restored the place before this runs.
  const [log, setLog] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!log || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && !highlightMessageId && !detached) {
        el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, [log, highlightMessageId, detached]);

  // Open at the divider when the bottom leaves it out of view, once. The
  // reader is then away from the end, which keeps the read position where it
  // is until they scroll down, and the pill counts everything below it.
  const openedAtDivider = useRef(false);
  const dividerRef = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (!dividerId || openedAtDivider.current) return;
    openedAtDivider.current = true;
    if (highlightMessageId || request) return;
    const el = scrollRef.current;
    const divider = dividerRef.current;
    if (!el || !divider) return;
    const offset =
      divider.getBoundingClientRect().top - el.getBoundingClientRect().top;
    if (offset >= 0) return;
    el.scrollTop = Math.max(0, el.scrollTop + offset - DIVIDER_MARGIN_PX);
    atBottomRef.current = false;
    setAtBottom(false);
    const first = messages.find((m) => m.id === dividerId);
    if (first) setSeenSeq(first.seq - 1);
  }, [dividerId, highlightMessageId, request, messages]);

  const rootRef = useRef<HTMLDivElement>(null);
  const jumpToLatest = useCallback((e: MouseEvent<HTMLButtonElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (detached || landing) {
      // Back to the present: the window goes (the tail is cached already),
      // and so does the link, so a reload does not pull the reader back.
      view.leave();
      onLeaveTarget?.();
    }
    if (detached) {
      scrollEndAfterLeave.current = behavior;
    } else if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    // The pill goes away at the bottom; a keyboard user lands in the
    // composer rather than on the page body. Focus cannot tell the two apart
    // (Chrome focuses a button on mousedown), but a keyboard-made click has
    // detail 0 — and focusing the textarea on a tap would raise the keyboard.
    if (e.detail === 0) {
      rootRef.current?.querySelector<HTMLElement>('textarea')?.focus({
        preventScroll: true,
      });
    }
  }, [detached, landing, view, onLeaveTarget]);

  const loadOlderHere = detached ? view.loadOlder : loadOlder;
  // A failed read stops reading in on scroll until Load older succeeds, so
  // a dropped network is one toast, not one per frame near the top.
  const [olderFailed, setOlderFailed] = useState(false);
  const handleLoadOlder = useCallback(async () => {
    const el = scrollRef.current;
    if (el)
      prependAnchor.current = { height: el.scrollHeight, top: el.scrollTop };
    try {
      // Nothing prepended means no layout run will consume the anchor, and a
      // stale one would hold the next arriving message off the bottom.
      if (!(await loadOlderHere())) prependAnchor.current = null;
      setOlderFailed(false);
    } catch (err) {
      prependAnchor.current = null;
      setOlderFailed(true);
      toast.error(
        userFacingError(err, conversationMessages().log.loadOlderFailed),
      );
    }
  }, [loadOlderHere]);
  const hasOlderHere = detached ? view.hasOlder : hasOlder;
  const loadingOlderHere = detached ? view.loadingOlder : loadingOlder;

  // Older history reads in on its own once the top comes within a screen of
  // view, as in Slack; the Load older button stays for when it cannot (no
  // IntersectionObserver) and as the retry after a failure. A new observer
  // after each page reports at once, so a short page keeps reading.
  const olderRef = useRef<HTMLDivElement>(null);
  const autoOlder =
    hasOlderHere &&
    !loadingOlderHere &&
    !olderFailed &&
    !isLoading &&
    !awaitingLanding &&
    !tailFailed;
  const loadOlderLatest = useRef(handleLoadOlder);
  loadOlderLatest.current = handleLoadOlder;
  useEffect(() => {
    const root = scrollRef.current;
    const target = olderRef.current;
    if (!autoOlder || !root || !target) return;
    if (typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void loadOlderLatest.current();
      },
      { root, rootMargin: '100% 0px 0px 0px' },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [autoOlder, firstId]);

  const handleLoadNewer = useCallback(async () => {
    rowAnchor.current = topVisibleRow(scrollRef.current);
    try {
      await view.loadNewer();
    } catch (err) {
      rowAnchor.current = null;
      toast.error(
        userFacingError(err, conversationMessages().log.loadNewerFailed),
      );
    }
  }, [view]);

  // The landed message: flashed and scrolled to by `useFlashMessage`, and
  // `aria-current` until the view returns to the present.
  const targetId =
    landing && !landing.missed && landing.kind === 'message'
      ? landing.targetId
      : null;
  const present = !!targetId && display.some((m) => m.id === targetId);
  const flashing = useFlashMessage(targetId, present, landingKey);

  // Read up to the newest message whenever it is in view and the tab is —
  // not while the view opened at the divider (the ref, because that happens
  // in this same commit), nor while who the reader is is still loading with
  // something unread, since the divider cannot be placed before then. Never
  // while detached: the bottom of a window is not the tail, and `markRead`
  // moves forward to any seq it is given. Nor after Mark unread, until the
  // reader leaves the channel or reads it with Esc.
  useEffect(() => {
    if (covered || detached || awaitingLanding || unreadMark.held) return;
    if (!atBottom || newestSeq === undefined || !channel?.isMember) return;
    if (anyUnreadAtOpen && mePending) return;
    const tryMark = () => {
      if (!atBottomRef.current) return;
      if (document.visibilityState === 'visible') markRead(newestSeq);
    };
    tryMark();
    document.addEventListener('visibilitychange', tryMark);
    return () => document.removeEventListener('visibilitychange', tryMark);
  }, [
    covered,
    detached,
    awaitingLanding,
    unreadMark.held,
    atBottom,
    newestSeq,
    channel?.isMember,
    markRead,
    anyUnreadAtOpen,
    mePending,
  ]);

  const groups = useMemo(
    () => groupMessages(display, dividerId),
    [display, dividerId],
  );

  // Optimistic: the message is drawn at the end at once and the box clears.
  // A failure stays on its row with Retry, so this never throws back at the
  // composer, which would restore the text and offer a second way to resend.
  const reportSendError = useCallback(
    (err: unknown) =>
      toast.error(
        userFacingError(err, conversationMessages().log.sendFailed),
      ),
    [],
  );
  const send = (body: string) => {
    // A send belongs at the tail, where pending rows are drawn: leave a
    // window first, then follow the send down as usual.
    if (detached) {
      view.leave();
      onLeaveTarget?.();
    }
    atBottomRef.current = true;
    setAtBottom(true);
    sender.send({ body }).catch(reportSendError);
  };
  const retrySend = useCallback(
    (clientId: string) => {
      atBottomRef.current = true;
      setAtBottom(true);
      sender.retry(clientId)?.catch(reportSendError);
    },
    [sender, reportSendError],
  );

  const composerRef = useRef<HTMLDivElement>(null);
  const focusComposer = useCallback(() => {
    composerRef.current
      ?.querySelector<HTMLElement>('textarea')
      ?.focus({ preventScroll: true });
  }, []);
  useLogViewport({ scrollRef, composerRef, atBottomRef, onScroll });

  const ids = useMemo(() => display.map((m) => m.id), [display]);
  const openFromRow = useCallback(
    (id: string) => {
      const m = display.find((x) => x.id === id);
      if (m && !m.threadRootId && !m.deleted && !m.localState) {
        onOpenThread(m.id);
      } else if (m?.threadRootId && m.alsoInChannel) {
        onOpenThread(m.threadRootId);
      }
    },
    [display, onOpenThread],
  );
  // Mark unread from a message (menu, Alt+click, U): the divider moves to
  // it, as it would have stood had the reader just opened the channel.
  const canMarkUnread = !!channel?.isMember;
  const markUnreadAt = useCallback(
    (m: ChatLine) => {
      if (!channel) return;
      setUnreadAtOpen({ readSeq: m.seq - 1, lastSeq: channel.lastSeq });
      unreadMark.markUnread(m.seq);
    },
    [channel, unreadMark],
  );
  // Esc in the composer reads the channel to its end, Slack's key for it:
  // what Mark unread held, or what lies below while scrolled back.
  const onComposerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing)
      return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!channel?.isMember) return;
    if (!unreadMark.held && channel.unreadCount + channel.mentionCount === 0)
      return;
    unreadMark.release();
    readChannels([channel]).catch((err: unknown) =>
      toast.error(
        userFacingError(err, conversationMessages().log.markReadFailed),
      ),
    );
  };
  const roving = useRovingMessages(scrollRef, ids, {
    onActivate: openFromRow,
    onEscape: focusComposer,
    // ↑ past the oldest loaded message reads in the page before it.
    onReachStart:
      hasOlderHere && !loadingOlderHere
        ? () => void handleLoadOlder()
        : undefined,
    onType: focusComposer,
  });
  useReactToLastShortcut(composerRef, scrollRef);

  // The message open for editing. Owned here so ↑ in the empty composer
  // can open the reader's last message, and so closing an edit opened that
  // way hands focus back to the composer rather than to the message.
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
  // The server's rows only: a pending or failed send has no id to edit, so
  // ↑ right after one opens the message before it.
  const editLast = useCallback(() => {
    const last = lastOwnMessage(messages, meId);
    if (!last) return;
    editFromComposer.current = true;
    setEditingId(last.id);
  }, [messages, meId]);

  const arrival = useArrivalAnnouncement(
    messages,
    meId,
    !isLoading && !!me,
    (m) => countsAsUnread(m, meId),
  );

  // An archived channel cannot be joined, so a non-member gets the archived
  // read-only composer rather than a Join the server would refuse.
  const readOnlyPreview =
    channel?.kind === 'public' && !channel.isMember && !channel.archived;

  // The start of history: the empty state, and above the oldest message
  // once nothing older is left to load.
  const intro = channel ? (
    <ChannelIntro
      channel={channel}
      me={meId}
      onAddPeople={onAddPeople}
      onEditTopic={onEditTopic}
      empty={display.length === 0}
      inviteHref={inviteHref}
      documentsHref={documentsHref}
    />
  ) : null;

  // Landing: the row takes focus after an in-app activation (never a cold
  // load, which keeps the composer's), a date scrolls its day to the top,
  // and either says where the reader now is.
  const [landingNote, setLandingNote] = useState('');
  const handledLanding = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!landing || handledLanding.current === landing.key) return;
    const el = scrollRef.current;
    if (landing.kind === 'message') {
      if (landing.missed) {
        handledLanding.current = landing.key;
        return;
      }
      const row = display.find((m) => m.id === landing.targetId);
      if (!row || !el) return;
      handledLanding.current = landing.key;
      if (landing.focus) roving.focusRow(row.id);
      setLandingNote(linkLandingNote(row, detached));
      return;
    }
    if (landing.kind === 'unread') {
      if (landing.missed) {
        handledLanding.current = landing.key;
        return;
      }
      if (!el) return;
      // The divider once who the reader is is known (it skips their own
      // messages), else the first unread row itself.
      const row = landing.targetId
        ? el.querySelector(`[data-message-id="${CSS.escape(landing.targetId)}"]`)
        : null;
      const top = dividerRef.current ?? (me ? row : null);
      if (!top) return;
      handledLanding.current = landing.key;
      el.scrollTop += rowTopIn(el, top) - DIVIDER_MARGIN_PX;
      onScroll();
      // Folded into the tail, the pill counts everything below the divider.
      const first = display.find((m) => m.id === (dividerId ?? landing.targetId));
      if (first && !detached) setSeenSeq(first.seq - 1);
      return;
    }
    // A date. Its row is found before the landing counts as handled, so a
    // render that has not drawn it yet does not lose the scroll.
    if (!el) return;
    const row =
      landing.missed || !landing.targetId
        ? null
        : el.querySelector(
            `[data-message-id="${CSS.escape(landing.targetId)}"]`,
          );
    if (landing.targetId && !landing.missed && !row) return;
    handledLanding.current = landing.key;
    const note = dateLandingNote(
      landing.at ?? new Date(),
      !!landing.beginning,
      landing.missed
        ? null
        : (display.find((m) => m.id === landing.targetId)?.createdAt ?? null),
    );
    setLandingNote(note.text);
    if (note.miss) toast(note.text);
    if (!row || !landing.targetId) {
      el.scrollTop = el.scrollHeight;
      onScroll();
      return;
    }
    // Reading forward from a date is the point: its divider goes to the top.
    const group = row.closest('li');
    const before = group?.previousElementSibling;
    const top =
      before?.hasAttribute('data-day-divider') ? before : (group ?? row);
    el.scrollTop += rowTopIn(el, top);
    onScroll();
    roving.focusRow(landing.targetId);
  }, [landing, display, detached, roving, onScroll, me, dividerId]);

  // The header's "Jump to date…" opens the same picker, beside the log's top.
  const [picker, setPicker] = useState<{
    anchor: HTMLElement | null;
    returnTo: HTMLElement | null;
    top?: boolean;
  } | null>(null);
  const pickerSignalSeen = useRef(datePickerSignal);
  useEffect(() => {
    if (!datePickerSignal || pickerSignalSeen.current === datePickerSignal) {
      return;
    }
    pickerSignalSeen.current = datePickerSignal;
    setPicker({ anchor: scrollRef.current, returnTo: null, top: true });
  }, [datePickerSignal]);
  const jumpToPreset = useCallback(
    (preset: JumpPreset) =>
      jumpToDate(presetInstant(preset), preset === 'beginning'),
    [jumpToDate],
  );

  const showJump =
    !isLoading &&
    !tailFailed &&
    !awaitingLanding &&
    (detached || (!atBottom && messages.length > 0));
  const t = conversationMessages().log;
  const common = chatMessages().common;
  const newLabel = t.newCount(newCount);
  // Away from the end, how many are waiting below. Its own region, apart
  // from arrivals: sharing one would re-read the last arrival every time
  // the count moved.
  const waiting = showJump && newCount > 0 ? t.newBelow(newCount) : '';

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      {channel?.archived && (
        <p
          role="status"
          className="flex shrink-0 items-center gap-2 border-b bg-muted px-4 py-2 text-sm text-muted-foreground"
        >
          <IconArchive className="size-4 shrink-0" aria-hidden />
          {t.archivedBanner}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          onKeyDown={roving.onKeyDown}
          onFocus={roving.onFocus}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          role="region"
          aria-label={
            channel?.name ? t.messagesIn(channel.name) : t.messages
          }
        >
          {isLoading || awaitingLanding ? (
            <p className="p-6 text-sm text-muted-foreground">
              {t.loading}
            </p>
          ) : tailFailed ? (
            <div className="flex flex-col items-start gap-3 p-6">
              <p role="alert" className="text-sm text-muted-foreground">
                {userFacingError(error, chatMessages().notices.loadMessagesFailed)}
              </p>
              <Button variant="outline" size="sm" onClick={() => void retryLoad()}>
                {common.retry}
              </Button>
            </div>
          ) : display.length === 0 ? (
            channel ? (
              // Where the first message will appear: just above the composer.
              <div className="flex min-h-full flex-col justify-end pb-3">
                {intro}
              </div>
            ) : (
              <p className="p-6 text-sm text-muted-foreground">
                {t.noMessages}
              </p>
            )
          ) : (
            // Detached, the log ends in Load newer, kept clear of the pill.
            <div ref={setLog} className={detached ? 'pb-14' : 'pb-3'}>
              {hasOlderHere ? (
                <div ref={olderRef} className="flex justify-center py-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleLoadOlder()}
                    disabled={loadingOlderHere}
                  >
                    {loadingOlderHere ? common.loading : t.loadOlder}
                  </Button>
                </div>
              ) : (
                intro
              )}
              <ol className="flex flex-col">
                {groups.map((g, i) => (
                  <Fragment key={g.first.id}>
                    {/* Plain text in its own item, not a heading (the log is
                        not an outline, and a 12px "h2" broke the page's) and
                        not a separator (whose text is not reliably read). */}
                    {startsNewDay(groups, i) && (
                      <li
                        data-day-divider
                        data-day={g.first.createdAt}
                        className="mx-4 mt-4 flex items-center gap-3"
                      >
                        <span aria-hidden className="h-px flex-1 bg-border" />
                        <DayDividerMenu
                          label={dayLabel(g.first.createdAt)}
                          onJump={jumpToPreset}
                          onPick={(button) =>
                            setPicker({ anchor: button, returnTo: button })
                          }
                        />
                        <span aria-hidden className="h-px flex-1 bg-border" />
                      </li>
                    )}
                    {g.first.id === dividerId && (
                      <li
                        ref={dividerRef}
                        data-unread-divider
                        className="mx-4 mt-3 flex items-center gap-3"
                      >
                        <span aria-hidden className="h-px flex-1 bg-primary" />
                        <span className="text-xs font-medium text-primary">
                          {t.newDivider}
                        </span>
                      </li>
                    )}
                    <MessageGroupView
                      group={g}
                      workspaceId={workspaceId}
                      me={meId}
                      members={members}
                      highlightId={flashing}
                      currentId={targetId}
                      activeId={roving.activeId}
                      editingId={editingId}
                      onEdit={startEdit}
                      onEditDone={endEdit}
                      onOpenThread={onOpenThread}
                      onRetry={retrySend}
                      onDiscard={sender.discard}
                      onMarkUnread={canMarkUnread ? markUnreadAt : undefined}
                      readOnly={!!channel?.archived}
                      canModerate={canModerate}
                    />
                  </Fragment>
                ))}
              </ol>
              {view.hasNewer && (
                <div className="flex justify-center py-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleLoadNewer()}
                    disabled={view.loadingNewer}
                  >
                    {view.loadingNewer ? common.loading : t.loadNewer}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        {picker && (
          <JumpToDatePicker
            open
            anchor={picker.anchor}
            anchorTop={!!picker.top}
            returnTo={picker.returnTo}
            onOpenChange={(open) => {
              if (!open) setPicker(null);
            }}
            onGo={(at) => jumpToDate(at)}
          />
        )}
        {stuckDay && !isLoading && !awaitingLanding && display.length > 0 && (
          // A copy of a divider the log already holds, so out of the
          // accessibility tree; the header's ⋯ menu jumps by date too.
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-4"
          >
            <span className="pointer-events-auto">
              <DayDividerMenu
                floating
                label={dayLabel(stuckDay)}
                onJump={jumpToPreset}
                onPick={(button) =>
                  setPicker({ anchor: button, returnTo: button })
                }
              />
            </span>
          </div>
        )}
        {showJump && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
            <Button
              variant="outline"
              size="sm"
              onClick={jumpToLatest}
              className="pointer-events-auto shadow-md pointer-coarse:min-h-11 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1"
            >
              <IconArrowDown aria-hidden />
              {newCount > 0 ? newLabel : t.jumpToLatest}
            </Button>
          </div>
        )}
        <span aria-live="polite" className="sr-only">
          {arrival}
        </span>
        <span aria-live="polite" className="sr-only">
          {waiting}
        </span>
        <span aria-live="polite" className="sr-only">
          {landingNote}
        </span>
      </div>
      <div
        ref={composerRef}
        onKeyDown={onComposerKeyDown}
        // The composer draws its own box, so only the Join bar needs a rule.
        // No safe-area term: both hosts already stand clear of the home
        // indicator (`#root` on the Chat page, the bottom sheet's own
        // padding in an editor's panel), and adding it here again left
        // ~34px of dead space under the composer.
        className={cn(
          'px-4 py-3',
          readOnlyPreview && 'border-t',
        )}
      >
        <ConnectionNotice />
        <TypingIndicator
          workspaceId={workspaceId}
          channelId={channelId}
          threadRootId={null}
          className="-mt-2 mb-1"
        />
        {readOnlyPreview ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {t.previewing(channel.name ?? '')}
            </p>
            <Button
              onClick={() =>
                join.mutate(channelId, {
                  onError: (err) =>
                    toast.error(
                      userFacingError(err, t.joinFailed),
                    ),
                })
              }
              disabled={join.isPending}
            >
              {t.joinChannel}
            </Button>
          </div>
        ) : (
          <Composer
            key={draftSeed}
            channelId={channelId}
            userId={me?.id}
            onSend={send}
            onArrowUpWhenEmpty={editLast}
            members={members}
            addressedBots={addressedBots}
            placeholder={placeholder}
            workspaceId={workspaceId}
            broadcast={broadcast}
            onType={onType}
            autoFocus
            // Until the channel is known, nothing about it can be said.
            waiting={!channel}
            disabledReason={
              channel?.archived
                ? t.archivedReason
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}

/**
 * The `createdAt` of the last day divider scrolled fully above the log's
 * top: the day being read. Null while the reader's own day still shows its
 * divider.
 */
function dayAboveTop(scroller: HTMLElement): string | null {
  const top = scroller.getBoundingClientRect().top;
  let day: string | null = null;
  for (const d of scroller.querySelectorAll<HTMLElement>('[data-day-divider]')) {
    if (d.getBoundingClientRect().bottom >= top) break;
    day = d.dataset.day ?? null;
  }
  return day;
}

function startsNewDay(groups: MessageGroup[], i: number): boolean {
  if (i === 0) return true;
  const prev = new Date(groups[i - 1].first.createdAt).toDateString();
  return prev !== new Date(groups[i].first.createdAt).toDateString();
}

/**
 * Says so when messages are not arriving live. Sending still works over
 * plain HTTP either way, so this informs rather than blocks. A dropped
 * stream is reopened on its own (`useChatStream`), and catches the open
 * channel up when it is; only an ended session stops it for good.
 */
function ConnectionNotice() {
  const connection = useChatConnection();
  if (connection !== 'reconnecting' && connection !== 'stopped') return null;
  const t = conversationMessages().log;
  return (
    <p
      role="status"
      className="mb-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
    >
      {connection === 'reconnecting' ? (
        t.reconnecting
      ) : (
        <>
          {t.sessionEnded}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {t.reload}
          </button>
        </>
      )}
    </p>
  );
}
