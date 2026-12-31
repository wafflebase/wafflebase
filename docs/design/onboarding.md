---
title: onboarding
target-version: 0.6.23
---

# First-Run Onboarding

## Summary

A brand-new account lands on an empty `#general` and a workspace with zero
documents. Sign-in (`UserService.createUserWithWorkspace`) creates the user,
`"<username>'s Workspace"`, the owner membership and `#general` in one Prisma
transaction, and nothing else. `/` → `HomeOrRedirect` → `/w/<slug>` →
`WorkspaceHome` opens Chat by default (`last-section.ts`), where
`ChannelIntro` offers two buttons. If the person clicks through to
Documents, they see "No documents yet" and a New menu, and that menu has no
"New from template" even though the toolbar copy does. Nothing in the first
minute shows what the product is good at, and nothing asks what the person
came to do.

This design fixes the cold start with five small, independent pieces:

1. A one-time **welcome message** in `#general` with action cards.
2. One **sample "Welcome to Wafflebase" note**, seeded after sign-up,
   flagged as a sample, badged in the list, removable in one click.
3. A **documents empty state** that starts something: blank types plus
   featured templates, and "New from template" in its New menu.
4. A **one-question use-case prompt** and a **≤4-item dismissible
   checklist** in the sidebar, with progress read from real data.
5. **"Copy to my workspace"** on the marketing live demo, through sign-in.

### Goals

- A new user's first screen gives a next step that produces something real
  (a document, a template copy, an invite) in one click.
- Nothing here can fail or slow down sign-up: everything that touches Yorkie
  runs after the transaction, is idempotent, and swallows its own errors.
- Every piece is opt-out: samples remove in one click, the checklist
  dismisses, the prompt skips. Dismissals persist per user.
- Existing users see none of it (no backfill).

### Non-Goals

- AI-generated starter content, importers from other tools.
- Backfilling samples, welcome messages or checklists into existing
  workspaces or accounts.
- Multi-step modal tours, coach marks, or tooltips anchored to UI.
- Per-workspace onboarding state (the prompt and checklist are per user).

## Why this shape

How comparable products solve the same cold start, and what we take:

| Product | What they do | What we take |
| --- | --- | --- |
| Notion | A "Getting Started" page in every new workspace: a checklist you tick in the editor itself | The sample is a real, editable document that teaches by doing (§2) |
| Figma | "Figma Basics" file in Drafts, deletable like any file | The sample is an ordinary document with a flag, not a special surface |
| Linear | Sample issues in a new team, removable in bulk | One-click "Remove samples" (§2) |
| Slack | Slackbot's welcome message in `#general` with buttons | The welcome message with action cards (§1) |
| Airtable | Asks one personalization question; learned that team-oriented framing beats individual framing for activation | One question, team-first options, drives featured templates (§4) |
| Chameleon (benchmarks) | Short checklists (3–5 items) that can be dismissed complete far more often than linear tours | ≤4 items, dismissible, progress from real data, no tour (§4) |

The chat-first landing ([chat-first-workspace.md](chat-first-workspace.md))
stays: the welcome message makes Chat a good first screen instead of moving
the landing to Documents.

## Proposal Details

### 1. Welcome message in `#general`

**Data model.** `ChatMessage.systemKind String?` — null for every ordinary
message; `"welcome"` for the welcome. Migration
`20261205100000_chat_message_system_kind` (add the nullable column, no
backfill).

**Write path.** `createDefaultChannel` (`packages/backend/src/chat/default-channel.ts`)
is the one author of a new workspace's `#general` and runs inside the
workspace-creating transaction in both `UserService.createUserWithWorkspace`
and `WorkspaceService.create`. It now also inserts the welcome message:
channel created with `lastSeq: 1`, `lastMessageAt: now`; message
`{ seq: 1, authorId: null, systemKind: 'welcome', body: WELCOME_BODY }`.
Postgres only, so it is safe inside the transaction. `ensureDefaultChannel`
(the repair path) does **not** post one. Later members join at the tail
(`joinDefaultChannel`) so the welcome is history, never unread, for them.

`WELCOME_BODY` is the plain-text fallback that search, the bell, the CLI,
`/api/v1` and old clients show:

