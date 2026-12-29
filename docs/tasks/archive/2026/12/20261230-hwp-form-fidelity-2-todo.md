# HWP import: statutory form fidelity, round 2

Round 1 (#1399) brought ten law.go.kr forms to the page count of their official
PDFs. Round 2 measures the next ten forms with that code, which none of the
fixes had seen, and fixes what they show. The files are not committed; tests use
the synthetic builders.

## Baseline (forms 11-20 with the code of #1399)

Pages equal the official PDF in 8 of 10; form 14 has 4 instead of 3, form 15 has
3 instead of 2. Over forms 1-20 the lines that end where Hangul's do average
86 % a form.

## Problems found

1. Lines wrap where Hangul squeezes the spaces (minimum space, not read), and
   web syllables and brackets are narrower than Hangul's 1 em.
2. A narrow column puts two characters on a line, over its borders.
3. Table lines of 0.12 mm are antialiased over two pixels: gray, not black.
4. A row whose text fits the page, but whose blank rest does not, is split.
5. Cell text: right margins and list margins not read, paragraph spacing
   ignored, letter spacing after the last character counted, justified lines
   with a manual break stretched.
6. Borders set on a cell zone are dropped.

## Plan (parallel agents, one worktree each, merged into this branch)

- [x] A. Minimum space and widths
- [x] B. Narrow cells, justification, spacing in cells
- [x] C. Borders, row flow, cell zones
- [x] D. Integrate and measure forms 1-20 again
- [x] E. Self-review, PR

## Review

- Pages equal the official PDFs in 20 of 20 forms (was 18). Lines that end where
  Hangul's do average 98 % a form. The second number also has the app's own face
  for 돋움체 loaded, which the first measuring page did not.
- Forms 21-30, not used for any fix: 9 of 10 pages equal, lines average 97 %.
  Form 22 has 6 pages instead of 4; its rows come out too high (round 3).
- Found while integrating: two agents each left the letter spacing after the
  last character out of the fit, one in the cell and one in `layoutBlock`, so it
  counted twice. It is now only in `layoutBlock`.
- Not done:
  - Form 18: the `)` of the phone line wraps. The file stores that row 10 px
    wider than the table, and we put every row on one grid.
  - A floating table still takes its own line (form 02's stamp box).
  - The outer margin above a table is ignored (1.5-3.5 px).
  - The Latin break unit and the fixed-width space are not read.
