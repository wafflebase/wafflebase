/**
 * Rule runner for the editor's document-level keydown. Key matching
 * itself (strict modifiers, the physical-key fallback for Option and
 * non-Latin layouts) lives in `@wafflebase/core/keymap`
 * (docs/design/keyboard-shortcuts.md); the rules in
 * `interactions/keyboard.ts` use it directly.
 */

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
