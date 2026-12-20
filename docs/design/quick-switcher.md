---
title: quick-switcher
target-version: 0.6.30
---

# Quick switcher

## Summary

Mod+K opens one switcher anywhere in the workspace shell, so you can jump
to a document, channel, or person by typing part of its name. Today the
two finders live apart. Chat has its own Mod+K channel switcher, but only
on the chat page (docs/design/chat.md). The documents list has a title
search box, but only on that page (docs/design/document-search.md, whose
"Phase 1b" this design builds). This design lifts the chat switcher's
combobox into the shared shell. Each kind of result comes from a
**source** that has the same shape as the others, so adding content search
later means adding a source, not building another dialog.

### Goals

- Mod+K on every workspace-shell route (home, documents, chat, templates,
  trash, settings, analytics) opens the switcher. A second Mod+K closes it.
- Typing finds channels, DMs, people, and documents by name. Enter opens
  the active row.
- With nothing typed, it shows recent channels (unread first) and recently
  modified documents.
- Two action rows: "Search messages for '…'" (from 2 characters, the chat
  search minimum) and "Show all matching documents".
- One shared dialog/combobox component and one source interface, used by
  both the chat and documents sources.
- Everything the chat switcher does today keeps working: unread badges,
  presence, not-joined channels, opening a DM with a person, IME safety,
  and focus going to the composer after a pick.

### Non-Goals

- Searching document content or message bodies inline (content search is
  document-search Phase 2; message search keeps its own results view).
- A full command palette. A light commands source (new document by type,
  workspace settings, toggle sidebar, keyboard shortcuts, theme) shows
  once something is typed, each row with its shortcut
  (docs/design/keyboard-shortcuts.md); anything beyond that stays out.
- Any backend change. Every source uses an existing endpoint.
- Editor routes (`/d/:id`, `/s/:id`, `/p/:id`, …). They sit outside
  `app/Layout.tsx`, and the docs editor already uses Mod+K for "insert
  link".
- Searching across workspaces.

### Anti-goals

These would make the change a failure even if the switcher works:

- Taking Mod+K from an editor, so link insertion breaks.
- Any regression in the chat switcher's behavior listed above.
- A request on every keystroke with no debounce, or results that flash
  empty between keystrokes.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Lift `ChannelSwitcher`'s combobox into a shell-level `QuickSwitcher`. Results come from pluggable client-side sources. | No backend work, and it keeps the tuned IME, focus, and recents behavior. Sources fetch separately and the client orders the sections. |
| B | Adopt `cmdk` / shadcn `Command` and rebuild. | Common palette and easy to grow into commands, but adds a dependency and means redoing IME and recents. The current switcher avoided a palette on purpose. |
| C | New backend `/quick-search` endpoint that returns mixed results. | One request with server ranking that MCP/CLI could reuse, but it moves small lists the client already has to the server. Worth revisiting with content search. |

A was chosen because the shared part people need is "one list UI + one
source shape". Content search then becomes one more source.

## Proposal Details

### Where it lives

- `components/quick-switcher/` holds the dialog, the source types, and the
  sources.
- `app/Layout.tsx` mounts a `QuickSwitcherProvider` inside the workspace
  shell. It owns `open` state and the global Mod+K listener, and it
  exposes `useQuickSwitcher()` → `{ open(), close(), toggle() }`.
- The switcher is available only when the route has a `:workspaceId`.
  Layout routes without one (`/documents`, `/settings`, `/admin/*`) get
  neither the listener nor the button. The provider itself stays mounted
  and is inert until the workspace resolves (`useQuickSwitcher()` reads
  null), so the shell under it is not remounted when it does.
- The Mod+K check (`code === "KeyK"`, so non-Latin layouts work; ignore
  composition and `defaultPrevented`) moves out of `chat-shortcuts.ts` into
  a shared helper. The chat page stops handling `"switcher"` itself. Its
  shortcut sheet still lists Mod+K.