```
Welcome to Wafflebase! Create a document, browse templates, or invite your teammates to get started.
```

**Contract.** `ChatMessageDto` gains:

```ts
// packages/backend/src/chat/chat.types.ts
export type ChatSystemKind = 'welcome';
export interface ChatMessageDto {
  // …existing fields…
  /** Null for a message a person or bot wrote. */
  systemKind: ChatSystemKind | null;
}
```

```ts
// packages/frontend/src/api/chat.ts (mirror)
systemKind?: "welcome" | null;
```

**Behaviour.** Not editable (edit already requires `authorId === userId`,
which null never matches). Deletable by a workspace owner through the
existing moderator delete. Reactions and thread replies work as on any
message. Grouping never merges a system message with its neighbours.

**Rendering.** `MessageLine` renders `systemKind === 'welcome'` as a
`WelcomeCard` (`packages/frontend/src/components/chat/welcome-card.tsx`)
instead of author + body: a Wafflebase mark as the avatar, "Wafflebase" as
the name, the heading "Welcome to <workspace name>", and three action cards:

| Card | Action | Who sees it |
| --- | --- | --- |
| Create a document | `createWorkspaceDocument(slug, { title: "New Document", type: "doc" })` then navigate to it | everyone |
| Browse templates | link to `/w/<slug>/templates` | everyone |
| Invite teammates | link to `/w/<slug>/settings` (the existing invite UI) | workspace owners only |

Unknown `systemKind` values render as an ordinary line with the body (so a
future kind degrades on an old client).

`ChannelIntro`'s first-visit buttons only show on an empty default channel;
with the welcome message present they no longer show for new workspaces,
which is intended (the card supersedes them).

### 2. Sample "Welcome to Wafflebase" document

**Data model.** `Document.sampleKey String?` with
`@@unique([workspaceId, sampleKey])`. Null for every ordinary document;
`"welcome"` for the seeded note. The unique index is the idempotency key: a
second seed for the same workspace hits P2002 and stops. Migration
`20261205100100_document_sample_key`. The list endpoints already spread the
row (`attachMeta`), so `sampleKey` reaches the client with no DTO code.

```ts
// packages/frontend/src/types/documents.ts — Document
// Set on documents Wafflebase seeded as samples ("welcome"); null otherwise.
sampleKey?: string | null;
```

**Content.** A `note` (markdown in one Yorkie `Text`, written with
`writeNoteRoot` — the same path `seed:templates` uses), titled "Welcome to
Wafflebase", `authorID: null` (nobody wrote it; owners manage it through
`isDocumentManager`'s owner branch, and it does not count toward the
checklist's "create a document"). Content, ≤ one screen:

- a task checklist (`- [ ]`) the reader ticks in place, with the sidebar
  checklist's four items word for word (create a document, invite a
  teammate — marked for owners, send a message, try a template), each a
  link, so the two lists never disagree when both are on screen;
- one line per editor type (Docs, Sheets, Slides, Notes, Board) saying what
  it is for;
- links to `/w/<slug>/templates` and `/w/<slug>/documents`;
- a footer saying the workspace owner can delete it or "Remove samples"
  (members cannot).

Kept as a pure function `welcomeNoteMarkdown({ workspaceSlug })` in
`packages/backend/src/sample/welcome-note.ts` with a snapshot test.

**Seeding.** `SampleSeedService.seedWelcome(workspaceId: string): Promise<boolean>`
(false when it could not write; only the self-hosted administrator's boot-time
seed retries)
(`packages/backend/src/sample/sample-seed.service.ts`, module `SampleModule`,
imported by `UserModule` and `WorkspaceModule`; `YorkieModule` is global):

1. If a `sampleKey: 'welcome'` row already exists in the workspace → return.
2. Write the content first, through `yorkie.withDocument` + `writeNoteRoot`,
   to `note-<id>` for a fresh `randomUUID()`.
3. Only then `prisma.document.create({ id, title, type: 'note', workspaceId,
   authorID: null, sampleKey: 'welcome' })`. P2002 → a concurrent seed won →
   return. A Yorkie document with no row is invisible and harmless.
