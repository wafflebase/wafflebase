# Chat-First Workspace — Task Tracking

Make Chat the workspace's front door: Chat above Documents in the sidebar,
`/w/:ws` as a remembering home, the documents list at `/w/:ws/documents`,
the editor chat panel remembered on desktop, and a "discussed in #channel"
signal on the documents list and the editor's chat toggle. Design:
`docs/design/chat-first-workspace.md`.

## Plan

### Routes and landing
- [ ] `workspace-paths.ts`: `workspaceHomePath`, `workspaceDocumentsPath`
- [ ] `last-section.ts`: read/write `wafflebase:workspace-section:<id>`
      (default `"chat"`), with tests
- [ ] `WorkspaceHome` redirect at `/w/:workspaceId` (`?folder=` →
      documents; else last section), with tests
- [ ] Route `/w/:workspaceId/documents` → `WorkspaceDocuments`; it and the
      Chat page write the last section on mount
- [ ] Move every bare `` `/w/${slug}` `` to a helper (home-or-redirect,
      Layout, marketing-page, invite-accept, workspace-settings delete,
      editor fallbacks + workspace switch, file-shell, use-documents-path)
- [ ] Guard test: no `` `/w/${…}` `` literal outside `workspace-paths.ts`
- [ ] Sidebar order Chat → Documents; Documents at `/w/:ws/documents`;
      `route-titles.ts` entry; update nav tests
- [ ] Empty default-channel intro: Invite people (owners) + Go to Documents

### Chat panel memory
- [ ] `useRightPanels`: restore `wafflebase:chat-panel-open` on desktop
      only; write on every `chatOpen` change; tests for phone, slot rule,
      `?chat=`

### Discussion signal
- [ ] Backend `GET /workspaces/:ws/chat/documents/discussed` sharing the
      `sharedIn` filters; unit + e2e (scratch DB) tests
- [ ] Frontend `fetchDocumentsDiscussed`, `chatKeys.discussed(ws)` (60 s
      stale, focus refetch, invalidate on own card post)
- [ ] Documents list chip in the title cell (unread dot from cached
      channel list; click → `?chat=`)
- [ ] Editor chat toggle dot (and `⋮` menu item on phone)

### Docs and wrap-up
- [ ] chat.md dated amendment (done in the design PR)
- [ ] `packages/documentation`: index, getting-started, phone; retake
      sidebar screenshots
- [ ] Phone Before → After pairs (pr-before-after)
- [ ] `pnpm verify:fast`, `/self-review`, PR

## Review

_Filled in after implementation._
