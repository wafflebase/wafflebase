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
- A hook that decides a feature for every document (previews) must survive a
  page newer than its server: a route that is not there yet answers 404.

## Self review

- Round 1: blocked on previews of every doc hanging on the new endpoint, and on
  the untested take-back of `prepareForm`. Mended both (404 is "no form"; tests
  that fail without each guard), and of the smaller ones: a list that is not
  valid answers 500, `hangulWidths: false` in the clipboard, ids of added lines,
  the share link's preview guard, missing tests, a user guide page.
- Not taken: `picturesBelow` lost in a nested call (`isEmpty` lets only
  paragraphs of text there, which hold no picture); the width in
  `scrollToPosition` (the same measure as the three others in `editor.ts`).
- UI check (`harden`, `clarify`, 393 px, keyboard alone): nothing blocking.
  Mended a refused answer left behind unseen, focus lost by buttons that go
  away, a date typed in part clearing the blank, and a viewer's "Fill in form".
- Round 2: mended a 404 taken for "no form" whatever its reason (only a missing
  route is), `hangulWidths: false` unseen by the PDF fonts, a queued write
  reported as done, a duplicate id taken for a free one, and tests that were
  missing. Disputed: previews waiting for the field list, the picture of a
  template that is published, and "the code does not exist", which it does.
- Round 3, the last: mended a date typed in part that emptied its blank when the
  panel closed (the guard sat in the input and not in the hook that writes), a
  failed field list asked for again each minute, a table's id taken for a free
  one, and a test of the header button. A carried finding on the 404 describes
  the code before round 2. What is left is in the PR as known limits.
- CodeRabbit, 19 findings: 18 mended. The one that mattered: an answer being
  typed was lost when the page was left, since the editor is disposed before the
  panel's passive cleanup. The test of closing the panel had passed, as it had no
  editor that goes first. Left: the long word in the todo.
