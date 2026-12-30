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

## Result

| | Before | After |
|---|---|---|
| Import: page count of the PDF, public documents | 189 of 377 | 328 of 377 |
| of these the 136 set aside | 71 | 116 |
| Import: page count of the PDF, forms | 157 of 159 | 157 of 159 |
| HWPX export, imported again: same page count, public documents | 362 of 377 | 375 of 377 |
| HWPX export, forms | 157 of 159 | 159 of 159 |

By a score of page count, line breaks and places, 342 of the 536 documents
import better than before, 180 the same and 14 worse. Four of the 14 had the
page count of the PDF and now have a page too many.

## Left over

- The page counts still off are nearly all one page too many, from a line that
  wraps where a word is a fraction of a point too wide.
- Landscape sections in a portrait document (one page setup per document).
- Tables and text boxes in front of, behind or beside text take room.
- Text beside a footer's logo: the page number stands below it, not next to it.
