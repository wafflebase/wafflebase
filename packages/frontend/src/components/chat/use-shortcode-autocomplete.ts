import {
  createElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { caretInCode } from "@wafflebase/core/chat-markdown";
import {
  detectShortcodeClose,
  detectShortcodeQuery,
  searchShortcodes,
  type Shortcode,
} from "@wafflebase/core/emoji";

import {
  loadShortcodes,
  mergeShortcodeItems,
  peekShortcodes,
  shortcodeEmoji,
  type ShortcodeItem,
} from "./shortcode-data";
import { ShortcodeListbox } from "./shortcode-listbox";
import { loadSkinTone } from "./skin-tone";
import type { MentionAutocomplete } from "./use-mention-autocomplete";
import { emojiRecentsQuery } from "./use-reactions";
import {
  customEmojiQuery,
  NO_CUSTOM_EMOJI,
  peekCustomEmoji,
} from "./use-custom-emoji";

const MAX_RESULTS = 8;

/**
 * What most people mean, after the reader's own recents: Slack's most used
 * reactions, so `:thu` offers 👍 before 👎 to someone with no history.
 */
export const POPULAR_EMOJI = ["👍", "❤️", "😂", "🎉", "👀", "✅", "🙏", "🔥"];

type InputProps = MentionAutocomplete["inputProps"];

export interface ShortcodeAutocompleteOptions {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Called with the new text when a shortcode becomes its emoji. */
  onChange: (value: string) => void;
  /**
   * The props the textarea would otherwise take — the `@` autocomplete's.
   * Keys and edits pass through to them whenever this list is closed, so
   * the two lists share one keyboard and never both act on a keystroke.
   */
  inner: InputProps;
  /** Set, the workspace's custom emoji join the suggestions. */
  workspaceId?: string;
}

export interface ShortcodeAutocomplete {
  /** Spread onto the textarea in place of `inner`. */
  inputProps: InputProps;
  /** Render beside the `@` list, inside the same `relative` box. */
  listbox: ReactNode;
  isOpen: boolean;
}

/**
 * `:shortcode:` emoji autocomplete (docs/design/chat-reactions.md §
 * Composer, R3), layered over the `@` autocomplete for the chat composer and
 * the message edit box.
 *
 * `:` at the start or after whitespace or `(`, then two or more of
 * `[a-z0-9_+-]`, opens a list of iamcal (Slack) names; ↑/↓ move, Enter or
 * Tab picks, Esc closes. A pick — or typing the closing `:` of an exact name
 * — replaces the shortcode with the Unicode emoji, so the body stays plain
 * text and nothing downstream knows shortcodes exist. Quiet inside code and
 * during an IME composition. The names are fetched the first time one is
 * typed, never bundled. Within each match group the reader's recent emoji
 * lead, then `POPULAR_EMOJI`, then name order.
 *
 * With a `workspaceId`, the workspace's custom emoji join the list
 * (docs/design/chat-custom-emoji.md § Frontend), first within each match
 * group. They have no Unicode form: a pick inserts `:name: `, and typing the
 * closing `:` of an exact custom name leaves the text as typed.
 */
export function useShortcodeAutocomplete({
  textareaRef,
  onChange,
  inner,
  workspaceId,
}: ShortcodeAutocompleteOptions): ShortcodeAutocomplete {
  const id = useId();
  const listboxId = `${id}-emoji`;
  const optionId = useCallback((i: number) => `${id}-emoji-${i}`, [id]);
  const composingRef = useRef(false);
  const [names, setNames] = useState<Shortcode[] | null>(peekShortcodes);
  const [query, setQuery] = useState<{ query: string; start: number } | null>(
    null,
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const wanted = query !== null && names === null;
  // Read from the cache, not subscribed to: the list re-ranks on the next
  // keystroke anyway. Absent outside the app's provider (a bare test).
  const client = useContext(QueryClientContext);
  const recents = client?.getQueryData<string[]>(emojiRecentsQuery.queryKey);
  const custom =
    client && workspaceId
      ? peekCustomEmoji(client, workspaceId)
      : NO_CUSTOM_EMOJI;

  useEffect(() => {
    // Usually cached already by the log's bodies and reactions.
    if (client && workspaceId) {
      void client.prefetchQuery(customEmojiQuery(workspaceId));
    }
  }, [client, workspaceId]);

  const typing = query !== null;
  useEffect(() => {
    // Usually cached already by the hover bar's quick reactions.
    if (typing && client) void client.prefetchQuery(emojiRecentsQuery);
  }, [typing, client]);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    loadShortcodes().then(
      (list) => live && setNames(list),
      () => {
        // Offline or blocked: no suggestions, and `:name:` stays text.
      },
    );
    return () => {
      live = false;
    };
  }, [wanted]);

  const results: ShortcodeItem[] = query
    ? mergeShortcodeItems(
        names
          ? searchShortcodes(names, query.query, MAX_RESULTS, [
              ...(recents ?? []),
              ...POPULAR_EMOJI,
            ])
          : [],
        custom.list,
        query.query,
        MAX_RESULTS,
      )
    : [];
  const isOpen = results.length > 0;
  const safeIndex = Math.min(activeIndex, results.length - 1);
  // The picker's default skin tone, read once a render (it is localStorage).
  const tone = loadSkinTone();
  const emojiOf = (s: Shortcode) => shortcodeEmoji(s, tone);

  const refresh = (value: string, caret: number) => {
    if (composingRef.current || caretInCode(value, caret)) {
      setQuery(null);
      return;
    }
    setQuery(detectShortcodeQuery(value, caret));
    setActiveIndex(0);
  };

  /** Replace `value[start, end)` with `emoji` and put the caret after it. */
  const replace = (value: string, start: number, end: number, emoji: string) => {
    const ta = textareaRef.current;
    const before = value.slice(0, start) + emoji;
    onChange(before + value.slice(end));
    setQuery(null);
    if (!ta) return;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(before.length, before.length);
    });
  };

  const pick = (item: ShortcodeItem) => {
    const ta = textareaRef.current;
    if (!ta || !query) return;
    const value = ta.value;
    const end = query.start + 1 + query.query.length;
    // A space after, as a picked mention gets, unless one is already there.
    const space = /^\s/.test(value.slice(end)) ? "" : " ";
    const text =
      item.kind === "custom" ? `:${item.name}:` : emojiOf(item.shortcode);
    replace(value, query.start, end, text + space);
  };

  /**
   * The closing `:` of an exact name: the emoji in place of the code, or,
   * for a custom name, the code itself (lowercased, as the body syntax
   * reads only lowercase names).
   */
  const closeExact = (value: string, caret: number): boolean => {
    const closed = detectShortcodeClose(value, caret);
    if (!closed || caretInCode(value, closed.start)) return false;
    const match = names?.find((s) => s.name === closed.name);
    if (match) {
      replace(value, closed.start, caret, emojiOf(match));
      return true;
    }
    if (!custom.byName.has(closed.name)) return false;
    const code = `:${closed.name}:`;
    if (value.slice(closed.start, caret) === code) setQuery(null);
    else replace(value, closed.start, caret, code);
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const composing =
      composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229;
    if (isOpen && !composing) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % results.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + results.length) % results.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        pick(results[safeIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setQuery(null);
        return;
      }
    }
    inner.onKeyDown(e);
  };

  const inputProps: InputProps = {
    ...inner,
    ...(isOpen && {
      role: "combobox" as const,
      "aria-autocomplete": "list" as const,
      "aria-expanded": true,
      "aria-controls": listboxId,
      "aria-activedescendant": optionId(safeIndex),
    }),
    onChange: (e: ChangeEvent<HTMLTextAreaElement>) => {
      inner.onChange(e);
      const value = e.target.value;
      const caret = e.target.selectionStart ?? value.length;
      // Typing the closing `:` converts; deleting back to one does not.
      const inputType = (e.nativeEvent as InputEvent | undefined)?.inputType;
      const deleting = !!inputType && inputType.startsWith("delete");
      if (!composingRef.current && !deleting && closeExact(value, caret)) {
        return;
      }
      refresh(value, caret);
    },
    onKeyDown,
    onCompositionStart: () => {
      composingRef.current = true;
      setQuery(null);
      inner.onCompositionStart();
    },
    onCompositionEnd: (e: CompositionEvent<HTMLTextAreaElement>) => {
      composingRef.current = false;
      inner.onCompositionEnd(e);
      const ta = e.currentTarget;
      refresh(ta.value, ta.selectionStart ?? ta.value.length);
    },
  };

  return {
    inputProps,
    listbox: createElement(ShortcodeListbox, {
      id: listboxId,
      optionId,
      open: isOpen,
      items: results,
      emojiOf,
      activeIndex: safeIndex,
      onPick: pick,
    }),
    isOpen,
  };
}
