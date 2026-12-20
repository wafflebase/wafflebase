import { chatApiMessages } from "./chat.messages";
import type { ChatDocumentAnchor } from "@wafflebase/core/document-link";
import { fetchWithAuth } from "./auth";
import { throwIfBroadcastLimited } from "./chat-live";
import { assertOk } from "./http-error";
import { seg } from "./url";

/*
 * Workspace chat client. The types mirror `packages/backend/src/chat/
 * chat.types.ts`; `seq` arrives as a JSON `number` although Postgres stores it
 * as a `BigInt`. Design: docs/design/chat.md.
 */

export type ChannelKind = "public" | "private" | "dm";

export interface ChatUserSummary {
  id: number;
  username: string;
  photo: string | null;
  /** "bot" for a bot member (docs/design/chat.md § Bot Members). */
  kind?: "person" | "bot";
}

/** A row of a public or private channel's member list. */
export interface ChannelMember extends ChatUserSummary {
  /**
   * Whether the caller may remove this person — the server's `canRemove`:
   * the channel's creator or a workspace owner, an owner only by an owner,
   * never yourself or anyone on the default channel.
   */
  canRemove: boolean;
}

export interface ChannelSummary {
  id: string;
  kind: ChannelKind;
  /** Null for a DM, which is labelled by its members. */
  name: string | null;
  topic: string | null;
  archived: boolean;
  /**
   * The workspace's default channel (#general): every member is in it, and
   * it cannot be left or archived. It can be renamed.
   */
  isDefault: boolean;
  isMember: boolean;
  /**
   * May this user rename, set the topic of, or archive it. The server's
   * `canManage`: a public channel's creator or a workspace owner, any member
   * of a private channel, nobody for a DM.
   */
  canManage: boolean;
  /** DM only; empty for public and private channels. */
  members: ChatUserSummary[];
  /** The channel's newest allocated `seq`, thread replies included. */
  lastSeq: number;
  /**
   * The newest `seq` the caller has read; null when they are not a member.
   * The "New messages" divider goes after it.
   */
  lastReadSeq: number | null;
  unreadCount: number;
  mentionCount: number;
  lastMessageAt: string | null;
}

export interface ChatMessageDto {
  id: string;
  channelId: string;
  seq: number;
  /** Null once the author's account is deleted. */
  author: ChatUserSummary | null;
  /** Empty when `deleted`. */
  body: string;
  threadRootId: string | null;
  alsoInChannel: boolean;
  replyCount: number;
  lastReplyAt: string | null;
  editedAt: string | null;
  deleted: boolean;
  createdAt: string;
  /**
   * Document cards: links in `body` naming a live document of this channel's
   * workspace, one per document; match by `documentId`. Absent on a message
   * this client has not had back from the server yet (an optimistic send).
   */
  refs?: ChatDocumentRefDto[];
  /**
   * Server-fetched link previews, in body order (docs/design/
   * chat-link-previews.md). Absent from an older backend and on an
   * optimistic send; empty while pending or when none.
   */
  unfurls?: ChatUnfurlDto[];
  /**
   * Reactions, in order of each emoji's first reaction (docs/design/
   * chat-reactions.md). `undefined` — not `[]` — means a backend from
   * before reactions: the UI then offers none, so it never calls a route that
   * would 404.
   */
  reactions?: ChatReactionDto[];
  /**
   * The caller reported this message (docs/design/report-and-block.md): it
   * collapses for them. Absent from a backend before reporting.
   */
  reportedByMe?: boolean;
  /** The caller blocked this message's author: it collapses for them. */
  authorBlocked?: boolean;
  /**
   * Set on a message Wafflebase itself posted: "welcome" is the one-time
   * message a new workspace's #general starts with, rendered as a card
   * (docs/design/onboarding.md). Null or absent for one a person or bot
   * wrote, and on a message this client has not had back yet.
   */
  systemKind?: "welcome" | null;
}

/** One emoji's reactions on a message, as the caller sees them. */
export interface ChatReactionDto {
  /** The canonical sequence, e.g. "👍🏽". */
  emoji: string;
  count: number;
  /** Whether the caller is among them. */
  me: boolean;
  /** The first few who reacted, oldest first (at most 5). */
  users: ChatUserSummary[];
}

/**
 * Where a card points inside its document (`docs/design/chat.md` § Document
 * Cards and Anchors). The shapes and the rule that validates them are shared
 * with the backend through `@wafflebase/core/document-link`.
 */
