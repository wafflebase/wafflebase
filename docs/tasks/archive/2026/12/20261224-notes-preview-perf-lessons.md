# Lessons: notes preview performance

- Delaying a render makes its output stale, and anything that acts on it (task
  clicks, peer cursors) then needs a mapping to the current document. Mapping a
  line's start is not enough: a replaced range maps to the start of its
  replacement, so a task pasted over another would have been ticked instead.
  Follow the text that survived.
- A jsdom test that takes 1-2 s alone passes the 5 s limit only until the
  machine is busy. Running the suite four times at once showed it; one green
  run did not.
- Give each parallel agent its own scratch directory. Two shared one here and a
  benchmark was overwritten.
- `pnpm typecheck` in `packages/notes` accepted `Array.prototype.at`, which the
  package's ES2020 build config rejects. No verify lane runs that build, so run
  it by hand after adding files there.
- Self-review round 1: nothing blocking. Fixed from its minor findings: the
  change mapping no longer grows while the preview is hidden, a render that
  throws no longer marks the preview current, and tests now cover growth past
  the threshold and peer selections on a stale preview.
- PR review found four more ways a stale click went wrong, one of them in the
  fix for the previous round. Each came from guessing whether a line is still a
  task. Rendering first and asking the preview settled all of them.
