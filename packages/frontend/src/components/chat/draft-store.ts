/**
 * Per-channel composer drafts, kept in `localStorage` so a half-written
 * message survives navigating away, closing the tab and coming back.
 *
 * Keyed by the signed-in user as well as the channel, as pending sends are
 * (`pending-store.ts`), so a sign-out and a different sign-in in the same
 * browser never finds the previous user's half-written text in the box.
 * Signed out (no user known) nothing is stored. A draft saved before drafts
 * were keyed by user names nobody, so it is never adopted; `dropLegacy`
 * discards it. `get` and `has` only read, so a render may call them.
 *
 * `localStorage` outlives the tab, so it is capped: a draft untouched for
 * `MAX_AGE_MS` is ignored and swept, and a user keeps at most `MAX_DRAFTS`,
 * the oldest dropped first. A draft is stored as `{ text, at }`; a bare
 * string is the `sessionStorage` format drafts had before, read as a
 * fallback so a tab open across the deploy keeps what it held.
 *
 * Storage can be missing or throw (a private window, blocked site data), so
 * every access is guarded: a draft is a convenience, and losing one must never
 * break the composer.
 */
const KEY_PREFIX = "wafflebase:chat-draft:";

/** A draft nobody has touched for this long is dropped. */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** The most drafts one user keeps in this browser. */
export const MAX_DRAFTS = 50;

const key = (userId: number, channelId: string) =>
  `${KEY_PREFIX}${userId}:${channelId}`;

/** The pre-user key format; read only to delete it. */
const legacyKey = (channelId: string) => `${KEY_PREFIX}${channelId}`;

interface Stored {
  text: string;
  at: number;
}

function parse(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Stored>;
    if (typeof value.text === "string" && typeof value.at === "number") {
      return { text: value.text, at: value.at };
    }
  } catch {
    // Not ours, or damaged: as good as no draft.
  }
  return null;
}

function read(userId: number, channelId: string): string {
  try {
    const stored = parse(window.localStorage.getItem(key(userId, channelId)));
    if (stored) return Date.now() - stored.at > MAX_AGE_MS ? "" : stored.text;
    return window.sessionStorage.getItem(key(userId, channelId)) ?? "";
  } catch {
    return "";
  }
}

/** Drops `userId`'s expired drafts, then the oldest past `MAX_DRAFTS`. */
function prune(userId: number): void {
  const prefix = `${KEY_PREFIX}${userId}:`;
  const now = Date.now();
  const live: { key: string; at: number }[] = [];
  const storage = window.localStorage;
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k?.startsWith(prefix)) continue;
    const stored = parse(storage.getItem(k));
    if (!stored || now - stored.at > MAX_AGE_MS) live.push({ key: k, at: -1 });
    else live.push({ key: k, at: stored.at });
  }
  live.sort((a, b) => b.at - a.at);
  for (const [i, entry] of live.entries()) {
    if (entry.at < 0 || i >= MAX_DRAFTS) storage.removeItem(entry.key);
  }
}

const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

export const draftStore = {
  get(userId: number | undefined, channelId: string): string {
    if (userId === undefined) return "";
    return read(userId, channelId);
  },

  /** Whether there is a non-blank draft, for the channel list's pencil. */
  has(userId: number | undefined, channelId: string): boolean {
    return userId !== undefined && read(userId, channelId).trim() !== "";
  },

  /**
   * Calls `listener` whenever a draft may have changed, in this tab or
   * another. Returns the unsubscribe.
   */
  subscribe(listener: () => void): () => void {
    if (listeners.size === 0) window.addEventListener("storage", emit);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) window.removeEventListener("storage", emit);
    };
  },

  /** Deletes the channel's draft from before drafts were keyed by user. */
  dropLegacy(channelId: string): void {
    try {
      window.sessionStorage.removeItem(legacyKey(channelId));
      window.localStorage.removeItem(legacyKey(channelId));
    } catch {
      // As below.
    }
  },

  set(userId: number | undefined, channelId: string, text: string): void {
    if (userId === undefined) return;
    const had = read(userId, channelId);
    try {
      window.sessionStorage.removeItem(key(userId, channelId));
      if (text) {
        const value: Stored = { text, at: Date.now() };
        window.localStorage.setItem(key(userId, channelId), JSON.stringify(value));
        // Only a new draft can push the count over the cap.
        if (!had) prune(userId);
      } else {
        window.localStorage.removeItem(key(userId, channelId));
      }
    } catch {
      // Storage unavailable (or full); the draft lives only as long as the
      // composer.
    }
    if (!had.trim() !== !text.trim()) emit();
  },

  clear(userId: number | undefined, channelId: string): void {
    draftStore.set(userId, channelId, "");
  },
};
