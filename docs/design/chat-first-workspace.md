---
title: chat-first-workspace
target-version: 0.6.23
---

# Chat-First Workspace

## Summary

A team checks chat far more often than it opens the documents list, and the
first question of a working day — what happened while I was away — is a
chat question. Today a workspace opens on the documents list and chat is the
second sidebar item, so that question costs a click every morning, and once
a person is inside a document there is almost no sign that anyone is
talking about it.

This design makes chat the workspace's front door without rebuilding the
shell ([chat.md](chat.md) layout **A + C** stays; layout **B**, the
chat-first app rail, stays rejected):

- **Chat comes first.** Chat moves above Documents in the sidebar, and
  `/w/:workspaceId` becomes the workspace *home*, which opens Chat. The
  documents list moves to `/w/:workspaceId/documents`.
- **The home remembers.** A person lands where they last worked in that
  workspace — Chat or Documents. Someone new starts in Chat; a team that
  does not use chat goes to Documents once and stays there.
- **The editor remembers the chat panel.** On a desktop, the editor's chat
  panel reopens if it was open when the person last left an editor.
- **Documents show their conversations.** The documents list marks a
  document that was shared in one of the viewer's channels in the last
  14 days, with the channel's name, and the editor's chat toggle shows a dot
  when the document's channel has messages the viewer has not read.

