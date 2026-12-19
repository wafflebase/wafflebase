# Workspace Reorder — Drag to Arrange the Switcher

Let each person arrange their own workspace list by dragging rows in the
sidebar switcher. The list had no order at all: `findAllByUser` ran with
no `orderBy`, so Postgres decided, and the first row also picks the
landing workspace for `/`. A stored per-person order makes the list
stable and lets someone choose their default by dragging it to the top.

## Contract (shared by backend and frontend)

- `WorkspaceMember.position Int @default(0)` — per person, not per
  workspace. Migration backfills each user's rows by `joinedAt` (0, 1, …).
- `GET /workspaces` returns workspaces ordered by `position`, then
  `joinedAt`, then workspace id.
- `PUT /workspaces/order`, body `{ workspaceIds: string[] }` (UUIDs).
  Must be exactly the caller's workspace ids, each once — otherwise 400.
  Writes `position = index` in one transaction. Responds with the
  reordered list (same shape as `GET /workspaces`).
- A new membership (create, invite accept, claim, bot) lands last:
  `position = max(position) + 1` for that user.

## Plan

- [x] Backend: schema field, migration with backfill, ordered
      `findAllByUser`, `PUT /workspaces/order` + DTO validation, new
      memberships append last, unit tests
- [x] Frontend: `reorderWorkspaces(ids)` API, sortable rows in the
      switcher dropdown (grip handle, pointer/touch/keyboard sensors),
      optimistic `["workspaces"]` cache update with rollback, tests
- [x] Integrate, `pnpm verify:fast`, backend build, browser check
- [x] Design doc note, self-review, one PR

## Review

- Built by two parallel agents (backend, frontend) on one branch against
  the contract above, then integrated and verified together.
- Migration applied to a scratch DB with seeded rows: backfill is per user
  by `joinedAt`.
- Browser (local QA stack, review login): mouse drag, keyboard pickup /
  move / drop / Escape, row click still switches, `/` lands on the first
  workspace, order survives reload; 393px phone capture; dark-mode drag.
- Self-review: 3 rounds (the bound). Every blocking finding fixed; the
  round-3 fixes were not re-reviewed by the panel.
