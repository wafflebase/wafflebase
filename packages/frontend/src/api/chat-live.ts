import { chatApiMessages } from "./chat.messages";
import { fetchWithAuth } from "./auth";
import { HttpError, assertOk, parseRetryAfterMs } from "./http-error";
import { seg } from "./url";

/*
 * Typing, presence and broadcast-mention calls (docs/design/chat-presence.md
 * § API and stream summary). The types mirror `packages/backend/src/chat/
 * chat.types.ts`. Every call degrades quietly against a backend from before
 * them: the frontend ships on merge, the backend later.
 */

/** One tab's reported state. */
export type PresenceState = "active" | "away";
/** A person's state across every tab and device. */
export type PresenceAggregate = PresenceState | "offline";

/** The `typing` event of `GET /chat/stream`. */
export interface StreamTypingEvent {
  workspaceId: string;
  channelId: string;
  threadRootId: string | null;
  userId: number;
}

/** The `presence` event of `GET /chat/stream`. */
export interface StreamPresenceEvent {
  userId: number;
  state: PresenceAggregate;
}

/**
 * Where a person is, as `GET …/chat/presence/:userId/location` answers it:
 * the document their tab shows (when the reader may open it and they share
 * it), one the reader cannot open, or none.
 */
export type PresenceLocation =
  | { kind: "document"; id: string; type: string; title: string }
  | { kind: "restricted" }
  | { kind: "none" };

/** The `location` event of `GET /chat/stream`: refetch that person's. */
export interface StreamLocationEvent {
  userId: number;
}

const api = () => import.meta.env.VITE_BACKEND_API_URL;
const chatBase = (workspaceId: string) =>
  `${api()}/workspaces/${seg(workspaceId)}/chat`;

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * The stream URL with this tab's state, so a hidden tab reconnecting is
 * never briefly reported active. An older backend ignores the parameter.
 */
export function withPresenceState(url: string, state: PresenceState): string {
  const u = new URL(url);
  u.searchParams.set("state", state);
  return u.toString();
}

/**
 * Announce that the reader is typing. Resolves to false when the backend has
 * no such route (or refuses this channel), so the caller stops sending.
 */
export async function postTyping(
  workspaceId: string,
  channelId: string,
  threadRootId: string | null,
): Promise<boolean> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/channels/${seg(channelId)}/typing`,
    json("POST", threadRootId ? { threadRootId } : {}),
  );
  return res.status !== 404;
}

/**
 * False once the backend has refused `documentId`: one deployed before
 * document location validates the body strictly and answers 400, and the
 * frontend can ship ahead of it. Presence then goes on without a document.
 */
let documentAccepted = true;

/**
 * Report this connection's state and the document its tab shows (null for
 * none); the heartbeat repeats both. Resolves to false when the server no
 * longer knows the connection (its row expired, or a backend without
 * presence), so the caller stops until the next `ready`.
 */
export async function putPresence(
  connectionId: string,
  state: PresenceState,
  documentId: string | null = null,
): Promise<boolean> {
  const url = `${api()}/chat/presence`;
  let res = await fetchWithAuth(
    url,
    json(
      "PUT",
      documentAccepted
        ? { connectionId, state, documentId }
        : { connectionId, state },
    ),
  );
  if (res.status === 400 && documentAccepted) {
    documentAccepted = false;
    res = await fetchWithAuth(url, json("PUT", { connectionId, state }));
  }
  if (res.status === 404) return false;
  await assertOk(res, chatApiMessages().reportPresenceFailed);
  return true;
}

/** The workspace's members who are not offline, or null (no presence). */
export async function fetchPresence(
  workspaceId: string,
): Promise<{ userId: number; state: PresenceState }[] | null> {
  const res = await fetchWithAuth(`${chatBase(workspaceId)}/presence`);
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadWhoIsAroundFailed);
  const body: { users: { userId: number; state: PresenceState }[] } =
    await res.json();
  return body.users;
}

/** "Set yourself away", or null on a backend without presence. */
export async function fetchAway(): Promise<boolean | null> {
  const res = await fetchWithAuth(`${api()}/chat/presence/away`);
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadStatusFailed);
  const body: { away: boolean } = await res.json();
  return body.away;
}

export async function setAway(away: boolean): Promise<boolean> {
  const res = await fetchWithAuth(
    `${api()}/chat/presence/away`,
    json("PUT", { away }),
  );
  await assertOk(res, chatApiMessages().changeStatusFailed);
  const body: { away: boolean } = await res.json();
  return body.away;
}

/** Where `userId` is, or null on a backend without presence locations. */
export async function fetchLocation(
  workspaceId: string,
  userId: number,
): Promise<PresenceLocation | null> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/presence/${userId}/location`,
  );
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadWhereTheyAreFailed);
  const body: { location: PresenceLocation | null } = await res.json();
  return body.location;
}

/** "Show which document I'm in", or null on a backend without it. */
export async function fetchShowDocument(): Promise<boolean | null> {
  const res = await fetchWithAuth(`${api()}/chat/presence/show-document`);
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadSharingSettingFailed);
  const body: { show: boolean } = await res.json();
  return body.show;
}

export async function setShowDocument(show: boolean): Promise<boolean> {
  const res = await fetchWithAuth(
    `${api()}/chat/presence/show-document`,
    json("PUT", { show }),
  );
  await assertOk(res, chatApiMessages().changeSharingSettingFailed);
  const body: { show: boolean } = await res.json();
  return body.show;
}

/**
 * A post refused because its author already broadcast twice to the channel
 * in ten minutes. The server's sentence names the channel and the token, so
 * it replaces the generic "sending too quickly" a 429 otherwise gets; the
 * failed row keeps Retry, as for any 429.
 */
export async function throwIfBroadcastLimited(res: Response): Promise<void> {
  if (res.status !== 429) return;
  let body: unknown;
  try {
    body = await res.clone().json();
  } catch {
    return;
  }
  if (!body || typeof body !== "object") return;
  const { code, message } = body as { code?: unknown; message?: unknown };
  if (code !== "broadcast_rate_limited" || typeof message !== "string") return;
  throw new HttpError(message, 429, parseRetryAfterMs(res));
}
