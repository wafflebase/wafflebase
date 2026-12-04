# UI release checks — lessons

- `polish`, `harden` and `clarify` edit code; only `audit` is report-only.
  Inside a review loop, ask for findings first and land fixes as ordinary
  commits so `verify:fast` re-runs, instead of letting the command rewrite
  the branch mid-review.
- Self-review round 1: clean (no blocking). Fixed three minors — notes view
  path missing from the UI trigger list, no rule when several table rows
  match, and pointing at `reference/<name>.md` instead of `/impeccable
  <name>` (skips the skill's setup). Deferred two pre-existing security
  notes (launcher runs an unhashed local engine binary; `audit` output can
  be silenced by committed detector ignores) as known limitations.
