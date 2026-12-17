import { useEffect, useSyncExternalStore } from "react";

import type { ChannelSummary } from "@/api/chat";
import {
  fetchPresence,
  type PresenceAggregate,
  type StreamPresenceEvent,
} from "@/api/chat-live";
import { chatMessages } from "./messages";

/*
 * Who is around (docs/design/chat-presence.md § Presence). Presence is per
 * person, not per workspace, so one map holds every state this tab knows:
 * each workspace shown contributes its snapshot (the members who are not
 * offline), and `presence` stream frames update it as people come and go.
 * A module store rather than React Query: frames arrive often and must not
 * re-render anything but the marks that read them.
 */

const states = new Map<number, PresenceAggregate>();
/** Workspaces whose snapshot has loaded; their absent members are offline. */
const loaded = new Set<string>();
const inFlight = new Map<string, Promise<void>>();
/** Workspaces on screen, with how many readers want each. */
const wanted = new Map<string, number>();
/** Set once a backend without presence answered 404: stop asking. */
let unsupported = false;
let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function loadSnapshot(workspaceId: string): Promise<void> {
  const running = inFlight.get(workspaceId);
  if (running) return running;
  const promise = fetchPresence(workspaceId)
    .then((users) => {
      if (users === null) {
        unsupported = true;
        return;
      }
      for (const u of users) states.set(u.userId, u.state);
      loaded.add(workspaceId);
      emit();
    })
    .catch((err) => console.warn("[chat] presence snapshot failed", err))
    .finally(() => inFlight.delete(workspaceId));
  inFlight.set(workspaceId, promise);
  return promise;
}

/**
 * A `presence` frame. The person shares a workspace with the reader (the
 * server routes it only to co-members), so it is recorded as is.
 */
export function applyPresenceEvent(e: StreamPresenceEvent): void {
  if (states.get(e.userId) === e.state) return;
  states.set(e.userId, e.state);
  emit();
}

/**
 * The stream (re)connected: frames sent while it was down are lost, so every
 * state is dropped and each workspace on screen reloads its snapshot. Marks
 * disappear until then, which reads as "not known" rather than "offline".
 */
export function resetPresence(): void {
  states.clear();
  loaded.clear();
  emit();
  if (unsupported) return;
  for (const workspaceId of wanted.keys()) void loadSnapshot(workspaceId);
}

/** Parse a `presence` frame, or null for anything that is not one. */
export function parseStreamPresence(raw: string): StreamPresenceEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const { userId, state } = v as Record<string, unknown>;
  if (!Number.isSafeInteger(userId)) return null;
  if (state !== "active" && state !== "away" && state !== "offline") {
    return null;
  }
  return { userId: userId as number, state };
}

/**
 * A person's state, or undefined while the workspace's snapshot is loading
 * (or presence is unavailable): a mark that does not know shows nothing,
 * rather than everyone offline.
 */
export function presenceOf(
  workspaceId: string,
  userId: number,
): PresenceAggregate | undefined {
  const known = states.get(userId);
  if (known !== undefined) return known;
  return loaded.has(workspaceId) ? "offline" : undefined;
}

/**
 * Load `workspaceId`'s snapshot unless it already is, and say whether its
 * presence is known: for a read made outside any mounted mark, such as the
 * `@here` confirmation counting at send time. False when presence is
 * unavailable or the snapshot failed.
 */
export async function loadPresence(workspaceId: string): Promise<boolean> {
  if (!unsupported && !loaded.has(workspaceId)) {
    await loadSnapshot(workspaceId);
  }
  return loaded.has(workspaceId);
}

/** Keep `workspaceId`'s snapshot loaded while mounted. */
function useWorkspacePresence(workspaceId: string | undefined): void {
  useEffect(() => {
    if (!workspaceId) return;
    wanted.set(workspaceId, (wanted.get(workspaceId) ?? 0) + 1);
    if (!unsupported && !loaded.has(workspaceId)) {
      void loadSnapshot(workspaceId);
    }
    return () => {
      const n = (wanted.get(workspaceId) ?? 1) - 1;
      if (n <= 0) wanted.delete(workspaceId);
      else wanted.set(workspaceId, n);
    };
  }, [workspaceId]);
}

/** One person's state in `workspaceId`; see `presenceOf`. */
export function usePresence(
  workspaceId: string | undefined,
  userId: number | undefined,
): PresenceAggregate | undefined {
  useWorkspacePresence(workspaceId);
  return useSyncExternalStore(
    subscribe,
    () =>
      workspaceId && userId !== undefined
        ? presenceOf(workspaceId, userId)
        : undefined,
  );
}

/**
 * Re-render on any presence change, for lists that read many people (the
 * broadcast confirmation counting who is active).
 */
export function usePresenceVersion(workspaceId: string | undefined): number {
  useWorkspacePresence(workspaceId);
  return useSyncExternalStore(subscribe, () => version);
}

/**
 * Whether `workspaceId`'s snapshot has loaded, so an absent member reads as
 * offline. False while it loads, after it failed, and when presence is
 * unsupported: a list that groups everyone (the sidebar's Online section)
 * hides until then rather than showing everyone offline.
 */
export function usePresenceLoaded(workspaceId: string | undefined): boolean {
  useWorkspacePresence(workspaceId);
  return useSyncExternalStore(
    subscribe,
    () => !!workspaceId && loaded.has(workspaceId),
  );
}

/** The visible word for a state; nothing for offline or unknown. */
export function presenceWord(
  state: PresenceAggregate | undefined,
): string | null {
  const t = chatMessages().presence;
  if (state === "active") return t.active;
  if (state === "away") return t.away;
  return null;
}

/** For tests: forget everything. */
export function __resetPresenceStore(): void {
  states.clear();
  loaded.clear();
  inFlight.clear();
  wanted.clear();
  unsupported = false;
  emit();
}

/**
 * The other person of a 1:1 DM, or null: a group DM shows no presence, since
 * one state for several people would be ambiguous. Bots never have one.
 */
export function dmPeer(
  channel: ChannelSummary | undefined,
  meId: number | undefined,
): ChannelSummary["members"][number] | null {
  if (!channel || channel.kind !== "dm") return null;
  const others = channel.members.filter((m) => m.id !== meId);
  if (others.length !== 1 || others[0].kind === "bot") return null;
  return others[0];
}
