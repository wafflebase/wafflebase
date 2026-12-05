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
- [ ] Five tracks implemented on `onboarding/<key>` worktrees (below)
- [ ] Merge all tracks into `feat/first-run-onboarding`; resolve the shared
      `schema.prisma` / `document-list.tsx` / `types/documents.ts` hunks
- [ ] `prisma generate`, `pnpm verify:fast`, `pnpm verify:self`
- [ ] Apply migrations to a scratch DB; sign up a fresh user end to end
- [ ] `/self-review`; UI checks per `.claude/rules/ui-design.md`
- [ ] One PR (ship-pr skill), Before → After for phone UI

## Track a — chat-welcome (`onboarding/chat-welcome`)

- [ ] `ChatMessage.systemKind String?` + migration
      `20261205000000_chat_message_system_kind`
- [ ] `createDefaultChannel` posts the welcome (seq 1, author null)
- [ ] `ChatMessageDto.systemKind` (backend + frontend mirror + CLI/v1 if
      they mirror the DTO)
- [ ] `WelcomeCard` rendered by `MessageLine`; system messages never group
- [ ] Tests (backend + frontend)

## Track b — sample-seeding (`onboarding/sample-seeding`)

- [ ] `Document.sampleKey` + `@@unique([workspaceId, sampleKey])` +
      migration `20261205000100_document_sample_key`
- [ ] `SampleModule` / `SampleSeedService.seedWelcome` + `welcomeNoteMarkdown`
- [ ] Call after commit in `UserService.createUserWithWorkspace` and
      `WorkspaceService.create`
- [ ] `DELETE /workspaces/:workspaceId/samples`
- [ ] Sample badge + Remove samples button in the documents list
- [ ] Tests

## Track c — empty-state (`onboarding/empty-state`)

- [x] Move `CREATE_ITEMS` to `app/documents/create-items.ts`
- [x] `StartNewPanel` (empty + compact variants) + `featured-templates.ts`
- [x] Wire into the empty state, the all-samples compact row, and add
      "New from template" to the empty-state New menu
- [x] Tests

## Track d — onboarding-state (`onboarding/onboarding-state`)

- [ ] `User.onboarding*` fields + migration
      `20261205000200_user_onboarding` (existing rows marked done)
- [ ] `GET/PATCH /users/me/onboarding`; template-used stamp in
      `TemplateService.use`
- [ ] Use-case prompt + checklist card in the sidebar
- [ ] Tests

## Track e — demo-copy (`onboarding/demo-copy`)

- [ ] `POST /demo/copy` with demo-token allow-list
- [ ] `/demo/copy` route + `CopyDemoPage`; button in `DemoSection`
- [ ] Backend README env var row for `WAFFLEBASE_DEMO_COPY_TOKENS`
- [ ] Tests

## Review

(to fill in after merge)
