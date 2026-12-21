import { type ComponentProps } from "react";
import { IconMessages } from "@tabler/icons-react";

import { ChunkBoundary } from "@/components/chunk-boundary";
import { HeaderPanelToggle } from "@/components/site-header";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { useChatPanel, useChatPanelState } from "./chat-panel-context";
import { useChatBadge } from "./use-chat-badge";
import { useChatToggleNotice } from "./use-discussion-signal";

const ChatPanelImpl = lazyWithRetry(() =>
  import("./chat-panel").then((module) => ({ default: module.ChatPanel })),
);

/**
 * Code-split wrapper around {@link import('./chat-panel').ChatPanel}, shared
 * by every editor so they load one chunk, and only once the panel opens —
 * the conversation tree is most of the Chat page and most editor visits
 * never open it. Same arrangement as `LazyHistoryPanel`.
 *
 * Renders nothing where the workspace has chat off, so a panel remembered
 * open from another workspace does not appear here.
 */
export function LazyChatPanel(props: ComponentProps<typeof ChatPanelImpl>) {
  const state = useChatPanelState();
  if (!state?.enabled) return null;
  return (
    <ChunkBoundary fallback={null}>
      <ChatPanelImpl {...props} />
    </ChunkBoundary>
  );
}

/**
 * The header's Chat toggle, beside comments and version history. On a phone
 * `SiteHeader` puts it in the More menu, as it does the other panels. Must
 * render inside a `ChatPanelProvider`.
 *
 * It carries the document's workspace's Chat badge (mentions plus unread
 * DMs), the one the sidebar shows outside an editor: the panel opens that
 * workspace's conversations, so that is the count it can clear. Without a
 * badge, a closed panel shows a dot when the channel this document was
 * shared in has unread messages (docs/design/chat-first-workspace.md).
 * Nothing at all where the workspace has chat off.
 */
export function ChatPanelToggle(props: {
  workspaceId?: string;
  documentId?: string;
}) {
  const state = useChatPanelState();
  if (!state?.enabled) return null;
  return <EnabledChatPanelToggle {...props} />;
}

function EnabledChatPanelToggle({
  workspaceId,
  documentId,
}: {
  workspaceId?: string;
  documentId?: string;
}) {
  const panel = useChatPanel();
  const badge = useChatBadge(workspaceId);
  const notice = useChatToggleNotice(workspaceId, documentId);
  return (
    <HeaderPanelToggle
      icon={IconMessages}
      panel="chat"
      pressed={panel.isOpen}
      onPressedChange={(next) => (next ? panel.open() : panel.close())}
      badge={badge}
      notice={panel.isOpen ? null : notice}
    />
  );
}