This amends chat.md's "Documents stay the centre" (see
[Relation to chat.md](#relation-to-chatmd)).

### Chat is opt-in (amended for 0.7.2)

Chat-first proved too much for a new account: sign-up landed in an empty
`#general`, the sidebar led with Chat, and every editor carried a chat
toggle, so someone who came to write a document met two products at once.
Chat is now a **workspace setting**, owned by the workspace's owners and
**off by default** — for new workspaces and, by the maintainers' call,
for existing ones too (the migration adds the column `false` everywhere).

- **Data.** `Workspace.chatEnabled Boolean @default(false)`, returned with
  every workspace and changed through `PATCH /workspaces/:id`
  (`{ chatEnabled }`, owner only). Channels, messages and the default
  `#general` are still created and kept, so turning chat on later shows a
  workspace's history as it was.
- **Off means invisible, not deleted.** With chat off: no Chat sidebar item,
  badge or Online list; `/w/:ws` and `/w/:ws/chat` go to the documents list;
  editors render no chat toggle or panel and ignore `?chat=` and the
  remembered panel (`ChatPanelProvider` takes the document's `workspaceId`
  and goes inert); no "Send to chat"; no discussion chip; the tab-title
  count, quick-switcher chat section and "Search messages", the account
  menu's Away (shown once any workspace has chat on), the bot dialog's
  Message button and the Emoji settings section all drop out. The
  onboarding checklist loses "Send a message", and the welcome note never
  had it to begin with.
- **One read.** The frontend reads the flag from the cached `["workspaces"]`
  list (`useWorkspaceChatEnabled`), false until it resolves, so chat appears
  once known rather than flashing away.
- **With chat on**, everything below applies unchanged.
- **Chat links.** A bell row, push or bookmark that opens `/w/:ws/chat/…`
  in a chat-off workspace lands on the documents list with a toast saying
  chat is off and that an owner can turn it on.
- **The server refuses too.** With chat off, every workspace-scoped chat
  route, web or `/api/v1`, answers 403 `CHAT_DISABLED`
  (`chat/chat-enabled.ts`), so the MCP tools and the CLI fail with a message
  that says who can turn it on. The gate is in the two lookups all of chat
  goes through: `ChatChannelService.resolve` (by channel or message) and
  `assertChatMember` (by workspace). Somebody outside the workspace still
  gets 404. Beyond those routes:
  - *Notifications*: a refused post notifies nobody, and the bell's chat
    writers find no recipients in a chat-off workspace, so a post accepted
    just before chat went off is silent as well. That check is a read, not a
    lock: a notification already past it is still delivered. Rows already in
    the bell stay.
  - *Bots*: `agent next`, `thread` and `reply` are refused and a parked poll
    is handed nothing. Queued tasks wait for chat to come back; `complete`
    still works, since it posts nothing.
  - *Share extension*: its channel list is empty rather than refused, since
    it loads together with the folders; sharing to a channel is refused.
  - *Reports*: reporting a chat message is refused with the rest, reporting a
    comment is not. Moderators can still remove a reported message.
  - *Not gated*: the per-user routes that name no workspace (`/chat/stream`,
    own presence and away, recent emoji). They carry ids, never messages.

### Goals

- Entering a workspace answers "what happened while I was away" with no
  extra click, on desktop and phone.
- No existing link breaks: `/w/:ws?folder=…`, an editor's back button, and
  the workspace switcher all still reach the place they meant.
- A person who does not use chat is never sent back to it after choosing
  Documents.
- Someone working in a document can see, without opening anything, that
  the document is being discussed and where.

### Non-Goals

- **No new app shell.** No left app rail and no documents-as-channel-tabs
  (chat.md layout B). The sidebar, header and editors keep their shape.
- **No second inbox.** The discussion signal is a passive hint on a row
  and a dot on a toggle. It is never counted, summed into a badge, or
  listed anywhere you have to clear.
- **No server-side preference.** The landing choice and the panel state are
  per-browser `localStorage` conveniences, as chat's last channel already
  is. Syncing them across devices is a later step.
- **No workspace-level setting** for the landing page. The per-person memory
  covers teams that do not use chat; an owner-set default can come later
  if teams ask for one. (Superseded in 0.7.2: chat as a whole is now a
  workspace setting, off by default; see "Chat is opt-in" above.)
- **No `/api/v1` or CLI verb for the discussion signal** in this pass. An
  agent can already read a channel's Files list; a "discussed documents"
  verb can follow if an agent needs it.
- **No usage metrics.** Whether chat-first was the right call is judged by
  feedback; adding analytics for it is out of scope.

## Proposal Details

### Routes

| Path | Before | After |
| --- | --- | --- |
| `/` (signed in, no `#section`) | → `/w/<first>` (documents) | → `/w/<first>` (home) |
| `/w/:ws` | Documents list | **Home**: redirects to Chat or Documents |
| `/w/:ws?folder=<id>` | Documents list in a folder | → `/w/:ws/documents?folder=<id>` |
| `/w/:ws/documents` | — | **Documents list** (`?folder=` as today) |
| `/w/:ws/chat/:channelId?` | Chat | unchanged |

The home is a redirect component, `WorkspaceHome`, mounted at
`/w/:workspaceId` inside `Layout`. It renders nothing of its own and
navigates with `replace`, so Back never returns to it:

1. A `folder` query parameter means an old documents link: go to
   `/w/:ws/documents` with the query string preserved.
2. Otherwise read the last section for this workspace (below) and go to
   `/w/:ws/documents` or `/w/:ws/chat`. With no stored value, go to Chat.

The redirect keeps the slug or id the URL used. `nav-main` already
canonicalises `/w/<id>/…` to the slug for active-state matching.

#### Path helpers

Every bare `` `/w/${slug}` `` in the frontend means one of two things today,
and each call site moves to one of two helpers in a new
`src/app/workspaces/workspace-paths.ts`:

- `workspaceHomePath(slug)` → `/w/:slug`, for **entering a workspace**: the
  `/` redirect (`home-or-redirect.tsx`), the workspace switcher (`Layout.tsx`
  and each editor's `onWorkspaceChange`), the marketing page's "Open app"
  link, accepting an invite, and the landing after a workspace is deleted.
- `workspaceDocumentsPath(slug, folderId?)` → `/w/:slug/documents[?folder=]`,
  for **returning to the list**: an editor's fallback when its document is
  gone or forbidden (`docs`, `slides`, `notes`, `board`, `documents/*-detail`),
  `useDocumentsPath` (the file viewer's back button and Esc), and the
  sidebar's Documents item.

An editor's back button keeps going to the documents list, not the home:
someone who left the list to open a document expects to come back to it.

#### Sidebar

`useWorkspaceNavItems` lists **Chat, Documents**, Templates, Analytics,
Trash, Settings, with Documents at `/w/:ws/documents`. `nav-main`'s
prefix-plus-most-specific rule needs no change: neither item is the other's
prefix any more, so the special case that kept Documents from lighting up
on `/chat` disappears. The workspace-less fallback (`/documents`,
`/settings`) is unchanged; it has no chat.

`route-titles.ts` gains `/w/:workspaceId/documents` → "Documents". The
`/w/:workspaceId` entry stays as a fallback title for the instant before the
redirect.

### Landing memory

`src/app/workspaces/last-section.ts`, modelled on `chat/last-channel.ts`:

- Key `wafflebase:workspace-section:<workspaceId>`, value `"chat"` or
  `"documents"`. Keyed by the workspace's **id**, not its slug, so renaming
  a workspace keeps the memory.
- `readLastSection(ws)` / `writeLastSection(ws, section)`, each wrapped in
  `try/catch` ("A convenience only."). A missing, unreadable or unknown value
  reads as `"chat"`.
- **Written** when the Chat page or the documents list mounts. Nothing else
  writes it: opening a document, Templates, Trash or Settings leaves it as
  it was, so a person who goes Documents → a sheet → closes the tab lands
  on Documents next time.

Because chat's own landing already picks the last channel (or `#general`)
on desktop and shows the channel list on a phone, landing in Chat needs no
new logic beyond the redirect.

### First visit to an empty chat

Chat-first means a brand-new workspace opens on an empty `#general`. Its
`ChannelIntro` today greets the channel; for the default channel in a
workspace with no messages yet it also offers the two ways forward:

- **Invite people**, a link to workspace Settings, where owners create
  invite links (shown to owners only; invites are owner-only today).
- **Go to Documents**, a link to `/w/:ws/documents`.

Following the Documents link writes `"documents"` through the normal mount
write, so a solo user who never chats is in Documents from then on. The intro
reverts to its ordinary form once the channel has a message.

### Chat panel memory (editors)

`useRightPanels` gains one persisted value: whether the right slot last
showed chat.

- Key `wafflebase:chat-panel-open`, `"1"` or absent, one per browser (it is
  a way of working, not a property of a workspace).
- **Restored only on a desktop viewport** (`window.innerWidth >=
  MOBILE_BREAKPOINT`, read directly the way `chat-page.tsx` does, because
  `useIsMobile` starts `false`). On a phone the panel is a 50dvh bottom
  sheet and must never open by itself.
- **Written** whenever `chatOpen` changes by any path: the toggle, Send to
  chat, closing the panel, or opening comments or history (which closes
  chat by the existing slot rule). The stored value is always "what the
  right slot last showed was chat", so it never fights the slot rule.
- `?chat=<channelId>` still opens the panel regardless, and the revision
  preview still hides it.

### Discussion signal

#### Backend

One endpoint beside the existing per-document `sharedIn`:

```
GET /workspaces/:workspaceId/chat/documents/discussed
→ { documents: Array<{ documentId, channelId, sharedAt, seq }> }
```

- For each document referenced in the **last 14 days** in a channel the
  caller is a member of, the most recent reference: `DISTINCT ON
  (r."documentId") … ORDER BY r."documentId", r."createdAt" DESC`, joined to
  `ChatMessage` for its `seq`. `LIMIT 500`.
- The same filters as `sharedIn` (`chat-document-refs.ts`): member join,
  archived channels out, soft-deleted messages out, trashed and other-
  workspace documents out. `sharedIn` and the new query share one SQL
  fragment so the two cannot drift.
- `assertWorkspaceMember`, `UserThrottlerGuard` with `REF_READ_THROTTLE`.
- It scans `ChatDocumentRef` by `(channelId, createdAt)` over the caller's
  channels, an index that already exists. No migration.

It is workspace-wide rather than per folder: one cached answer serves every
folder the person browses, and 14 days bounds it.

#### Freshness

The client query (`chatKeys.discussed(ws)`) has a 60 s `staleTime`, refetches
on window focus, and is invalidated when the viewer posts a message with a
document card. It does not ride the SSE stream: stream `message` events carry
no refs, and a "being discussed" hint a minute late costs nothing.

Unread state does not come from this endpoint. The client compares the
reference's `seq` with the channel's `lastReadSeq` from the channel list
already in the cache (`chatKeys.channels(ws)`, which feeds the sidebar badge
and is kept live by the stream). Reading the channel clears the emphasis at
once without refetching.

#### Documents list

In the title cell, after the presence avatars (`document-list.tsx`, the one
column that survives a phone):

- A muted chip with the channel's name — `# q4-planning`, or the other
  person's name for a DM — and the relative time on hover
  (`Shared in #q4-planning · 2h ago`).
- When that reference is unread, the chip carries the same unread dot the
  channel list uses. No number.
- Clicking it opens the document with `?chat=<channelId>`, so the editor
  opens with that conversation beside it (chat.md journey 2).
- A channel missing from the cached list (left since) shows no chip.

#### Editor

The chat toggle already shows the viewer's badge (DMs + mentions). It adds a
**dot**, never a number, when the channel the panel would open for this
document (`useDocumentSharedChannelId`) has unread messages, and the panel is
closed. The tooltip names it: "New messages in #q4-planning". The badge, when
present, wins over the dot.

### Relation to chat.md

chat.md's Summary says "Documents stay the centre", and its anti-goal
"Documents become guests" names a chat-rebuilt shell. This design moves the
*front door*, not the shell:

- Documents keep their own route, sidebar item, list, and every editor
  unchanged; a document is never shown inside a channel.
- The rejected layout B (app rail, documents as channel tabs) stays
  rejected.

chat.md gets a dated amendment under its Summary pointing here.

### Phone

- Home → Chat lands on the channel list (chat-layout's top level), which is
  how a phone messenger opens.
- The sidebar sheet lists Chat first.
- The documents chip is the only discussion signal on a phone; the editor's
  chat toggle lives in the `⋮` menu, where the dot shows on the menu item.
- The chat panel is never restored on a phone.

### User-facing documentation

`packages/documentation` describes the documents list as where you start
(`index.md`, `start/getting-started.md` — "Wafflebase opens your workspace on its documents list" — and the `start/phone.md` sidebar list).
These pages are updated to say a workspace opens on Chat and that Documents
is the second sidebar item; screenshots that show the sidebar are retaken.

### Risks and Mitigation

| Risk | Mitigation |
| --- | --- |
| A team that does not use chat opens on an empty channel | Landing memory sends them to Documents after one visit; the empty `#general` intro links there |
| Memory is per browser, so a new device starts in Chat again | Accepted; a server-side preference is a non-goal for now |
| An old `/w/:ws?folder=…` link or bookmark | `WorkspaceHome` forwards any `folder` query to `/w/:ws/documents` |
| A missed bare `` `/w/${slug}` `` keeps meaning "documents" | Every call site moves to one of two named helpers; a test asserts no `` `/w/${…}` `` literal remains outside `workspace-paths.ts` |
| The chat panel opening by itself shrinks a narrow desktop editor | Restored only when the person left it open; one click closes it and that is remembered |
| The discussion chip adds noise to the list | Only references in the viewer's own channels, only the last 14 days, one chip per row, no numbers |
| `discussed` query cost on large workspaces | Existing `(channelId, createdAt)` index, 14-day window, `LIMIT 500`, 60 s stale time, throttled |
| Positioning drifts from "office suite" to "messenger" | Documents keep their surfaces untouched; PRODUCT.md's positioning is reviewed separately (open decision below) |

### Open decisions

- **PRODUCT.md.** Its Operating Context does not mention chat, and its
  positioning reads as an office suite. Whether chat-first changes the
  positioning is a product call, left for the maintainers.
