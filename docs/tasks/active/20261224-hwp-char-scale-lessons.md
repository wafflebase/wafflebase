# Lessons: HWP 장평 import

- "The model cannot express it" was a reason to extend the model, not to
  drop the attribute. Imitating a glyph scale with spacing overlaps glyphs.
- Look at the exported PDF. Unit tests on draw calls passed while U+223C
  drew as a box.
- Check a PDF in two renderers before filing a defect: poppler drew the
  standard bold fonts as regular; Quartz drew them bold.
