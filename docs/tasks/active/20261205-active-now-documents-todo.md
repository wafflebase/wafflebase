**Created**: 2026-12-05

# Active now: documents other people are in right now

Issue #1220. Presence (`editors`) already rides on every documents-list row,
but the list is fetched one folder at a time, so "which doc is everyone in?"
means opening folders one by one. Add one workspace-wide place that answers it.

## Scope

- Sidebar entry "Active now" between Documents and Templates, with a count
  badge when it is non-empty.
- A page listing every live workspace document someone **else** currently has
  open: type icon, title, presence avatars, the folder it lives in.
- Clicking a title opens the document through the same `<Link>` the list uses
  (Enter, modifier-click for a new tab).
- Empty state: "No one else is in a document right now."
- 5s refresh, the same cadence `workspace-documents.tsx` already polls
  presence on. No new realtime channel.

## Tasks

- [x] Backend `GET /workspaces/:workspaceId/active`: live workspace documents
      whose Yorkie presence holds at least one editor who is not the caller.
      Member-gated like the other workspace lists; reuses `attachMeta`.
- [x] Backend unit tests for the self-only exclusion and member gating.
- [x] `fetchActiveDocuments` in `api/workspaces.ts`.
- [x] `app/documents/active-page.tsx` + route `/w/:workspaceId/active`.
- [x] "Active now" nav item + badge wired in `AppSidebar` off the same query
      key the page uses, so the two share one request.
- [x] `NavItem.badgeLabel` so the badge's screen-reader text is not always
      "unread".
- [x] Route title entry.
- [x] Frontend unit tests: page rows/empty state, nav item list.

## Out of scope

- Realtime push for presence (v1 polls, as the issue asks).
- The lighter "collapsible strip at the top of Documents" alternative — the
  sidebar entry is the issue's primary proposal and answers the question from
  anywhere in the workspace.