4. Never throws. Bounded by a 5 s timeout (`Promise.race`); on timeout it
   logs and returns. Because the row follows the content, a write that
   lands late still yields a whole sample and one that never lands yields
   none — never an empty "Sample" note that the unique index would then
   keep from being re-seeded.

Called **after** the transaction commits, awaited, from both
`UserService.createUserWithWorkspace` (the new user's first workspace) and
`WorkspaceService.create`. Not from invites or any existing workspace. No
`document.created` webhook (a seconds-old workspace has no webhook).

**Removal.** `DELETE /workspaces/:workspaceId/samples` (JWT) — workspace
owner only (403 for a member, 404 for a non-member). Moves every live
document with `sampleKey != null` in that workspace to the Trash through
`DocumentService.trashDocuments`, so it is restorable and emits the usual
events. Response `{ removed: number }`. Idempotent (second call →
`{ removed: 0 }`).

**UI.** A muted "Sample" badge after the title in the documents list (table
and phone rows) when `sampleKey` is set. A "Remove samples" button in the
list toolbar when at least one row has `sampleKey && canManage`; it calls the
endpoint, toasts "Moved N sample(s) to Trash" with an Undo that restores
them, and invalidates the list.

### 3. Documents empty state

`StartNewPanel` (`packages/frontend/src/app/documents/start-new-panel.tsx`):

- **Row 1 — blank:** Doc, Sheet, Slides, Notes, Board (from a shared
  `CREATE_ITEMS`, moved from `document-list.tsx` into
  `app/documents/create-items.ts`), each one click.
- **Row 2 — featured templates:** 4–6 cards from
  `browseTemplates({ scope: "public", category, locale, sort: "popular", limit: 6 })`,
  where `locale` is the gallery's default for this reader
  ([template-catalog-scaling.md](template-catalog-scaling.md) §1.2) and
  `category` comes from the user's use case (§4):
  `team → "work"`, `class → "education"`, `personal → "personal"`,
  `other | null → undefined` (popular overall). Fewer than 4 results with a
  category → refetch without it. One click → `createFromTemplate` in the
  current workspace/folder, then open it. "See all templates" opens the
  existing `NewFromTemplateDialog`. Hidden on the workspace-less
  `/documents` route (no destination) and when the fetch fails.

Placement in `document-list.tsx`:

- `variant="empty"` replaces the unfiltered "No documents yet" state at the
  workspace root. A folder's empty state keeps its copy and gains the panel's
  blank row only.
- `variant="compact"` (blank row + featured row, no heading copy) above the
  table when the root list is unfiltered and **every** row is a sample — the
  state a brand-new user actually sees, since §2 means their list is not
  empty.
- Beneath the `empty` panel sits only a ghost "Upload files…" button, the
  import its copy promises. The panel already covers creating, so a second
  New menu there would only repeat the toolbar's; the view keeps one New.
- An empty folder has no panel, so its outline New menu stays as its way
  to start something in place. That menu gains "New from template"
  (workspace lists only), the same item the toolbar has.
- An empty list renders no table header: sort buttons and "Select all"
  over no rows would be controls that do nothing.

### 4. Use-case prompt and checklist

**Data model** (`User`), migration `20261205100200_user_onboarding`:

```prisma
/// "team" | "class" | "personal" | "other"; null until answered.
onboardingUseCase              String?
/// When the use-case prompt was answered or skipped. Null shows it.
onboardingPromptedAt           DateTime?
/// When the checklist was dismissed. Null shows it.
onboardingChecklistDismissedAt DateTime?
/// The first time this user started a document from a template.
onboardingTemplateUsedAt       DateTime?
```

The migration sets `onboardingPromptedAt` and
`onboardingChecklistDismissedAt` to `now()` for every existing row, so only
accounts created after deploy see the prompt and checklist (no backfill of
the experience, by construction).

**API** (JWT; `OnboardingController` in `packages/backend/src/onboarding/`,
registered in `AuthModule`):

```
GET   /users/me/onboarding          → OnboardingStateDto
PATCH /users/me/onboarding          body OnboardingPatchDto → OnboardingStateDto
```

```ts
export type OnboardingUseCase = 'team' | 'class' | 'personal' | 'other';
export interface OnboardingChecklistDto {
  createdDocument: boolean;   // a Document with authorID = me exists (live or trashed)
  invitedTeammate: boolean;   // a WorkspaceInvite createdBy me, or another member in a workspace I own
  sentMessage: boolean;       // a ChatMessage with authorId = me exists
  usedTemplate: boolean;      // onboardingTemplateUsedAt != null
}
export interface OnboardingStateDto {
  useCase: OnboardingUseCase | null;
  /** True once the prompt was answered or skipped. */
  prompted: boolean;
  checklistDismissed: boolean;
  checklist: OnboardingChecklistDto;
}
export interface OnboardingPatchDto {
  /** Answer the prompt (sets promptedAt too). */
  useCase?: OnboardingUseCase;
  /** true = skip the prompt without answering. */
  skipPrompt?: boolean;
  /** true = dismiss the checklist. */
  dismissChecklist?: boolean;
}
```

Validation: `useCase` must be one of the four; unknown keys rejected by the
global `ValidationPipe`. `TemplateService.use` sets
`onboardingTemplateUsedAt` when null (best-effort `updateMany … where null`,
`.catch` + warn, never fails the use).

**UI** (`packages/frontend/src/app/onboarding/`), one card mounted in
`AppSidebar` above `NavUser`, hidden entirely once `prompted &&
checklistDismissed`:

- **Prompt (while `!prompted`):** "What will you use Wafflebase for?" with
  four chips — Team project, Class, Personal notes, Other — and "Skip". One
  click PATCHes and the card turns into the checklist. Not a modal.
- **Checklist (while `prompted && !checklistDismissed`):** "Get started",
  `n/4` progress, items *Create a document* (→ documents list),
  *Invite a teammate* (→ settings; owner of the current workspace only, so
  a member sees three), *Send a message* (→ Chat), *Try a template*
  (→ templates). Ticks come from the DTO; the query refetches on window
  focus and after the list's create mutations. A close button dismisses;
  when all items are done it shows "You're all set" with Dismiss.
- **Phones:** below `md` the sidebar is an off-canvas sheet that starts
  closed, so the prompt is also shown inline above the featured templates
  in `StartNewPanel` (`InlineUseCasePrompt`, `md:hidden`) — the row the
  answer drives. After an answer it leaves a focused status line.
- **Focus and touch:** answering moves focus to the "Get started" heading;
  dismissing moves it to the account row, so focus never falls to
  `<body>`. Chips, Skip and the close button grow to 44px on a coarse
  pointer.

Shared frontend contract, `packages/frontend/src/api/onboarding-state.ts`
(read side, also consumed by §3):

```ts
export type OnboardingUseCase = "team" | "class" | "personal" | "other";
export type OnboardingChecklist = { createdDocument: boolean; invitedTeammate: boolean; sentMessage: boolean; usedTemplate: boolean };
export type OnboardingState = { useCase: OnboardingUseCase | null; prompted: boolean; checklistDismissed: boolean; checklist: OnboardingChecklist };
export const ONBOARDING_QUERY_KEY = ["onboarding"] as const;
export async function fetchOnboardingState(): Promise<OnboardingState>;
```

### 5. "Copy to my workspace" on the live demo

**API.** `POST /demo/copy` (JWT, `UserThrottlerGuard`, 10/min), body
`{ token: string; workspaceId: string }` (id or slug), response the created
`Document` (same shape as `POST /templates/:id/use`). The token must be one
of the demo share tokens the server already knows
(`parseDemoResetConfig(...).targets`, i.e. `WAFFLEBASE_DEMO_RESET_TARGETS`)
or listed in the optional `WAFFLEBASE_DEMO_COPY_TOKENS` (comma-separated);
anything else is 404. This keeps "copy from a share link" from becoming a
general capability of every viewer link. The source is read through
`ShareLinkService.findByToken` (live-only), destination membership through
`WorkspaceService.assertMember`, and the copy through
`DocumentCopyService.copy(source, userId, { workspaceId, folderId: null, title: source.title })`
— the cross-workspace path that re-hosts images.

**UI.** `DemoSection` shows "Copy to my workspace" under the live pane for
the active tab's token. It links to `/demo/copy?token=<token>`, a route
inside `PrivateRoute` (outside `Layout`): a signed-out visitor goes through
`/login?returnTo=/demo/copy?token=…` (existing `loginPathFor` /
`safeReturnPath`) and lands back there. `CopyDemoPage` reads workspaces and
always waits for a click: one → a "Copy to <workspace>" confirm; several → a
short picker. It never copies on load, because the demos are world-editable
editor links: a crafted link would otherwise drop whatever someone last
wrote into the demo into the visitor's workspace under their name. On success it
`navigate(getDocumentPath(doc), { replace: true })`; on error it shows the
message with a link home. A ref guards the POST against double-mount.

### Failure handling summary

| Step | Runs | On failure |
| --- | --- | --- |
| Welcome message | inside the creation transaction (Postgres) | the transaction fails as it would today; it is two inserts on a fresh channel, no new failure class |
| Sample seeding | after commit, awaited, 5 s bound | logged, no row (content is written before the row), sign-up succeeds |
| Onboarding GET/PATCH | on demand | card hides on fetch error; no retry storm (`retry: 1`) |
| Template-used stamp | after the copy | logged, use succeeds |
| Demo copy | on demand | 404 / error page; copy rolls itself back (existing `DocumentCopyService`) |

### Test plan

Backend (Jest):

- `default-channel.spec.ts`: `createDefaultChannel` writes one welcome
  message (`seq 1`, `systemKind 'welcome'`, `authorId null`) and the channel
  has `lastSeq 1`; `ensureDefaultChannel` writes none.
- `chat-message.service.spec.ts`: `toDto` carries `systemKind`; editing the
  welcome is refused; an owner can delete it.
- `sample-seed.service.spec.ts`: creates one note with `sampleKey
  'welcome'`; a second call is a no-op; a Yorkie failure creates no row and
  does not throw; a hang returns after the timeout with no row, and a write
  that lands late still inserts it.
- `welcome-note.spec.ts`: markdown snapshot, slug interpolated.
- `user.service.spec.ts` / `workspace.service.spec.ts`: seeding is called
  after commit; a rejecting seeder does not fail creation.
- document controller: `DELETE /workspaces/:id/samples` — owner trashes
  samples only, member 403, non-member 404, idempotent.
- `onboarding.service.spec.ts`: each checklist flag from fixture rows;
  PATCH semantics (answer, skip, dismiss); invalid use case 400.
- `template.service.spec.ts`: `use` stamps `onboardingTemplateUsedAt` once
  and survives a failing stamp.
- `demo-copy.controller.spec.ts`: allowed token copies into the member's
  workspace; unknown token 404; non-member 404; trashed source 404.
- e2e (DB): sign-up creates user + workspace + `#general` + welcome +
  sample note row.

Frontend (Vitest):

- `welcome-card.test.tsx`: three cards for an owner, two for a member;
  Create a document calls the API and navigates.
- `group-messages` test: a system message never groups.
- documents list: Sample badge, Remove samples visibility and call.
- `start-new-panel.test.tsx`: blank row creates; use case → category
  mapping; fallback when <4; hidden without a workspace.
- empty-state New menu contains "New from template".
- onboarding card: prompt → checklist transition, skip, dismiss, owner-only
  invite item, progress count.
- `copy-demo-page.test.tsx`: single workspace copies once and navigates;
  several → picker; error state.

### Risks and Mitigation

- **Sign-up latency.** The seed is one Yorkie attach + push, bounded at 5 s;
  the welcome is two inserts. Measured in review; if it hurts, the seed can
  become fire-and-forget without changing any contract.
- **Sample noise for second workspaces.** Every new workspace gets the
  sample; it is one note and one click to remove.
- **Copy-from-link abuse.** Only server-allow-listed demo tokens are
  copyable; throttled per user.
- **Unknown future `systemKind`.** Renders as a plain line with its body.
- **Parallel implementation.** Five tracks own disjoint files; the shared
  contracts above are fixed. See
  `docs/tasks/archive/2026/12/20261205-first-run-onboarding-todo.md`.