export type {
  ChatDocumentAnchor,
  DocAnchor,
  SheetAnchor,
  SlidesAnchor,
} from "@wafflebase/core/document-link";

export interface ChatDocumentRefDto {
  documentId: string;
  /** The document's type (`sheet`, `doc`, `slides`, …), as a plain string. */
  type: string;
  title: string;
  anchor: ChatDocumentAnchor | null;
  /**
   * The document's thumbnail version for `thumbnailUrl`; null while it has
   * none, absent from an older backend. An image ref with one renders as a
   * picture.
   */
  thumbnailVersion?: string | null;
  /** ThumbHash of that thumbnail: blur placeholder and aspect ratio. */
  thumbnailHash?: string | null;
}

/**
 * A server-fetched preview of an external link in a message body. Every
 * field comes from the server's fetch; render it as text, never markup.
 */
export interface ChatUnfurlDto {
  /** The link as written in the body; the card belongs to it. */
  url: string;
  /** `image` when the URL itself is an image. */
  kind: "link" | "image";
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** Re-hosted on this backend, as a backend-relative path (`/images/<id>`). */
  imageUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
}

/** A row of a channel's Files list: a document at its latest share. */
export interface ChatFileDto extends ChatDocumentRefDto {
  messageId: string;
  /** Null once the sharer's account is deleted. */
  sharedBy: ChatUserSummary | null;
  sharedAt: string;
}

/** The `message` event of `GET /chat/stream`. Carries no body. */
export interface StreamMessageEvent {
  workspaceId: string;
  channelId: string;
  seq: number;
  threadRootId: string | null;
  authorId: number | null;
  /** A thread reply also sent to the channel; false for a top-level message. */
  alsoInChannel: boolean;
}

/**
 * The `update` event of `GET /chat/stream`: a message was edited or
 * deleted. Ids only; the client refetches the message.
 */
export interface StreamUpdateEvent {
  workspaceId: string;
  channelId: string;
  messageId: string;
  threadRootId: string | null;
}

/**
 * The `channel` event of `GET /chat/stream`: a channel's name, topic or
 * archive state changed. Ids only; the client refetches its channel list.
 */
export interface StreamChannelEvent {
  workspaceId: string;
  channelId: string;
}

/**
 * The `reaction` event of `GET /chat/stream`: a message's reactions
 * changed. Ids only; the client refetches the summary.
 */
export interface StreamReactionEvent {
  workspaceId: string;
  channelId: string;
  messageId: string;
  threadRootId: string | null;
}

/**
 * The `emoji` event of `GET /chat/stream`: a workspace's custom emoji list
 * changed (docs/design/chat-custom-emoji.md § Stream). The client refetches.
 */
export interface StreamEmojiEvent {
  workspaceId: string;
}

/** One page of messages, as the server sizes it. */
export const CHAT_PAGE_SIZE = 50;
/** Longest body the server accepts. */
export const CHAT_BODY_MAX = 4000;

const api = () => import.meta.env.VITE_BACKEND_API_URL;
const chatBase = (workspaceId: string) =>
  `${api()}/workspaces/${seg(workspaceId)}/chat`;
const channelBase = (workspaceId: string, channelId: string) =>
  `${chatBase(workspaceId)}/channels/${seg(channelId)}`;

/** Where the browser opens the per-user event stream. */
export const chatStreamUrl = () => `${api()}/chat/stream`;

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function fetchChannels(
  workspaceId: string,
): Promise<ChannelSummary[]> {
  const res = await fetchWithAuth(`${chatBase(workspaceId)}/channels`);
  await assertOk(res, chatApiMessages().loadChannelsFailed);
  return res.json();
}

export async function createChannel(
  workspaceId: string,
  input: { kind: "public" | "private"; name: string; topic?: string },
): Promise<ChannelSummary> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/channels`,
    json("POST", input),
  );
  await assertOk(res, chatApiMessages().createChannelFailed);
  return res.json();
}

/**
 * Open (or reuse) the DM with exactly these people. The caller is added by
 * the server, so `userIds` names only the others.
 */
export async function openDm(
  workspaceId: string,
  userIds: number[],
): Promise<ChannelSummary> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/channels`,
    json("POST", { kind: "dm", userIds }),
  );
  await assertOk(res, chatApiMessages().openConversationFailed);
  return res.json();
}

