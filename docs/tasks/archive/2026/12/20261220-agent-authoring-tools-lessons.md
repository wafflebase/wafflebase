# Lessons — agent authoring tools

- Parallel agents editing one 1000-line `tools.ts` would conflict on every
  hunk; each area adds its tools in its own `tools-<area>.ts` module and only
  a one-line spread in `tools.ts`.
- Every slice independently replaced the hard-coded tool count in
  `mcp.controller.spec.ts` with `TOOLS.length`; identical edits merged
  cleanly. Avoid literal counts in catalog tests.
- In zsh, a loop variable named `path` clobbers `PATH`; use another name.
- Agent worktrees block the rtk `git` rewrite; `/usr/bin/git` works.

## Self-review log

- Round 1: blocked on docs (false: reviewer read only tools.ts, rebutted),
  sheets read-then-replace lost updates (fixed: atomic POST append routes),
  unbounded attacker-named oauth_writers (fixed: caps + 8 KiB budget).
- Round 2: rebuttal upheld. Blocked on expandSizes allocating before its cap,
  untested noteApiWrite SQL, unbounded range-style append (all fixed:
  span sizing, scratch-DB integration test, in-update element deletes +
  10k cap).
- Round 3: blocked on cross-workspace template use (security), O(n·m²)
  range-style shadowing (DoS), and MCP tools never checked against real v1
  routes. Per the procedure, no round 4: fixed after round 3 and the PR asks
  for a human review of these three.
- Pattern: each fix round surfaced a deeper issue in the code it touched
  (append → growth → quadratic prune). Bound loops and cost up front when a
  route trades a whole-collection write for incremental edits.
