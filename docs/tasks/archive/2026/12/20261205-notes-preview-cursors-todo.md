# Notes: participant cursors in the preview (issue #1222)

**Created**: 2026-12-05

## Goal

Show every participant's position in the note preview (`view` mode and the
preview side of `both`) — the same people, names and colors the CodeMirror
editor already draws through `remote-selection.ts`.

## Acceptance criteria (from the issue)

- [x] Block-level marker: every top-level rendered block carries
      `data-source-line` (today only task items do); a peer's caret line maps
      to the block containing it and gets a colored gutter bar + name label.
- [x] Selections: a peer range tints the blocks it spans at low opacity.
      Character-level precision not needed.
- [x] Stacking: several peers on one block stack their labels, max 3 +
      overflow count.
- [x] Follow: clicking a participant's avatar in the header scrolls the
      preview to their block.
- [x] Toggle: "Show cursors" option, on by default.
- [x] Updates ride the existing presence events; a caret move repositions
      markers without re-rendering the preview HTML. (all six shipped in #1251)

## Plan

1. `packages/notes/src/view/preview.ts` — generalize the
   `note-task-source-line` core rule to tag every top-level block token with
   `data-source-line` (0-based start) and `data-source-line-end`. Task items
   keep their own attribute (the click-to-toggle path reads it).
2. New `packages/notes/src/view/preview-cursors.ts` — `PreviewCursors`:
   an absolutely-positioned overlay inside the preview element that draws,
   per peer, a gutter bar + label on the block holding their caret and a
   tint over the blocks their selection spans. `setPeers()` repositions
   only; `scrollToPeer()` implements follow; `setEnabled()` the toggle.
3. `packages/notes/src/view/editor.ts` — subscribe to
   `store.subscribePresence()`, map peer char offsets to lines with
   `doc.lineAt`, feed `PreviewCursors`. New API: `setShowCursors`,
   `getShowCursors`, `followPeer`, `getPeerPreviewHint`.
4. Frontend — "Show cursors" checkbox in the notes toolbar settings menu
   (default on, persisted in `notes-settings.ts`), threaded through
   `notes-detail.tsx` / `notes-view.tsx`. The toolbar's pair is optional: a
   mount that owns no state for it (the share-link `shared-notes-layout.tsx`)
   falls back to local state applied through `editor.setShowCursors()`, so the
   toggle works there without persisting anything.
   `UserPresence` gets `onSelectPeer`/`getJumpHint` wired to `followPeer` in
   `notes-detail.tsx`; the share-link route's avatar follow is still to do.
5. Tests: preview source-line tagging, overlay placement/stacking/tint,
   toggle + follow.

## Non-goals

- Inline (character-level) remote selection in the preview.
- Viewport following (Figma-style continuous follow); click-to-jump only.
