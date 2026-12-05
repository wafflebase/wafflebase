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
