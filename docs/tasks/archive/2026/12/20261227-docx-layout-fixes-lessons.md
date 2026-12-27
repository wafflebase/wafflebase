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
- **A stored number may be solved against a table you are changing.** HWP
  imports divide their line height by the font's metrics and store the result,
  so better metrics made every stored document worse. New values went behind a
  flag that only new imports set.
- **Compute the effect before disputing a finding.** I argued that stored lines
  would move closer to Hangul. Laying out one stored paragraph showed 1.1 em
  where 1.6 was meant: the finding was right.
- **Prove "nothing else changed" against the old code.** Running main's metrics
  next to the new ones over every known font name found one name, HYHeadLine M,
  that hand-picked test cases had missed.
- **Test a theory against the files that already match.** Two Korean files had
  lines that were too tall, so the 1.3 factor for Korean fonts looked wrong.
  Turning it off fixed four files, broke six and made two worse.
- **Ask where Word broke the page.** `w:lastRenderedPageBreak` in the files
  that differed showed at once that a section break's own paragraph takes no
  page, where page counts and pictures had not.
- **A match can be two errors that cancel.** A minimum of a quarter inch for
  empty lines beside a box made one more file match, with a wrong first page.
  Two agents disagreed on it; adding up the page against both stored breaks
  settled it. Judge a rule by where pages break, not by how many there are.

## Self-review

- Round 1: four blocking findings, three fixed (clipped indented tables, two
  height estimators, untested column resizing), one disputed.
- Round 2: the dispute was rejected, rightly; fixed. Other lenses passed.
- Round 3 (the last): four blocking findings, all right and fixed after it: an
  unbounded `keepNext` walk, file attributes as keys of plain objects, a test
  that did not reach the bound it named, and Word's row heights keyed on a
  field other writers set too (now `cellLayout: 'word'`).
- Round 4, forced once past the limit because the second round of work had
  added over 5,000 lines: two blocking findings, both missing tests (resizing
  a floating picture, the drawing budget of an import), written. The budget
  was also charged for diagrams that were never drawn. One minor finding was
  wrong: the preview paints a color object's `alpha` opaque, as the editor and
  the PDF do.
- The third round of work came after that and has had no review round.
