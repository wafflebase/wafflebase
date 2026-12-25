# Improve DOCX import and compare its pages with Word's

Two parts, landing in one PR: a local tool that compares our pages with the
PDFs Word makes, and importer fixes for what a 100-file corpus showed was lost
or laid out wrongly. The corpus is third-party and stays out of the repository.

## Comparison tool

- [x] `pnpm frontend compare:docx` (`packages/frontend/scripts/compare-docx.mjs`)
- [x] Share the pixel comparison with `compare:pptx`; its scores are unchanged
- [x] Calibrate on known offsets, a missing page and a wrong document
- [x] Import and paint all 100 corpus files without an error

## Import fixes

- [x] "At least" line spacing and row heights are minimums (2,823 paragraphs
      had a different line height before)
- [x] The header and footer Word shows, at its distance from the page edge,
      with live page numbers
- [x] Page breaks, section breaks, footnotes and endnotes, symbols,
      non-breaking hyphens, hidden text, pattern shading
- [x] Floating and VML pictures, text boxes
- [x] Tall headers and footers push the body, on screen and in exports
- [x] Compare importer output before and after on the whole corpus
- [x] Landscape pages: they opened as portrait, and were exported so
- [x] Self-review (rounds in the lessons file)

## Not done here

- No Word PDFs exist yet, so how close the pages are to Word is not measured.
  Making them for a first set of documents gives the baseline.
- Right indent, stored tab stops, table-style cell margins, paragraph borders,
  columns, conditional table styles: the document model has no field for them.
- Positions and wrapping of floating objects, and vector shapes: a page made
  only of shapes comes out blank.
