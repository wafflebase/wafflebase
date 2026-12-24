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

## Self-review rounds

- Round 1: blocked by design-fit (image header sniffing duplicated
  `@wafflebase/core` image-size; slides grew a second Markdown dialect beside
  the docs importer) and test-adequacy (SVG escaping and font-family
  sanitizing untested). All three fixed at the root. Lesson: before a
  workstream writes a parser or sniffer, grep the repo for an existing one —
  parallel agents each re-invent what they cannot see.
- Round 2: blocked by correctness (malformed percent-escape 500s a preview;
  tables in slides_build ignored the Markdown default), test-adequacy
  (slide rebuild keeping notes/background), design-fit (a second
  workspace-image classifier; theme colours re-resolved instead of
  `resolveColor`), security (ReDoS-prone lint regexes; synchronous
  rasterizing on the request path) and blast-radius (built-in layouts added
  unscaled to non-16:9 decks). All fixed. Lesson: anything that runs on
  untrusted document content in a shared backend needs a bound (input size,
  time, concurrency) from the first version, not after review.
- Round 3 (the bound): blocked by test-adequacy (the PNG test skipped when
  resvg was missing), blast-radius (Markdown export flattened the new
  code/callout boxes) and security (a ReDoS-prone attribute regex in the
  docs importer). All three fixed after the round; no fourth round ran, so
  the PR asks a person to review those commits first. Lesson: every regex
  over user text gets a pathological-input test when it is written, and a
  new import mapping needs its export round-trip in the same change.
- `pnpm add` also writes fresh `deprecated:` notes from the registry for
  unrelated packages; one multi-line note broke the agent harness's
  lockfile reader (pre-push `scripts:tests`). Diff the lockfile after
  adding a dependency and keep only the new packages' entries.
