# Keyboard Shortcut Usability

Design: `docs/design/keyboard-shortcuts.md`. Built from a six-agent audit
of the shell, sheets, docs, slides/board, notes/viewers/chat/desktop and an
external benchmark (hold-modifier hint patterns).

## Foundation

- [x] `@wafflebase/core/keymap`: strict matcher with `e.code` fallback,
      IME guard, `formatCombo`, `withShortcut`, `ariaKeyShortcuts`,
      `isEditableTarget`, `watchModifierHold`, with tests

## Parallel lanes

- [x] Sheets engine: core matcher, Mod+Shift+Arrow to edge, paste values,
      Home/End/PageUp/PageDown, Alt+Up/Down tabs, date/time, align, clear
      formatting, strikethrough parity, cell-editor chords, catalog sync test
- [x] Sheets frontend: comment chords via code, tooltip/context-menu labels,
      help entry point
- [x] Docs: declarative keymap, shifted digits, strict modifiers, Mac
      replace on Mod+Shift+H, copy format Mod+Alt+C, Windows strikethrough,
      Shift+Enter, history, labels, paste plain, find bar
- [x] Slides/board: Option chords, undo guard + Mod+Y, labels, context menu
      shortcuts, filmstrip keys, speaker notes, present keys, board group and
      tool keys, shared editable predicate
- [x] Shell: sidebar Mod+B, Mac Ctrl leak, shell Mod+/ sheet, quick
      switcher commands with keys, panel Esc, tooltips
- [x] Hold hints + shortcut sheet: overlay, search, setting
- [x] Notes/viewers/chat/comments/desktop: notes sheet + vim exit, PDF keys,
      file Esc, chat panel Esc, comment popover Esc, history Esc, desktop
      menu accelerators

## Integration

- [x] Rebuild packages, `pnpm verify:fast`, `pnpm verify:self`
- [x] `/self-review`
- [x] PR

## Review

- Six lanes ran in parallel with file-level ownership on one shared tree;
  the coordinator owned `@wafflebase/core/keymap` first so every lane built
  on the same matcher, then wired the cross-lane requests (sheets
  Alt+Up/Down tab switching, docs header toggles, user docs, design docs).
- Verified: `pnpm verify:fast`, `pnpm verify:self`, `cargo check`, the
  docs-site build, hold hints in a real browser on `/harness/visual`, and a
  phone-width Before/After of the docs overflow menu.
- `/self-review` ran its 3 rounds; every blocking finding was fixed with a
  regression test (see the lessons file).
- Deferred: the quick switcher inside editors (editor URLs carry no
  workspace), an iPadOS `UIKeyCommand` bridge, the font-size step in slides
  text boxes, and the docs shortcuts whose feature does not exist yet
  (checklist, paragraph move, word count).
