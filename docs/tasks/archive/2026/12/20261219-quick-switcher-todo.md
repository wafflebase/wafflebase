# Quick switcher — todo

Design: [docs/design/quick-switcher.md](../../../../design/quick-switcher.md).
Branch: `feat/quick-switcher`. One PR.

## Contract (written first, shared by every track)

All under `packages/frontend/src/components/quick-switcher/`:

- [x] `types.ts` — `SwitcherRow`, `SwitcherSection`, `SwitcherContext`, `SwitcherSource`
- [x] `mod-k.ts` — `isModK(e)`, `modalSurfaceOpen()` (moved from chat-shortcuts)
- [x] `use-quick-switcher.ts` — `QuickSwitcherContext`, `useQuickSwitcher()`
- [x] `messages.ts` — en/ko strings

## Track A — shell (dialog + provider + entry)

- [x] `quick-switcher.tsx` — dialog/combobox over sections (lifted from
      `app/chat/channel-switcher.tsx`): ↑/↓ wrap across sections, Enter,
      Esc, IME guard, `role="group"` per section, reset on open, scroll
      active into view, focus contract on close
- [x] `quick-switcher-provider.tsx` — open state, global Mod+K listener
      (blocked by `modalSurfaceOpen()` and `[data-chat-edit]`; second Mod+K
      closes), `registerRestoreFocus`, route-dependent section order
      (chat route: chat, documents, actions; else documents, chat, actions)
- [x] Mount provider in `app/Layout.tsx` only when a workspace resolves
- [x] App sidebar "Search ⌘K" row (hidden without provider)
- [x] Tests

## Track B — sources

- [x] `sources/chat-source.tsx` — `useChatSource`: `switcherItems()` uncapped,
      `RowContent` moved, channel → navigate, person → `useOpenDm` → navigate
- [x] `sources/documents-source.tsx` — `useDocumentsSource` +
      `useDocumentSearchResults`: recent 5 when empty; debounced search,
      first 6, highlight, `getDocumentPath`; shares the documents list's
      query key
- [x] `sources/actions-source.tsx` — `useActionsSource`: "Show all documents"
      (hasMore or >6) → documents list `?q=`; "Search messages" (≥2 chars)
      → `/w/:ref/chat[/:channelId]?search=`
- [x] Tests

## Track C — chat page

- [x] Drop chat page's own switcher, Mod+K handling and `switcherOpen`
- [x] `searchQuery` state → `?search=` URL param (push on open, replace on
      close); landing redirect keeps `search`
- [x] "Jump to…" → `useQuickSwitcher()?.open()`; register
      `focusConversation` as restore focus
- [x] `chat-shortcuts.ts` imports `modalSurfaceOpen`/Mod+K from `mod-k.ts`;
      shortcut sheet still lists Mod+K
- [x] Delete `app/chat/channel-switcher.tsx`; update `tests/app/chat/chat-page.test.tsx`

## Integrate + verify

- [x] frontend typecheck (no new errors), lint, tests
- [x] Review: correctness vs design anti-goals, chat regressions, a11y/i18n
- [~] Browser: Mod+K on documents + chat; docs editor Mod+K still links
      (not done: local login is GitHub OAuth only; left for PR smoke test) — skipped (local login needs GitHub OAuth); shipped in #1323/#1324 and released in v0.7.0.
- [x] `pnpm verify:fast`; PR

## Review

Integration (2026-12-19):

- Tracks A/B/C fit without contract changes. Deviations from the brief,
  now reflected in the design doc: the provider is always mounted and inert
  without a workspace; `SwitcherContext` carries `workspaceRef` (cache keys
  and paths) and `activeChannelId`; recents fetch 6 (shared `@recent`
  key) and show 5.
- Fixed: a chat-source pick on a chat route now keeps `?search=`, so the
  message results stay open across a switcher pick as they did with the old
  chat switcher (2 new tests).
- Shortcut sheet label and user docs (`collaborate/chat*.md`) now say Mod+K
  finds documents too and works on every workspace page.
- Verified: `tsc -p tsconfig.app.json` shows no errors in changed files;
  eslint clean; `lint:arch` exits 0; full frontend Vitest 6148 passed.
- Open: `components/quick-switcher/sources/*` import from `@/app/*`
  (same as existing `components/chat/*`); `lint:arch` does not catch it
  today. Leaving a channel from the ⋯ menu still drops `?search=`.

Self-review (2026-12-19/20):

- Workflow review (3 lenses) found 6 issues; all fixed before the first
  commit.
- Panel round 1: 3 blocking (repeat search Back-step, failed doc search read
  as no match, duplicated search hook) — fixed.
- Panel round 2: 1 test gap (layout-independent Mod+K) — fixed; two lenses
  hit a usage limit and reran in round 3.
- Panel round 3: 1 security finding (typed search text in GA/Sentry URLs) —
  fixed by redacting `q`/`search` in `lib/redact-url.ts`. Loop bound reached;
  no round 4.
- Impeccable harden + clarify (code read): 11 of 13 fixed; deferred the phone
  sheet→dialog focus race (needs a device) and reopening after a failed DM.
