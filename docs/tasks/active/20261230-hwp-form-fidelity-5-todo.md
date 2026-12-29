# HWP form fidelity, round 11 (forms 101-119)

Goal: statutory forms from law.go.kr, imported from HWP, look like the official
PDF. Measure forms no fix has seen, fix what they show, measure all again. The
files stay out of the repository; tests build their own input.

Builds on `20261230-hwp-form-fidelity-4`.

## Found and fixed

- [x] Distributed text (배분) was justified, so labels stood at the left (118)
- [x] A justified line of one word did not reach the edge (108)
- [x] A fixed-width space ending a paragraph opened a line of its own (110)
- [x] Cells set to 한 줄로 입력 wrapped (04, 102: 35 cells in 5 forms)
- [x] Spaces before a table on its line were dropped with the place they gave it
      (71: 164 px)
- [x] A word longer than its line was cut run by run (05, 119)
- [x] Brackets of bold titles were wider than those of 한양견고딕 (10 forms)
- [x] Syllables of 함초롬바탕 are 0.97 em (112)

## From the reviews of rounds 3 to 10

- [x] The MCP preview drew the middle dot in a fallback face
- [x] Centred body text counted the letter spacing after its last character
- [x] The box of a boxed number was filled in outline mode
- [x] DOCX export and import of distributed text
- [x] A merged cell ending in the last row kept no text off the paper's edge, and
      the room above a table was that of the next page
- [x] A boxed number could be broken at a line end, and had a caret place inside;
      its square left its digits in the MCP preview (script, letter spacing, bidi)
- [x] Spaces in several runs gave up only the last run's share
- [x] HWPX export took half-em spaces for the font's own where they need no spacing
- [x] A table followed by text in a cell lost its line gap

## Measured

119 of 119 page counts equal. Lines that end where Hangul's do: 98.95 % on
average, no form worse. Forms 111-119, unseen: 9/9 pages.

New: where each word is painted, against the glyphs of the PDF. Of 29,322 words
904 (3.1 %) were more than 4 px off before the last five fixes, 661 (2.3 %)
after.

## Left

- Text beside a floating table goes below it (02, 70), which is a quarter of
  the words still off.
- A cell in 05 and 20 breaks `면적/(㎡)` although the word fits it.
- 11 wraps `[ ]보조` in cells where we fit it.
- An inline drawing between brackets is dropped (98), and an outline number (35).
- Tab stops of Hangul are not imported (45, 58, 66, 88).
- 46 has lines 24 px higher on page 2.

## Ship

- [ ] Self-review, PR
