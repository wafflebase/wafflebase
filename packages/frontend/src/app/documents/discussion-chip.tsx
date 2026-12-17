import { Link } from "react-router-dom";

import { buildDocumentPath } from "@/components/chat/document-link";
import type { DiscussionSignal } from "@/components/chat/discussion-signal";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { UnreadDot } from "@/components/unread-dot";
import { formatRelativeTime } from "@/lib/utils";
import type { Document } from "@/types/documents";
import { documentListMessages } from "./document-list.messages";

/**
 * A documents-list row's "being discussed" hint
 * (docs/design/chat-first-workspace.md § Documents list): the channel the
 * document was last shared in, with the channel list's unread dot when that
 * share is unread. Never a number. It opens the document with the channel
 * beside it (`?chat=`), as the chat's own document cards do. Nothing
 * without a signal.
 */
export function DiscussionChip({
  doc,
  signal,
}: {
  doc: Pick<Document, "id" | "type">;
  signal: DiscussionSignal | undefined;
}) {
  if (!signal) return null;
  const dm = signal.kind === "dm";
  const when = formatRelativeTime(Date.parse(signal.sharedAt));
  const t = documentListMessages();
  const description = dm
    ? t.sharedWith(signal.name, when)
    : t.sharedIn(signal.name, when);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          asChild
          variant="secondary"
          // Narrower on a phone, where the title shares the one column.
          className="max-w-24 font-normal text-muted-foreground sm:max-w-40 [a&]:hover:text-foreground"
        >
          <Link
            to={buildDocumentPath(doc, { chat: signal.channelId })}
            // The row is the drag source, as for the title link.
            draggable={false}
            aria-label={signal.unread ? t.newMessages(description) : description}
          >
            <span className="truncate">
              {dm ? signal.label : `# ${signal.label}`}
            </span>
            {signal.unread && <UnreadDot />}
          </Link>
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{description}</TooltipContent>
    </Tooltip>
  );
}
