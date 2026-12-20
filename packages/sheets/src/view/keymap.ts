/**
 * Rule runner for the grid and editor keydown handlers. Key matching itself
 * (strict modifiers, the physical-key fallback for Option and non-Latin
 * layouts) lives in `@wafflebase/core/keymap`
 * (docs/design/keyboard-shortcuts.md); this module re-exports it under the
 * names the worksheet has always used.
 */
import {
  isModPressed,
  keyMatches,
  matchesAny,
  matchesCombo,
  type KeyCombo,
} from '@wafflebase/core/keymap';

export { isModPressed, matchesAny, type KeyCombo };

/**
 * Whether ⌘ or Ctrl is held, on any platform. Strict Mod is the wrong test
 * for "is this typing": on a Mac, Ctrl+letter is a Cocoa command, not a
 * character, so it must not start editing a cell.
 */
export const hasCommandModifier = (
  event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>,
): boolean => event.metaKey || event.ctrlKey;

/** Whether the event's key is `key` (see core's `keyMatches`). */
export const keyEquals = (
  event: Pick<KeyboardEvent, 'key' | 'code'>,
  key: string,
): boolean => keyMatches(event, key);

/**
 * Whether the event is exactly `combo`. Strict: an omitted modifier must be
 * up, and Mod is ⌘ on a Mac and Ctrl elsewhere.
 */
export const matchesKeyCombo = (
  event: KeyboardEvent,
  combo: KeyCombo,
): boolean => matchesCombo(event, combo);

export type KeyRule = {
  match: (e: KeyboardEvent) => boolean;
  run: (e: KeyboardEvent) => Promise<void> | void;
};

/**
 * Runs the first matching keyboard rule and returns whether a rule handled it.
 */
export const runKeyRules = async (
  e: KeyboardEvent,
  rules: Array<KeyRule>,
): Promise<boolean> => {
  for (const rule of rules) {
    if (!rule.match(e)) continue;
    await rule.run(e);
    return true;
  }
  return false;
};
