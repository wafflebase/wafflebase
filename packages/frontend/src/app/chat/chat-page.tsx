import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  IconArchive,
  IconArchiveOff,
  IconCalendarEvent,
  IconChevronLeft,
  IconDots,
  IconHash,
  IconLock,
  IconPencil,
  IconTextCaption,
  IconUserPlus,
  IconLogout,
  IconX,
} from "@tabler/icons-react";
import { toast } from "sonner";
import { formatCombo } from "@wafflebase/core/keymap";

import { fetchMe } from "@/api/auth";
import type { ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { modalSurfaceOpen } from "@/components/quick-switcher/mod-k";
import { searchOpenedOverPage } from "@/components/quick-switcher/sources/actions-source";
import { useQuickSwitcher } from "@/components/quick-switcher/use-quick-switcher";
import { setPageTitle } from "@/lib/page-title";
import {
  forgetLastChannel,
  landingChannelId,
  readLastChannel,
  writeLastChannel,
} from "@/components/chat/last-channel";
import { Conversation } from "@/components/chat/conversation";
import { ThreadView } from "@/components/chat/thread-view";
import {
  useChannels,
  useJoinChannel,
  useLeaveChannel,
  useUpdateChannel,
} from "@/components/chat/use-chat";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { writeLastSection } from "@/app/workspaces/last-section";
import { workspaceDocumentsPath } from "@/app/workspaces/workspace-paths";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useMarkChannelsRead } from "@/components/chat/use-read-controls";
import { unreadChannels } from "@/components/chat/chat-cache";
import { useIsMobile } from "@/hooks/use-mobile";
import { PANEL_DOCK_MIN_WIDTH } from "@/lib/breakpoints";
import { usePanelsDocked } from "@/lib/breakpoints";
import { cn } from "@/lib/utils";
import { ChannelList } from "./channel-list";
import {
  ChannelSettingsDialog,
  type ChannelSettingsMode,
} from "./channel-settings-dialog";
import {
  channelMenu,
  chatLayout,
  chatTitle,
  openedFrom,
  wasOpenedFrom,
} from "./chat-layout";
import {
  chatShortcut,
  chatShortcutCategories,
  chatShortcutItems,
} from "./chat-shortcuts";
import { chatPageMessages } from "./messages";
import { chatMessages } from "@/components/chat/messages";
import { adjacentChannelId, channelLabel } from "./group-channels";
import { DmPresenceLabel } from "@/components/chat/presence-mark";
import { LeaveChannelDialog } from "./leave-channel-dialog";
import { MarkAllReadDialog } from "./mark-all-read-dialog";
import { NewChannelDialog, type ChannelDialogTab } from "./new-channel-dialog";
import { ChannelFilesButton } from "./channel-files";
import {
  ChannelMembersButton,
  ChannelMembersDialog,
} from "./channel-members-dialog";
import { AddPeopleDialog, NewDmDialog } from "./new-dm-dialog";
import { MessageSearchResults } from "./message-search-results";

/**
 * `/w/:workspaceId/chat/:channelId?` — channel list, conversation and, with
 * `?thread=<rootId>`, a thread column. `?message=<id>` (a bell deep link)
 * scrolls to that message and opens its thread when it is a reply.
 * `?search=<q>` (the quick switcher's "Search messages") shows message
 * search results in the thread's column. On a phone
 * — and below `dock`, where the sidebar leaves the page too narrow for the
 * list beside the conversation — the page shows one level at a time; see
 * `chatLayout`. There the levels are stacked history: a header's Back pops to
 * the level it was opened from, where the reader left it.
 *
 * Chat is opt-in per workspace: where an owner has not turned it on, the
 * route forwards to the documents list rather than showing a chat no one
 * else can see (docs/design/chat-first-workspace.md § Chat is opt-in).
 */
export default function ChatPage() {
  const { workspaceId: workspaceParam = "" } = useParams<{
    workspaceId: string;
  }>();
  const { data: workspaces, isPending } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  if (isPending) return null;
  const workspace = workspaces?.find(
    (w) => w.slug === workspaceParam || w.id === workspaceParam,
  );
  // An unknown workspace, or a list that failed to load, stays on the page,
  // which says so itself.
  if (workspace && !workspace.chatEnabled) {
    return <ChatOffRedirect to={workspaceDocumentsPath(workspaceParam)} />;
  }
  return <ChatPageContent />;
}

