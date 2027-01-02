# Lessons: import, filling, export and editing of official forms

**Created**: 2027-01-02

- What people mend by hand in hundreds of forms is a list of missing features.
  `modifications` in provenance.json, counted over 450 forms, ranked the work.
- `hangulWidths: false` was written by hand to give Latin answers their own
  widths, and also turned off what made the editor and the PDF agree. A flag
  whose `false` means something must survive the store as `false`.
- A preview picture of a document is a copy of what is typed in it. Anything
  that turns it off has to fail closed: unknown is not "no form".
- Measure an automatic edit and take it back when a printed word moved. It let
  the rules for blanks be simple, and no form of 300 changed.
- A `beforeEach(() => mock.mockReset())` returns the mock, and Vitest calls what
  a hook returns as its clean-up. Use braces.
- Comparing hashes of layouts flags differences of 1e-14 px: on a mismatch,
  compare the numbers before looking for a cause.