- If another modal is open, Mod+K does nothing. This reuses the
  `modalSurfaceOpen()` rule, which moves to the shared helper. While a chat
  message edit is open (`[data-chat-edit]`), Mod+K also stays shut, as
  today. Once the switcher is open (from the sidebar or the key), a second
  Mod+K still closes it. Losing the workspace closes it, so it never
  reopens by itself on the next workspace route.

### Source interface

Sources are hooks, because their data comes from React Query:

```ts
interface SwitcherRow {
  key: string;            // unique across all sources
  label: string;          // for matching and aria
  render: () => ReactNode;
  onPick: () => void;     // navigate, open DM, …
  muted?: boolean;        // action rows render muted when inactive
}

interface SwitcherSection {
  id: string;             // "chat" | "documents" | "actions"
  heading?: string;       // shown above the group; none for actions
  rows: SwitcherRow[];
  loading?: boolean;
  error?: string;         // results failed; shown instead of "no match"
  onRetry?: () => void;   // offered beside `error`
}

type SwitcherSource = (ctx: {
  workspaceId: string;    // UUID, for API calls
  workspaceRef: string;   // route segment (slug or id), for paths and
                          // the documents list's cache keys
  query: string;          // raw input
  open: boolean;          // sources fetch only while open
  activeChannelId: string | null;
}) => SwitcherSection;
```

`QuickSwitcher` calls each source, drops empty sections, and flattens the
rows into one active-index space. ↑/↓ wrap across sections, and Enter
picks. The listbox renders each section as `role="group"` labelled by its
heading. A section with an `error` stays: its message, with a "Try again"
button when it has `onRetry`, sits in a `role="alert"` line below the
listbox (a listbox holds only options and groups), and "Nothing matches"
never shows while one is up — a failure is not a negative answer.

### Sources

**Chat** (`chat` section, heading "Channels & people")
- Uses `useChannels(workspaceId)`, `useWorkspaceMembersQuery`,
  `readRecentChannels`, and the existing `switcherItems()` unchanged.
- Row rendering is the current `RowContent` (icon, presence, unread badge,
  "not joined"), moved over.
- Picking a channel navigates to that channel. Picking a person opens or
  creates a DM through `useOpenDm`, then navigates to it. On a chat route
  an open `?search=` rides along, as the chat page's own links keep it.
- `activeId` is the open channel when the route is a chat channel, and
  `null` otherwise.
- No cap: the section lists every row `switcherItems()` returns, as the
  chat switcher does today. Every person and every not-joined channel
  stays reachable, and the list scrolls. Capping would need a "show all"
  row for chat, and that isn't worth it for lists this small.

**Documents** (`documents` section, heading "Documents")
- With no query: the first 5 of the documents list's Recents query
  (`@recent`, limit 6), so the two share one cache entry.
- When typed: `searchWorkspaceDocuments` with a ~200 ms debounce,
  `keepPreviousData`, and the abort signal passed through. Show the first
  6 results. Use the API's default limit; "more" means `hasMore` or more
  than 6 returned. The search is the documents list's own
  `useDocumentSearchQuery` (`app/documents/use-document-search.ts`,
  unscoped, no type filter), so the two views share one implementation
  and one React Query key, and reuse each other's cache.
- A failed search sets the section's `error` ("Couldn't search
  documents.") with `onRetry` refetching; while the retry is out the
  section is loading again.
- A row shows the type icon and title, with the matched part highlighted.
  Reuse `HighlightedTitle` from `app/documents/document-search.tsx`, moving
  it to a shared place if needed.
- Picking a row opens the document's editor route, using the same path
  helper the documents list uses.

