# Lessons: official forms in dark mode and in search

- Inverting only the text color is not enough for a form: its grey cells, blue
  notes and pictures are made for white paper too. The page has to change.
- White paper in a dark window can glare. Look at brightness as well as contrast,
  and tone the page as a whole: changing only its background leaves white cells
  and pictures behind.
- The docs theme is one global for every mounted editor. A per-document choice
  has to be put back after the frame, not stored in the global.
- A deploy with `keep_files` never deletes, so a page written per record needs
  its own removal, or it stays up without its scripts.

## Self-review rounds

- Round 1: blocked on test adequacy (no test of the thumbnail id check); added.
  Also fixed from its minor findings: daily rebuilds used up the kept builds, and
  the retries were shorter than the rate window of the API.
- Round 2: blocked on security: page files were written without the containment
  check of `comparePages()`, and the scheduled run did not check that its commit is
  still on main. Both fixed.
- Round 3 (the last): blocked on a listing walk that could end early and so remove
  live pages (fixed: it throws), and on tests of the plugin hook and the scheduled
  commit (added). It also repeated round 2's finding on the scheduled commit,
  which was already fixed. These fixes have had no further round.
