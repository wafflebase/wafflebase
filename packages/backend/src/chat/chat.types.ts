import type { ChatDocumentAnchor } from '@wafflebase/core/document-link';

/**
 * Shared chat contracts. The REST DTOs here are mirrored by the frontend
 * (`packages/frontend/src/api/chat.ts`); `seq` travels as a JSON `number`
 * although Postgres stores it as a `BigInt`. See `docs/design/chat.md`.
 */

export type ChannelKind = 'public' | 'private' | 'dm';

/** A person signs in; a bot is driven by an agent host (`agent-runner.md`). */
export type UserKind = 'person' | 'bot';

/**
 * A message Wafflebase itself posted. `welcome` is the one-time message a
 * new workspace's #general starts with (`docs/design/onboarding.md`).
 */
export type ChatSystemKind = 'welcome';

export interface ChatUserSummary {
  id: number;
  username: string;
  photo: string | null;
  kind: UserKind;
}

/** A row of a public or private channel's member list. */
export interface ChannelMember extends ChatUserSummary {
  /**
   * Whether the caller may remove this person (`canRemove` in
   * `chat-access.ts`): false for the caller themselves, and on the default
   * channel, whose membership is the workspace's.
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
   * Whether this user may rename, set the topic of, or archive it
   * (`canManage` in `chat-access.ts`). Always false for a DM.
   */
  canManage: boolean;
  /** DM only; empty for public and private channels. */
  members: ChatUserSummary[];
  /** The channel's newest allocated `seq`, thread replies included. */
  lastSeq: number;
  /**
   * The caller's read position: the newest `seq` they have read. Null when
   * they are not a member. The client places its "New messages" divider
   * after it.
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
   * Document cards: the links in `body` that name a live document of this
   * channel's workspace, one per document (match by `documentId`). Title
   * and type are read when the message is, so a rename shows; a trashed
   * document drops out.
   */
  refs: ChatDocumentRefDto[];
  /**
   * Link previews (docs/design/chat-link-previews.md): ready, undismissed
   * cards for up to three external links in `body`, in body order. Empty
   * while a fetch is pending, when unfurl is off, or when `deleted`.
   */
  unfurls: ChatUnfurlDto[];
  /**
   * Reactions, in order of each emoji's first reaction. Empty when
   * `deleted`. See `docs/design/chat-reactions.md`.
   */
  reactions: ChatReactionDto[];
  /**
   * The reader reported this message, so their client collapses it. A
   * viewer preference, not access control: the body is still here, so
   * "Show" needs no refetch. See `docs/design/report-and-block.md`.
   */
  reportedByMe: boolean;
  /** The reader blocked this message's author; collapsed the same way. */
  authorBlocked: boolean;
  /** Null for a message a person or bot wrote. See docs/design/onboarding.md. */
  systemKind: ChatSystemKind | null;
}

/** One emoji's reactions on a message, as the caller sees them. */
export interface ChatReactionDto {
  /** The canonical sequence, e.g. "👍🏽". */
  emoji: string;
  count: number;
  /** Whether the caller is among them. */
  me: boolean;
  /**
   * The first few who reacted, oldest first (at most 5), for the tooltip.
   * The whole list is `GET …/messages/:mid/reactions/:code`.
   */
  users: ChatUserSummary[];
}

/**
 * `GET …/channels/:cid/context`: a contiguous window of the channel's flow
 * (or of one thread) centred on an anchor. Design:
 * docs/design/chat-message-links.md § API.
 */
export interface ChatContextDto {
  /** Ascending `seq`. The channel's flow, or the one thread asked for. */
  messages: ChatMessageDto[];
  /**
   * Null only for an `at` or `around` past the last message: `messages` is
   * then the newest page and `hasNewer` is false.
   */
  anchor: {
    /** The row the window is centred on; always in `messages`. */
    messageId: string;
    /**
     * Set when `message` named a thread-only reply: the thread to open, with
     * `message` as its target. `messageId` is then the root.
     */
    threadRootId: string | null;
    /**
     * The `seq` of the message `message` named — the reply's own when
     * `threadRootId` is set — so the thread view can read back to it. Null
     * for an `around` or `at` anchor.
     */
    targetSeq: number | null;
  } | null;
  hasOlder: boolean;
  hasNewer: boolean;
}

/**
 * Where a card points inside its document, per type (`docs/design/chat.md`
 * § Document Cards and Anchors). Shared with the frontend, which writes and
 * applies it, so both validate it by one rule.
 */
export type { ChatDocumentAnchor };

export interface ChatDocumentRefDto {
  documentId: string;
  /** The document's type (`sheet`, `doc`, `slides`, …). */
  type: string;
  title: string;
  anchor: ChatDocumentAnchor | null;
  /**
   * The document's thumbnail version, as the documents list passes it to
   * `thumbnailUrl`; null while it has none. Lets an image document render
   * as a picture (docs/design/chat-link-previews.md).
   */
  thumbnailVersion: string | null;
  /** ThumbHash of that thumbnail: blur placeholder and aspect ratio. */
  thumbnailHash: string | null;
}

/**
 * A server-fetched preview of an external link in a message body
 * (docs/design/chat-link-previews.md § Wire shape). Every field comes from
 * the server's own fetch, never from the client.
 */
