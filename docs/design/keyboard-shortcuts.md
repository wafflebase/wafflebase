---
title: keyboard-shortcuts
target-version: 0.7.1
---

# Keyboard Shortcuts

## Summary

Every editor (sheets, docs, slides, board, notes) and the workspace shell
used to own its shortcuts end to end: its own matcher, its own Mac sniff,
its own label formatter, and a help catalog kept in sync with the runtime
bindings by hand. They had drifted. Matching on `KeyboardEvent.key` alone
broke Option chords on macOS (Option+M is `µ`, so Mod+Alt+M never fired)
and Shift+digit chords everywhere (Shift+7 is `&`); some listeners took
Ctrl as Mod on a Mac and stole Cocoa text keys; labels rendered as `⌘⇧Z`,
`⌘+Shift+Z` and `Ctrl⌥G` depending on the surface; and outside the editors
nothing taught a shortcut at all.

This design puts the rules in one module, `@wafflebase/core/keymap`, makes
every label and `aria-keyshortcuts` attribute come from it, and builds the
discovery surfaces on top: a Mod+/ sheet on every surface, shortcut labels
in tooltips and menus, and hints that appear when the platform modifier is
held.

### Goals

- One matcher with strict modifiers, a physical-key fallback for chords a
  modifier or layout rewrote, and an IME guard.
- One label formatter (Apple order `⌃⌥⇧⌘` on a Mac, `Ctrl+Alt+Shift+K`
  elsewhere) and one `aria-keyshortcuts` builder.
- Google Workspace parity for editor bindings (PRODUCT.md), including the
  high-traffic chords that were missing.
- A Mod+/ shortcut sheet reachable on every surface, by key and by a
  visible entry point.
- Hold ⌘ (Ctrl elsewhere) to see shortcut badges on the visible controls.
- Esc closes the surface it is in.

### Non-Goals

- User-rebindable shortcuts. The only switch is turning hold hints off.
- A native iPadOS `UIKeyCommand` bridge. The Tauri iOS shell does not
  expose `buildMenu(with:)`; that is follow-up work.

## Proposal Details

### `@wafflebase/core/keymap`

- `isMac`, `detectMac(nav)` — the one platform sniff.
- `isModPressed(e)` — strict: `metaKey` on a Mac, `ctrlKey` elsewhere.
- `keyMatches(e, key)` — `e.key` decides when it is a Latin letter or
  digit (Dvorak and AZERTY get the letter they typed); otherwise the
  physical `e.code` decides (Option+G, Shift+7, Hangul, Cyrillic).
- `matchesCombo(e, combo)` / `parseCombo('Mod+Shift+Z')` /
  `matchesAny(e, combos)` — omitted modifiers must be up.
- `formatCombo(combo)`, `withShortcut(label, combo)`,
  `ariaKeyShortcuts(combos)` — every visible label and the accessibility
  attribute.
- `isEditableTarget(target)` and `isImeKeyEvent(e)` — the shared guards.
- `watchModifierHold(window, { onShow, onHide })` — the hold detector.

Combos are strings of platform-neutral tokens: `Mod`, `Ctrl` (the Control
key on every platform), `Alt`, `Shift`, `WordMod` (Option on a Mac, Ctrl
elsewhere) and a key. Engine catalogs keep using that vocabulary.

### Hold-modifier hints

`watchModifierHold` starts a 500 ms timer when the platform modifier goes
down alone. Any other key, a pointer press, a wheel, `blur`,
`visibilitychange`, `compositionstart` or an IME keydown cancels it, so
chords and Mod+click never flash hints. macOS drops keyup for keys pressed
while ⌘ is held, so the detector tracks "nothing else since the modifier
went down" rather than counting keys.

The overlay reads the DOM: every visible, enabled element carrying an
`aria-keyshortcuts` that includes the platform modifier gets a badge with
its combo, positioned from its bounding box. Accessible markup is therefore
the registry — a button that announces its shortcut to a screen reader also
shows it on hold. The overlay is `aria-hidden`, `pointer-events: none`,
takes no focus, respects reduced motion, and carries a "⌘/ All shortcuts"
chip. A switch in the shortcut sheet turns it off (per browser,
`localStorage`).

We chose inline badges over a full cheat-sheet overlay: the full list is
the Mod+/ sheet, and iPadOS 26 itself replaced its hold-⌘ sheet with a menu
bar. Google has no hold hints, so this is additive to parity.

### Discovery surfaces

- Mod+/ opens the surface's sheet: the shell (home, document list), every
  editor, notes, chat (page and docked panel) and forms (`?` stays as an
  alias in forms). The sheet has a search field. The file viewers have too
  few keys for a sheet; their buttons carry the shortcut in the tooltip.
- Toolbar tooltips, menus and context menus label their shortcut through
  `withShortcut`/`formatCombo`, and the buttons carry `aria-keyshortcuts`.
- Each catalog is checked against its runtime bindings by a test, so the
  sheet cannot advertise a chord that does nothing.

### Conflicts resolved

- Mod+B toggled the sidebar from editor routes, collapsing it when focus
  sat in a title or comment box instead of bolding. The sidebar shortcut
  now skips editable targets and editor routes keep Mod+B for bold.
- Docs find-and-replace moves to Mod+Shift+H on a Mac (Google's Mac
  binding); ⌘H is macOS Hide, in browsers and in the desktop app's menu.
- Docs copy formatting moves to Mod+Alt+C (Google), freeing Mod+Shift+C.
  Plain-text paste (Mod+Shift+V) rides the native paste event instead of
  reading the clipboard, so it prompts for no permission.
- Slides keeps Mod+M for a new slide; the desktop app drops the accelerator
  from Window › Minimize so the page receives it.

### Esc and surface keys

Esc closes the innermost surface first and never the one behind it: a
handler that consumes Esc calls `preventDefault`, and every outer handler
skips `defaultPrevented` and IME events.

- Comment composer: the mention list, then the popover.
- Revision history: the preview, then the panel.
- Docked chat: a thread, then the conversation, then the panel.
- PDF: the text selection, then the region tool, then the viewer.
- Template gallery search: the query, then the dialog.

Mod+/ follows the same rule. The docked chat panel and the notes editor
open their own sheet and call `preventDefault`, so a document-level Mod+/
listener must skip handled events. Notes drops CodeMirror's Mod+/ toggle
comment for that reason; its way out of the Tab-indent trap in vim mode is
CodeMirror's Tab-focus toggle (Ctrl+M, ⌥⇧M on a Mac).

Board adds FigJam's conventions on top of the slides rules: Mod+G /
Mod+Shift+G group, Mod+] / Mod+[ reorder, Shift+0 zoom to 100%. The
slideshow adds ↑/↓/Enter, a slide number then Enter, and B/W screens, and
lets Mod, Alt and F-key chords through to the browser.

### Risks and Mitigation

- Stricter modifiers change behavior for anyone who relied on Ctrl as Mod
  on a Mac. That matches Google and macOS text conventions; the engines'
  tests were updated to the platform-correct modifier.
- The `e.code` fallback could fire the wrong chord on a non-Latin layout
  whose Latin mapping differs from US QWERTY. The fallback only applies
  when `e.key` is not a Latin letter or digit, which is the case it fixes.
- Hold hints could distract experienced users; they can be switched off,
  and they never appear during a chord.
