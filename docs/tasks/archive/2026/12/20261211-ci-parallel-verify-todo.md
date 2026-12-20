# Cut CI wall time: split verify-self and verify-browser

Design doc: [harness-engineering.md](../../../../design/agent-pipeline/harness-engineering.md)

The `verify-self` job runs 33 lanes one after another on one runner
(~1190s on main), and `frontend:test` alone is ~500s of it — mostly per-file
jsdom setup and import, not tests. `verify-browser` (~610–760s) is next.
Every other job finishes well inside both, so these two set CI wait time.

Measured on runs 48713244674 (main), 48710305400, 48703759899.

## Plan

- [x] A. Split `verify-self` into parallel CI jobs by lane group; shard
      `frontend:test` with `vitest --shard`; keep the required check name
      `verify-self (22.x)` via an aggregator job; move the tolerated backend
      coverage step off the critical path.
- [x] B. Split `verify-browser` into visual / interaction jobs; keep the
      required check name `verify-browser (22.x)`.
- [x] C. Run frontend unit tests that never touch the DOM under the `node`
      environment instead of jsdom.
- [x] Integrate, run `pnpm verify:fast` and the lane tests, push, open PR,
      compare CI timings with the baseline above. (#1272)

## Review

- `verify-self` is now `verify-self-lanes` (packages, misc, frontend-test
  x3) plus a `verify-self (22.x)` aggregator that merges the lane reports.
  Estimated longest job ~330s, down from ~1190s. No group set = old behavior.
- `verify-browser` is now visual / interaction+hunt-oracles shards plus a
  `verify-browser (22.x)` aggregator. Estimated ~355s, down from ~610–760s.
- Backend coverage moved to its own tolerated `backend-coverage` job.
  Dropped the agent's `after_n_builds: 2` in codecov.yml: a failed backend
  upload would have suppressed the whole report.
- 231 frontend test files marked `// @vitest-environment dom-free`; suite
  134s → 112s locally at 4 workers.
- Local: script tests 479 pass / 0 fail; frontend 543 files pass; backend
  193 suites pass (after `prisma generate`); actionlint clean apart from a
  pre-existing SC2016 note. Real CI timings to be confirmed on the PR.