export interface ChatUnfurlDto {
  /** The link as written in the body; the card belongs to it. */
  url: string;
  /** `image` when the URL itself is an image. */
  kind: 'link' | 'image';
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** Re-hosted on this backend (`/images/<id>`), or null. */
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

/**
 * A channel a document was shared in, at its latest share there: what the
 * editor's chat panel opens on when nothing else asks for a channel.
 */
export interface ChatSharedInDto {
  channelId: string;
  sharedAt: string;
}

/**
 * A document recently referenced in one of the caller's channels, at its
 * newest reference: what the documents list marks as being discussed
 * (`docs/design/chat-first-workspace.md` § Discussion signal). `seq` is the
 * reference's place in the channel's flow (the referencing message's, or a
 * thread-only reply's root's), compared with the channel's `lastReadSeq` for
 * the unread dot. It travels as a decimal string, unlike the message DTOs.
 */
export interface ChatDiscussedDocumentDto {
  documentId: string;
  channelId: string;
  sharedAt: string;
  seq: string;
}

/**
 * One message search hit (`GET …/chat/search`). The ids are what opening it
 * needs: the client navigates to `?message=` and the context read lands on
 * it (docs/design/chat-message-links.md). `snippet` is plain text.
 */
export interface ChatSearchResultDto {
  messageId: string;
  channelId: string;
  seq: number;
  threadRootId: string | null;
  /** Null once the author's account is deleted, and for a system message. */
  author: ChatUserSummary | null;
  /** Set on Wafflebase's own messages (the #general welcome). */
  systemKind: ChatSystemKind | null;
  createdAt: string;
  snippet: string;
}

/**
 * What crosses replicas on the `chat` NOTIFY channel. Ids only — never
 * message content — and short keys, since a NOTIFY payload is capped at 8 kB.
 * `msg`: channel, workspace, seq, thread root, author, and whether a reply
 * was also sent to the channel (so it counts as unread there). `upd`: a message
 * was edited or deleted — channel, workspace, message id, thread root. `chn`:
 * a channel's metadata (name, topic, archive state) changed. `mem`: a
 * channel's membership changed, so cached member sets for it are stale.
 */
export type ChatBusEvent =
  | {
      t: 'msg';
      c: string;
      w: string;
      s: number;
      r: string | null;
      a: number | null;
      i: boolean;
    }
  | { t: 'upd'; c: string; w: string; id: string; r: string | null }
  | { t: 'chn'; c: string; w: string }
  | { t: 'mem'; c: string }
  /** Somebody is typing: channel, workspace, typist, thread root. */
  | { t: 'typ'; c: string; w: string; u: number; r: string | null }
  /** A person's aggregate presence changed. No channel. */
  | { t: 'prs'; u: number; s: PresenceAggregate }
  /**
   * A person's location changed in workspaces `w`: what
   * `GET /workspaces/:w/chat/presence/:userId/location` answers there.
   * A refetch signal only, sent to those workspaces' members alone.
   */
  | { t: 'loc'; u: number; w: string[] }
  /** A message's reactions changed: channel, workspace, message, thread root. */
  | { t: 'rct'; c: string; w: string; id: string; r: string | null }
  /** Workspace `w`'s custom emoji changed (chat-custom-emoji.md). No channel. */
  | { t: 'emj'; w: string };

/** One connection's reported state (`docs/design/chat-presence.md`). */
export type PresenceState = 'active' | 'away';
/** A person's state across every live connection. */
export type PresenceAggregate = PresenceState | 'offline';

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
 * The `location` event of `GET /chat/stream`: refetch this person's
 * location. Carries no document, so it leaks nothing to a co-member who
 * could not open it.
 */
export interface StreamLocationEvent {
  userId: number;
}

/**
 * `GET /workspaces/:wid/chat/presence/:userId/location`: where a live
 * person is. `document` only for a live document of this workspace;
 * `restricted` for any other (another workspace's, trashed, gone), so no
 * title leaks; `none` off a document route. The endpoint answers null for
 * a person who is offline, not a member, or hides their document.
 */
export type PresenceLocation =
  | { kind: 'document'; id: string; type: string; title: string }
  | { kind: 'restricted' }
  | { kind: 'none' };

/**
 * The bus events `ChatHub` routes to a channel's readers: its members, or
 * for a public channel every member of its workspace.
 */
export type ChatRoutedEvent = Extract<
  ChatBusEvent,
  { t: 'msg' | 'upd' | 'chn' | 'rct' }
>;

/**
 * What `ChatHub` hands one user's streams: their channels' routed events,
 * plus `ready` when the bus reconnected and anything may have been missed.
 */
export type ChatHubEvent =
  | ChatRoutedEvent
  | { t: 'ready' }
  | Extract<ChatBusEvent, { t: 'typ' | 'prs' | 'loc' | 'emj' }>;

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
 * changed. Ids only; the client refetches the message's reaction summary.
 */
export interface StreamReactionEvent {
  workspaceId: string;
  channelId: string;
  messageId: string;
  threadRootId: string | null;
}

/**
 * The `emoji` event of `GET /chat/stream`: the workspace's custom emoji
 * changed. The client refetches its list.
 */
export interface StreamEmojiEvent {
  workspaceId: string;
}
