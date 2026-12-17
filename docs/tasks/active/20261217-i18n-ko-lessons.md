# English + Korean i18n — lessons

- Persisted defaults (`Sheet1`, `Untitled presentation`, pivot headers) are
  document content, not UI. Translate them only at creation time.
- Parallel translation needs a glossary written before the fan-out, or each
  agent picks its own Korean term for the same concept.
- One message table per feature, colocated, with no central registry: ten
  streams edited disjoint files and cherry-picked with zero conflicts.
- A workflow worktree is created from `main`, not the current branch.
  Give agents the exact base sha and have them `git reset --hard` to it
  first, or they build on the wrong tree.
- Parallel agents share one scratchpad: tell each to put its commit message
  file under a name containing its stream key.
- verify:fast under ~10 concurrent agents times out in timing-sensitive UI
  tests. Let agents run targeted checks and gate the integrated tree once on
  a quiet machine instead of trusting per-agent hook runs.
- A main checkout's built `dist/` goes stale after merging agent branches;
  rebuild producer packages before reading tsc errors as regressions.
- Message keys that exist only to be fed into another component's English
  template ("Show {label}") are a smell; pass an id and let the component own
  whole sentences.
