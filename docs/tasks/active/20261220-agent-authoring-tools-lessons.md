# Lessons — agent authoring tools

- Parallel agents editing one 1000-line `tools.ts` would conflict on every
  hunk; each area adds its tools in its own `tools-<area>.ts` module and only
  a one-line spread in `tools.ts`.
