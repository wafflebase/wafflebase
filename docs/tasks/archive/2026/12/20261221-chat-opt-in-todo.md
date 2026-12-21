# Workspace chat opt-in, and templates that open on something

A new account lands in Chat, with a sidebar that puts Chat above Documents
and editors that each carry a chat toggle. For someone who came to write a
document that reads as two products at once. Separately, the workspace
Templates tab and the "New from template" picker open on "This workspace",
which is empty in every new workspace.

Decisions (from the maintainer, 2026-12-21):

- Chat is a **workspace setting**, owner-controlled, **off by default**.
- **Existing workspaces are turned off too** (no grandfathering).
- When the workspace has no templates of its own, the template surfaces
  open on the public gallery.

## Plan

### Backend
- [x] `Workspace.chatEnabled Boolean @default(false)` + migration
- [x] `UpdateWorkspaceDto.chatEnabled` (optional boolean); owner-only update
- [x] Welcome note drops the "Send a message" line (new workspaces start off)
- [x] App Store demo seed turns chat on (its screenshots show chat)

### Frontend
- [x] `Workspace.chatEnabled`; `useWorkspaceChatEnabled(ref)` hook
- [x] Sidebar: Chat nav item, badge, Online section only when enabled
- [x] Onboarding checklist: "Send a message" only when enabled
- [x] `/w/:ws` home → documents when disabled; `/w/:ws/chat` redirects
- [x] Editors: `ChatPanelProvider` takes `workspaceId`; toggle, panel,
      `?chat=` and "Send to chat" go inert when disabled
- [x] Documents list discussion chip off when disabled
- [x] Tab-title unread count counts only enabled workspaces
- [x] Quick switcher: chat source + "Search messages" only when enabled
- [x] Profile card "Message", Away menu item gated
- [x] Workspace settings: "Chat" switch (owner), Emoji section only when on
- [x] Templates tab + New-from-template: open on Public when the workspace
      has none

### Docs
- [x] `docs/design/chat-first-workspace.md` amended (chat is opt-in)

### Verify
- [x] Unit tests (backend + frontend) for the new behavior
- [x] `pnpm verify:fast`
- [x] Screenshot: new account (chat off), settings toggle, chat on

## Out of scope (follow-up)

- A server-side gate on chat APIs/MCP/CLI when chat is off. This pass hides
  chat in the UI; an agent can still post through the API.

## Review

- Backend: column + migration (all rows `false`), `UpdateWorkspaceDto`
  boolean, welcome note without the chat line, App Store seed forces chat
  on each run (an already-seeded workspace reads `false` after migrating).
- Frontend: one read (`useWorkspaceChatEnabled`, false until the list
  resolves). `ChatPanelProvider` now requires the document's `workspaceId`
  and owns the editor gate, so the seven detail pages changed one prop
  each. Also gated beyond the plan: the bot dialog's Message button (a chat
  DM) and the Online list's profile card (it only lives in that list).
- Bots section stays visible with chat off: bots are not listed under
  Members, so hiding the section would leave owners no way to delete one.
- Templates: `useTemplateTab` asks for one workspace listing and mounts the
  tabs once it answers; `?tab=public` skips the probe.
- Verified: `pnpm verify:fast` green; backend workspace/sample suites;
  frontend 650 files / 6.5k tests. In the browser (local dev): chat off →
  sidebar without Chat/Online, home → Documents, Templates opens on Public
  gallery, Settings shows the Chat section; turning it on brings Chat and
  Online back. The switch first flipped only after the refetch; it now
  follows the click (pending variable + `setQueryData`).
- Not run: browser/visual lane, backend e2e (no server behaviour changed
  beyond the flag).
