# Editor shortcut improvements

Goal: audit every editor's keyboard shortcuts in parallel, fix the
highest-value gaps in parallel, and ship them as one PR.

Baseline: `docs/design/keyboard-shortcuts.md` (shared `@wafflebase/core/keymap`).

## Phase 1 — Audit (parallel, one agent per editor)

- [x] Sheets (`packages/sheets/src/view/keymap.ts`, catalog, frontend help)
- [x] Docs (`packages/docs/src/view/keymap.ts`, catalog, frontend help)
- [x] Slides (`packages/slides/src/view/editor/keymap.ts`, interactions)
- [x] Notes (`packages/notes/src/view/shortcuts.ts`, commands)
- [x] Board (`packages/frontend/src/app/board/board-shortcuts.ts` etc.)

## Phase 2 — Triage

- [x] Pick fixes per editor: real bugs first (catalog/runtime drift,
      broken chords, conflicts), then missing industry-standard shortcuts.

Picked (each editor's agent owns only its package; core goes to the docs agent):

- Core: physical-key fallback must not fire for typed ASCII punctuation
  (German Ctrl+- → Mod+/) or AltGr text on Windows (AltGr+0 `}` → Mod+Alt+0).
- Sheets: grid keys leaking behind menus/toolbar buttons; cell-editor format
  chords (Mod+Shift+R reloads Chrome mid-edit); object-layer keys ignore
  modifiers; Ctrl+Shift+1..6 number formats; insert/delete/hide rows/cols;
  strict Delete/Esc.
- Docs: block chords act on the caret block only; super/subscript both on;
  IME guards in find bar/link popover; Mod+G/Mod+Shift+G; Mac catalog rows;
  read-only Mod+H; Mod+/ listener guards.
- Slides: Mod+Enter inserts a docs page break in text boxes; presenter keys
  fail on Korean layout; Backspace deletes a slide after canvas deselect;
  drill-in scope for copy/cut/duplicate/select-all/Tab; table-cell arrows
  ignore modifiers; copy/paste style; catalog drift test.
- Notes: shared-link page lacks Mod+/; read-only sheet; Mod+I on bold;
  Tab nesting numbered lists; Mod+E/quote/code block; Mod+Enter task toggle;
  zoom rows; toolbar derives labels.
- Board: Space on selected item starts text edit; key-repeat sticky chains;
  IME guards in section rename/find/cursor chat; presence keys bypass
  matcher; Shape tooltip; innermost-first Esc.

Dropped after review: Sheets insert/delete rows/cols (Mod+Alt+= / -) — the
desktop app's page-zoom menu accelerators own those chords.

Deferred (LARGE): element lock, Alt-drag duplicate, flip, move paragraph,
word count, sheets cell links, slide clipboard in filmstrip.

## Phase 3 — Implement (parallel, one agent per editor, no commits)

- [x] Sheets fixes
- [x] Docs fixes
- [x] Slides fixes
- [x] Notes fixes
- [x] Board fixes

## Phase 4 — Verify & ship

- [x] `pnpm verify:fast`
- [x] /self-review (round 1: drilled-in Mod+D offset, test gaps; round 2:
      sticky-tray Esc in capture, text-box block semantics, desktop clash)
- [ ] Commit, push, open one PR

## Review

(filled in at the end)
