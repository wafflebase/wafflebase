# HWP import fidelity — lessons

- Compare an import against rhwp (`rhwp dump`, `dump-pages`, `export-svg`)
  before guessing: the visible header in Hangul was not the one the
  importer chose, which no amount of layout tuning would have fixed.
- HWP header/footer controls accumulate: a later control of the same
  apply kind replaces the earlier from its page on.
- Measure before fixing a suspected cause: the font-width theory looked
  obvious from a screenshot but was wrong; layout simulation with real
  widths showed the overflow came from table row heights.
- rhwp `dump` prints raw stored HWP5 paragraph values (2× HWPUNIT);
  compare against `dump-pages` or the SVG, not `dump`.
- Parallel worktree agents start from `main`, not the current branch;
  tell them to fast-forward to the feature branch first.
