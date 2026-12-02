import { useCallback, type MouseEvent, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { ChannelSummary, ChatMessageDto } from "@/api/chat";
import { chatKeys } from "./chat-cache";
import type { OpenChatLink } from "./chat-link-context";
import type { ChatPanelState } from "./chat-panel-context";
import { topVisibleRow } from "./visible-row";

/**
 * Message links in the editor's chat panel (docs/design/chat-message-links.md
 * § Surfaces): `open({ messageId })` lands the panel's conversation on a
 * message, a link to a message of this workspace clicked inside the panel
 * opens there rather than taking the tab to the Chat page, and "Open in
 * Chat" from a detached panel carries where the reader was.
 */
export function usePanelMessageLinks({
  workspaceId,
  slug,
  channelId,
  channels,
  state,
  panelRef,
  onThread,
}: {
  workspaceId: string;
  slug: string;
  channelId: string | null;
  channels: ChannelSummary[] | undefined;
  state: ChatPanelState | null;
  /** The panel, to find the conversation's top visible message in. */
  panelRef: RefObject<HTMLElement | null>;
  /** A linked thread-only reply: open its thread at it. */
  onThread: (rootId: string, replyId: string, replySeq: number | null) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const target =
    state?.messageTarget && state.messageTarget.channelId === channelId
      ? state.messageTarget
      : null;

  const openChatLink = useCallback<OpenChatLink>(
    (link) => {
      if (link.workspace !== workspaceId && link.workspace !== slug) {
        return false;
      }
      // A channel the reader cannot see here is the Chat page's to explain.
      if (!channels?.some((c) => c.id === link.channelId)) return false;
      state?.api.open({ channelId: link.channelId, messageId: link.messageId });
      return true;
    },
    [workspaceId, slug, channels, state],
  );

  const setMessageTarget = state?.setMessageTarget;
  const openThreadAt = useCallback(
    (rootId: string, replyId: string, replySeq: number | null) => {
      // Back from the thread lands the channel on its root.
      if (channelId) setMessageTarget?.(channelId, rootId);
      onThread(rootId, replyId, replySeq);
    },
    [channelId, setMessageTarget, onThread],
  );
  const leaveTarget = useCallback(() => {
    if (channelId) setMessageTarget?.(channelId, null);
  }, [channelId, setMessageTarget]);

  // Detached exactly while the window key holds rows.
  const windowKey = chatKeys.window(channelId ?? "");
  const { data: windowRows } = useQuery({
    queryKey: windowKey,
    queryFn: () =>
      queryClient.getQueryData<ChatMessageDto[]>(windowKey) ?? [],
    enabled: false,
  });
  const detached = !!channelId && windowRows !== undefined;

  /** "Open in Chat" from a detached panel opens the page where the panel was. */
  const onOpenInChat = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      if (!detached || !channelId) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const log = panelRef.current?.querySelector<HTMLElement>(
        "[role=region]",
      );
      const at =
        topVisibleRow(log ?? null)?.id ?? target?.messageId ?? windowRows?.[0]?.id;
      if (!at) return;
      e.preventDefault();
      navigate(
        `/w/${slug}/chat/${channelId}?message=${encodeURIComponent(at)}`,
      );
    },
    [detached, channelId, panelRef, target, windowRows, navigate, slug],
  );

  return {
    openChatLink,
    conversation: {
      highlightMessageId: target?.messageId ?? null,
      targetKey: target ? String(target.nonce) : undefined,
      focusTarget: !!target,
      onOpenThreadAt: openThreadAt,
      onLeaveTarget: leaveTarget,
    },
    onOpenInChat,
  };
}
