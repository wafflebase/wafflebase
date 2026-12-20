import type { ChatLine } from "./chat-cache";
import { LinkUnfurls } from "./link-unfurls";
import { MessageImages } from "./message-images";

/**
 * What a message carries after its body, never inline in it
 * (docs/design/chat-link-previews.md): pictures of the image documents it
 * shares, then previews of its external links.
 */
export function MessageAttachments({
  message,
  me,
  workspaceId,
  tabbable,
}: {
  message: ChatLine;
  me: number;
  workspaceId: string;
  tabbable: boolean;
}) {
  const refs = message.refs ?? [];
  const unfurls = message.unfurls ?? [];
  if (refs.length === 0 && unfurls.length === 0) return null;
  return (
    <>
      <MessageImages
        refs={refs}
        tabbable={tabbable}
        channelId={message.channelId}
      />
      <LinkUnfurls
        message={message}
        me={me}
        workspaceId={workspaceId}
        tabbable={tabbable}
      />
    </>
  );
}
