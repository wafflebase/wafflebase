# Document list usability — lessons

- Dev user 360 (`critique-bot`) is `kind: 'bot'`; `jwt.strategy.ts` rejects
  bot sessions, so `capture-before-after.mjs --user 360` lands on sign-in.
  Review agents had to mock the API with Playwright `page.route`. Pick a
  person account (or a mocked harness) for screenshot reviewers up front.
- TanStack Table defaults bite in a polled list: `pageSize` 10,
  `autoResetPageIndex` on every `data` change, and `toggleAllRowsSelected`
  reaching every page. Set all three explicitly whenever `data` refetches.
- A truncating flex child with a `min-w-11` touch floor overflows its
  shrunk parent instead of truncating ("Home" drew over the next crumb).
  Keep touch floors on height, or stop the parent shrinking below them.
- Phase 2 ran four implementers in one checkout on disjoint regions of
  `document-list.tsx` with no commits. It worked: Edit's re-read-on-change
  kept hunks apart. The cost was transient test noise (a half-renamed
  `setPagination`, a mid-edit parse error) that agents had to recognise as
  someone else's. Say so in the brief, as this one did.
- Detector vs design system: the detector's 11px floor flags avatar
  initials, but DESIGN.md allows `text-2xs` for them. The design system
  wins; keep every 24px avatar on one size rather than bump one.
- Self-review round 1 blocked on 4: a stale "page not in URL" line in this
  todo (fixed), breadcrumb Home turning into text while the current folder
  is unresolved (fixed: current is matched by id, not position), and no
  tests for the folder dialogs' form submit or the rewritten breadcrumb
  (added both).
- Round 2 blocked on 1: no test for the two guards that keep the URL page
  through a restored search (pending clamp skip, empty-shownQuery reset
  exception). Added one; mutation-checked that removing either guard fails it.
- Round 3: clean (all six lenses pass). Impeccable: `detect --changed`
  clean; phone (393) and keyboard passes via screenshots and the keyboard
  test suite.
- CodeRabbit on #1276 found 7 real bugs the 3-round panel missed, mostly
  state races across navigation (Back restoring folder+page together, a
  reset and a clamp reading one stale page). For URL-owned state, let the
  URL helpers own resets; write a failing test per reproduced scenario.
