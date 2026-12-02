import { createContext, useContext } from "react";

import type { ChatMessageLinkTarget } from "./message-links";

/**
 * Lets a surface open chat message links in place: the editor's chat panel
 * provides one, so a link to a message of its workspace, clicked inside the
 * panel, lands in the panel instead of taking the tab (and the reader's
 * document) to the Chat page. Returns whether it took the link; outside a
 * provider every link navigates as before.
 */
export type OpenChatLink = (link: ChatMessageLinkTarget) => boolean;

export const ChatLinkContext = createContext<OpenChatLink | null>(null);

export function useOpenChatLink(): OpenChatLink | null {
  return useContext(ChatLinkContext);
}
