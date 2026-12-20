# Template pipeline Track B — lessons

- A generic "cached = evaluated" test over every sheet seed is also an
  engine test: it surfaced a production recalculation bug that the
  per-slug hand totals never could, because those totals agreed with the
  stale cache. Prefer generic invariants over per-item expectations.
- When a helper needs a workaround for an engine bug, fix the engine in
  the same PR and delete the workaround; a test helper that diverges from
  production proves the wrong thing.
- Parallel agents that each add "a function that derives X" duplicate
  each other (`familyOf` vs `seedFamilyKey`); the integrator greps for
  overlap before committing.
- `verify:entropy` checks backticked file names in design docs against
  tracked files: commit new files before running it, and do not backtick
  runtime output names.
