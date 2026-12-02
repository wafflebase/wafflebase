---
title: account-deletion
target-version: 0.6.21
---

# Account Deletion (App Store Guideline 5.1.1(v))

An app that lets people sign up must let them delete the account from inside
it. Add `DELETE /users/me` with a typed confirmation and a "Delete account"
section in user settings that works at phone width (the iOS app loads the
same frontend).

## Decisions

- A workspace the user **solely owns** while other people are members
  **blocks** the deletion (409, each one named and linked to its members
  settings). No role-change API exists, so the only "existing ownership rule"
  is an invite with the `owner` role; silently promoting someone would hand
  them a role nobody chose, and destroying the workspace would take their
  work. Bots do not count as people.
- A workspace with **no other person** is deleted with everything in it, and
  the bots in it too. File-backed blobs are removed best-effort after the
  commit, as a permanent document delete does. Yorkie documents are not
  removed: no existing delete path removes them either.
- Every **other** workspace is left through the same teardown as a member
  removal (extracted to `removeMemberInTx`): keys revoked, webhooks disabled
  (`creator_removed`), chat rows, owned bots and content bell rows removed,
  `member.removed` emitted.
- Content in surviving workspaces stays. Documents, folders and chat messages
  are `SetNull` already. Rows with a required creator (share links, template
  listings, data sources) pass to the earliest-joined remaining owner (else
  person), mirroring how a claim attributes authorless documents to the new
  owner; deleted when nobody is left.
- Sessions: JWTs are stateless, so `JwtStrategy` now refuses a token whose
  user no longer exists (one PK read per request). `/auth/refresh` already
  did. The endpoint expires the cookies.
- The controller lives in `src/auth` (`AccountController`, `/users`): the
  architecture lint forbids `src/user` importing `src/auth`.

## Plan

- [x] Extract `removeMemberInTx` from `WorkspaceService.removeMember`
- [x] `planAccountDeletion` + `AccountDeletionService` (lock workspaces
      `FOR UPDATE`, plan in the transaction, hand over, delete)
- [x] `AccountController`: `GET /users/me/deletion`, `DELETE /users/me`
- [x] Extract session-cookie helpers to `auth-cookies.ts`
- [x] `JwtStrategy` refuses tokens of deleted accounts and bots
- [x] Frontend: `api/account.ts`, `DeleteAccountSection` on `/settings`
- [x] Tests: planner, service, controller, JwtStrategy, e2e (real Postgres),
      frontend section
- [x] Backend README route rows

## Review

- Backend unit: `pnpm backend test` green.
- e2e against a scratch database (`wafflebase_acctdel_test`, never the dev
  DB): all 17 DB suites pass, including the new
  `test/account-deletion.e2e-spec.ts` (6 cases).
- Frontend: `delete-account-section.test.tsx` (4 cases), lint clean.
- Not done here: a Before → After phone capture for the PR, and the design
  doc section (written at integration).
