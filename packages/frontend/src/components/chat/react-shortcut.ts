import {
  useEffect,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";

/*
 * Keyboard routes to the emoji picker (docs/design/chat-reactions.md §
 * Accessibility): R on a focused message row, and Mod+Shift+\ from the
 * composer for the newest message that can take a reaction — Slack's
 * "react to last message".
 */

/** Dispatched on a row to open its picker. */
export const REACT_EVENT = "chat:react";
/** Set on a row that can take a reaction now. */
export const CAN_REACT_ATTR = "data-can-react";

/** R alone: never with a modifier, so it never collides with typing. */
export function isReactKey(e: KeyboardEvent | ReactKeyboardEvent): boolean {
  return (
    (e.key === "r" || e.key === "R") &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey
  );
}

/** Mod+Shift+\ — by `code`, since Shift turns the key into `|`. */
export function isReactToLastKey(e: KeyboardEvent): boolean {
  if (e.isComposing || !(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) {
    return false;
  }
  return e.code === "Backslash" || e.key === "\\" || e.key === "|";
}

/**
 * Wire Mod+Shift+\ in `composer` to the last reactable row in `log`. The
 * row's own line opens its picker on `REACT_EVENT`, and the picker hands
 * focus back to the composer when it closes.
 */
export function useReactToLastShortcut(
  composer: RefObject<HTMLElement | null>,
  log: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    // On the document, checked against the composer at key time: the
    // composer may mount after this view does.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isReactToLastKey(e)) return;
      if (!composer.current?.contains(e.target as Node)) return;
      const rows = log.current?.querySelectorAll<HTMLElement>(
        `[${CAN_REACT_ATTR}]`,
      );
      const last = rows?.[rows.length - 1];
      if (!last) return;
      e.preventDefault();
      last.dispatchEvent(new CustomEvent(REACT_EVENT));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [composer, log]);
}
