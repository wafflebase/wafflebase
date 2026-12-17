# Lessons: workspace settings width

- A sticky strip inside a measured container inherits the measure; a rule
  that stops mid-pane reads as "this page is narrow" more than the gap
  itself. Put pinned strips outside the measure.
- When widening a page, cap prose separately: the table wants width, the
  description wants a reading measure.
- A fresh worktree has no package `dist/`: build core, docs, sheets and
  slides before the first commit, or verify:fast fails on missing modules.
- Under load (another repo's suite running), notes and the frontend loader
  test flaked; both passed alone. Rerun in isolation before blaming the diff.
