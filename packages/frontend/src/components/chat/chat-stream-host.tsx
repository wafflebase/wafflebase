import { useChatStream } from "@/components/chat/use-chat-stream";
import { usePresenceReporter } from "@/components/chat/use-presence-reporter";

/**
 * The one chat stream of a signed-in session. Rendered by `PrivateRoute`,
 * which stays mounted across every private route, so moving between the
 * list layout and an editor — each with its own `AppSidebar` — neither
 * reopens the stream nor replays the blanket refetch its `ready` triggers.
 */
export function ChatStreamHost(): null {
  // First, so the stream opens with this tab's state (chat-presence.md).
  usePresenceReporter(true);
  useChatStream(true);
  return null;
}
