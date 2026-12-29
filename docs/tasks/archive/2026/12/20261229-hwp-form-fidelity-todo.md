# HWP import: statutory form fidelity

Measured the ten most used statutory forms on law.go.kr (HWP 5) against the
official PDF of each: imported with `HwpImporter`, laid out and painted by the
editor in Chromium with the app's fonts. All ten import and keep their text,
but only 3 of 10 have the official page count. The files are not committed;
tests use the synthetic builders.

## Problems found

1. Blank pages: the empty paragraph appended after a trailing table, and the
   page break after a full-page table, do not fit on the page the table fills.
2. Line breaks: the paragraph shape's break rules (Latin and Hangul, by word
   or by character) are not read, and a word too wide for a narrow cell paints
   its last character in the next cell.
3. Table geometry: a small table inside a cell stretches to the cell's width;
   some column widths differ from Hangul's.
4. Diagonal cell borders are dropped without a notice; the seal character
   (PUA) paints as a box.
5. Tables end 1-12 px past the page in three forms. Measure again after 2 and 3.

## Plan (parallel agents, one worktree each, merged into this branch)

- [x] A. Pages: blank pages around full-page tables
- [x] B. Wrap: break rules and narrow cells
- [x] C. Tables: nested table width, column widths
- [x] D. Diagonal borders and the seal character
- [x] E. Integrate, measure the ten forms again, handle what is left of 5
- [x] F. Design doc, self-review, PR (#1399)

## Baseline (main at a2b36391b)

Pages, official → ours: 01 2→3, 02 1→2, 03 1→2, 04 1→1, 05 3→3, 06 2→2,
07 4→7, 08 1→2, 09 2→3, 10 2→3.

## Review

- Page counts equal the official PDFs in 10 of 10 forms (was 3). These are the
  forms the fixes were made against, so the number says nothing about others.
- Vertical table lines more than 2 px off: 208 → 2 of 344.
- Found while integrating:
  - Unequal cell margins were read as the larger of the two on both sides,
    which made each such row 1.9 px taller than Hangul's. Now the mean.
  - A treat-as-char table up to half the bottom margin taller than the page is
    no longer split. The body clip and the caret follow it into the margin.
- Not done:
  - A floating table still takes its own line (form 02's stamp box).
  - Hangul's minimum-space squeeze, so some lines wrap a word early or late.
  - A justified line ended by a line break is stretched (form 09, page 2).
  - Diagonals set on a table zone are dropped without a notice.
