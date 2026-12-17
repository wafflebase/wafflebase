import { MouseEvent } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AvatarStack, AvatarStackUser } from "@/components/avatar-stack";
import type { DocumentEditor } from "@/types/documents";
import { documentListMessages } from "./document-list.messages";

/**
 * The ring that marks an avatar as live. It replaces the stack's
 * background-colored separator with the primary (syrup) token, so these read
 * as "editing right now" rather than as another Owner avatar beside them —
 * the One Accent Rule's signal, and a CSS variable so dark mode swaps it to
 * the brighter syrup on its own.
 */
const LIVE_RING = "var(--primary)";

function toStackUsers(editors: DocumentEditor[]): AvatarStackUser[] {
  return editors.map((editor) => ({
    key: editor.email || editor.username,
    username: editor.username,
    photo: editor.photo,
    borderColor: LIVE_RING,
  }));
}

/**
 * Compact avatar stack shown in the documents-list row to indicate who is
 * currently editing. Stops click propagation so users can hover/click the
 * avatars without navigating into the document.
 *
 * The group carries one label naming everyone, overflow included, because
 * the per-avatar tooltips only reach a hovering pointer and the "+N" chip
 * names nobody.
 */
export function DocumentPresenceAvatars({
  editors,
}: {
  editors?: DocumentEditor[];
}) {
  if (!editors || editors.length === 0) return null;
  const label = documentListMessages().editingNow(
    editors.map((e) => e.username).join(", "),
  );

  return (
    <div
      onClick={(e: MouseEvent<HTMLElement>) => e.stopPropagation()}
      className="inline-flex shrink-0"
      role="group"
      aria-label={label}
    >
      <AvatarStack
        users={toStackUsers(editors)}
        size={24}
        maxVisible={3}
        renderAvatar={(user, avatar) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">{avatar}</span>
            </TooltipTrigger>
            <TooltipContent>
              {documentListMessages().editingNow(user.username)}
            </TooltipContent>
          </Tooltip>
        )}
      />
    </div>
  );
}
