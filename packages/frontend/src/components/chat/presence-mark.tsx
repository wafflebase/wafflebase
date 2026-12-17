import type { ChannelSummary } from "@/api/chat";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";
import { dmPeer, presenceWord, usePresence } from "./use-presence";

interface PresenceMarkProps {
  workspaceId: string | undefined;
  userId: number;
  /** Bots have no presence: their reach label says whether they answer. */
  kind?: "person" | "bot";
  className?: string;
}

/**
 * The presence mark at an avatar's bottom-right (docs/design/chat-presence.md
 * § UI surfaces): active is a filled leaf dot, away a zinc ring, offline
 * nothing. The two differ in shape, not only in color. The mark is hidden
 * from assistive tech; the surrounding name carries the state in words
 * (`PresenceText`). Nothing shows while the snapshot loads, so a slow one
 * reads as "not known" rather than everyone offline. The parent positions
 * it: put the avatar in a `relative` box.
 */
export function PresenceMark({
  workspaceId,
  userId,
  kind,
  className,
}: PresenceMarkProps) {
  const state = usePresence(kind === "bot" ? undefined : workspaceId, userId);
  const word = presenceWord(state);
  if (!word) return null;
  return (
    <span
      aria-hidden
      title={word}
      data-presence={state}
      className={cn(
        "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background",
        state === "active"
          ? "bg-success"
          : "border-2 border-muted-foreground bg-background",
        className,
      )}
    />
  );
}

/**
 * The state in words for a person's accessible name (", active"), or as
 * visible secondary text (`visible`). Nothing for offline, bots or unknown.
 */
export function PresenceText({
  workspaceId,
  userId,
  kind,
  visible = false,
  className,
}: PresenceMarkProps & { visible?: boolean }) {
  const state = usePresence(kind === "bot" ? undefined : workspaceId, userId);
  const word = presenceWord(state);
  if (!word) return null;
  if (visible) {
    return (
      <span className={cn("text-xs text-muted-foreground", className)}>
        {word}
      </span>
    );
  }
  const t = chatMessages().presence;
  return (
    <span className="sr-only">
      {state === "active" ? t.activeSuffix : t.awaySuffix}
    </span>
  );
}

/** "Active" / "Away" after a 1:1 DM's name in its header. */
export function DmPresenceLabel({
  workspaceId,
  channel,
  meId,
  className,
}: {
  workspaceId: string;
  channel: ChannelSummary | undefined;
  meId: number | undefined;
  className?: string;
}) {
  const peer = dmPeer(channel, meId);
  if (!peer) return null;
  return (
    <PresenceText
      workspaceId={workspaceId}
      userId={peer.id}
      visible
      className={cn("shrink-0", className)}
    />
  );
}
