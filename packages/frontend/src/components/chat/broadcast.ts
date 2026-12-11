import { parseMentionBody } from "@/components/comments/mentions";

/*
 * Broadcast mentions on the client (docs/design/chat-presence.md §
 * Broadcast mentions). `@channel` and `@here` are mention tokens with a
 * reserved id, so chips, previews and the server's mention grammar handle
 * them unchanged.
 */

export type BroadcastKind = "channel" | "here";

export const BROADCAST_IDS: Record<BroadcastKind, string> = {
  channel: "!channel",
  here: "!here",
};

/** Slack's threshold: asking before notifying this many people or more. */
export const BROADCAST_CONFIRM_MIN = 6;

export function isBroadcastId(userId: string): boolean {
  return userId === BROADCAST_IDS.channel || userId === BROADCAST_IDS.here;
}

/** The broadcasts a body's tokens carry. */
export function broadcastsInBody(body: string): Set<BroadcastKind> {
  const found = new Set<BroadcastKind>();
  for (const segment of parseMentionBody(body)) {
    if (segment.type !== "mention") continue;
    if (segment.userId === BROADCAST_IDS.channel) found.add("channel");
    else if (segment.userId === BROADCAST_IDS.here) found.add("here");
  }
  return found;
}

/**
 * Turn a typed `@channel` / `@here` into its token, as though it had been
 * picked: people type them from muscle memory. Word-bounded on both sides,
 * so `me@here.com` and `@channels` stay text, and a token already in the
 * body (`@[channel](!channel)`) is not matched.
 */
export function tokenizeBroadcasts(
  text: string,
  kinds: readonly BroadcastKind[],
): string {
  if (kinds.length === 0) return text;
  const re = new RegExp(
    `(^|[^\\w@.\\-\\[])@(${kinds.join("|")})(?![\\w-])`,
    "g",
  );
  return text.replace(
    re,
    (_m, before: string, kind: BroadcastKind) =>
      `${before}@[${kind}](${BROADCAST_IDS[kind]})`,
  );
}

/** A broadcast row of the `@` list. */
export interface BroadcastOption {
  kind: BroadcastKind;
  /** The secondary line, also part of the option's accessible name. */
  description: string;
  /** Words that find it besides its own name. */
  aliases: readonly string[];
}

/** The rows offered where the server would accept them. */
export function broadcastOptions(isDefault: boolean): BroadcastOption[] {
  return [
    {
      kind: "channel",
      description: isDefault
        ? "Notify everyone in the workspace"
        : "Notify everyone in this channel",
      aliases: ["everyone", "all"],
    },
    { kind: "here", description: "Notify active members", aliases: [] },
  ];
}

/** Whether a broadcast row answers what was typed after `@`. */
export function matchesBroadcast(option: BroadcastOption, query: string) {
  const q = query.toLowerCase();
  return [option.kind, ...option.aliases].some((word) => word.startsWith(q));
}

/**
 * The confirmation's copy (`docs/design/chat-presence.md` § Confirmation),
 * with the count in the title so it is read first.
 */
export function broadcastConfirmCopy(
  kind: BroadcastKind,
  count: number,
  channelName: string,
): { title: string; description: string; action: string } {
  const people = `${count} ${count === 1 ? "person" : "people"}`;
  return {
    title: `Notify ${people} in #${channelName}?`,
    description:
      kind === "channel"
        ? "@channel notifies everyone in this channel, including people who are away."
        : `@here notifies the ${people} active now.`,
    action: `Notify ${people}`,
  };
}
