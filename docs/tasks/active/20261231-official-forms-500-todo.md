# Official forms: 500 more in rounds of about 50

Grow the gallery of Korean public forms from 59 to about 560, ten rounds of
about 50, and fix what each round shows about the importer and the tools.
Follows [the first 50](20261231-official-forms-50-todo.md).

## What a round is

1. Take the next forms of the hand-picked pool (741 forms, by theme).
2. Download HWP and PDF from law.go.kr. Drop a form that has no PDF to compare
   with, changes in a promulgated amendment, or that only an
   office, hospital or institution writes.
3. Convert, compare with the official PDF, hold forms whose page count differs.
4. Write card and field list; every answer is checked on the filled page.
5. Independent review against the form's text; fix; build again.
6. Publish one form, verify, publish the rest, compare listings before/after.

The forms, tools and per-round reports live outside the repository
(`form-packages-next/`, `form-packages-rounds/`): packages are data in
object storage, not code.

## Rounds

- [x] Round 1: 50 published 2026-12-31; 0 existing listings changed, 109 public
- [x] Round 2: 46 published 2026-12-31; 0 changed, 155 public
- [x] Round 3: 44 published 2026-12-31; 0 changed, 199 public
- [x] Round 4: 52 published 2026-12-31; 0 changed, 251 public
- [x] Round 5: 66 published 2026-12-31; 0 changed, 317 public
- [x] Round 6: 67 published 2027-01-01; 0 changed, 384 public. The general VAT
  return is held: its page 1 borders were moved, ask before publishing.
- [x] Round 7: 92 published 2027-01-01; 0 changed, 476 public
- [ ] 2 forms of round 4 wait for the printed-address fix to be deployed
- [x] Round 8: 65 published 2027-01-01; 0 changed, 541 public
- [x] Round 9: 20 published 2027-01-01; 0 changed, 561 public
- [x] Round 10: 21 published 2027-01-01; 0 changed, 582 public. 523 new in all.
- [ ] Forms held for an amendment in force 2027-01-01 or 2027-05
- [ ] Forms held for an importer fix (two-column cells, inline boxes, blank
      last page): 20 taken up again in round 7

## Improvements to the code (one PR)

Import, filling and export are improved within the rounds and collected in one
pull request (branch `official-forms-fidelity`).

- [x] HWP import: text in columns in a cell, tables side by side, blank last
      pages, simple drawings in Node, cell pictures placed from the paper,
      symbols, list numbers behind plain paragraphs
- [x] PDF: no reference to a font that is not embedded, arrowheads, ticks,
      middle dots, wide Latin letters
- [x] Fill: numbers and words kept whole, answers in inner tables, printed
      words keep their place, `atLeastOne`
- [x] DOCX: page counts, line breaks, column widths, table lines
- [x] Checks: a printed address is not an external asset, 주민센터 and
      주민등록주소지 are not resident numbers
- [ ] Open exported DOCX files in Word (not installed where this was made)
- [ ] After the deploy: publish the two held job forms

## Review

- One review round with three independent readers; nine findings fixed, each
  with a test that failed first. What stays open is in the pull request.
- Code review on the pull request: 14 minor findings, 12 fixed with a test each.
  Left: two lists that start at the same number count as one, and a dot leader
  that changes its formatting midway. All 583 packages import and fill the same
  after the fixes; of the 43 whose DOCX changed none has more pages.
- 552 packages compared with `main`: page counts of blank and filled PDFs the
  same, no fill refused. Of 62 filled forms, DOCX adds a page in 3 (59 before).
- 2027-01-01: law.go.kr shows no newer file for the 482 forms of rounds 1-8.
  Rules in force from that day may appear there later; look again.
- Faults of live forms are listed outside the repository (`LIVE-FIXES.md`).
  Correcting a live listing needs the maintainer's word.
