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

## Self-review log

- Round 1 (panel): docs lens clean; the five code lenses failed with
  UPSTREAM_ERROR HTTP 400 — the 2.3 MB diff exceeds what a lens can ingest.
  Not counted as a pass. Replaced by an independent sliced review (8
  fresh-context reviewers by area, each blocking finding adversarially
  verified). UI check: `/impeccable clarify` on Settings → Language — made the
  storage-failure toast say how to recover.
- Round 1 (independent sliced review): 2 major findings, both confirmed by an
  adversarial verifier, both fixed — (1) "follow the browser" was stored as
  an absent key, so the reloaded page could re-adopt a stale account locale;
  now stored as an explicit marker, and the language change waits (bounded,
  1.5 s) for the account save, which refreshes an expired session once;
  (2) the template seed script and the before/after capture script ran
  Playwright without a locale while selecting English UI text; both now pin
  `en-US` (the visual/interaction/hunt/webkit lanes already did). Fixed ~17
  minor findings (Korean wording, honorific/particle misuse, English
  fragments inside Korean sentences, localized duplicate-tab name, function
  search by English argument names). Deferred: pivot `unnamedColumn` label
  uses the editor locale while generated headers use the pinned pivot
  locale; no direct test for `withCreatorLocale`.
- Round 2 (independent review of the fix commit): no critical findings;
  3 minor. Fixed: the Language select locks on the new pick while it waits
  to reload (a second pick raced the first save); the wait's timer is
  cleared once the save wins. Accepted as best-effort: a refresh + retry
  slower than the 1.5 s wait is lost to the reload. Loop ends here.
- Follow-up (user review of the live homepage): English is now the default
  everywhere — the browser language is not consulted; the homepage footer
  carries an English / 한국어 picker. Korean brand pages load Pretendard,
  because the system serif substituted under Fraunces read as calligraphy;
  Korean wraps with `keep-all`. The landing page's Korean copy was revised
  with the second-brain `human-writing` skill (no `revise-korean` skill
  exists there). Check rendered Korean, not just strings: the font and line
  breaking were only visible in screenshots.
- A local dev DB needs `prisma migrate deploy` after pulling a schema change,
  or every user lookup 500s (P2022) — that was the "login internal error".
