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

## Result

| | Before | After |
|---|---|---|
| Import: page count of the PDF, public documents | 189 of 377 | 372 of 377 |
| of these the 136 set aside | 71 | 135 |
| Import: page count of the PDF, forms | 157 of 159 | 159 of 159 |
| HWPX export, imported again: same page count, public documents | 362 of 377 | 377 of 377 |
| HWPX export, forms | 157 of 159 | 159 of 159 |
| PDF export: page count of the editor, all documents | 1 failed | 536 of 536 |

By a score of page count, line breaks and places (0 to 100), 359 of the 536
documents import better than before by more than a point, 170 within one and 7
worse. None that had the page count of the PDF lost it.

## Left over

- 5 public page counts are still off. For the first two causes there is a
  proposal, `docs/design/docs/docs-footnotes-sections.md`:
  - 156362343-1 and 156563973-1: footnotes stand at the end of the document.
    Both are right with the notes left out.
  - 156305254-1: one paper for the whole document. Its first 3 pages are
    portrait and 16 are landscape. Imported as landscape throughout, those 16
    come out as 16 and each starts where it does in the PDF.
  - 118500-1: a footnote for one page, and lines Hangul keeps by narrowing the
    letters, not only the spaces. No rule was found for it: 32 documents break
    a word that does not fit its line, 7 narrow one, and 3 do both.
  - 156481792-1: a table in front of the text stands beside the pictures of the
    next paragraph. The only one like it in the corpus; the two would have to
    overlap.
- The documents that got worse keep their page count. Known causes: a line that
  Hangul moves on for 0.05 px, 300 spaces behind a table that it wraps into a
  line of their own, and room for a footnote on its page.
- Footnotes stand at the end of the document, which can take a page more.
- Labels of a picture in front of the text: a group with a text box becomes a
  table and takes the room of the picture. Drawing only the picture over the
  text hid the label and part of a line under it, so it was not kept.
- Landscape sections in a portrait document (one page setup per document).
- Tables and text boxes in front of, behind or beside text take room.
- Text beside a footer's logo: the page number stands below it, not next to it.
