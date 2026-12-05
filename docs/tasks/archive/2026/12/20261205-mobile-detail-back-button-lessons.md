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
- Round 2: panel clean. A design-fit reviewer (superpowers code-review) found
  two real issues, both fixed: (1) on a phone the image viewer's Back
  retraced history, so paging through N images took N taps to leave while
  the wide header's button leaves in one — added `backMode: "up"` for it;
  (2) while the document loaded, `useDocumentsPath(undefined)` already named
  the first workspace's root, so a fast Back on a deep link could land in the
  wrong workspace — added `useDocumentListPath`, `null` until the doc loads.
  Lesson: a hook that falls back when its input is missing will fall back
  during loading too; gate on the input, not only on the hook's own query.
- Round 3: test-adequacy blocked — the "push, not replace, so the guard
  asks" contract was documented in `MobileBackButton` but untested. Fixed:
  a test against the real `NavigationGuardProvider` (Stay keeps the doc,
  Leave reaches the list); switching the fallback to `replace` turns it red.
  Loop bound reached; the fix is test-only, so no `--force` round 4.
  Lesson: a comment that says "X because Y" is a contract — test Y.
