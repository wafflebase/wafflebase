import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import { postTyping, type StreamTypingEvent } from "@/api/chat-live";
import { chatMessages } from "./messages";

/** At most one typing signal per channel or thread this often. */
export const TYPING_THROTTLE_MS = 3_000;
/** A typist not heard from for this long has stopped (two missed signals). */
export const TYPING_EXPIRY_MS = 6_000;

/*
 * Typing (docs/design/chat-presence.md § Typing). Who is typing where is a
 * module store keyed by channel and thread, not React Query: it changes
 * every few seconds and must not re-render the message log.
 */

const keyOf = (channelId: string, threadRootId: string | null) =>
  `${channelId}|${threadRootId ?? ""}`;

/** key → typist → when they stop counting as typing. */
const typers = new Map<string, Map<number, number>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
/** Stable snapshots per key, so `useSyncExternalStore` sees no change. */
const snapshots = new Map<string, number[]>();
const EMPTY: number[] = [];

function emit(key: string): void {
  const now = Date.now();
  const entry = typers.get(key);
  const live = entry
    ? [...entry.entries()].filter(([, until]) => until > now).map(([id]) => id)
    : [];
  if (live.length === 0) {
    typers.delete(key);
    snapshots.delete(key);
  } else {
    snapshots.set(key, live);
  }
  for (const listener of listeners) listener();
}

/** Re-emit when the earliest typist in `key` expires. */
function scheduleExpiry(key: string): void {
  clearTimeout(timers.get(key));
  timers.delete(key);
  const entry = typers.get(key);
  if (!entry || entry.size === 0) return;
  const next = Math.min(...entry.values());
  timers.set(
    key,
    setTimeout(
      () => {
        timers.delete(key);
        const e = typers.get(key);
        if (e) {
          const now = Date.now();
          for (const [id, until] of e) if (until <= now) e.delete(id);
        }
        emit(key);
        scheduleExpiry(key);
      },
      Math.max(0, next - Date.now()),
    ),
  );
}

/** A `typing` frame: the typist counts for the next six seconds. */
export function applyTypingEvent(e: StreamTypingEvent): void {
  const key = keyOf(e.channelId, e.threadRootId);
  let entry = typers.get(key);
  if (!entry) {
    entry = new Map();
    typers.set(key, entry);
  }
  entry.set(e.userId, Date.now() + TYPING_EXPIRY_MS);
  emit(key);
  scheduleExpiry(key);
}

/**
 * The typist's message arrived: they are no longer typing there. A late
 * `typing` cannot overtake it, since both ride one ordered stream.
 */
export function clearTypist(
  channelId: string,
  threadRootId: string | null,
  userId: number | null,
): void {
  if (userId === null) return;
  const key = keyOf(channelId, threadRootId);
  if (!typers.get(key)?.delete(userId)) return;
  emit(key);
  scheduleExpiry(key);
}

/** Parse a `typing` frame, or null for anything that is not one. */
export function parseStreamTyping(raw: string): StreamTypingEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const { workspaceId, channelId, threadRootId, userId } = v as Record<
    string,
    unknown
  >;
  if (typeof workspaceId !== "string" || typeof channelId !== "string") {
    return null;
  }
  if (threadRootId !== null && typeof threadRootId !== "string") return null;
  if (!Number.isSafeInteger(userId)) return null;
  return { workspaceId, channelId, threadRootId, userId: userId as number };
}

/** Who is typing in a channel's own flow (`threadRootId` null) or a thread. */
export function useTypers(
  channelId: string,
  threadRootId: string | null,
): number[] {
  const key = keyOf(channelId, threadRootId);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshots.get(key) ?? EMPTY,
  );
}

/** Channels whose typing route answered 404 (an older backend, or not ours). */
const refused = new Set<string>();

/**
 * The composer's typing signal: call it on every edit the person made.
 * Sends at most once per channel or thread every three seconds, never for
 * an empty box, and stops for the channel after a 404.
 */
export function useTypingSignal(
  workspaceId: string | undefined,
  channelId: string,
  threadRootId: string | null,
): (text: string) => void {
  const lastSent = useRef(-Infinity);
  const key = keyOf(channelId, threadRootId);
  useEffect(() => {
    lastSent.current = -Infinity;
  }, [key]);
  return useCallback(
    (text: string) => {
      if (!workspaceId || text.trim() === "" || refused.has(channelId)) return;
      const now = Date.now();
      if (now - lastSent.current < TYPING_THROTTLE_MS) return;
      lastSent.current = now;
      postTyping(workspaceId, channelId, threadRootId)
        .then((ok) => {
          if (!ok) refused.add(channelId);
        })
        .catch(() => {
          // Typing is a hint; a lost one costs nothing.
        });
    },
    [workspaceId, channelId, threadRootId],
  );
}

/** For tests: forget everything. */
export function __resetTypingStore(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  typers.clear();
  snapshots.clear();
  refused.clear();
}

/** The line's copy, from the typists' usernames in arrival order. */
export function typingCopy(names: string[]): string | null {
  if (names.length === 0) return null;
  const t = chatMessages().typing;
  if (names.length === 1) return t.one(names[0]);
  if (names.length === 2) return t.two(names[0], names[1]);
  return t.several;
}

/** What the polite region says as typists start: the line's copy, unpunctuated. */
export function typingStartCopy(names: string[]): string {
  if (names.length === 0) return "";
  const t = chatMessages().typing;
  if (names.length === 1) return t.startedOne(names[0]);
  if (names.length === 2) return t.startedTwo(names[0], names[1]);
  return t.startedSeveral;
}
