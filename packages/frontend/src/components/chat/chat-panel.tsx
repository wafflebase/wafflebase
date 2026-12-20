import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconHash,
  IconLock,
  IconUser,
  IconUsers,
  IconX,
} from "@tabler/icons-react";
import {
  formatCombo,
  isImeKeyEvent,
  matchesCombo,
} from "@wafflebase/core/keymap";

import { fetchMe } from "@/api/auth";
import type { ChannelSummary } from "@/api/chat";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { channelLabel } from "@/app/chat/group-channels";
import {
  chatPanelShortcutCategories,
  chatShortcutItems,
} from "@/app/chat/chat-shortcuts";
import { chatPageMessages } from "@/app/chat/messages";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { DmPresenceLabel } from "./presence-mark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SIDE_PANEL_CLASS } from "@/components/side-panel-layout";
import { cn } from "@/lib/utils";
import { channelCount } from "./chat-cache";
import {
  panelChannels,
  pickPanelChannel,
  useDocumentSharedChannelId,
} from "./chat-panel-channel";
import { useChatPanelState } from "./chat-panel-context";
import { Conversation } from "./conversation";
import { readLastChannel, writeLastChannel } from "./last-channel";
import { ThreadView } from "./thread-view";
import { useChannels } from "./use-chat";
import { ChatLinkContext } from "./chat-link-context";
import { usePanelMessageLinks } from "./chat-panel-links";
import { chatMessages } from "./messages";

function ChannelIcon({ channel }: { channel: ChannelSummary }) {
  const className = "size-4 shrink-0 text-muted-foreground";
  if (channel.kind === "private") return <IconLock aria-hidden className={className} />;
  if (channel.kind === "dm") {
    const Icon = channel.members.length > 2 ? IconUsers : IconUser;
    return <Icon aria-hidden className={className} />;
  }
  return <IconHash aria-hidden className={className} />;
}

/**
 * The editor's chat panel: one channel's conversation and composer in the
 * right-hand slot, with a switcher over the user's channels and a link to
 * the Chat page for everything else (channel list, search, files). The
 * conversation is the Chat page's own `Conversation`, so the two surfaces
 * share messages, drafts and the read position — reading here marks the
 * channel read there.
 *
 * A thread opens in place of the conversation, with a way back. Docked on
 * desktop, a bottom sheet on a phone (`SIDE_PANEL_CLASS`). Must render inside
 * a `ChatPanelProvider`; the page withholds it during a revision preview.
 */
