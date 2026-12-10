import { useState } from "react";

/*
 * Order of the sidebar's Online section (docs/design/chat-presence.md
 * § Workspace online list): active, then away, then offline, each
 * alphabetical. Kept pure so the section's component only wires data in,
 * and so the "never reshuffle under the pointer" rule is testable alone.
 */

export type OnlineState = "active" | "away" | "offline";

export interface OnlineMember {
  userId: string;
  username: string;
  photo?: string;
}

export interface OnlineGroups {
  active: OnlineMember[];
  away: OnlineMember[];
  offline: OnlineMember[];
}

/** Rows each group shows before its "+N more" row. */
export const ONLINE_GROUP_LIMIT = 8;

const GROUP_KEYS = ["active", "away", "offline"] as const;

function byName(a: OnlineMember, b: OnlineMember): number {
  const name = a.username.localeCompare(b.username, undefined, {
    sensitivity: "base",
  });
  if (name !== 0) return name;
  // A stable order for equal names, so two "Kim"s never swap places.
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

/**
 * Splits members by state, each group alphabetical. The caller has already
 * removed the viewer and bots.
 */
export function groupOnline(
  members: OnlineMember[],
  stateOf: (userId: string) => OnlineState,
): OnlineGroups {
  const groups: OnlineGroups = { active: [], away: [], offline: [] };
  for (const member of members) groups[stateOf(member.userId)].push(member);
  for (const key of GROUP_KEYS) groups[key].sort(byName);
  return groups;
}

/**
 * `held`'s membership and order, brought up to date with `latest`: a member
 * no longer in the workspace is dropped, a member `held` has never seen is
 * appended to the group they are in now, and every kept row carries the
 * latest profile (a rename or new photo still shows).
 */
function holdOrder(held: OnlineGroups, latest: OnlineGroups): OnlineGroups {
  const current = new Map<string, OnlineMember>();
  for (const key of GROUP_KEYS) {
    for (const member of latest[key]) current.set(member.userId, member);
  }
  const seen = new Set<string>();
  const result: OnlineGroups = { active: [], away: [], offline: [] };
  for (const key of GROUP_KEYS) {
    for (const member of held[key]) {
      const now = current.get(member.userId);
      if (!now) continue;
      seen.add(member.userId);
      result[key].push(now);
    }
  }
  for (const key of GROUP_KEYS) {
    for (const member of latest[key]) {
      if (!seen.has(member.userId)) result[key].push(member);
    }
  }
  return result;
}

/**
 * Never reshuffle under the pointer: while `frozen` (pointer over the
 * section, focus inside it, or a card open), rows keep the groups and order
 * they had when the freeze began; when it ends, the latest groups apply.
 * Marks read presence themselves, so they still update live.
 */
export function useFrozenGroups(
  groups: OnlineGroups,
  frozen: boolean,
): OnlineGroups {
  // The groups last shown unfrozen: the order a freeze holds on to.
  const [held, setHeld] = useState(groups);
  if (!frozen) {
    // Adjusting state during render (React's "storing information from
    // previous renders"): settles in one extra pass, no effect needed.
    if (held !== groups) setHeld(groups);
    return groups;
  }
  return holdOrder(held, groups);
}
