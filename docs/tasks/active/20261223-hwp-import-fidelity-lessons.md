# HWP import fidelity — lessons

- Compare an import against rhwp (`rhwp dump`, `dump-pages`, `export-svg`)
  before guessing: the visible header in Hangul was not the one the
  importer chose, which no amount of layout tuning would have fixed.
- HWP header/footer controls accumulate: a later control of the same
  apply kind replaces the earlier from its page on.
