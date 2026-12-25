# Docs Collaboration — Concurrent Convergence Bugs

> **Archiving this file changes what a test prints at runtime.**
> `packages/frontend/tests/app/docs/yorkie-doc-store-concurrent.integration.ts`
> names it twice: the comment at `:24` carries the full
> `docs/tasks/active/...` path, and `:25` bakes the filename into
> `const KNOWN_BUG`, which is the skip reason the suite emits when it runs. Move
> this file and a passing test starts pointing at a path that does not exist.
> Update both in the same commit as the move.


Split out from `20260517-docs-comments-followup-todo.md`. These are
**docs editing-engine (Tree CRDT) convergence bugs**, not comments work —
the comments integration lane only surfaced them. Tracking them under a
dedicated docs-collaboration task so the comments follow-up can close.

## Context

The frontend integration lane now runs in CI (wired by the comments
follow-up branch). Five subtests in
`packages/frontend/tests/app/docs/yorkie-doc-store-concurrent.integration.ts`
started out as `{ skip: KNOWN_BUG }` so the lane stays green while the
failures stay documented and discoverable. Three are still skipped. Remove
each skip as its fix lands.

These tie into the intent-preserving-edits Tree migration (PR #152–#156).
See `docs/design/docs/docs-intent-preserving-edits.md` and
`docs/design/docs/docs-collaboration.md`. Deep CRDT work — a focused
branch + manual QA, likely multi-day; not a tack-on.

Run the lane locally:

```bash
docker compose up -d   # PostgreSQL + Yorkie
RUN_DB_INTEGRATION_TESTS=true RUN_YORKIE_INTEGRATION_TESTS=true \
  YORKIE_RPC_ADDR=http://localhost:8080 \
  pnpm --filter @wafflebase/frontend test:integration
```

## Split / merge convergence (3 subtests)

- [ ] **Two users splitting the same paragraph should converge.**
  `ABCDEFGH` → `ABGHCDEFGH` (text duplication).
- [ ] **Concurrent merge + text insert should converge.** The insert is
  lost.
- [ ] **Concurrent split + text delete should converge.** The delete is
  lost.

All three share one root cause, and the native Tree split/merge that fixes
it has an undo problem to settle first. See the lessons file.

## Table-cell convergence (2 subtests)

- [x] **Concurrent `applyCellSpan` removal + `applyCellStyle` should both
  be preserved.** `applyCellStyle` re-sent the cell's spans and all its other
  styles; it now writes only the keys it was given.
- [x] **Concurrent `updateTableAttrs` (rowHeights) + `applyCellStyle`
  should both be preserved.** Not a convergence bug: the test compared an
  "auto" row height as `undefined`, but `getDocument()` returns `null`.
- [ ] **Follow-up, no test yet:** `updateTableAttrs` always writes `cols`, so
  a row resize can revert a peer's concurrent column resize.

## Closeout

- [ ] Each fix removes its `{ skip: KNOWN_BUG }` and lands with the
  scenario passing non-flaky across repeated runs.
- [ ] When all five pass, drop the `KNOWN_BUG` constant and its comment
  block from the test file.
- [ ] Update `docs/design/docs/docs-collaboration.md` /
  `docs-intent-preserving-edits.md` with whatever Tree-edit semantics the
  fixes establish.
