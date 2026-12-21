import { createContext, useContext } from "react";

import { draftStore } from "./draft-store";

export interface ChatPanelOpenOptions {
  /** The channel to show; without one the panel picks (see `ChatPanel`). */
  channelId?: string;
  /** Text to put in that channel's composer, after any draft already there. */
  draft?: string;
  /** A message of `channelId` to land on, as a `?message=` link does. */
  messageId?: string;
}

/** A message the panel was asked to land on; `nonce` names one request. */
export interface ChatPanelMessageTarget {
  channelId: string;
  messageId: string;
  nonce: number;
}

/** What an editor surface — a context menu's "Send to chat" — may ask of the panel. */
export interface ChatPanelApi {
  open(opts?: ChatPanelOpenOptions): void;
  close(): void;
  isOpen: boolean;
}

export interface ChatPanelState {
  api: ChatPanelApi;
  /**
   * Whether the document's workspace has chat on. Off, the toggle and the
   * panel render nothing (docs/design/chat-first-workspace.md).
   */
  enabled: boolean;
  /**
   * Whether an editor may offer "Send to chat" right now: false while the
   * page withholds the panel (a revision preview).
   */
  available: boolean;
  /**
   * The channel asked for — a `?chat=` link, `open({ channelId })`, or the
   * panel's own switcher. Null lets the panel choose.
   */
  channelId: string | null;
  selectChannel: (channelId: string) => void;
  /** Drafts from `open({ draft })` without a channel, one per line, until one is chosen. */
  pendingDraft: string | null;
  /** Seeds the pending draft into `channelId`'s composer. */
  takePendingDraft: (channelId: string) => void;
  /**
   * Bumped whenever a draft is seeded, so the panel remounts its composer:
   * the composer reads the draft store when it mounts, not on every render.
   */
  draftSeed: number;
  /** The message `open({ messageId })` asked for, until the reader leaves it. */
  messageTarget?: ChatPanelMessageTarget | null;
  /** Land on another message (a thread root on the way back), or none. */
  setMessageTarget?: (channelId: string, messageId: string | null) => void;
}

export const ChatPanelContext = createContext<ChatPanelState | null>(null);

const INERT: ChatPanelApi = {
  open: () => {},
  close: () => {},
  isOpen: false,
};

/**
 * Adds `text` to `channelId`'s composer draft. Appended on its own line
 * rather than replacing, so a half-written message is never lost to a
 * "Send to chat".
 */
export function seedChatDraft(
  userId: number,
  channelId: string,
  text: string,
): void {
  const existing = draftStore.get(userId, channelId);
  draftStore.set(
    userId,
    channelId,
    existing.trim() ? `${existing}\n${text}` : text,
  );
}

/**
 * Open, close or ask about the editor's chat panel. Outside an editor (a
 * share-link viewer, a test) there is no panel, and this is inert.
 */
export function useChatPanel(): ChatPanelApi {
  return useContext(ChatPanelContext)?.api ?? INERT;
}

/**
 * Whether this editor can hand anything to its chat panel: inside a
 * `ChatPanelProvider` that is not withheld. False for a share-link viewer,
 * who has no panel, so "Send to chat" is hidden rather than inert.
 */
export function useChatPanelAvailable(): boolean {
  return useContext(ChatPanelContext)?.available ?? false;
}

/** The panel's own view of the state; null outside a `ChatPanelProvider`. */
export function useChatPanelState(): ChatPanelState | null {
  return useContext(ChatPanelContext);
}
