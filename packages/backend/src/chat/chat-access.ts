import { BROADCAST_MAX_RECIPIENTS, BroadcastKind } from './chat-broadcast';
import { ChannelKind, UserKind } from './chat.types';

/**
 * Who may do what in a chat channel, as pure functions over facts the caller
 * has already loaded. Keeping the policy free of Prisma lets every rule be
 * table-tested, and keeps the services from growing their own variants of it.
 * See `docs/design/chat.md` § Authorization.
 */
export interface AccessContext {
  kind: ChannelKind;
  archived: boolean;
  isWorkspaceMember: boolean;
  isChannelMember: boolean;
}

/**
 * Workspace membership first, always: a channel membership row that outlives
 * the workspace membership grants nothing. Public channels are then readable
 * by every member; private channels and DMs only by their own members.
 */
export function canRead(ctx: AccessContext): boolean {
  if (!ctx.isWorkspaceMember) return false;
  return ctx.kind === 'public' || ctx.isChannelMember;
}

/** Reading stays open on an archived channel; posting does not. */
export function canPost(ctx: AccessContext): boolean {
  return canRead(ctx) && !ctx.archived;
}

/**
 * Rename, set the topic, archive. A public channel: its creator or a
 * workspace owner. A private channel: any of its members. A DM: nobody — it
 * has no name or topic, and is labelled by its members. Nobody outside a
 * private channel can see it, so if only its creator or an owner could
 * archive it, a last member who is neither could neither leave (the last
 * member is refused) nor archive it — a dead end nobody could clear.
 */
export function canManage(
  ctx: AccessContext & { isCreator: boolean; isWorkspaceOwner: boolean },
): boolean {
  if (!canRead(ctx) || ctx.kind === 'dm') return false;
  if (ctx.kind === 'private') return true;
  return ctx.isCreator || ctx.isWorkspaceOwner;
}

/**
 * Remove somebody else from a channel the caller can read: its creator or a
 * workspace owner, on a public or private channel alike, and a workspace
 * owner may only be removed by another owner. Stricter than `canManage` on
 * purpose. Archiving is open to every member of a private channel so a last
 * member is never stranded, but removing evicts a person, and there that
 * rule would let any member evict the creator and every owner. Nothing is
 * stranded by refusing it: the members can still leave or archive.
 */
export function canRemove(
  ctx: AccessContext & {
    isCreator: boolean;
    isWorkspaceOwner: boolean;
    targetIsWorkspaceOwner: boolean;
  },
): boolean {
  if (!canRead(ctx) || ctx.kind === 'dm') return false;
  if (ctx.targetIsWorkspaceOwner && !ctx.isWorkspaceOwner) return false;
  return ctx.isCreator || ctx.isWorkspaceOwner;
}

/**
 * What a mention does for the mentioned user. A channel member is notified;
 * a workspace member outside a public channel is notified too, with the
 * preview being their way in (they can read it and join). Anyone who cannot
 * read the channel gets nothing — a notification must not leak a private
 * channel or a DM to somebody outside it.
 */
export function mentionOutcome(
  ctx: AccessContext,
): 'notify' | 'notify-preview' | 'none' {
  if (!canRead(ctx)) return 'none';
  return ctx.isChannelMember ? 'notify' : 'notify-preview';
}

/** The facts `mayBroadcast` decides on, loaded by the caller. */
export interface BroadcastContext {
  kind: ChannelKind;
  /** The reply's thread root; null for a top-level message. */
  threadRootId: string | null;
  alsoInChannel: boolean;
  authorKind: UserKind;
  /** Set when an API key posted it (every bot reply, the CLI). */
  apiKeyId: string | null;
  /**
   * Posted with a delegated token rather than the person's session: an API
   * key or an OAuth access token held by a connected agent. An OAuth post has
   * no `apiKeyId`, so this is what keeps it from broadcasting.
   */
  viaToken?: boolean;
  mode: 'post' | 'edit';
  /** Edit only: the broadcasts the stored body already holds. */
  stored: ReadonlySet<BroadcastKind>;
  /** The channel's person members (bots never count). */
  personMembers: number;
}

/**
 * Whether a body may keep a broadcast token (`@channel` / `@here`), per
 * `docs/design/chat-presence.md` § Parsing and authorization: a public or
 * private channel, never a DM; a message in the channel's own flow (a
 * top-level message or a reply also sent to it); a person posting with their
 * session, never a bot or an API key; on an edit, only a broadcast the stored
 * body already held, so an edit cannot turn a quiet message into an
 * announcement past the confirmation and the rate limit; and a channel of at
 * most `BROADCAST_MAX_RECIPIENTS` people. Anything else is flattened to text,
 * so a stored body never claims a broadcast that notified nobody.
 */
export function mayBroadcast(
  ctx: BroadcastContext,
  broadcast: BroadcastKind,
): boolean {
  if (ctx.kind !== 'public' && ctx.kind !== 'private') return false;
  if (ctx.threadRootId !== null && !ctx.alsoInChannel) return false;
  if (ctx.authorKind !== 'person' || ctx.apiKeyId !== null || ctx.viaToken) {
    return false;
  }
  if (ctx.mode === 'edit' && !ctx.stored.has(broadcast)) return false;
  return ctx.personMembers <= BROADCAST_MAX_RECIPIENTS;
}
