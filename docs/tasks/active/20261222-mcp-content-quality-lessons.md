# MCP content quality — lessons

- Wire shared registries (tool list, contract fixtures, result types) before
  launching parallel agents, so each owns whole files and none edits a hot
  spot.
- Never run `prettier --write` on a directory: it reformatted seven files no
  workstream touched. Format the files you changed, then check
  `git diff -w` for formatting-only drift before committing.
- Tool descriptions are read statically by `gen-mcp-tools.mjs`; a template
  literal with substitutions broke `verify:mcp-tools`. The generator now
  folds templates whose parts are file-level string consts.
- A new lint rule must run against the seed templates (`template/seed/
  lint.spec.ts`) before it ships: `vertical-budget` counted a decorative
  circle that bleeds off the slide on purpose and flagged nine curated
  templates. Budget only what is read (text, tables, charts, pictures).
- Look at the rendered preview, not only its tests: the first PNGs showed
  gaps at every style-run boundary and wrong list numbers that the SVG
  assertions missed. Reuse the engine's own logic (`computeListCounters`)
  instead of copying it.
