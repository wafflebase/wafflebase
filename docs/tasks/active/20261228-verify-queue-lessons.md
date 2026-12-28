# Lessons — queue local verify runs

- Many workers alone did not explain the failures: four runs of 9 workers on
  ordinary tests passed at load 104. It took tests that already use a large
  part of the 5 s limit. Reproduce with the tests that failed, not with a
  generic load.
- Read every failure message before naming the cause. "8 timeouts" was 5: the
  other 3 were timing assertions, which a longer limit does not touch.
- `process.cpuUsage()` counts the GC and JIT threads. It fixed the loaded case
  and broke an idle one; `process.threadCpuUsage()` holds in both.
