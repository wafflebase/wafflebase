# HWP import and HWPX / PDF export on public documents

Goal: Hangul documents of public institutions (press releases, notices) import
and export as well as the statutory forms of `20261230-hwp-form-fidelity-*`,
without making those forms, or documents not from Hangul, worse.

Measured on 377 documents that come with the institution's own PDF, and 159
forms. 136 of the 377 (`hold`) were looked at by nobody and measured last. The
files stay out of the repository; tests build their own input.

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
- [ ] Import: line breaks and widths
- [ ] Import: floating objects and text boxes
- [ ] Import: vertical layout, page breaks, tables
- [ ] Integrate, measure everything again
- [ ] Self-review, two PRs: exports, then import
