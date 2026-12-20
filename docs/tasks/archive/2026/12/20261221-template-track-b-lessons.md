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
- Never build docs with `String.prototype.replace(str, str)` when the new
  text can hold a dollar sign: "$`" in the replacement inserts the text
  before the match. Use split/join or a replacer function.

## Self-review

- Round 1: docs (todo file duplicated by a `$`-pattern replace) and
  test-adequacy (near-duplicate fingerprints only tested on notes). Fixed
  both: rewrote the todo; added per-kind tests (a renamed real seed is
  flagged; two real seeds of a kind differ), mutation-checked.
- Round 2: clean (no blocking findings); loop stopped. Took the cheap
  non-blocking ones: sheets design docs for canonical `toSrefs` keys and
  `recalculateGrid`; template locales now alias `@wafflebase/core/i18n`
  `LOCALES` (declared once); `review-kit contact` names a missing cover;
  provenance prose scan catches `file://`. Declined: dropping the
  conditional `update()` argument in sync (nine specs assert the exact
  call, behaviour is the same); `checkCatalogOrder` "before undefined"
  is unreachable (pinned and current slugs are both unique sets).
- UI check: Impeccable `polish` on the gallery filter bar, from 393×659
  and 1440×900 captures of this tree against main (a second Vite per
  checkout plus a CORS route shim; :5173 served another checkout). The
  language select matches the other facets in the 2×2 phone grid and the
  desktop row; no findings.
