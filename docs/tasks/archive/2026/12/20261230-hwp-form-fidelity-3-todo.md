# HWP import: statutory form fidelity, rounds 3 to 6

Round 2 fixed line wrapping on forms 1-20. Round 3 fixes what forms 21-30 showed,
round 4 what forms 31-40 did, round 5 what forms 41-50 did,
round 6 what forms 51-60 did. The files are not committed; tests use the
synthetic builders.

## Baseline

- Forms 21-30 with the code of round 2: pages equal the official PDF in 9 of 10
  (form 22: 6 instead of 4), lines that end where Hangul's do average 97 %.
- Forms 31-40 with the code of round 3, before any fix for them: 10 of 10 pages
  equal, lines average 98 %.
- Forms 41-50 with the code of round 4: 8 of 10 pages equal, lines average 99 %.
- Forms 51-60 with the code of round 5: 10 of 10 pages equal, lines average 97 %.

## Problems found

1. Rows without a stored height, or that only a merged cell gives a height, and
   line pitch below the font size came out too high.
2. Outer margins of tables, and the top and bottom margins of later sections,
   were not read.
3. Digits, marks and units of 돋움, 돋움체 and 맑은 고딕 had web widths.
4. Boxed and two-digit circled numbers were tofu; arrows half as large.
5. Runs of trailing spaces, the fixed-width space and the Latin break unit were
   read wrong or not at all.
6. `underlineColor` was ignored in table cells and PDF export.
7. A table was as wide as most of its rows. Hangul stretches every row to the
   widest: the stored width equals the widest row in 85 of 86 tables.
8. A table after text took the first-line indent of its paragraph.
9. A line could not end between a blank to fill in (`____`) and a bracket, so
   form 42 had a page more.
10. A table Hangul lets run 82 px into the bottom margin was split (form 50): the
    limit was half the margin. It is now the paper and the footer.
11. The letter spacing left out at the end of a line was that of the space after
    its last character (form 56), and a line 0.03 px too full was broken.
12. A word longer than its cell was cut inside instead of before its bracket
    (form 52).

## Plan

- [x] A. Rows, table margins, section margins (agent)
- [x] B. Glyphs, widths, spaces, break unit, underline colour (agent)
- [x] C. Integrate over round 2, measure forms 1-30
- [x] D. Measure forms 31-40, fix 7, 8 and the circled numbers, measure 1-40
- [x] E. Measure forms 41-50, fix 9 and 10, measure 1-50
- [x] F. Measure forms 51-60, fix 11 and 12, measure 1-60
- [x] G. Self-review, PR (one with rounds 7 to 10)

## Review

- Pages equal the official PDFs in 60 of 60 forms.
- Lines that end where Hangul's do average 99 % a form. Most of the rest is how
  the measuring script compares `㎡`, `㊞` and circled numbers.
- Not done:
  - Paragraphs with an outline number lose it (form 35's `1.`).
  - A few lines about 1 px too wide still wrap (forms 21, 46, 58).
  - An underline runs on under the space a justified line ends with (form 31).
  - A floating table still takes its own line (form 02's stamp box).
  - HWPX export keeps one section, so later margins are reported, not written.
  - HWPX stores an overlapped number as plain digits; it imports as text.
  - Not checked: `verify:browser:docker`, PDF export of real forms, phones.
