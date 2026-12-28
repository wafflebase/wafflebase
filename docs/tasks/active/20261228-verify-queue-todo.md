# Queue local verify runs

## Problem

Several sessions work in this repository on one machine, each in its own
worktree. Every `verify:fast` / `verify:self` starts a test runner that takes
all cores but one, so a few at once starve each other and tests that are slow
on their own cross Vitest's 5 s limit. Past sessions recorded 320 Vitest and
53 Jest timeouts that a re-run on an idle machine did not show.

Measured on a 10-core M1 Max, the slow tests next to N full background runs:

| Background runs | Workers per run | Result |
|---|---|---|
| 0 | default (9) | all pass, slowest about 3.2 s |
| 3 | default (9) | all pass, slowest 4.3 s |
| 4 | default (9) | 8 failures: 5 timeouts, 3 ReDoS growth checks |

## Plan

- [x] `scripts/verify-queue.mjs`: one local verify run at a time per machine,
      with tests in `scripts/test/verify-queue.test.mjs`
- [x] Put `verify:fast` and `verify:self` behind it; hooks stay as they are
- [x] Longer limit for tests that take over 0.5 s alone and have timed out
- [x] `markdown-importer-redos`: compare CPU time, not elapsed time
- [x] Docs: harness-engineering.md, scripts/README.md, CLAUDE.md, ship-pr
- [x] Repeat the four-run load with the change

## Decisions

- The lock is a listening port on 127.0.0.1. The kernel frees it when the
  holder dies, `kill -9` included, so there is no stale lock to detect. Lock
  files need a liveness check, and removing a stale one races.
- It wraps the package scripts, not the git hooks, so a direct
  `pnpm verify:fast` waits too.
- CI runs the command directly: each job has its own machine.
- The holder drops `VITEST_MAX_WORKERS`. That cap is for runs that share the
  machine; a queued run has its turn alone.
- The ReDoS suite asserts how time grows with input size, so a longer limit
  cannot help it. Under 40 busy processes the elapsed clock failed 4 to 8 of
  24 cases in each of 4 runs; the thread's CPU time failed none in 5.
- No global `testTimeout`: it would also hide a hang in every fast test.

## Review

- Four-run load, limits raised but clock unchanged: the timeouts are gone (six
  tests passed after more than 5 s) and one ReDoS case failed. That run is
  what showed the clock was a second cause.
- Not covered: a test run started by hand does not queue, Jest has no
  environment cap, and an iOS simulator boot can load the machine by itself.
