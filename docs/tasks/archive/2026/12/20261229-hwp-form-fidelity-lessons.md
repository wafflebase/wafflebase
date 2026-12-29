# HWP import: statutory form fidelity — lessons

- Compare against the official PDF, not only "imports without an error": the
  corpus run was 1151/1152 while 7 of 10 real forms had an extra page.
- A page count is not a picture. The first 10/10 had the last row of three
  forms clipped at the text area; only the images showed it.
- Compare row by row with the reference. "The table is 12 px too tall" gave
  nothing; "every row is 1.9 px too tall" named the cell margins.
- Fixing one defect moved others (true column widths added wraps), so agents'
  own before/after numbers did not add up. Measure after integration.

## Self-review

- Round 1 (`805431bd7`): six lenses, nothing blocking, so the loop ended.
  Fixed from the minor findings: a table with no solvable column collapsed to
  1 px cells; the caret line opened a page when it had keep or widow rules;
  `fitIndents` spread every inline into one call; three design-doc gaps. Also
  fixed, from a remark in a summary: a table could run into the footer.
- Not changed: centred tables with unequal outer margins (Hangul centres the
  table with its margins; not checked against a file), a diagonal is drawn per
  page part of a split cell, diagonals of DOCX table styles are not read.
