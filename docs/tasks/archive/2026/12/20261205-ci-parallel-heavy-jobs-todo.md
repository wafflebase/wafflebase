# CI: Parallel Heavy Jobs + One Coverage Pass — Task Tracking

A PR's CI takes 22–26 minutes and a `main` push 29–34. Measured on runs
47461944569 (main push) and 47469669820 (PR):

- The critical path is `changes` → `verify-self` (15–20 min) →
  `verify-browser` (10–12 min). `verify-browser`, `verify-integration` and
  `verify-backend-image` all `needs: verify-self`, so they wait for it even
  though none of them reads anything it produces.
- After `verify:self`, four coverage steps re-run the sheets, cli, docs and
  backend suites that the lanes just ran (~2.5 min).

## Plan

- [x] Measure job, step and lane durations from recent runs
- [x] Drop `verify-self` from the heavy jobs' `needs`; keep `!cancelled()` so
      the matrix always expands and the required `(22.x)` names report
- [x] Add a `coverageCmd` to the sheets/docs/cli check lanes;
      `verify-self.mjs` uses it when `WAFFLEBASE_COVERAGE=1`. Backend keeps its
      own `continue-on-error` coverage step (self-review round 2)
- [x] `ci.yml`: set `WAFFLEBASE_COVERAGE` when `heavy`; the sheets/docs/cli
      coverage steps collect only what a filtered lane left missing, so Codecov
      still receives all four reports
- [x] Pin both in `scripts/test/ci-workflow.test.mjs` and
      `scripts/test/verify-self-lanes.test.mjs`
- [x] Update `docs/design/agent-pipeline/harness-engineering.md`
- [x] `pnpm verify:fast`; run the coverage-mode lane commands locally
- [x] PR, then compare the PR's CI wall clock against the baseline above

## Expected

PR critical path ≈ max(`verify-self` − 2.5 min, `verify-browser`) instead of
their sum: roughly 26 → 15 min.

## Review

PR #1253, CI run 47485927676: a full suite, since the PR changes CI config.

- **14.2 min** wall clock, against 33.5 min for the last full run on `main`
  (47461944569) and 22–26 min for filtered PR runs.
- Every heavy job started at 0.4 min, right after `changes`.
- `verify-self` took 11.4 min and `verify-browser` 13.8 min. The browser job is
  now the critical path, which is follow-up 5 (split visual and hunt-oracles).
- The sheets/cli/docs `Collect coverage` steps were skipped because their lanes
  wrote the reports. Backend's own step ran in 42s.

Follow-ups (not in this PR): split the `verify-self` lanes across jobs
(`frontend:test` ~441s), split the browser job.