export async function joinChannel(
  workspaceId: string,
  channelId: string,
): Promise<void> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/members`,
    json("POST", {}),
  );
  await assertOk(res, chatApiMessages().joinChannelFailed);
}

/** Who is in a public or private channel. A DM's members are on its summary. */
export async function fetchChannelMembers(
  workspaceId: string,
  channelId: string,
): Promise<ChannelMember[]> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/members`,
  );
  await assertOk(res, chatApiMessages().loadMembersFailed);
  return res.json();
}

export async function inviteToChannel(
  workspaceId: string,
  channelId: string,
  userIds: number[],
): Promise<void> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/members`,
    json("POST", { userIds }),
  );
  await assertOk(res, chatApiMessages().addPeopleFailed);
}

export async function leaveChannel(
  workspaceId: string,
  channelId: string,
): Promise<void> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/members/me`,
    { method: "DELETE" },
  );
  await assertOk(res, chatApiMessages().leaveChannelFailed);
}

/**
 * Remove somebody else from a public or private channel — where the member
 * row's `canRemove` says so; leaving is `leaveChannel`.
 */
export async function removeChannelMember(
  workspaceId: string,
  channelId: string,
  userId: number,
): Promise<void> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/members/${userId}`,
    { method: "DELETE" },
  );
  await assertOk(res, chatApiMessages().removeMemberFailed);
}

export async function updateChannel(
  workspaceId: string,
  channelId: string,
  patch: { name?: string; topic?: string; archived?: boolean },
): Promise<void> {
  const res = await fetchWithAuth(
    channelBase(workspaceId, channelId),
    json("PATCH", patch),
  );
  await assertOk(res, chatApiMessages().updateChannelFailed);
}

/**
 * One page (50) of messages in ascending `seq` order. Without `thread` it is
 * the channel's top level (plus replies also sent to the channel); with it,
 * that thread's replies.
 */
export async function fetchMessages(
  workspaceId: string,
  channelId: string,
  opts: { before?: number; after?: number; thread?: string } = {},
): Promise<ChatMessageDto[]> {
  const url = new URL(`${channelBase(workspaceId, channelId)}/messages`);
  if (opts.before !== undefined) {
    url.searchParams.set("before", String(opts.before));
  }
  if (opts.after !== undefined) {
    url.searchParams.set("after", String(opts.after));
  }
  if (opts.thread) url.searchParams.set("thread", opts.thread);
  const res = await fetchWithAuth(url.toString());
  await assertOk(res, chatApiMessages().loadMessagesFailed);
  return res.json();
}

/** `GET …/channels/:cid/context`; mirrors `ChatContextDto` in the backend. */
export interface ChatContextDto {
  /** Ascending `seq`: the channel's flow, or the one thread asked for. */
  messages: ChatMessageDto[];
  /** Null only for an `at` / `around` past the last message (the newest page). */
  anchor: {
    /** The row the window is centred on; always in `messages`. */
    messageId: string;
    /** Set when `message` named a thread-only reply: open this thread. */
    threadRootId: string | null;
    /** The named message's own `seq` (the reply's, for a thread reply). */
    targetSeq: number | null;
  } | null;
  hasOlder: boolean;
  hasNewer: boolean;
}

/**
 * A window of a channel around exactly one anchor: a message, a `seq`
 * position, or an instant. Null when the message is not found — unknown,
 * in another channel, or (behind an older backend) a route that is not
 * there yet: every 404 lands the reader on the tail.
 */
export async function fetchContext(
  workspaceId: string,
  channelId: string,
  opts: {
    message?: string;
    around?: number;
    at?: Date;
    thread?: string;
    limit?: number;
  },
): Promise<ChatContextDto | null> {
  const url = new URL(`${channelBase(workspaceId, channelId)}/context`);
  if (opts.message !== undefined) url.searchParams.set("message", opts.message);
  if (opts.around !== undefined) {
    url.searchParams.set("around", String(opts.around));
  }
  if (opts.at !== undefined) url.searchParams.set("at", opts.at.toISOString());
  if (opts.thread) url.searchParams.set("thread", opts.thread);
  if (opts.limit !== undefined) url.searchParams.set("limit", String(opts.limit));
  const res = await fetchWithAuth(url.toString());
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadMessagesFailed);
  return res.json();
}

/**
 * Whether this backend takes a post's `clientId`. The frontend ships on merge
 * while the backend is deployed later, and a backend from before `clientId`
 * refuses the unknown property (`forbidNonWhitelisted`) with a 400 — which
 * `classifySendFailure` rightly treats as final. So the first such refusal
 * turns it off for the session, and posts go without it: a retry may then
 * double a message, as it always could on that backend.
 */
let serverTakesClientId = true;

/**
 * The message Nest's `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`,
 * as `main.ts` configures it) gives for a body property the DTO does not
 * declare.
 */
const UNKNOWN_CLIENT_ID = "property clientId should not exist";

/**
 * Whether `res` is a backend that predates `clientId` refusing a post that
 * carries it. Nothing else such a backend says tells the two apart — it has
 * no capability or version signal — so this reads its validation answer,
 * whose exact shape is:
 *
 *   400 { "statusCode": 400, "message": ["property clientId should not exist", …], "error": "Bad Request" }
 *
 * matched on that one entry of `message` (a string or an array of them), so
 * a 400 for any other reason stays the final failure it is. If a Nest
 * upgrade rewords it, this stops matching and a skewed deployment's sends
 * fail as 400s again — `api/chat.test.ts` pins the shape.
 *
 * Delete this, the flag above and the resend in `postMessage` once every
 * deployment runs a backend that takes `clientId`.
 */
export async function isUnknownClientIdRefusal(res: Response): Promise<boolean> {
  if (res.status !== 400) return false;
  try {
    const body: unknown = await res.clone().json();
    const message =
      body && typeof body === "object"
        ? (body as { message?: unknown }).message
        : undefined;
    const messages = Array.isArray(message) ? message : [message];
    return messages.includes(UNKNOWN_CLIENT_ID);
  } catch {
    return false;
  }
}

/**
 * Post a message. `clientId` is the send's own id, the same on every retry,
 * so a retry whose first attempt reached the server gets that message back
 * instead of posting it twice.
 */
export async function postMessage(
  workspaceId: string,
  channelId: string,
  input: {
    body: string;
    threadRootId?: string;
    alsoInChannel?: boolean;
    clientId?: string;
  },
): Promise<ChatMessageDto> {
  const url = `${channelBase(workspaceId, channelId)}/messages`;
  const { clientId, ...rest } = input;
  const withId = clientId !== undefined && serverTakesClientId;
  let res = await fetchWithAuth(
    url,
    json("POST", withId ? { ...rest, clientId } : rest),
  );
  if (withId && (await isUnknownClientIdRefusal(res))) {
    serverTakesClientId = false;
    res = await fetchWithAuth(url, json("POST", rest));
  }
  await throwIfBroadcastLimited(res);
  await assertOk(res, chatApiMessages().sendMessageFailed, {
    statusMessages: {
      409: chatApiMessages().channelArchived,
      429: chatApiMessages().sendingTooQuickly,
    },
  });
  return res.json();
}

export async function editMessage(
  workspaceId: string,
  messageId: string,
  body: string,
): Promise<ChatMessageDto> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/messages/${seg(messageId)}`,
    json("PATCH", { body }),
  );
  await assertOk(res, chatApiMessages().editMessageFailed);
  return res.json();
}

