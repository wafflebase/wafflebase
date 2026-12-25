# Compare imported DOCX pages with Word's

The import fidelity work compared documents with their XML, which says nothing
about how a page looks. This adds a local tool that compares our pages with the
PDFs Word makes. The importer is not changed here.

## Tasks

- [x] `pnpm frontend compare:docx` (`packages/frontend/scripts/compare-docx.mjs`)
- [x] Share the pixel comparison with `compare:pptx`; its scores are unchanged
- [x] Calibrate on known offsets, a missing page and a wrong document
- [x] Import and paint all 100 corpus files without an error
- [ ] Get Word PDFs for a first set of documents
- [ ] Record the baseline and rank the causes
