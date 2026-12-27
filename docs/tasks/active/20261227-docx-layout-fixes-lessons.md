# Lessons: DOCX layout fixes

- **Measure after the fonts are there.** Page counts moved by a page between
  runs, because a font loaded on demand came after the first layout. The editor
  lays out again; a script that reads the count once does not. Open the file,
  wait for `document.fonts.ready`, then open it again. Measure the base with
  the same script before quoting a difference.
- **Look at the pages, not only at the counts.** The ignored picture crop did
  not change a single count.
- **Agents that work in parallel meet in the same fields.** Two of them added
  `BlockStyle.breakCjk` on their own. Name shared model fields in the brief.
- **Fixes that are right alone can be wrong together.** Table widths became
  shares of the text width while columns moved tables into cells, which scaled
  them twice. Only the merged tree shows this, so test it there.
- **One pre-commit gate at a time.** Five worktrees running `verify:fast` at
  once took far longer than in turn, and made timing tests fail.
