# Lessons — agent authoring tools

- Parallel agents editing one 1000-line `tools.ts` would conflict on every
  hunk; each area adds its tools in its own `tools-<area>.ts` module and only
  a one-line spread in `tools.ts`.
- Every slice independently replaced the hard-coded tool count in
  `mcp.controller.spec.ts` with `TOOLS.length`; identical edits merged
  cleanly. Avoid literal counts in catalog tests.
- In zsh, a loop variable named `path` clobbers `PATH`; use another name.
- Agent worktrees block the rtk `git` rewrite; `/usr/bin/git` works.
