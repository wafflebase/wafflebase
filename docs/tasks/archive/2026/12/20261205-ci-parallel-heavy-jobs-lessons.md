# CI: Parallel Heavy Jobs + One Coverage Pass — Lessons

- **Sum the lane reports before tuning a lane.** The per-lane durations in
  `ci-lane-reports` added up to the `Verify Self-Contained Lane` step time, which
  showed the lanes run strictly one after another. That made the job graph,
  not any single suite, the first thing to fix.
- **Moving coverage into a filtered lane can drop a report.** A lane filtered
  out by `changed-areas` produces no `lcov.info`, while Codecov reads a missing
  flag as a coverage drop. Keep a fallback step that collects only the reports
  the lanes did not write.

## Self-review log

- Round 1 (first attempt failed on infra, re-run `--fresh`): correctness and
  blast-radius blocked on the backend lane making `jest --coverage` a verdict
  that its old `continue-on-error` step never was. Fixed: the lane runs
  `test:cov || test`, so only the plain suite decides it. Also made the
  `needs`-edge guard read block-sequence `needs:`.
- Round 2: correctness blocked on `test:cov || test` silently retrying a flaky
  backend test until it passes. Agreed; backend left the coverage lanes and
  keeps its original tolerated coverage step. Lesson: a fallback that re-runs
  tests on failure is a retry, whatever it is named for.
- Round 3 (the bound): test-adequacy blocked on the `WAFFLEBASE_COVERAGE`
  switch never being executed by a test. Fixed: the switch is one
  `laneCommand()`, `--print-lanes` reports its result as `run`, and the lane
  test runs it with the variable on and off (a mutation that ignores the
  variable fails it). Not re-reviewed: a fourth round needs `--force`.
