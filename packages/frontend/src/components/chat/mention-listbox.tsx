import { useEffect } from "react";
import { IconSpeakerphone } from "@tabler/icons-react";

import { Badge } from "@/components/ui/badge";
import { AuthorAvatar } from "@/components/comments/components/AuthorAvatar";
import type { MentionMember } from "@/components/comments/components/CommentComposer";
import { cn } from "@/lib/utils";
import type { BroadcastOption } from "./broadcast";
import { conversationMessages } from "./conversation.messages";
import { chatMessages } from "./messages";
import { PresenceMark, PresenceText } from "./presence-mark";

interface MentionListboxProps {
  id: string;
  optionId: (index: number) => string;
  open: boolean;
  members: MentionMember[];
  activeIndex: number;
  onPick: (member: MentionMember) => void;
  /** `@channel` / `@here` rows, listed before the members by default. */
  broadcasts?: BroadcastOption[];
  /** List the broadcast rows after the members instead (a bare `@`). */
  broadcastsLast?: boolean;
  onPickBroadcast?: (option: BroadcastOption) => void;
  /** Marks people's avatars with their presence (chat-presence.md). */
  workspaceId?: string;
}

/**
 * The `@` suggestion list `useMentionAutocomplete` renders. Focus never
 * leaves the textarea: it names the active option through
 * `aria-activedescendant`, and a click lands on `mousedown` so the textarea
 * keeps focus through the insert. The result count is announced politely
 * from a live region that stays mounted, since one that mounts with its
 * text is not read.
 */
export function MentionListbox({
  id,
  optionId,
  open,
  members,
  activeIndex,
  onPick,
  broadcasts = [],
  broadcastsLast = false,
  onPickBroadcast,
  workspaceId,
}: MentionListboxProps) {
  // Where each block's option indices start.
  const memberStart = broadcastsLast ? 0 : broadcasts.length;
  const broadcastStart = broadcastsLast ? members.length : 0;
  const count = open ? broadcasts.length + members.length : 0;
  // Eight rows overflow the list's height; keep the active one in view.
  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView?.({
      block: "nearest",
    });
  }, [open, activeIndex, optionId]);
  const memberRows = members.map((m, j) => {
    const i = j + memberStart;
    return (
      <li
        key={m.userId}
        id={optionId(i)}
        role="option"
        aria-selected={i === activeIndex}
        onMouseDown={(e) => {
          e.preventDefault();
          onPick(m);
        }}
        className={cn(
          "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11",
          i === activeIndex ? "bg-accent" : "hover:bg-accent",
        )}
      >
        {/* The avatar's initial would prefix the option's name. */}
        <span aria-hidden="true" className="relative flex shrink-0">
          <AuthorAvatar author={m} size="md" />
          <PresenceMark
            workspaceId={workspaceId}
            userId={Number(m.userId)}
            kind={m.kind}
          />
        </span>
        <span className="truncate">{m.username}</span>
        <PresenceText
          workspaceId={workspaceId}
          userId={Number(m.userId)}
          kind={m.kind}
        />
        {m.kind === "bot" && (
          <Badge variant="outline">{chatMessages().common.bot}</Badge>
        )}
        {/* Whether the bot will answer the reader, before they ask. */}
        {m.reach && (
          <span
            className={cn(
              "ml-auto shrink-0 text-xs",
              m.reach.tone === "success"
                ? "text-success"
                : "text-muted-foreground",
            )}
          >
            {m.reach.label}
          </span>
        )}
      </li>
    );
  });
  return (
    <>
      <span aria-live="polite" className="sr-only">
        {count === 0 ? "" : conversationMessages().mentions.count(count)}
      </span>
      {open && (
        <ul
          id={id}
          role="listbox"
          aria-label={conversationMessages().mentions.label}
          className="absolute bottom-full left-0 z-50 mb-1 max-h-48 w-64 overflow-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {broadcastsLast && memberRows}
          {broadcasts.map((b, j) => {
            const i = j + broadcastStart;
            return (
            <li
              key={b.kind}
              id={optionId(i)}
              role="option"
              aria-selected={i === activeIndex}
              onMouseDown={(e) => {
                e.preventDefault();
                onPickBroadcast?.(b);
              }}
              className={cn(
                "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11",
                i === activeIndex ? "bg-accent" : "hover:bg-accent",
              )}
            >
              <IconSpeakerphone
                aria-hidden
                className="size-5 shrink-0 p-0.5 text-muted-foreground"
              />
              <span className="shrink-0 font-medium">{b.kind}</span>
              <span className="sr-only">, </span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {b.description}
              </span>
            </li>
            );
          })}
          {!broadcastsLast && memberRows}
        </ul>
      )}
    </>
  );
}
