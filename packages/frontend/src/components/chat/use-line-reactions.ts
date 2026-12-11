import { useEffect, useState, type KeyboardEvent } from 'react';
import type { ChatLine } from './chat-cache';
import { CAN_REACT_ATTR, isReactKey, REACT_EVENT } from './react-shortcut';
import { useCustomEmoji, type CustomEmojiSet } from './use-custom-emoji';
import { useEmojiRecents, useToggleReaction } from './use-reactions';

/*
 * One message line's reaction state (docs/design/chat-reactions.md § UI):
 * whether it can take a reaction, the reader's recents, the picker and the
 * "who reacted" panel, and the row's R key and Mod+Shift+\ route. The parts
 * that draw it live in `message-reactions.tsx`.
 */

export interface LineReactions {
  workspaceId: string;
  /** The workspace's custom emoji, to draw and offer `custom:<id>` keys. */
  custom: CustomEmojiSet;
  /** The line can take a new reaction now. */
  canReact: boolean;
  /** The line has chips to show. */
  hasReactions: boolean;
  react: (emoji: string, add: boolean) => void;
  mine: (emoji: string) => boolean;
  /** An emoji that was not on the message when the line mounted. */
  fresh: (emoji: string) => boolean;
  recents: string[];
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
  reactorsFor: string | null;
  setReactorsFor: (emoji: string | null) => void;
  /** Spread on the row: the R key, the composer's Mod+Shift+\ route. */
  rowProps: {
    ref: (el: HTMLElement | null) => void;
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
    [CAN_REACT_ATTR]?: '';
  };
}

export function useLineReactions(
  message: ChatLine,
  workspaceId: string,
  readOnly: boolean,
): LineReactions {
  const reactions = message.reactions;
  // `undefined` is a backend from before reactions: offer nothing.
  const supported = reactions !== undefined;
  const live = supported && !message.deleted && !message.localState;
  const canReact = live && !readOnly;
  const toggle = useToggleReaction(workspaceId);
  const recents = useEmojiRecents(supported).data ?? [];
  const custom = useCustomEmoji(supported ? workspaceId : undefined);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reactorsFor, setReactorsFor] = useState<string | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  // Only a chip that appears while the reader watches animates in; opening
  // a channel does not set every chip on it moving.
  const [initial] = useState(
    () => new Set(reactions?.map((r) => r.emoji) ?? []),
  );

  useEffect(() => {
    if (!row || !canReact) return;
    const open = () => setPickerOpen(true);
    row.addEventListener(REACT_EVENT, open);
    return () => row.removeEventListener(REACT_EVENT, open);
  }, [row, canReact]);

  return {
    workspaceId,
    custom,
    canReact,
    hasReactions: live && (reactions?.length ?? 0) > 0,
    react: (emoji, add) => void toggle({ message, emoji, add }),
    mine: (emoji) => !!reactions?.some((r) => r.emoji === emoji && r.me),
    fresh: (emoji) => !initial.has(emoji),
    recents,
    pickerOpen,
    setPickerOpen,
    reactorsFor,
    setReactorsFor,
    rowProps: {
      ref: setRow,
      onKeyDown: (e) => {
        // On the row itself only: R typed in an edit box is a letter.
        if (e.target !== e.currentTarget || !canReact || !isReactKey(e)) {
          return;
        }
        e.preventDefault();
        setPickerOpen(true);
      },
      ...(canReact ? { [CAN_REACT_ATTR]: '' as const } : {}),
    },
  };
}
