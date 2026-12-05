import type { ChatUserSummary } from "@/api/chat";

/**
 * Who a chat message reads as from. Wafflebase's own system messages (the
 * #general welcome) have no author row, so without this every surface that
 * shows a message outside the chat log — search, a landed link, the live
 * region — would call Wafflebase "Deleted user".
 */
export function chatAuthorName(
  message: {
    author: ChatUserSummary | null;
    systemKind?: string | null;
  },
  deleted = "Deleted user",
): string {
  if (message.systemKind) return "Wafflebase";
  return message.author?.username ?? deleted;
}
