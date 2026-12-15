# Comment notifications through Yorkie change events

**Created**: 2026-12-14

Make each comment write's own `doc.update` carry its planned notifications
as Yorkie change events (`doc.update(updater, { events })`) when
`doc.supportsChangeEvents()` is true, and keep `POST /notifications/comment`
as the fallback. The backend receiver is #1287 (`DocumentChangeEvent` →
`createFromComment`, same dedupe keys as the POST). Design:
`docs/design/notifications.md` → "Frontend — comment events on the write".

## Plan

- [x] Read the four write paths (sheets `YorkieStore`, docs
      `YorkieCommentStore`, pdf `PdfCommentStore`, board
      `BoardCommentStore`). All four build the new comment's ids before
      `doc.update`, so the thread after the write is known up front and the
      plan can ride on the same update.
- [x] Event mapping helper `comment-change-events.ts`: plan → `{ type,
      payload }`, ≤10 events, payload ≤4096 UTF-8 bytes (trim `preview`).
- [x] Write helper `updateWithCommentNotifications` in `notify.ts`: events
      when supported, else (or when `update` refuses them before the
      updater runs) a plain update followed by the POST.
- [x] Stores take an optional trailing `notify: { documentId }` on
      `addThread` / `addReply` / `setThreadResolved`; controllers pass it
      instead of calling `notifyCommentEvent` after the write.
- [x] Unit tests: mapping helper, write helper, each store's
      supported / unsupported / refused paths.
- [x] Design doc section + this task pair.
- [x] `pnpm verify:fast`.

## Rollout order (not code)

1. #1287 backend deployed.
2. The Yorkie project has `DocumentChangeEvent` in its event webhook events.
3. Then this frontend. `supportsChangeEvents()` reflects the server
   capability, not the project's webhook subscription, so shipping first
   would send events nobody receives and skip the POST.

## Progress notes

- 2026-12-14: worktree `comment-change-events` off origin/main, Node 22,
  pnpm install ok.
- 2026-12-14: helpers, four stores, four callers and tests done; 26 new
  tests pass, existing comment-store tests unchanged and green.
- 2026-12-14: `pnpm verify:fast` ran green through frontend lint; its
  frontend test stage hit timeouts on two unrelated tests and vitest worker
  start failures under load average ~20. Rerun with `--maxWorkers=4`: 566
  files / 5494 tests pass; the remaining stages (backend, sheets, slides,
  cli, docs, notes, board) all pass.
