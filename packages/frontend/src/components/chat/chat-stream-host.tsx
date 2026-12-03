import { useEffect } from "react";

import { useChatStream } from "@/components/chat/use-chat-stream";
import { usePresenceReporter } from "@/components/chat/use-presence-reporter";
import { setTitleCount } from "@/lib/page-title";

import { useTotalChatBadge } from "./use-chat-badge";

/**
 * The one chat stream of a signed-in session. Rendered by `PrivateRoute`,
 * which stays mounted across every private route, so moving between the
 * list layout and an editor — each with its own `AppSidebar` — neither
 * reopens the stream nor replays the blanket refetch its `ready` triggers.
 *
 * Mounted on every private route, it is also what puts the "(n)" of what
 * needs you before the tab's title there, editors included: a DM must not
 * go unseen because its reader is working in a document.
 */
export function ChatStreamHost(): null {
  // First, so the stream opens with this tab's state (chat-presence.md).
  usePresenceReporter(true);
  useChatStream(true);
  const count = useTotalChatBadge();
  useEffect(() => setTitleCount(count), [count]);
  useEffect(() => () => setTitleCount(0), []);
  return null;
}
