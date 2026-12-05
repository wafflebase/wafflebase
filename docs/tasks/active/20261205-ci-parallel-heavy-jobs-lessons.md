# CI: Parallel Heavy Jobs + One Coverage Pass — Lessons

- **Sum the lane reports before tuning a lane.** The per-lane durations in
  `ci-lane-reports` added up to the `Verify Self-Contained Lane` step time, which
  showed the lanes run strictly one after another. That made the job graph,
  not any single suite, the first thing to fix.
- **Moving coverage into a filtered lane can drop a report.** A lane filtered
  out by `changed-areas` produces no `lcov.info`, while Codecov reads a missing
  flag as a coverage drop. Keep a fallback step that collects only the reports
  the lanes did not write.
