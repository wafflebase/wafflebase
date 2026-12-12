# Lessons — Yorkie editor-avatar burst

- A decorative, best-effort call still costs the callee its full work when
  the caller times out: an 800 ms client timeout bounded nothing on the Yorkie
  side. Bound the request (keys per call), not just the wait.
- A cap that "keeps the first N" is only as good as the caller's order: the
  v1 list had no `orderBy`, so the cap would have kept an arbitrary 50. When
  adding a positional bound, check every caller's ordering, not just the
  main one.
- `pnpm tasks:index` indexes every file in `docs/tasks/active/`, tracked or
  not. With unrelated untracked task files in the tree, check its diff before
  staging `docs/tasks/README.md`.