export function ChatPanel({
  workspaceId,
  documentId,
}: {
  workspaceId: string;
  documentId: string;
}) {
  const t = chatMessages().panel;
  const common = chatMessages().common;
  const state = useChatPanelState();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const meId = me?.id ?? -1;
  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  const slug = workspaces?.find((w) => w.id === workspaceId)?.slug ?? workspaceId;
  const channelsQuery = useChannels(workspaceId);
  const channels = channelsQuery.data;
  const sharedIn = useDocumentSharedChannelId(workspaceId, documentId);

  const requested = state?.channelId ?? null;
  // Waits for `sharedIn` as well as the list: picking a fallback first and
  // switching once it arrives would move the conversation under the user.
  const channelId = channels && sharedIn !== undefined
    ? pickPanelChannel({
        channels,
        requested,
        sharedIn,
        last: readLastChannel(workspaceId),
      })
    : null;
  const channel = channels?.find((c) => c.id === channelId);
  const label = channel ? channelLabel(channel, meId) : "";

  // A thread belongs to its channel; switching channel closes it.
  const [thread, setThread] = useState<{
    channelId: string;
    rootId: string;
    /** A linked reply to land on in it, with its `seq` to read back to. */
    replyId?: string;
    replySeq?: number | null;
  } | null>(null);
  // Cleared, not just hidden: coming back to the channel shows its
  // conversation, not the thread left open in it.
  if (thread && thread.channelId !== channelId) setThread(null);
  const threadId = thread && thread.channelId === channelId ? thread.rootId : null;

  // A draft from `open({ draft })` without a channel goes to whichever one
  // the panel settles on.
  const pendingDraft = state?.pendingDraft ?? null;
  const takePendingDraft = state?.takePendingDraft;
  useEffect(() => {
    if (channelId && pendingDraft !== null) takePendingDraft?.(channelId);
  }, [channelId, pendingDraft, takePendingDraft]);

  const pick = (id: string) => {
    state?.selectChannel(id);
    writeLastChannel(workspaceId, id);
  };

  const chatHref = channelId
    ? `/w/${slug}/chat/${channelId}${threadId ? `?thread=${threadId}` : ""}`
    : `/w/${slug}/chat`;
  const listed = channels ? panelChannels(channels, channelId) : [];

  const panelRef = useRef<HTMLElement>(null);
  const links = usePanelMessageLinks({
    workspaceId,
    slug,
    channelId,
    channels,
    state,
    panelRef,
    onThread: (rootId, replyId, replySeq) =>
      channelId && setThread({ channelId, rootId, replyId, replySeq }),
  });

  // Leaving a thread from the keyboard hands focus back to the root
  // message's "N replies" link, else the composer — as the Chat page does —
  // instead of dropping it on <body> as the thread unmounts.
  const restoreFocusTo = useRef<string | null>(null);
  useEffect(() => {
    const rootId = restoreFocusTo.current;
    if (threadId || !rootId) return;
    restoreFocusTo.current = null;
    const pane = panelRef.current;
    if (!pane) return;
    const root = pane.querySelector<HTMLElement>(`[data-message-id="${rootId}"]`);
    const repliesLink = root?.querySelector<HTMLElement>("[data-thread-link]");
    (repliesLink ?? pane.querySelector<HTMLElement>("textarea"))?.focus();
  }, [threadId]);

  const [helpOpen, setHelpOpen] = useState(false);

  // Keys from inside the panel. Esc steps out one layer — the thread, then
  // the panel — and Mod+/ opens the chat shortcut sheet instead of the
  // editor's. A key a menu, the mention or emoji list, a message edit or an
  // IME already took is left alone, as is one from a portalled layer that
  // only bubbles here through React.
  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || isImeKeyEvent(e.nativeEvent)) return;
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (matchesCombo(e, { key: "/", mod: true })) {
      e.preventDefault();
      e.stopPropagation();
      setHelpOpen(true);
      return;
    }
    if (!matchesCombo(e, { key: "Escape" })) return;
    e.preventDefault();
    if (threadId) {
      restoreFocusTo.current = threadId;
      setThread(null);
    } else {
      state?.api.close();
    }
  };

  return (
    <ChatLinkContext.Provider value={links.openChatLink}>
    <aside
      ref={panelRef}
      className={cn(SIDE_PANEL_CLASS, "dock:w-80")}
      aria-label={label ? t.chatWith(label) : t.chat}
      onKeyDown={onPanelKeyDown}
    >
      <header className="flex items-center gap-1 border-b py-2 pr-2 pl-1">
        {threadId ? (
          <>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 pointer-coarse:size-11"
              aria-label={t.backToConversation}
              onClick={() => setThread(null)}
            >
              <IconChevronLeft />
            </Button>
            <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
              {t.thread}
              {label && (
                <span className="ml-2 font-normal text-muted-foreground">
                  {channel?.kind === "dm" ? label : `#${label}`}
                </span>
              )}
            </h2>
          </>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="h-8 min-w-0 flex-1 justify-start gap-1.5 px-2 pointer-coarse:h-11"
                aria-label={label ? t.channelSwitch(label) : t.switchChannel}
                disabled={!channels || listed.length === 0}
              >
                {channel && <ChannelIcon channel={channel} />}
                <span className="truncate text-sm font-semibold">
                  {label || t.chat}
                </span>
                <DmPresenceLabel
                  workspaceId={workspaceId}
                  channel={channel}
                  meId={meId}
                  className="font-normal"
                />
                <IconChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-80 w-64 overflow-y-auto"
            >
              {listed.map((c) => {
                const count = channelCount(c);
                return (
                  <DropdownMenuItem key={c.id} onSelect={() => pick(c.id)}>
                    <ChannelIcon channel={c} />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        c.unreadCount > 0 && "font-semibold",
                      )}
                    >
                      {channelLabel(c, meId)}
                    </span>
                    {count > 0 ? (
                      <Badge className="h-5 min-w-5 px-1.5 text-2xs tabular-nums">
                        {count > 99 ? "99+" : count}
                      </Badge>
                    ) : c.unreadCount > 0 ? (
                      <span
                        aria-hidden
                        className="size-2 shrink-0 rounded-full bg-foreground"
                      />
                    ) : null}
                    {c.id === channelId && (
                      <IconCheck aria-label={t.currentChannel} className="size-4 shrink-0" />
                    )}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Link
          to={chatHref}
          onClick={links.onOpenInChat}
          className="shrink-0 rounded-sm px-1.5 text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t.openInChat}
        </Link>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 pointer-coarse:size-11"
          aria-label={t.close}
          onClick={() => state?.api.close()}
        >
          <IconX />
        </Button>
      </header>

      {!channels || sharedIn === undefined ? (
        channelsQuery.isError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm text-muted-foreground">
              {t.loadChannelsFailed}
            </p>
            <Button variant="outline" size="sm" onClick={() => void channelsQuery.refetch()}>
              {common.retry}
            </Button>
          </div>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">{common.loading}</p>
        )
      ) : !channelId ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-muted-foreground">
            {t.noChannels}
          </p>
          <Button variant="outline" size="sm" asChild>
            <Link to={`/w/${slug}/chat`}>{t.goToChat}</Link>
          </Button>
        </div>
      ) : threadId ? (
        // `ThreadView` is chrome-free; the landmark is its host's to draw.
        <section aria-label={t.thread} className="flex min-h-0 flex-1 flex-col">
          <ThreadView
            key={threadId}
            workspaceId={workspaceId}
            channelId={channelId}
            rootId={threadId}
            highlightMessageId={thread?.replyId ?? null}
            targetSeq={thread?.replySeq ?? null}
          />
        </section>
      ) : (
        <Conversation
          key={channelId}
          // Remounts the composer alone so a draft put in the store by
          // `open({ draft })` shows up.
          draftSeed={state?.draftSeed ?? 0}
          workspaceId={workspaceId}
          channelId={channelId}
          onOpenThread={(rootId) => setThread({ channelId, rootId })}
          placeholder={
            channel?.kind === "dm" ? t.messageDm(label) : t.messageChannel(label)
          }
          {...links.conversation}
        />
      )}
    </aside>
    <ShortcutsHelpDialog
      open={helpOpen}
      onOpenChange={setHelpOpen}
      title={chatPageMessages().page.shortcutsTitle}
      shortcuts={chatShortcutItems()}
      categoryOrder={chatPanelShortcutCategories()}
      formatCombo={formatCombo}
    />
    </ChatLinkContext.Provider>
  );
}
