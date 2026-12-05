# Lessons: mobile detail back button

- Swapping one 36px icon for another frees no header width; the change is
  about the navigation model, so argue it on that and not on space.
- `NavigationGuardProvider` guards `push` and `go` only; `replace` passes
  unguarded on purpose (URL fix-ups). A user-initiated "leave" must therefore
  be a push, even when replacing the entry looks tidier.

## Self-review

- Round 1: test-adequacy blocked — no test covered the `backTo` wiring in
  the layouts, only `SiteHeader`'s branch. Fixed: a source-level check over
  all six layouts (prop on every `SiteHeader`, folder-aware path; mutation
  dropping board's prop turns it red) and an end-to-end phone case in
  `file-detail.test.tsx`. Lesson: a new prop threaded through N call sites
  needs a test at the call sites, not just in the component.
- Impeccable `audit` on the Back control: 19/20; one accepted P3 (the
  disabled-while-resolving state carries no reason; sub-second window).