**Actions** (`actions` section, no heading, always last)
- "Search messages for '…'" appears when trimmed query length ≥
  `CHAT_SEARCH_MIN`. On a chat channel it navigates to
  `/w/:ws/chat/:channelId?search=<q>`, so the channel stays behind the
  results as it does today. From any other page it navigates to
  `/w/:ws/chat?search=<q>`. The landing redirect to the last channel must
  carry `search` over. The chat page reads `search` from the URL in place
  of today's local `searchQuery` state. Opening pushes a history entry, so
  Back closes the results. When that push was made over the same page, it
  carries history state and closing the results steps Back, so no duplicate
  entry is left behind. Otherwise (cold load, link, search opened from
  another page) closing removes the param with `replace`. When results are
  already up on that same page, a new search replaces their entry instead
  of pushing, carrying the entry's over-the-page state, so closing always
  ends with no `?search=` — never Back onto the previous search.
  This way the action works from any page, and the results view can be
  linked.
- "Show all matching documents" appears when the documents search has
  `hasMore` or more than 6 hits. It navigates to the documents list with
  its existing search URL param (`app/documents/search-params.ts`).

### Section order

- On a chat route the order is chat, documents, actions. Anywhere else it
  is documents, chat, actions. Whatever you were working with comes first.
- The active row starts at the first row of the first non-empty section.
  It goes back to 0 whenever the query changes, as today. It is tracked by
  row key, not position, so late results that shift positions leave the
  highlight on the same row. If that row disappears, it falls back to the
  first.

### Entry points

- Mod+K / Ctrl+K anywhere in the workspace shell, including
  `/w/:ws/analytics/:id`, which sits under Layout.
- The app sidebar gets a "Search ⌘K" row at the top (the label shows the
  platform's modifier). This is the phone and touch entry point.
- Nothing else. The chat channel list's "Jump to… ⌘K" button opened the
  same dialog as the sidebar row, so it was removed; the list keeps a
  "Keyboard shortcuts ⌘/" footer row (fine pointer only) for the shortcut
  sheet. The documents list's box stays — it is the full results view
  that "Show all matching documents" opens — but reads "Find documents by
  title" so it is not taken for a second Search.

### Focus

These keep the current `ChannelSwitcher` contract:
- On a pick, focus is not handed back to the trigger.
- If the destination focused something (the composer's autoFocus, the
  search results), leave it there.
- If nothing is focused, the chat page registers a fallback through the
  provider: `registerRestoreFocus(fn)`, which today is
  `focusConversation`. Other pages register nothing.

### Copy and i18n

- New strings go in a `quick-switcher` messages module for both en and ko:
  title, placeholder, the section headings, the two action labels, and
  "No matches for '…'".
- Chat's switcher strings that move along with it are reused, not
  duplicated.

### Removed

- The chat page's own channel switcher (`ChannelSwitcher`) is gone: its
  combobox became `quick-switcher.tsx` and its rows `sources/chat-source.tsx`,
  and its tests moved with them.

### Testing

- Unit tests: row assembly and section ordering (route-dependent), caps,
  when the action rows appear, and debounce.
- Component tests: ↑/↓ crossing sections, Enter on each row kind, the IME
  guard (`isComposing` / 229), a second Mod+K closing it, Mod+K blocked
  while another dialog is open, and focus restore.
- Chat page: Mod+K still opens the switcher, and
  `?search=` opens message results.
- Browser check: Mod+K on documents and chat. Also check that Mod+K inside
  the docs editor still opens the link dialog.

### Risks and Mitigation

- **Search text in the URL reaches telemetry.** `?search=` (and the
  documents list's `?q=`) carry what someone typed. `redactCapabilityTokens`
  in `lib/redact-url.ts`, which both the GA page view and Sentry's scrubber
  run, replaces both params with a placeholder.

- **Every shell page now loads the channel list and members when the
  switcher opens.** Both queries are already cached on the chat page and
  are small. Sources fetch only while `open`.
- **Mixed sections could make the active row jump as late results
  arrive.** Results are debounced and the previous results stay on screen
  while the next ones load. The documents section keeps its slot while
  loading, so the rows above and below don't shift. Recents never stand in
  for a typed query: until its first response arrives (or if it fails),
  the section has no rows; a failure says so rather than reading as no
  match. The active row is tracked by key.
- **Mod+K conflicts on future shell pages.** The shared helper is the only
  place that binds it, and the anti-goal is recorded here.
