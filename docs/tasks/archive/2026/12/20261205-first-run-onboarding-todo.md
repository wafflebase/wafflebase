# First-run onboarding

**Created**: 2026-12-05

A brand-new user lands on an empty #general with zero documents. Build the
five pieces in [docs/design/onboarding.md](../../design/onboarding.md) as
five parallel tracks with disjoint file ownership, then merge them into one
PR from `feat/first-run-onboarding`.

## Plan

- [x] Confirm integration points in code (sign-up transaction, default
      channel, chat DTO, Document/User models, template use + copy service,
      documents list, login `returnTo`, demo section)
- [x] Design doc `docs/design/onboarding.md` + README row
- [x] Five tracks implemented on `onboarding/<key>` worktrees (below)
- [x] Merge all tracks into `feat/first-run-onboarding`; resolve the shared
      `schema.prisma` / `document-list.tsx` / `types/documents.ts` hunks
- [x] `prisma generate`, `pnpm verify:fast`, `pnpm verify:self`
- [x] Apply migrations to a scratch DB; sign up a fresh user end to end
  (real signup path via UserService; OAuth itself not exercised)
- [x] `/self-review`; UI checks per `.claude/rules/ui-design.md`
  (workflow correctness + UX lenses, 9 findings fixed in 604ca2e)
- [x] One PR (ship-pr skill), Before → After for phone UI (#1252)

## Track a — chat-welcome (`onboarding/chat-welcome`)

- [x] `ChatMessage.systemKind String?` + migration
      `20261205100000_chat_message_system_kind`
- [x] `createDefaultChannel` posts the welcome (seq 1, author null)
- [x] `ChatMessageDto.systemKind` (backend + frontend mirror + CLI/v1 if
      they mirror the DTO)
- [x] `WelcomeCard` rendered by `MessageLine`; system messages never group
- [x] Tests (backend + frontend)

## Track b — sample-seeding (`onboarding/sample-seeding`)

- [x] `Document.sampleKey` + `@@unique([workspaceId, sampleKey])` +
      migration `20261205100100_document_sample_key`
- [x] `SampleModule` / `SampleSeedService.seedWelcome` + `welcomeNoteMarkdown`
- [x] Call after commit in `UserService.createUserWithWorkspace` and
      `WorkspaceService.create`
- [x] `DELETE /workspaces/:workspaceId/samples`
- [x] Sample badge + Remove samples button in the documents list
- [x] Tests

## Track c — empty-state (`onboarding/empty-state`)

- [x] Move `CREATE_ITEMS` to `app/documents/create-items.ts`
- [x] `StartNewPanel` (empty + compact variants) + `featured-templates.ts`
- [x] Wire into the empty state, the all-samples compact row, and add
      "New from template" to the empty-state New menu
- [x] Tests

## Track d — onboarding-state (`onboarding/onboarding-state`)

- [x] `User.onboarding*` fields + migration
      `20261205100200_user_onboarding` (existing rows marked done)
- [x] `GET/PATCH /users/me/onboarding`; template-used stamp in
      `TemplateService.use`
- [x] Use-case prompt + checklist card in the sidebar
- [x] Tests

## Track e — demo-copy (`onboarding/demo-copy`)

- [x] `POST /demo/copy` with demo-token allow-list
- [x] `/demo/copy` route + `CopyDemoPage`; button in `DemoSection`
- [x] Backend README env var row for `WAFFLEBASE_DEMO_COPY_TOKENS`
- [x] Tests

## Review

- All five tracks merged with `--no-ff` and no textual conflicts; the three
  migrations apply in order (`…000000` chat, `…000100` document, `…000200`
  user) and `prisma migrate diff` against a scratch DB reports no drift.
- Cross-track fix: `DocumentModule` listed its own unused `UserService`
  provider without `SampleModule`, which forced the seeder to be
  `@Optional()`. Dropped the provider; the seeder is required again.
- `pnpm verify:self` passed on the merged tree. DB e2e (chat,
  authenticated-http, account-deletion, template) passed on a scratch DB;
  the Yorkie-attached e2e suites (including `sample-seed`) could not run
  because the local Yorkie has no project for the configured key (the
  existing `document-copy-attached` suite fails the same way).
- Still open: fresh-user sign-up in a browser, `/self-review`, UI checks
  and Before → After captures.

## Review — reviewer findings (round 1)

All nine findings were real; all fixed in `604ca2e49`.

- **Demo copy on load (medium)**: `CopyDemoPage` no longer auto-copies with
  one workspace; it shows a "Copy to <workspace>" confirm (picker for
  several). The demos are world-editable, so a link alone must not copy.
- **Seed leaves broken sample (low)**: `SampleSeedService` now writes the
  Yorkie content to a pre-allocated id first and inserts the row only
  after; an existing-row check skips re-seeding and P2002 means a
  concurrent seed won. A hung write leaves no row; a late write still
  lands a whole sample. The rollback delete is gone.
- **Search shows "Deleted user" (medium)**: search returns `systemKind`;
  `chatAuthorName` names Wafflebase in search, link landings and the live
  region.
- **Note checklist ≠ sidebar (low)**: the note's tasks are the sidebar's four
  items word for word, linked; invite is marked for owners and the footer
  says the owner can remove samples.
- **Welcome card copy (low)**: members get "Start with a document or borrow
  a template."
- **Phones never see the prompt (low)**: `InlineUseCasePrompt` above the
  featured templates, `md:hidden`, focused status after answering.
- **Focus lost (low)**: answer → "Get started" heading; dismiss → account
  row.
- **Touch targets (low)**: chips, Skip `pointer-coarse:min-h-11`, close
  `pointer-coarse:size-11`.
- **Workspace-less hint mentions templates (low)**: hint chosen by
  `workspaceId`.

Verification: `pnpm verify:fast` passed (pre-commit hook too); backend
`nest build` and frontend `vite build` passed; `tsc -p tsconfig.app.json`
reports no errors in touched files (the package's existing baseline
errors are unrelated).
