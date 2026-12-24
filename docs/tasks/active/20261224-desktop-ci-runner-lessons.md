# Lessons — desktop CI runner

- Gating a job's steps still allocates its runner. When the runner is scarce,
  gate `runs-on` too.
- A job that never got a runner is `cancelled` with `runner_id: 0` and no steps;
  a `timeout-minutes` cancel has both. `needs.<job>.result` cannot tell them apart.
- Self-review round 1: three blocking findings, all fixed. "No runner and no
  steps" also matches a bad label or retired image, so require GitHub's own
  "not acquired by Runner" annotation; check step conclusions as well as the job's.
