/**
 * Platform detection for shortcut labels and bindings. Re-exported from
 * `@wafflebase/core/keymap`, which owns the one sniff for every package
 * (docs/design/keyboard-shortcuts.md), so the frontend and the editors
 * cannot disagree.
 */

export { isMac, modKeyLabel as modKey } from "@wafflebase/core/keymap";
