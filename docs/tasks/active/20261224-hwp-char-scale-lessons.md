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