/**
 * Where a chat link (a bell row, a push, a bookmark) lands when the
 * workspace has chat off: the documents list, saying why rather than
 * silently dropping the reader somewhere else.
 */
function ChatOffRedirect({ to }: { to: string }) {
  useEffect(() => {
    toast.info(chatPageMessages().page.chatOff, { id: "chat-off" });
  }, []);
  return <Navigate to={to} replace />;
}

function ChatPageContent() {
  const { workspaceId: workspaceParam = "", channelId = null } = useParams<{
    workspaceId: string;
    channelId?: string;
  }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const threadId = searchParams.get("thread");
  const messageId = searchParams.get("message");
  // Message search lives in the URL, so the quick switcher can open it from
  // any page (a push: Back closes it) and the results can be linked.
  const searchQuery = searchParams.get("search") || null;
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  // One level at a time: on a phone, and on a 640–767px viewport (an
  // unfolded foldable) whose sidebar leaves the page ~400px — a 260px list
  // would leave the conversation ~140px. The site header is still there.
  const docked = usePanelsDocked();
  const onePane = isMobile || !docked;

  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  const workspace = workspaces?.find(
    (w) => w.slug === workspaceParam || w.id === workspaceParam,
  );
  const workspaceId = workspace?.id;
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const meId = me?.id ?? -1;
  const channelsQuery = useChannels(workspaceId);
  const channels = channelsQuery.data ?? [];
  const channel = channelId ? channels.find((c) => c.id === channelId) : undefined;

  const base = `/w/${workspaceParam}/chat`;
  // An open message search rides along to the next channel — the landing
  // redirect, the list, Alt+arrows — so the results stay beside it.
  const hrefFor = useCallback(
    (id: string) =>
      searchQuery
        ? `${base}/${id}?${new URLSearchParams({ search: searchQuery })}`
        : `${base}/${id}`,
    [base, searchQuery],
  );

  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [newChannelTab, setNewChannelTab] =
    useState<ChannelDialogTab>("create");
  const openChannelDialog = (tab: ChannelDialogTab) => {
    setNewChannelTab(tab);
    setNewChannelOpen(true);
  };
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [addPeopleOpen, setAddPeopleOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<ChannelSettingsMode | null>(
    null,
  );

  // The workspace home sends the person back here next time.
  useEffect(() => {
    if (workspaceId) writeLastSection(workspaceId, "chat");
  }, [workspaceId]);

  // The intro of an empty default channel offers the ways forward: the
  // documents list, and Settings to an owner, the only role that can create
  // an invite link.
  const { roles } = useWorkspaceMembersQuery(workspaceId);
  const isOwner = !!roles?.some(
    (m) => m.user.id === me?.id && m.role === "owner",
  );
  const inviteHref = isOwner
    ? `/w/${workspaceParam}/settings#members`
    : undefined;
  const documentsHref = workspaceDocumentsPath(workspaceParam);

  // Remember the open channel, and on desktop return to it when the page is
  // opened bare — one pane at a time opens on the list, its top level.
  useEffect(() => {
    if (workspaceId && channelId) writeLastChannel(workspaceId, channelId);
  }, [workspaceId, channelId]);

  // The members dialog belongs to one channel; back/forward must not carry
  // it, open, to the next one.
  useEffect(() => setMembersOpen(false), [channelId]);
  useEffect(() => {
    // `useIsMobile` reads false until its own effect runs, and the channel
    // list is often cached already, so ask the viewport directly.
    const single = onePane || window.innerWidth < PANEL_DOCK_MIN_WIDTH;
    if (single || channelId || !workspaceId || !channelsQuery.data) return;
    const target = landingChannelId(
      channelsQuery.data,
      readLastChannel(workspaceId),
    );
    if (target) navigate(hrefFor(target), { replace: true });
  }, [onePane, channelId, workspaceId, channelsQuery.data, navigate, hrefFor]);

  // A link lands once per navigation (the location key), and takes focus
  // only when followed inside the app — a cold load keeps the composer's.
  const location = useLocation();
  const inApp = location.key !== "default";

  // One level down from the list: Back in the channel's header pops to it.
  const openChannel = (id: string) =>
    navigate(hrefFor(id), {
      state: channelId ? undefined : openedFrom("list"),
    });
  const listScrollTop = useRef(0);
  const backToList = () => {
    if (wasOpenedFrom(location.state, "list")) navigate(-1);
    else navigate(base, { replace: true });
  };

  // A deep link to a thread-only reply opens that thread: the conversation's
  // context read says so (`onOpenThreadAt`), with the reply's `seq` for the
  // thread to read back to.
  const [threadTarget, setThreadTarget] = useState<{
    rootId: string;
    seq: number | null;
  } | null>(null);
  const openThreadAt = useCallback(
    (rootId: string, replyId: string, replySeq: number | null) => {
      setThreadTarget({ rootId, seq: replySeq });
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("thread", rootId);
          next.set("message", replyId);
          return next;
        },
        { replace: true, state: location.state },
      );
    },
    [setSearchParams, location.state],
  );
  // Back at the present: a reload must not pull the reader back.
  const leaveTarget = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("message");
        return next;
      },
      { replace: true, state: location.state },
    );
  }, [setSearchParams, location.state]);
  const [datePickerSignal, setDatePickerSignal] = useState(0);

  const openThread = (rootId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("thread", rootId);
    next.delete("message");
    setSearchParams(next, {
      state: threadId ? undefined : openedFrom("conversation"),
    });
  };
  const closeThread = () => {
    if (onePane && wasOpenedFrom(location.state, "conversation")) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.delete("thread");
    next.delete("message");
    // One pane at a time, the thread replaced the channel; Back from a
    // linked reply steps to the channel at the thread's root.
    if (onePane && messageId && threadId) next.set("message", threadId);
    setSearchParams(
      next,
      onePane ? { replace: true, state: location.state } : undefined,
    );
  };

  // Closing a thread from the keyboard hands focus back to where it came
  // from — the root message's "N replies" link, else the channel composer —
  // instead of dropping it on <body> as the thread column unmounts.
  const conversationRef = useRef<HTMLElement>(null);
  const restoreFocusTo = useRef<string | null>(null);
  useEffect(() => {
    const rootId = restoreFocusTo.current;
    if (threadId || !rootId) return;
    restoreFocusTo.current = null;
    const pane = conversationRef.current;
    if (!pane) return;
    const root = pane.querySelector<HTMLElement>(
      `[data-message-id="${rootId}"]`,
    );
    const repliesLink = root?.querySelector<HTMLElement>("[data-thread-link]");
    // Not the composer on a touch screen, where it would raise the keyboard.
    const target =
      repliesLink ??
      (isCoarsePointer() ? null : pane.querySelector<HTMLElement>("textarea"));
    // One pane at a time, the channel is back where it was left.
    target?.focus({ preventScroll: onePane });
  }, [threadId, onePane]);

  // Esc closes the thread from anywhere inside its column — but not when a
  // menu, sheet or the mention list took the key first (they mark it
  // handled), nor from a portalled layer that only bubbles here through
  // React.
  const onThreadKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (e.nativeEvent.isComposing) return;
    if (!e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    restoreFocusTo.current = threadId;
    closeThread();
  };

  const leave = useLeaveChannel(workspaceId ?? "");
  const readChannels = useMarkChannelsRead(workspaceId ?? "");
  const join = useJoinChannel(workspaceId ?? "");
  // The private channel whose leaving waits on a confirmation.
  const [confirmLeave, setConfirmLeave] = useState<ChannelSummary | null>(
    null,
  );
  const rejoin = (c: ChannelSummary) =>
    join.mutate(c.id, {
      onSuccess: () => navigate(hrefFor(c.id)),
      onError: (err) =>
        toast.error(
          userFacingError(
            err,
            chatPageMessages().toasts.rejoinFailed(c.name ?? ""),
          ),
        ),
    });
  const leaveChannel = (c: ChannelSummary) =>
    leave.mutate(c.id, {
      onSuccess: () => {
        setConfirmLeave(null);
        // A public channel is a Join away, so leaving it is undoable; a
        // private one was confirmed first.
        const tt = chatPageMessages().toasts;
        if (c.kind === "public") {
          toast.success(tt.left(c.name ?? ""), {
            action: { label: tt.undo, onClick: () => rejoin(c) },
          });
        } else {
          toast.success(tt.left(c.name ?? ""));
        }
        // Otherwise the bare page would send you straight back.
        if (workspaceId) forgetLastChannel(workspaceId, c.id);
        navigate(base);
      },
      onError: (err) =>
        toast.error(
          userFacingError(err, chatPageMessages().toasts.leaveFailed),
        ),
    });
  const requestLeave = (c: ChannelSummary) =>
    c.kind === "private" ? setConfirmLeave(c) : leaveChannel(c);

  // Alt+↑/↓ walk the list, Alt+Shift+↑/↓ the unread part of it, Mod+/ opens
  // the shortcut sheet, Shift+Esc marks everything read once confirmed.
  // Mod+K is the shell's quick switcher. Read through a ref so the listener
  // is bound once.
  const [helpOpen, setHelpOpen] = useState(false);
  // Closing the results steps Back when the switcher pushed them over this
  // page, so no duplicate entry is left for Back to stall on; otherwise
  // (a cold load, a link, a search opened from another page) it takes
  // `?search=` out in place, so Back does not reopen them.
  const closeSearch = () => {
    if (searchOpenedOverPage(location.state)) {
      navigate(-1);
      return;
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("search");
        return next;
      },
      { replace: true, state: location.state },
    );
  };
  // After a quick switcher pick that left nothing focused: the composer,
  // else the conversation's current message (a preview has no composer).
  const quickSwitcher = useQuickSwitcher();
  const registerRestoreFocus = quickSwitcher?.registerRestoreFocus;
  useEffect(
    () =>
      registerRestoreFocus?.(() => {
        const pane = conversationRef.current;
        const composer = isCoarsePointer()
          ? null
          : pane?.querySelector<HTMLElement>("textarea");
        (
          composer ??
          pane?.querySelector<HTMLElement>('[role="region"] [tabindex="0"]')
        )?.focus();
      }),
    [registerRestoreFocus],
  );
  // What Shift+Esc found unread, while its confirmation is open.
  const [readAll, setReadAll] = useState<ChannelSummary[] | null>(null);
  const keysRef = useRef({ channels, channelId, hrefFor, navigate });
  keysRef.current = { channels, channelId, hrefFor, navigate };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = chatShortcut(e);
      if (!action) return;
      // Moving channel would unmount an open message edit and lose it.
      if (document.querySelector("[data-chat-edit]")) return;
      const { channels, channelId, hrefFor, navigate } = keysRef.current;
      if (action === "help") {
        e.preventDefault();
        setHelpOpen((open) => (open ? false : !modalSurfaceOpen()));
        return;
      }
      if (modalSurfaceOpen()) return;
      if (action === "mark-all-read") {
        const unread = unreadChannels(channels);
        if (unread.length === 0) return;
        e.preventDefault();
        setReadAll(unread);
        return;
      }
      const unreadOnly = action === "prev-unread" || action === "next-unread";
      const step = action === "prev" || action === "prev-unread" ? -1 : 1;
      e.preventDefault();
      const target = adjacentChannelId(channels, channelId, step, unreadOnly);
      if (target) navigate(hrefFor(target));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const update = useUpdateChannel(workspaceId ?? "");
  const unarchive = (c: ChannelSummary) =>
    update.mutate(
      { channelId: c.id, archived: false },
      {
        onSuccess: () =>
          toast.success(chatPageMessages().toasts.unarchived(c.name ?? "")),
        onError: (err) =>
          toast.error(
            userFacingError(err, chatPageMessages().toasts.unarchiveFailed),
          ),
      },
    );

  const { show } = chatLayout({ onePane, channelId, threadId });

  // One pane at a time, a thread opened from its channel covers it rather
  // than replacing it: the channel keeps its scroll position, its loaded
  // history and its unread divider for the way back.
  const [openedChannel, setOpenedChannel] = useState<string | null>(null);
  const visibleChannel = show.includes("conversation") ? channelId : null;
  if (!threadId && openedChannel !== visibleChannel) {
    setOpenedChannel(visibleChannel);
  }
  const covered =
    onePane && !!threadId && !!channelId && openedChannel === channelId;

  // Which way the reader last moved between the levels: 1 deeper, -1 back.
  const depth = threadId && channelId ? 2 : channelId ? 1 : 0;
  const [step, setStep] = useState({ depth, direction: 0 });
  if (step.depth !== depth) {
    setStep({ depth, direction: Math.sign(depth - step.depth) });
  }
  // A swipe from the screen's edge has drawn its own transition.
  const swipedBack = useRef(false);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      swipedBack.current = !!e.hasUAVisualTransition;
    };
    window.addEventListener("popstate", onPop, { capture: true });
    return () => window.removeEventListener("popstate", onPop, { capture: true });
  }, []);
  const enter =
    !onePane || step.direction === 0
      ? undefined
      : step.direction > 0
        ? "animate-in fade-in-0 slide-in-from-right-8 duration-200"
        : swipedBack.current
          ? undefined
          : "animate-in fade-in-0 slide-in-from-left-8 duration-200";
  // The channel is resolved from the list (an unjoined public channel is in
  // it too), so an id the loaded list lacks is gone or not readable, and a
  // list that failed leaves the channel unknown rather than loading.
  const unknownChannel =
    !!channelId && !!channelsQuery.data && !channel;
  const channelLoadFailed =
    !!channelId && channelsQuery.isError && !channelsQuery.data;
  const label = channel ? channelLabel(channel, meId) : "";

  // The tab says where you are. The page owns the title on its routes
  // (Layout's ROUTE_TITLES leaves them alone), and the next route's title
  // replaces it on the way out; the "(n)" before it is `ChatStreamHost`'s.
  useEffect(() => {
    setPageTitle(chatTitle(channel, label));
  }, [channel, label]);

  const t = chatPageMessages().page;
  if (!workspaceId) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        {workspaces ? t.workspaceUnavailable : chatMessages().common.loading}
      </p>
    );
  }

  const menu = channelMenu(channel);
  // With a thread open the linked message is a reply in it, which the
  // channel's log does not hold: the channel lands on the thread's root.
  const threadHighlight = threadId ? messageId : null;
  const conversationHighlight = threadId
    ? messageId
      ? threadId
      : null
    : messageId;

  // The side column (a thread today) sits right of the conversation. The
  // page is the window less the 16rem app sidebar and its inset (~264px), so
  // a 1100px window left list + conversation + side at 260 + ~216 + 360. The
  // list yields while a side column is open on a page under 1100px (260 +
  // 360 + a 480px conversation); Alt+↑/↓ and Mod+K still switch channels.
  // Message search takes the thread's column when no thread is open.
  const searchOpen = searchQuery !== null && !(channelId && threadId);
  const sideOpen = show.includes("thread") || searchOpen;
  // The channel header names the page on a phone, where the site header
  // steps aside for it (`mobileOwnsHeader`); beside it, "Chat" is the h1.
  const Title = isMobile ? "h1" : "h2";

  return (
    <div
      className={cn(
        "@container/chat relative flex min-h-0 flex-1 overflow-hidden border-t",
        // No site header above it on a phone, so no rule either.
        channelId && "max-md:border-t-0",
      )}
    >
      {show.includes("list") && (
        <aside
          className={cn(
            "flex min-h-0 flex-col",
            onePane ? "min-w-0 flex-1" : "w-[260px] shrink-0 border-r",
            !onePane && sideOpen && "@max-[1100px]/chat:hidden",
            enter,
          )}
        >
          <ChannelList
            workspaceId={workspaceId}
            channels={channels}
            isLoading={channelsQuery.isLoading}
            isError={channelsQuery.isError && !channelsQuery.data}
            onRetry={() => void channelsQuery.refetch()}
            activeChannelId={channelId}
            me={meId}
            hrefFor={hrefFor}
            scrollTop={listScrollTop}
            onNewChannel={() => openChannelDialog("create")}
            onBrowse={() => openChannelDialog("browse")}
            onNewMessage={() => setNewDmOpen(true)}
            onShowShortcuts={() => setHelpOpen(true)}
            onMarkRead={(c) =>
              readChannels([c]).catch((err: unknown) =>
                toast.error(
                  userFacingError(err, chatPageMessages().toasts.markReadFailed),
                ),
              )
            }
            onLeave={requestLeave}
          />
        </aside>
      )}

      {(show.includes("conversation") || covered) && (
        <section
          ref={conversationRef}
          aria-label={label ? t.conversationWith(label) : t.conversation}
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            // Hidden but laid out, so it keeps its scroll position and still
            // follows the keyboard. A `transition-all` inside would fade
            // `visibility` too, and linger over the thread sliding in.
            covered
              ? "invisible absolute inset-0 [&_*]:transition-none!"
              : enter,
          )}
        >
          {!channelId ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm font-medium text-foreground">
                {t.pickChannel}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => openChannelDialog("browse")}
                >
                  {t.browseChannels}
                </Button>
                <Button variant="outline" onClick={() => setNewDmOpen(true)}>
                  {t.newMessage}
                </Button>
              </div>
            </div>
          ) : channelLoadFailed ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm font-medium text-foreground">
                {t.loadChannelFailed}
              </p>
              <Button
                variant="outline"
                onClick={() => void channelsQuery.refetch()}
              >
                {chatMessages().common.retry}
              </Button>
            </div>
          ) : unknownChannel ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm font-medium text-foreground">
                {t.unknownChannel}
              </p>
              <Button variant="outline" asChild>
                <Link to={base}>{t.backToChat}</Link>
              </Button>
            </div>
          ) : (
            <>
              {/* 56px on a phone, the site header's height, which this
                  header stands in for there; 48px under it on desktop. */}
              <header className="@container/channel-header flex h-12 shrink-0 items-center gap-2 border-b px-2 max-md:h-14 md:px-4">
                {onePane && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="pointer-coarse:size-11"
                    aria-label={t.backToChannels}
                    onClick={backToList}
                  >
                    <IconChevronLeft />
                  </Button>
                )}
                {!channel ? (
                  // The list has not answered yet: hold the name's place
                  // rather than show a header with no name in it.
                  <>
                    <Skeleton aria-hidden className="h-4 w-32" />
                    <span className="sr-only">{t.loadingChannel}</span>
                  </>
                ) : channel.kind === "private" ? (
                  <IconLock className="size-[18px] shrink-0 text-muted-foreground" />
                ) : channel.kind === "public" ? (
                  <IconHash className="size-[18px] shrink-0 text-muted-foreground" />
                ) : null}
                {channel?.topic ? (
                  // Name over topic on a phone, side by side on desktop,
                  // where the topic gives way first. It truncates either way,
                  // so it opens in full on a tap.
                  <div className="flex min-w-0 flex-col md:flex-row md:items-center md:gap-2">
                    <Title
                      title={label}
                      className="max-w-full truncate text-base font-semibold md:shrink-0"
                    >
                      {label}
                    </Title>
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          aria-label={t.topicOf(channel.topic)}
                          className="min-w-0 truncate rounded-sm text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 md:border-l md:pl-2 md:text-sm"
                        >
                          {channel.topic}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="start"
                        className="w-80 max-w-[calc(100vw-2rem)] text-sm break-words"
                      >
                        <p className="pb-1 text-xs font-medium text-muted-foreground">
                          {t.topic}
                        </p>
                        <p>{channel.topic}</p>
                      </PopoverContent>
                    </Popover>
                  </div>
                ) : channel ? (
                  <Title title={label} className="truncate text-base font-semibold">
                    {label}
                  </Title>
                ) : null}
                <DmPresenceLabel
                  workspaceId={workspaceId}
                  channel={channel}
                  meId={meId}
                />
                {channel?.archived && (
                  <Badge variant="secondary" className="font-normal">
                    {t.archived}
                  </Badge>
                )}
                {/* Files, members and ⋯ all take the ghost button's
                    foreground, as Back does: one treatment for the row. */}
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {channel && (
                    <ChannelFilesButton
                      workspaceId={workspaceId}
                      channelId={channel.id}
                    />
                  )}
                  {channel && channel.kind !== "dm" && (
                    <ChannelMembersButton
                      workspaceId={workspaceId}
                      channelId={channel.id}
                      onClick={() => setMembersOpen(true)}
                    />
                  )}
                  {channel && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 pointer-coarse:size-11"
                          aria-label={t.channelActions}
                        >
                          <IconDots />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => setDatePickerSignal((n) => n + 1)}
                        >
                          <IconCalendarEvent />
                          {t.jumpToDate}
                        </DropdownMenuItem>
                        {menu.any && <DropdownMenuSeparator />}
                        {menu.edit && (
                          <>
                            <DropdownMenuItem
                              onSelect={() => setSettingsMode("rename")}
                            >
                              <IconPencil />
                              {t.rename}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => setSettingsMode("topic")}
                            >
                              <IconTextCaption />
                              {t.editTopic}
                            </DropdownMenuItem>
                          </>
                        )}
                        {menu.addPeople && (
                          <DropdownMenuItem onSelect={() => setAddPeopleOpen(true)}>
                            <IconUserPlus />
                            {t.addPeople}
                          </DropdownMenuItem>
                        )}
                        {menu.archive &&
                          (channel.archived ? (
                            <DropdownMenuItem
                              onSelect={() => unarchive(channel)}
                              disabled={update.isPending}
                            >
                              <IconArchiveOff />
                              {t.unarchive}
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              onSelect={() => setSettingsMode("archive")}
                            >
                              <IconArchive />
                              {t.archive}
                            </DropdownMenuItem>
                          ))}
                        {menu.leave && (
                          <>
                            {(menu.edit || menu.addPeople || menu.archive) && (
                              <DropdownMenuSeparator />
                            )}
                            <DropdownMenuItem
                              onSelect={() => requestLeave(channel)}
                            >
                              <IconLogout />
                              {channel.kind === "private"
                                ? t.leaveConfirm
                                : t.leave}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </header>
              <Conversation
                key={channelId}
                workspaceId={workspaceId}
                channelId={channelId}
                onOpenThread={openThread}
                highlightMessageId={conversationHighlight}
                targetKey={location.key}
                // The thread takes the reader's attention, not its root.
                focusTarget={inApp && !threadId}
                onOpenThreadAt={openThreadAt}
                onLeaveTarget={leaveTarget}
                datePickerSignal={datePickerSignal}
                // The intro at the start of history offers what the ⋯ menu
                // would, to whoever the menu offers it.
                onAddPeople={
                  menu.addPeople ? () => setAddPeopleOpen(true) : undefined
                }
                onEditTopic={
                  menu.edit ? () => setSettingsMode("topic") : undefined
                }
                inviteHref={inviteHref}
                documentsHref={documentsHref}
                covered={covered}
                // Until the channel is known the composer says only
                // "Message", never "Message #" with no name after it.
                placeholder={
                  !channel
                    ? undefined
                    : channel.kind === "dm"
                      ? chatMessages().panel.messageDm(label)
                      : chatMessages().panel.messageChannel(label)
                }
              />
            </>
          )}
        </section>
      )}

      {searchOpen && (
        <section
          aria-label={t.messageSearch}
          className={cn(
            "flex min-h-0 flex-col",
            onePane
              ? "fixed inset-0 z-40 bg-background pt-[var(--safe-top)] pb-[var(--safe-bottom)]"
              : sidePaneClass(false),
          )}
        >
          <MessageSearchResults
            workspaceId={workspaceId}
            query={searchQuery}
            channels={channels}
            me={meId}
            // Beside the conversation the results stay, to try the next, so
            // the link keeps `?search=`. On a phone they cover the page, and
            // following one leaves them (Back returns to them).
            hrefFor={(r) => {
              const params = new URLSearchParams({ message: r.messageId });
              if (!onePane) params.set("search", searchQuery);
              return `${base}/${r.channelId}?${params}`;
            }}
            onClose={closeSearch}
            isMobile={onePane}
          />
        </section>
      )}

      {show.includes("thread") && channelId && threadId && (
        <section
          aria-label={t.thread}
          onKeyDown={onThreadKeyDown}
          className={cn(
            "flex min-h-0 flex-col",
            sidePaneClass(onePane),
            enter,
          )}
        >
          <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2 max-md:h-14 md:px-4">
            {onePane && (
              <Button
                variant="ghost"
                size="icon"
                className="pointer-coarse:size-11"
                aria-label={t.backToConversation}
                onClick={() => {
                  restoreFocusTo.current = threadId;
                  closeThread();
                }}
              >
                <IconChevronLeft />
              </Button>
            )}
            <Title className="text-sm font-semibold">{t.thread}</Title>
            {/* On a phone the thread replaces the conversation, so it says
                where it is; beside the conversation that is already shown. */}
            {onePane && label && (
              <span className="truncate text-sm text-muted-foreground">
                {channel?.kind === "dm" ? label : `#${label}`}
              </span>
            )}
            {!onePane && (
              <Button
                variant="ghost"
                size="icon"
                className="ml-auto size-8 pointer-coarse:size-11"
                aria-label={t.closeThread}
                onClick={() => {
                  restoreFocusTo.current = threadId;
                  closeThread();
                }}
              >
                <IconX />
              </Button>
            )}
          </header>
          <ThreadView
            key={threadId}
            workspaceId={workspaceId}
            channelId={channelId}
            rootId={threadId}
            highlightMessageId={threadHighlight}
            targetSeq={
              threadTarget?.rootId === threadId ? threadTarget.seq : null
            }
          />
        </section>
      )}

      <NewChannelDialog
        workspaceId={workspaceId}
        channels={channels}
        open={newChannelOpen}
        tab={newChannelTab}
        onTabChange={setNewChannelTab}
        onOpenChange={setNewChannelOpen}
        onOpened={openChannel}
      />
      <ShortcutsHelpDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        title={t.shortcutsTitle}
        shortcuts={chatShortcutItems()}
        categoryOrder={chatShortcutCategories()}
        formatCombo={formatCombo}
      />
      <MarkAllReadDialog
        workspaceId={workspaceId}
        channels={readAll}
        onClose={() => setReadAll(null)}
      />
      <LeaveChannelDialog
        channel={confirmLeave}
        pending={leave.isPending}
        onConfirm={() => confirmLeave && leaveChannel(confirmLeave)}
        onCancel={() => setConfirmLeave(null)}
      />
      <NewDmDialog
        workspaceId={workspaceId}
        open={newDmOpen}
        onOpenChange={setNewDmOpen}
        onOpened={openChannel}
      />
      {channel && channel.canManage && (
        <ChannelSettingsDialog
          workspaceId={workspaceId}
          channel={channel}
          mode={settingsMode}
          onClose={() => setSettingsMode(null)}
        />
      )}
      {channel && channel.kind !== "dm" && (
        <ChannelMembersDialog
          workspaceId={workspaceId}
          channel={channel}
          meId={meId}
          open={membersOpen}
          onOpenChange={setMembersOpen}
          onAddPeople={() => setAddPeopleOpen(true)}
        />
      )}
      {channel && channel.kind !== "dm" && (
        <AddPeopleDialog
          workspaceId={workspaceId}
          channelId={channel.id}
          channelName={channel.name ?? ""}
          open={addPeopleOpen}
          onOpenChange={setAddPeopleOpen}
        />
      )}
    </div>
  );
}

/**
 * The side column's frame: alone one pane at a time, else 360px right of the
 * conversation, never more than 45% of the page so a narrow window keeps a
 * readable conversation. Any pane that takes the thread's place shares it.
 */
function sidePaneClass(onePane: boolean): string {
  return onePane
    ? "min-w-0 flex-1"
    : "w-[360px] max-w-[45%] shrink-0 border-l";
}
