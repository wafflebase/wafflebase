# HWP import: statutory form fidelity, round 2 — lessons

- Measure on forms the fixes have not seen. Round 1 was 10 of 10 on its own
  forms and 8 of 10 on the next ten.
- A measuring page must load every face the app loads. Without the 돋움체 face
  the same code scored 92 % instead of 97 %.
- When a number falls after a fix, look for the error the old bug was hiding:
  the right list indent lowered form 02 until the syllable widths were right.
- Agents working apart can fix one cause twice. Read the merged code path for
  each rule both of them touched; the tests of both passed with it doubled.
- "The import is wrong" and "the painting is wrong" look the same on screen.
  Comparing the model's border segments with the PDF's first showed that pale
  lines were a painting problem.

## Self-review

- A new worktree has no `scripts/agent/node_modules`: every lens fails with
  "Cannot find package" until `npm ci` there. That round reviewed nothing.
- Round 1 (`d92f2774e`), fixed: `withHangulWidth` divided by zero for a piece of
  only spaces, so its line had NaN widths. 3831 tests and 20 of 20 page counts
  had not shown it; lines of five forms got better with the fix. Also a later
  cell zone's fill lost to an earlier one, and the widened clips had no test.
- Round 1, rebutted twice and then fixed: docs previews drew no letter spacing,
  and the changed space of 맑은 고딕 turned the HWPX space flag for some older runs.
- Self-review, round 3 of 3 (`6b27467e1`) still found two: the start of a table row
  counted a Hangul row as splittable where pagination no longer splits it, and
  the export read the spaces of older documents by the new widths. Both are
  fixed with tests; no fourth round was run.
- I had argued against the second because it changed the result only at a letter
  spacing of -43 % or less. A reviewer does not accept "rare", and the fix was
  smaller than the argument.
- When a rule moves from one layout to another, search for the other places that
  test the same `cellLayout`.
