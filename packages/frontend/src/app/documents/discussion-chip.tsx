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
import type { DocumentType } from "@/types/documents";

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
  doc: { id: number | string; type?: DocumentType };
  signal: DiscussionSignal | undefined;
}) {
  if (!signal) return null;
  const dm = signal.kind === "dm";
  const when = formatRelativeTime(Date.parse(signal.sharedAt));
  const description = `${dm ? "Shared with" : "Shared in"} ${signal.name} · ${when}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          asChild
          variant="secondary"
          className="max-w-40 font-normal text-muted-foreground [a&]:hover:text-foreground"
        >
          <Link
            to={buildDocumentPath({ id: String(doc.id), type: doc.type ?? "sheet" }, {
              chat: signal.channelId,
            })}
            // The row is the drag source, as for the title link.
            draggable={false}
            aria-label={signal.unread ? `${description}, new messages` : description}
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
