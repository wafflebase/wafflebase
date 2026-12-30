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
| Import: page count of the PDF, public documents | 189 of 377 | 370 of 377 |
| of these the 136 set aside | 71 | 135 |
| Import: page count of the PDF, forms | 157 of 159 | 159 of 159 |
| HWPX export, imported again: same page count, public documents | 362 of 377 | 375 of 377 |
| HWPX export, forms | 157 of 159 | 159 of 159 |
| PDF export: page count of the editor, all documents | 1 failed | 536 of 536 |

By a score of page count, line breaks and places (0 to 100), 359 of the 536
documents import better than before by more than a point, 169 within one and 8
worse. None that had the page count of the PDF lost it.

## Left over

- 7 public page counts are still off. Five are of the model: footnotes at the
  end of the document, and sections with their own margins or orientation. One
  has a table in front of the text beside pictures, and one a paragraph that
  Hangul recorded 40 px lower than its own rules place it.
- The documents that got worse keep their page count. Known causes: a line that
  Hangul moves on for 0.05 px, 300 spaces behind a table that it wraps into a
  line of their own, and room for a footnote on its page.
- A sheet is whole px, so A4 gives a line 0.3 px too much. Taking that off the
  margins makes more lines right and still costs four page counts: left as it is.
- Footnotes stand at the end of the document, which can take a page more.
- Labels of a picture in front of the text: a group with a text box becomes a
  table and takes the room of the picture. Drawing only the picture over the
  text hid the label and part of a line under it, so it was not kept.
- Landscape sections in a portrait document (one page setup per document).
- Tables and text boxes in front of, behind or beside text take room.
- Text beside a footer's logo: the page number stands below it, not next to it.
