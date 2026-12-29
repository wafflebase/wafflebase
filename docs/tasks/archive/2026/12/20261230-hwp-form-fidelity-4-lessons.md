# Lessons: HWP form fidelity, rounds 7 to 10

- **Positions in a PDF are rounded, advances are not.** One glyph's advance in a
  600 dpi PDF is a multiple of 0.16 px and says little. The mean over many of
  them gives the real value to 0.01 px, and that told `장평 + 자간` from
  `장평 × (1 + 자간)`.
- **A reference implementation is not the original.** The 자간 rule came from
  rhwp and matched one sample. Hangul's own PDFs disagree with it.
- **One low number may be a clamp far away.** Form 86 looked like wrong glyph
  widths; its table had been narrowed by 3 %. Compare the width of the box
  before the text in it.
- **A fallback is a claim.** "No border fill, so the table's" was a guess that
  drew lines Hangul does not have.
- **Group samples by the name in the source file.** By painted face, 1.05 em
  titles looked like noise. By HWP face name and bold they were one rule in 32
  forms.
- **A changed import formula has an inverse.** The exporter kept the old one and
  its test agreed with it. Look for the reverse mapping in the same change.