export async function deleteMessage(
  workspaceId: string,
  messageId: string,
): Promise<void> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/messages/${seg(messageId)}`,
    { method: "DELETE" },
  );
  await assertOk(res, chatApiMessages().deleteMessageFailed);
}

/**
 * Remove one link preview from the caller's own message, named by the link
 * as written in the body (docs/design/chat-link-previews.md). The server
 * answers 404 for somebody else's message and on an older backend.
 */
export async function dismissUnfurl(
  workspaceId: string,
  messageId: string,
  url: string,
): Promise<void> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/messages/${seg(messageId)}/unfurls?url=${encodeURIComponent(url)}`,
    { method: "DELETE" },
  );
  await assertOk(res, chatApiMessages().dismissUnfurlFailed);
}

/** Advance the caller's read position. The server never moves it backwards. */
export async function markRead(
  workspaceId: string,
  channelId: string,
  seq: number,
): Promise<void> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/read`,
    json("POST", { seq }),
  );
  await assertOk(res, chatApiMessages().markReadFailed);
}

/**
 * Mark unread from message `seq`: the read position moves to just before it,
 * backwards too — the one route that may. Answers the channel's recounted
 * summary.
 */
export async function markUnread(
  workspaceId: string,
  channelId: string,
  seq: number,
): Promise<ChannelSummary> {
  const res = await fetchWithAuth(
    `${channelBase(workspaceId, channelId)}/unread`,
    json("POST", { seq }),
  );
  await assertOk(res, chatApiMessages().markUnreadFailed);
  return res.json();
}

/**
 * One message by id, or null when the caller cannot see it. A deep link from
 * the bell names a message, and only this tells whether it is a thread reply
 * whose thread has to be opened.
 */
export async function fetchMessage(
  workspaceId: string,
  messageId: string,
): Promise<ChatMessageDto | null> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/messages/${seg(messageId)}`,
  );
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadMessageFailed);
  return res.json();
}

