# Lessons: HWP 장평 import

- "The model cannot express it" was a reason to extend the model, not to
  drop the attribute. Imitating a glyph scale with spacing overlaps glyphs.
- Look at the exported PDF. Unit tests on draw calls passed while U+223C
  drew as a box.
- Check a PDF in two renderers before filing a defect: poppler drew the
  standard bold fonts as regular; Quartz drew them bold.
- Re-reviewing the round 4 fixes of #1357 found a regression in one of
  them: a line over a page break was repeated even when it had already
  fit. Its test called the painter with a no-op clip and hand-made rows.
  Test page breaks through real layout and pagination, and assert what is
  visible, not which draw calls ran.

## Review rounds

- `/self-review` panel: not run. The session's permission mode never
  decided on the command, so two independent review agents read one
  commit each instead.
- Agent round 1 found that the page-break rule looked only at the
  previous fragment, so a line already shown whole could repeat (172 of
  12,116 fuzzed lines in the PDF). It now looks at every earlier pass:
  none in the PDF, none lost. Also fixed: the preview renderer and the
  slide text bodies ignored or did not normalize `charScale`, and several
  consumers had no test.
- A new style field needs one test per consumer that measures, paints,
  compares or stores it. A test of the shared helper proves none of them
  call it.
- Agent round 2, on the fixes: the PDF repainted a merged cell's
  background over a line crossing into a split row, and lost content past
  the paper's edge. Backgrounds now go first, and an unsplit pass reaches
  the paper's edge at most. The preview kept no anchor for a line whose
  only other run was blank. Nine mutations that had survived are caught.
- Check that the baseline is green before trusting a mutation run: with a
  test already failing, every mutation looks caught.
- Agent round 3, the last: cutting a merged cell's PDF box to each pass
  drew a rule through its text wherever a row split mid-page. Canvas had
  drawn that rule all along. Both now cut the box to the table's part on
  the page (`tableExtentOnPage`).
- Copying the canvas's behaviour is not proof it is right. Look at what the
  copied behaviour draws first.
- CodeRabbit on the PR: six findings, all valid and fixed. A PDF link
  annotation ignores the graphics clip, so clipping text is not enough. A
  new limit must read the caller's limits, not the defaults. A store test
  that reads back through the same store only tests its cache.
