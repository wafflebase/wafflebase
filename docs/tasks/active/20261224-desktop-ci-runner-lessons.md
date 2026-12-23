# Lessons — desktop CI runner

- Gating a job's steps still allocates its runner. When the runner is scarce,
  gate `runs-on` too.
- A job that never got a runner is `cancelled` with `runner_id: 0` and no steps;
  a `timeout-minutes` cancel has both. `needs.<job>.result` cannot tell them apart.
