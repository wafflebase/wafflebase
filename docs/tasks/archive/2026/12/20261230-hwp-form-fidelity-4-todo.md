# HWP form fidelity, rounds 7 to 10 (forms 61-100)

Goal: statutory forms from law.go.kr, imported from HWP, break pages and lines
where the official PDF does. Ten more forms a round: measure, fix, measure all
again. The files stay out of the repository; tests build their own input.

Builds on `20261230-hwp-form-fidelity-3`.

## Found and fixed

- [x] 자간 is a percent of the glyph before 장평: `base × (장평 + 자간)` (52, 67, 70)
- [x] Spaces beside a treat-as-char table made lines of their own (68: 7 pages
      for 5)
- [x] A row that adds nothing to the merged cells over it got 20 px (70)
- [x] The caret paragraph after a last table opened a page where the bottom
      margin is lower than a line (65)
- [x] A table whose last row ends past the paper by less than its bottom padding
      was split (62)
- [x] A cell without a border fill took the lines of the table (72)
- [x] A table wider than the text was narrowed into it (14, 18, 47, 86, 89)
- [x] `▪` was under half an em wide (82)
- [x] Bold syllables of the 한양 faces are 1.05 em, so titles came out narrow
      (32 forms); those of 함초롬돋움 are 0.97 em (98)
- [x] 자간 took a percent of an em, not of the glyph, off marks and digits of
      faces whose widths are not known (100)
- [x] HWPX export still divided 자간 by 장평

## From the reviews of rounds 2 to 6

- [x] The SVG preview of the MCP server drew boxed numbers as digits
- [x] PDF export drew the middle dot with another glyph
- [x] The last 200 cell zones count, not the first
- [x] A slanted double line lost its second stroke
- [x] Spaces before a tab were let in squeezed but not narrowed, and others were
      narrowed by the letter spacing the line leaves out as well
- [x] A heading stayed behind when its table's first row moved whole
- Left: a zone's border may be drawn over by a neighbour that spans its end,
  because a side of a cell has one line.

## Measured

Page counts: forms 61-70 7/10 before, 90/90 of all after. Lines that break where
Hangul breaks them: 99.0 % on average over the 90 forms. Forms 91-100, unseen:
10/10 pages, 96.9 % of lines. All 100 after: 100/100 and 98.9 %.

## Left

- Tab stops of Hangul are not imported (4 of the 90 forms have a tab; 88 shows it).
- 02 (−9 %, 97 %) and 05 lost a line each to the 자간 rule, which 900 other
  syllables of the official PDFs follow.
- A centred table wider than the text hangs over both margins in Hangul, over
  the right one only here.
- Marks and digits of the 바탕 faces have web widths: too few of them in the
  forms to read theirs. The paper size line of 100 wraps for it.
- `‣` is smaller than in Hangul (95).
- Text beside a floating table goes below it (02, 70).

## Ship

- [x] Self-review, PR (one with rounds 3 to 6)
