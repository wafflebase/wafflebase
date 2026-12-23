# Desktop CI: fail only on real failures

`verify-desktop (macOS)` failed CI whenever GitHub had no Mac free. In 19
sampled runs that ended this way, 11 had nothing to test on desktop and 17 had
no other failing job.

- [x] Run the job on Ubuntu when the desktop gate is closed
- [x] `continue-on-error` plus `verify-desktop-verdict`, which reads the jobs API
- [x] Tests for the classification and the ci.yml wiring
- [ ] Confirm on the PR's own CI run

## Review

Not provable locally: whether `continue-on-error` covers a job that never got a
runner. If a run still fails that way, move the macOS leg to its own workflow.
