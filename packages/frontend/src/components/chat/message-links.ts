import type { ChatMessageDto } from "@/api/chat";
import { parseMentionBody } from "@/components/comments/mentions";

import { routerBasename } from "./document-link";

/** Whether a body mentions user `me`. */
export function mentionsUser(body: string, me: number): boolean {
  return parseMentionBody(body).some(
    (s) => s.type === "mention" && s.userId === String(me),
  );
}

/**
 * The link a message's "Copy link" puts on the clipboard: the same
 * `?message=` deep link the notification bell opens, which scrolls to the
 * message and opens its thread when it is a reply.
 */
/** What a `?message=` chat link names. */
export interface ChatMessageLinkTarget {
  /** The workspace as the URL writes it: an id or a slug. */
  workspace: string;
  channelId: string;
  messageId: string;
}

/**
 * Read a router path (basename already cut) and query as a link to a chat
 * message — `/w/:wid/chat/:cid?message=:mid`, what `messageLink` writes — or
 * null for anything else.
 */
export function parseChatMessageLink(
  path: string,
  search: string,
): ChatMessageLinkTarget | null {
  const m = /^\/w\/([^/]+)\/chat\/([^/]+)\/?$/.exec(path);
  if (!m) return null;
  const messageId = new URLSearchParams(search).get("message");
  if (!messageId) return null;
  try {
    return {
      workspace: decodeURIComponent(m[1]),
      channelId: decodeURIComponent(m[2]),
      messageId,
    };
  } catch {
    return null;
  }
}

export function messageLink(
  workspaceId: string,
  message: Pick<ChatMessageDto, "id" | "channelId">,
): string {
  return `${window.location.origin}${routerBasename()}/w/${encodeURIComponent(workspaceId)}/chat/${encodeURIComponent(message.channelId)}?message=${encodeURIComponent(message.id)}`;
}
