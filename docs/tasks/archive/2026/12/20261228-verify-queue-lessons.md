# Lessons — queue local verify runs

- Many workers alone did not explain the failures: four runs of 9 workers on
  ordinary tests passed at load 104. It took tests that already use a large
  part of the 5 s limit. Reproduce with the tests that failed, not with a
  generic load.
- Read every failure message before naming the cause. "8 timeouts" was 5: the
  other 3 were timing assertions, which a longer limit does not touch.
- `process.cpuUsage()` counts the GC and JIT threads. It fixed the loaded case
  and broke an idle one; `process.threadCpuUsage()` holds in both.
- A background command ending in `git status` reports that command's exit code.
  The first commit had failed in the hook (stale `docs/dist` after switching
  to a newer `main`) and looked like it passed. Check `HEAD`, and chain on it.
- Renaming a package script: search `.github/` too. The agent harness test
  reads the `verify:fast` chain and is in no fast lane.
- Self-review round 1: 4 distinct blockers, all fixed — Node floor for
  `threadCpuUsage`, a growth check nothing proved could fail, unescaped socket
  text in the terminal, and the harness test reading the wrapped script.
- "This file already has a limit" was true of one test in `csv-doc-size`, not
  of the file, and the other tests timed out in the next loaded run. Check
  which test a limit is attached to.
- An iOS simulator booted by another session took load to 248 during a commit.
  The queue cannot help there; only the longer limits do.
- Self-review round 2: one blocker fixed (endless silent retry when the port is
  taken but hangs up), two disputed with evidence — the `threadCpuUsage`
  fallback already exists, and a quadratic regex takes 16.8 s at the suite's
  input size, so the 15 ms floor cannot hide one.
- Self-review round 3, the last: 2 blockers. The unbounded wait for a stuck
  holder is fixed after the round (30-minute limit, with a test), so no panel
  round has seen it. The ReDoS floor finding was overturned on rebuttal in the
  same round and raised again in other words; left as is.
- The test added to prove the ReDoS growth check did real quadratic work, 0.3 s
  here and over 5 s in CI, which runs with coverage. Run a new test with
  `--coverage` before pushing, and test a threshold with fixed numbers.
- Linux updates a thread's CPU clock once per timer tick (1 ms in a container
  here, up to 4 ms by kernel), macOS about every 1 us. Work shorter than a tick
  can read 0, which macOS never shows. The growth check allows for one tick.
