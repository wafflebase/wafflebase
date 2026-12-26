import type { KeyboardEvent } from "react";
import {
  caretInOpenFence,
  chatCodeRanges,
} from "@wafflebase/core/chat-markdown";

import {
  applySelectedMentions,
  type MentionRef,
} from "@/components/comments/mentions";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";

/**
 * Composer-side chat markdown (`docs/design/chat-markdown.md` § Composer):
 * which Enter sends, the Mod+B / I / Shift+X / E wrappers, and mention
 * tokenizing that leaves code alone. Shared by the composer and the message
 * edit box, which follow the same rules.
 */

/**
 * Whether an Enter (no Shift, IME already ruled out by the caller) sends:
 * Mod+Enter always does; a plain Enter does unless the caret sits in an
 * open code fence, where it is a newline the textarea inserts itself. On a
 * touch screen a plain Return is always that newline: its keyboard has no
 * Shift+Return, and the Send button is beside the box.
 */
export function enterSends(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
  if (e.metaKey || e.ctrlKey) return true;
  if (isCoarsePointer()) return false;
  const ta = e.currentTarget;
  return !caretInOpenFence(ta.value, ta.selectionStart ?? ta.value.length);
}

type Marker = "*" | "_" | "~" | "`";

/** The marker a formatting shortcut wraps the selection in, if it is one. */
function formatMarker(e: KeyboardEvent<HTMLTextAreaElement>): Marker | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  // `code`, not `key`: a non-Latin layout types something else for B.
  const is = (letter: string) =>
    e.code === `Key${letter}` || e.key.toLowerCase() === letter.toLowerCase();
  if (e.shiftKey) return is("X") ? "~" : null;
  if (is("B")) return "*";
  if (is("I")) return "_";
  if (is("E")) return "`";
  return null;
}

/**
 * `value` with `[start, end)` wrapped in `marker`, or unwrapped when the
 * markers already stand right around it. A multi-line selection under
 * Mod+E becomes a fenced block on its own lines. Returns the new value and
 * the selection to restore (the same text, now inside the markers).
 */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  marker: Marker,
): { value: string; start: number; end: number } {
  const selected = value.slice(start, end);
  if (marker === "`" && selected.includes("\n")) {
    const before = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
    const after = end < value.length && value[end] !== "\n" ? "\n" : "";
    const open = `${before}\`\`\`\n`;
    return {
      value: `${value.slice(0, start)}${open}${selected}\n\`\`\`${after}${value.slice(end)}`,
      start: start + open.length,
      end: start + open.length + selected.length,
    };
  }
  const m = marker.length;
  if (
    value.slice(start - m, start) === marker &&
    value.slice(end, end + m) === marker
  ) {
    return {
      value: value.slice(0, start - m) + selected + value.slice(end + m),
      start: start - m,
      end: end - m,
    };
  }
  return {
    value: `${value.slice(0, start)}${marker}${selected}${marker}${value.slice(end)}`,
    start: start + m,
    end: end + m,
  };
}

/**
 * Applies a formatting shortcut to the textarea's selection through
 * `onChange`. Returns whether the key was one. The key goes no further, so
 * an editor's own Mod+B under the docked panel never sees it.
 */
export function applyFormatKey(
  e: KeyboardEvent<HTMLTextAreaElement>,
  onChange: (value: string) => void,
): boolean {
  const marker = formatMarker(e);
  if (!marker) return false;
  e.preventDefault();
  e.stopPropagation();
  const ta = e.currentTarget;
  const next = wrapSelection(
    ta.value,
    ta.selectionStart ?? ta.value.length,
    ta.selectionEnd ?? ta.value.length,
    marker,
  );
  onChange(next.value);
  requestAnimationFrame(() => ta.setSelectionRange(next.start, next.end));
  return true;
}

/** The longest label a named link takes (chat-markdown.md § Syntax). */
const MAX_LINK_LABEL = 200;

/**
 * A URL pasted over a selection, as Slack and every editor do it: the
 * selection becomes `[selection](url)`. Null — paste as usual — unless the
 * clipboard is one absolute http(s) URL the renderer would accept (no
 * whitespace, no `)`) and the selection is a label it would too (one line,
 * no `]`, at most 200 characters) outside code. Returns the new value and
 * the caret, after the link.
 */
export function linkSelection(
  value: string,
  start: number,
  end: number,
  pasted: string,
): { value: string; caret: number } | null {
  const url = pasted.trim();
  const label = value.slice(start, end);
  if (!/^https?:\/\/[^\s)]+$/i.test(url)) return null;
  if (!label.trim() || label.length > MAX_LINK_LABEL || /[\]\n]/.test(label)) {
    return null;
  }
  const code = chatCodeRanges(value);
  if (code.some(([s, e]) => start < e && end > s)) return null;
  const link = `[${label}](${url})`;
  return {
    value: value.slice(0, start) + link + value.slice(end),
    caret: start + link.length,
  };
}

/**
 * `applySelectedMentions` outside code only: `@kim` typed inside backticks
 * stays the text `@kim`, as the renderer shows it.
 */
export function applyChatMentions(
  body: string,
  mentions: ReadonlyArray<MentionRef>,
): string {
  return mapOutsideCode(body, (text) => applySelectedMentions(text, mentions));
}

/** Rewrite only the text outside code, leaving code spans and fences as typed. */
export function mapOutsideCode(
  body: string,
  rewrite: (text: string) => string,
): string {
  let out = "";
  let last = 0;
  for (const [start, end] of chatCodeRanges(body)) {
    out += rewrite(body.slice(last, start));
    out += body.slice(start, end);
    last = end;
  }
  return out + rewrite(body.slice(last));
}
