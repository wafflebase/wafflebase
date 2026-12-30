# HWP import and HWPX / PDF export on public documents

Goal: Hangul documents of public institutions (press releases, notices) import
and export as well as the statutory forms of `20261230-hwp-form-fidelity-*`,
without making those forms, or documents not from Hangul, worse.

Measured on 377 documents that come with the institution's own PDF, and 159
forms. 136 of the 377 (`hold`) were set aside to be measured only. That slipped
for at least seven of them, whose pages or scores were seen during the work; no
rule is known to come from one. The files stay out of the repository; tests build
their own input.

## Baseline (`9b328174c`)

| | Public documents | Forms |
|---|---|---|
| Import: page count of the PDF | 189 of 377 | 157 of 159 |
| Import: lines that are not lines of the PDF | 22 % | 2 % |
| HWPX export, imported again: same page count | 362 of 377 | 157 of 159 |
| PDF export | 1 fails, 16 MB on average | 8 MB for a page |

## Plan (parallel agents, one area each)

- [x] HWPX export: what a round trip loses
- [x] PDF export: failures, font subsets, what the pages lack
- [x] Import: line breaks and widths
- [x] Import: floating objects and text boxes
- [x] Import: vertical layout, page breaks, tables
- [x] Integrate, measure everything again
- [x] Self-review, two PRs: exports, then import
- [x] After the PRs: letter spacing in Hangul's steps, no kerning, widths of more
  symbols, columns of the text boxes in a group
- [x] Second pass over the 32 page counts still off: labels in text, blank rest
  of a last row, paragraphs kept on one line, boxes at the page end, drawings
  over empty cells and beside pictures
- [x] Third pass: the page count that was lost, margins below 0, a picture in a
  table of its own in a line, widths of more bullets, the line after a table
- [x] Third PR: footnotes on their page and landscape sections, with import,
  export and editing (`docs/design/docs/docs-footnotes-sections.md`)
- [x] Two reviews of it: 17 findings, 16 fixed, one a known limit (redo)
- [x] CodeRabbit's 12 findings on the first PR, answered in the third: 7 fixed
  as proposed, 1 in another way (the gap below a table leaves out the height of
  the font), 2 were gone already, 2 left:
  - A CFF font that can not be read fails when the glyphs used have gaps. pdf-lib
    has no place for it, and none of the fonts the app offers is one.
  - Letter spacing is measured by UTF-16 unit, so an emoji takes it twice. That
    is how all text is measured, slides too, and older than this work.

## Result

| | Before | After |
|---|---|---|
| Import: page count of the PDF, public documents | 189 of 377 | 377 of 377 |
| of these the 136 set aside | 71 | 136 |
| Import: page count of the PDF, forms | 157 of 159 | 159 of 159 |
| HWPX export, imported again: same page count, public documents | 362 of 377 | 377 of 377 |
| HWPX export, forms | 157 of 159 | 159 of 159 |
| PDF export: page count of the editor, all documents | 1 failed | 536 of 536 |

By a score of page count, line breaks and places (0 to 100), 361 of the 536
documents import better than before by more than a point, 170 within one and 5
worse. None that had the page count of the PDF lost it.

### Lines against the record of Hangul

Many files record where Hangul ended each line. Of 6,060 such line ends 5,823
(96 %) are where the import puts them. In 2,252 of these the PDF has another
one, so a line score against the PDF counts them as wrong: the PDF was made with
other fonts than the file. 65 (1.1 %) are where the file and the PDF agree and
the import does not.

They were 77. Counting which pairs of characters Hangul never breaks between, or
breaks where the import could not, found four rules, now in `docs-hwp-import.md`
("Where a line ends"). For what is left no rule was found. Many miss by 0.03 to
0.16 pt in 휴먼명조, 바탕 and 돋움, where Hangul goes both ways with the same face
and size: other widths, other roundings and other tolerances all get as many
wrong. The rest are far off in the record too, or have a character of unknown
width.

Tried and dropped:

- The exact paper width. A4 is 793.7 px and our paper 794, so body text has 22
  HWPUNIT (0.22 pt) too much room. Taking them off the right margin fixes 13 of
  the 65 and breaks 10 others, and four documents lose the page count of their
  PDF. Lines that are 4 to 30 HWPUNIT too long are taken by Hangul about as often
  as they are refused, whatever its version.
- What the lines that end early have in common. Of 5,147 lines that end before a
  syllable, 5.2 % had more than 60 HWPUNIT left for it. With another character
  shape at the break it is 3.1 %, with mixed sizes 1.9 %, between a digit and its
  counter none of 30.

## Left over

- The widths of KoPub돋움체 Light come from the recorded line ends of the only
  document that uses it, not from the font, and only for syllables, brackets
  and the reference mark. The other weights and KoPub바탕체 keep 1 em.
- The documents that got worse keep their page count. Known causes: a line that
  Hangul moves on for 0.05 px, and 300 spaces behind a table that it wraps into a
  line of their own (blanks behind text wrap since).
- Labels of a picture in front of the text: a group with a text box becomes a
  table and takes the room of the picture. Drawing only the picture over the
  text hid the label and part of a line under it, so it was not kept.
- Tables and text boxes in front of, behind or beside text take room.
- Text beside a footer's logo: the page number stands below it, not next to it.
