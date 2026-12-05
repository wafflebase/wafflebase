# Lessons — notes preview cursors (issue #1222)

**Created**: 2026-12-05

- The preview is framework-free DOM (`NotePreview`), so presence has to be an
  overlay layer rather than part of the rendered markdown: `render()` replaces
  `innerHTML` wholesale and would drop any marker written into it.
- Peer colors and names are self-reported presence values. The editor already
  refuses a non-color (`sanitizePeerColor`) and strips unsafe display names
  (`sanitizeDisplayName`); the preview overlay must go through exactly the
  same two functions — it is a second rendering surface for the same
  untrusted data.
- `markdown-it` `token.map` is `[startLine, endLineExclusive]` (0-based) and
  is only set on block tokens, so the source-line tagging rule has to skip
  tokens without a map rather than assume line 0.
- A note has **two** mount sites: `notes-detail.tsx` and the share-link
  `shared-notes-layout.tsx`. `NotesToolbar` is rendered by both, so a new
  required prop on it has to be threaded through both — and `packages/frontend`
  runs no `tsc`, so only a test catches a mount that was missed.
- For a setting the toolbar can apply through the `NoteEditorAPI` it already
  holds, an **optional** pair with an uncontrolled fallback beats a required
  one: `showCursors`/`onShowCursorsChange` default to local state seeded with
  the same stored preference `NotesView` falls back to, and the change goes to
  `editor.setShowCursors()`. A mount that owns no state for it still gets a
  working, correctly-checked item instead of one whose click calls
  `undefined`. Only settings the engine cannot apply on its own (the keymap,
  the view mode) genuinely need the mount to own them.
- An uncontrolled fallback that drives the engine has to push its value from an
  effect keyed on the editor's identity, not once from the click handler. The
  editor is not a stable object for a route's lifetime: `NotesView` lists
  `readOnly` in its init effect's deps, so a share-link role downgrade disposes
  it mid-session and builds a new one seeded from the *stored* preference —
  which silently reverted the setting while the menu still showed the user's
  choice. The same effect covers a click that lands before `onEditorReady`.
- Still unwired on the share-link route: clicking a participant's avatar to
  scroll the preview to their block. That needs `shared-notes-layout.tsx` to
  pass `onSelectPeer`/`getJumpHint` to `UserPresence` the way
  `notes-detail.tsx` does.
