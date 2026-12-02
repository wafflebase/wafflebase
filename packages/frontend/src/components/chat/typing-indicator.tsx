import { useEffect, useMemo, useRef, useState } from "react";

import { useWorkspaceMembers } from "@/components/comments/use-workspace-members";
import { cn } from "@/lib/utils";
import { typingCopy, useTypers } from "./use-typing";

/** A typist announced to screen readers is not announced again for this long. */
const ANNOUNCE_AGAIN_MS = 60_000;

interface TypingIndicatorProps {
  workspaceId: string;
  channelId: string;
  /** A thread's root; null for the channel's own flow. */
  threadRootId: string | null;
  className?: string;
}

/**
 * "Minji is typing…" between a conversation and its composer
 * (docs/design/chat-presence.md § Display). The line always takes its 16px,
 * so appearing never moves the log. It is not a live region: re-reading it
 * every few seconds would drown the arrival announcements. A separate polite
 * region says a typist started once, and not again for that person in this
 * view for a minute; a stop is never announced.
 */
export function TypingIndicator({
  workspaceId,
  channelId,
  threadRootId,
  className,
}: TypingIndicatorProps) {
  const typers = useTypers(channelId, threadRootId);
  // People only: a bot never types (typing is a web-session signal).
  const members = useWorkspaceMembers(workspaceId);
  const names = useMemo(() => {
    const byId = new Map(members.map((m) => [m.userId, m.username]));
    // An id the members list does not know is skipped, not "Someone".
    return typers.flatMap((id) => {
      const name = byId.get(String(id));
      return name ? [name] : [];
    });
  }, [typers, members]);
  const copy = typingCopy(names);
  const announcement = useStartAnnouncement(names, `${channelId}|${threadRootId}`);

  return (
    <>
      <div
        aria-hidden
        className={cn(
          "flex h-4 min-w-0 items-center gap-1.5 text-xs leading-4 text-muted-foreground",
          className,
        )}
      >
        {copy && (
          <>
            <span className="flex shrink-0 gap-0.5">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="size-1 rounded-full bg-muted-foreground motion-safe:animate-pulse"
                  style={{ animationDelay: `${i * 150}ms` }}
                />
              ))}
            </span>
            <span className="truncate">{copy}</span>
          </>
        )}
      </div>
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </>
  );
}

/** "Minji is typing" once per typist per minute per view; see above. */
function useStartAnnouncement(names: string[], view: string): string {
  const announcedAt = useRef(new Map<string, number>());
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    announcedAt.current.clear();
    setAnnouncement("");
  }, [view]);
  useEffect(() => {
    const now = Date.now();
    const fresh = names.filter((name) => {
      const at = announcedAt.current.get(name);
      return at === undefined || now - at >= ANNOUNCE_AGAIN_MS;
    });
    if (fresh.length === 0) return;
    for (const name of fresh) announcedAt.current.set(name, now);
    setAnnouncement(typingCopy(fresh)?.replace("…", "") ?? "");
  }, [names]);
  return announcement;
}