/** A channel a document was shared in, at its latest share there. */
export interface ChatSharedIn {
  channelId: string;
  sharedAt: string;
}

/**
 * The channels `documentId` was shared in that the caller belongs to, most
 * recent first.
 */
export async function fetchDocumentSharedIn(
  workspaceId: string,
  documentId: string,
): Promise<ChatSharedIn[]> {
  const res = await fetchWithAuth(
    `${chatBase(workspaceId)}/documents/${seg(documentId)}/channels`,
  );
  await assertOk(res, chatApiMessages().loadSharedInFailed);
  const body: { channels: ChatSharedIn[] } = await res.json();
  return body.channels;
}

/**
 * A document's most recent share in the last 14 days, among the channels
 * the caller belongs to (docs/design/chat-first-workspace.md § Discussion
 * signal). `seq` is the sharing message's, as a string; whether it is
 * unread is the channel list's to say.
 */
export interface ChatDiscussedDocument {
  documentId: string;
  channelId: string;
  sharedAt: string;
  seq: string;
}

/** Every document recently shared in one of the caller's channels. */
export async function fetchDocumentsDiscussed(
  workspaceId: string,
): Promise<ChatDiscussedDocument[]> {
  const res = await fetchWithAuth(`${chatBase(workspaceId)}/documents/discussed`);
  // A backend from before the signal has no such route. The chip is a
  // hint, so it reads as nothing discussed rather than as an error.
  if (res.status === 404) return [];
  await assertOk(res, chatApiMessages().loadDiscussedDocumentsFailed);
  const body: { documents: ChatDiscussedDocument[] } = await res.json();
  return body.documents;
}

/**
 * A channel's Files: each document its messages link to, once, newest share
 * first. `cursor` is the `before` of the next page, null on the last.
 */
export async function fetchChannelFiles(
  workspaceId: string,
  channelId: string,
  opts: { limit?: number; before?: string } = {},
): Promise<{ files: ChatFileDto[]; cursor: string | null }> {
  const url = new URL(`${channelBase(workspaceId, channelId)}/files`);
  if (opts.limit !== undefined) url.searchParams.set("limit", String(opts.limit));
  if (opts.before) url.searchParams.set("before", opts.before);
  const res = await fetchWithAuth(url.toString());
  // A backend from before Files has no such route. The list is a convenience,
  // so it reads as empty rather than as an error on every open.
  if (res.status === 404) return { files: [], cursor: null };
  await assertOk(res, chatApiMessages().loadChannelFilesFailed);
  return res.json();
}

/**
 * One message search hit. Opening it navigates to `?message=<messageId>`,
 * where the context read lands on it, thread replies included
 * (docs/design/chat-message-links.md). `snippet` is plain text.
 */
export interface ChatSearchResult {
  messageId: string;
  channelId: string;
  seq: number;
  threadRootId: string | null;
  /** Null once the author's account is deleted, and for a system message. */
  author: ChatUserSummary | null;
  /** Set on Wafflebase's own messages (the #general welcome). */
  systemKind?: "welcome" | null;
  createdAt: string;
  snippet: string;
}

/** The shortest query the server searches for. */
export const CHAT_SEARCH_MIN = 2;

/**
 * Messages matching `q` in the channels the caller is a member of, newest
 * first. `cursor` is the `before` of the next page, null on the last.
 */
export async function searchMessages(
  workspaceId: string,
  q: string,
  opts: { limit?: number; before?: string } = {},
): Promise<{ results: ChatSearchResult[]; cursor: string | null }> {
  const url = new URL(`${chatBase(workspaceId)}/search`);
  url.searchParams.set("q", q);
  if (opts.limit !== undefined) url.searchParams.set("limit", String(opts.limit));
  if (opts.before) url.searchParams.set("before", opts.before);
  const res = await fetchWithAuth(url.toString());
  await assertOk(res, chatApiMessages().searchMessagesFailed);
  return res.json();
}
