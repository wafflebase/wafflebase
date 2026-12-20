# Chat-First Workspace — Task Tracking

Make Chat the workspace's front door: Chat above Documents in the sidebar,
`/w/:ws` as a remembering home, the documents list at `/w/:ws/documents`,
the editor chat panel remembered on desktop, and a "discussed in #channel"
signal on the documents list and the editor's chat toggle. Design:
`docs/design/chat-first-workspace.md`.

## Plan

### Routes and landing
- [x] `workspace-paths.ts`: `workspaceHomePath`, `workspaceDocumentsPath`
- [x] `last-section.ts`: read/write `wafflebase:workspace-section:<id>`
      (default `"chat"`), with tests
- [x] `WorkspaceHome` redirect at `/w/:workspaceId` (`?folder=` →
      documents; else last section), with tests
- [x] Route `/w/:workspaceId/documents` → `WorkspaceDocuments`; it and the
      Chat page write the last section on mount
- [x] Move every bare `` `/w/${slug}` `` to a helper (home-or-redirect,
      Layout, marketing-page, invite-accept, workspace-settings delete,
      editor fallbacks + workspace switch, file-shell, use-documents-path)
- [x] Guard test: no `` `/w/${…}` `` literal outside `workspace-paths.ts`
- [x] Sidebar order Chat → Documents; Documents at `/w/:ws/documents`;
      `route-titles.ts` entry; update nav tests
- [x] Empty default-channel intro: Invite people (owners) + Go to Documents

### Chat panel memory
- [x] `useRightPanels`: restore `wafflebase:chat-panel-open` on desktop
      only; write on every `chatOpen` change; tests for phone, slot rule,
      `?chat=`

### Discussion signal
- [x] Backend `GET /workspaces/:ws/chat/documents/discussed` sharing the
      `sharedIn` filters; unit tests + DB e2e (run on a scratch database)
- [x] Frontend `fetchDocumentsDiscussed`, `chatKeys.discussed(ws)` (60 s
      stale, focus refetch, invalidate on own card post)
- [x] Documents list chip in the title cell (unread dot from cached
      channel list; click → `?chat=`)
- [x] Editor chat toggle dot (and `⋮` menu item on phone)

### Docs and wrap-up
- [x] chat.md dated amendment (done in the design PR)
- [x] `packages/documentation`: index, getting-started, phone, edit-together
- [~] Retake docs screenshots showing the old sidebar/landing:
      `start/overview-documents-list.png`, `start/phone-documents-list.png`,
      `collaborate/workspaces-switcher.png` — partly done (`phone-documents-list.png` retaken in #1262); the other two shots are left as docs polish.
- [x] Phone Before → After pairs (pr-before-after), in #1239
- [x] `pnpm verify:fast`, `/self-review` (2 rounds), PR #1239

## Review

Built as five parallel tracks (routes, panel, backend, signal, docs), each
reviewed and fixed on its own branch, then merged without conflicts.

Departures from the design, all deliberate:

- The path guard rejects only a bare `/w/${…}` (end, `?`, `#`, or a
  following interpolation); sub-route links like `/w/${ws}/settings` stay.
- `use-workspace-nav-items.ts` builds its own paths: lint:arch forbids
  `src/hooks` importing `@/app/*`.
- WorkspaceHome sends an unresolvable workspace to Documents, which already
  renders the "no access" state.
- `useRightPanels` restates the 768px breakpoint as `DESKTOP_MIN_WIDTH`
  (editor tests mock `use-mobile` with only `useIsMobile`); a test pins it.
- Slides keeps its own panel union, so it calls the exported
  `restoreChatPanel` / `useRememberChatPanel` directly (desktop restores,
  phone only records).
- `discussed` returns a thread-only reply's root seq, since lastReadSeq
  advances only along the channel flow; its 14-day cutoff is computed in SQL
  to avoid session time-zone conversion.
- The toggle dot uses only the channel the document was shared in, not the
  panel's last-channel fallback, and needs `unreadCount > 0` so the
  viewer's own card does not read as unread.

Left open (minor): the new `UnreadDot` is not yet adopted by the channel
list, switcher and panel; edits or deletes of a card leave the chip up to
60 s stale; no test for a non-owner seeing no "Invite people".
