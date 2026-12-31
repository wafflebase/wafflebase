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

By a score of page count, line breaks and places (0 to 100), 366 of the 536
documents import better than before by more than a point, 169 within one and 1
worse. None that had the page count of the PDF lost it.

### Lines against the record of Hangul

Many files record where Hangul ended each line. The import puts 12,971 of 13,367
such line ends (97 %) where the record has them. In 3,554 of these the PDF has
another one, so a line score against the PDF counts them as wrong: the PDF was
made with other fonts than the file. 70 (0.5 %) are where the file and the PDF
agree and the import does not; on the way they were 175, and in the HWPX files
alone 1,277 before this work.

Rules for where a line may break took the first part (`docs-hwp-import.md`,
"Where a line ends"). For the rest there is no rule to find in the widths: Hangul
takes a line that is 0.3 px too long and refuses another that is 0.1 px too long,
with the same face and size. So the import asks the record
(`import/hwp/recorded-lines.ts`): where the right edge of a paragraph moved by up
to 1 px gives the recorded lines, it moves. (The limit was 0.5 px at first; 1 px
gave 20 more lines as recorded and made no document worse.) With it came the exact width of the
text: A4 is 793.7 px and our paper 794, which gave every line 0.3 px too much.

Of the 70, 38 are in paragraphs that no single edge gives the recorded lines, 27
need more than 1 px, and the rest depend on the font of the reader or were not
found again. One cause was a fault of its own: a paragraph in English was drawn
in the Korean face where the file names Calibri. It now has the Latin face.

The first counts covered the HWP5 files only: the script that read the records
skipped the 243 HWPX ones. By those counts the exact width looked like a draw (13
fixed, 10 broken) and was dropped; the HWPX files have it 53 to 18.

### Where the text stands

The scores compare the middle of the line box, so they never saw where in it the
text is. Compared by the baselines of 29,932 lines in the exported and the
official PDFs:

| | Before | Now |
|---|---|---|
| Press releases, first set: median offset, lines within 2 px | 6.1 px, 37 % | 0.6 px, 92 % |
| Press releases, second set | 6.0 px, 34 % | 0.6 px, 84 % |
| Forms | 0.1 px, 97 % | 0.1 px, 97 % |

With that offset gone, what was left showed two more faults: logos in the top
margin pushed the page down (5 documents), and pictures that fill a cell were
lost without a notice (34 documents, most of them letterheads). Some 17 official
PDFs are off by 13 to 19 px both ways at once: their printer's margin, not ours.

### Lines without a rule

Looked at without result:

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
