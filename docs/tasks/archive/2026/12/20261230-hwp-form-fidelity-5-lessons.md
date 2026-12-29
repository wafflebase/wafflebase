# Lessons: HWP form fidelity, round 11

- **A metric only sees what it measures.** Line ends were at 99 % while a table
  stood 164 px too far left and distributed labels sat at the left edge. Where
  each word is painted, against the PDF's glyphs, found both in one run. When a
  number stops moving, measure something else.
- **Read the coordinates before naming the cause.** Titles looked as if their
  syllables were too wide. The syllables were right; the brackets and spaces
  beside them were not.
- **A flag read from the file needs a limit of its own.** 한 줄로 입력 squeezes
  text into its cell. In an editor people type more than the form expected, so it
  stops at half the width and wraps.
- **A setting of the container travels with the paragraph.** `oneLine` is stored
  on paragraphs but means their cell, so pasting into body text must drop it.
- **A new test that passes at once proves nothing yet.** The one for a boxed number
  in PDF export passed with the fix taken out, because its run had no width to
  fill. Take the fix out once for every test that was never red.

## Self-review

- Round 1: one blocking finding, that one unknown cell takes its whole row out of
  the merged-cell heights. That is intended (disputed, comment made plain, test
  added). Fixed from its minor ones: `oneLine` survived a paste onto a slide, and
  four branches had no test.
- Round 2: the dispute was accepted. Two new ones. The fit leaves out the author's
  letter spacing only: disputed, as the suggested change made one form of 119
  worse and none better. A heading was kept with the whole first row of Word
  tables too: fixed, Hangul tables only.
- Round 3: both disputes were accepted. One new one: a click still put the caret
  inside a boxed number, as only its offsets had been changed and not what reads
  them. Fixed after the last round, so no review has seen it.
