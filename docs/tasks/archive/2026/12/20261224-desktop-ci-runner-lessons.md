# Lessons — desktop CI runner

- Job-level `continue-on-error` does not cover a job that never got a runner.
  Run 51471997071: the job was `cancelled` with `runner_id: 0`, every other job
  passed, and the run still concluded `failure`.
- Gating a job's steps still allocates its runner. When the runner is scarce,
  gate `runs-on` too.
- `verify:self` runs `npm ci` in `scripts/agent`, which breaks a self-review
  running at the same time. Run them one after the other.
