---
title: chat-message-links
target-version: 0.7.0
---

# Chat Message Links and Jump to Date

## Summary

"Copy link to message" works, and the bell opens a `?message=<id>` link, but
only while the message is recent. `Conversation` reaches an older target by
paging back from the tail at most `MAX_DEEP_LINK_PAGES = 10` times
(`packages/frontend/src/components/chat/conversation.tsx:52`, the loop at
`:262-281`), which at `PAGE_SIZE = 50`
(`packages/backend/src/chat/chat-message.service.ts:32`) is the newest page
plus 500 messages. Past that the link silently opens at the bottom: no
highlight, no error. The API cannot do better, because it has only `before`
and `after` cursors (`packages/backend/src/chat/chat.dto.ts:122-142`), so the
only way to reach a point in history is to walk to it. There is also no way to
reach a date ("what did we decide last Tuesday?") except scrolling.

This design adds:

- **One server read that lands anywhere.** `GET …/channels/:cid/context`
  returns a window of the channel (or of one thread) around a message, a
  `seq`, or an instant, with `hasOlder` / `hasNewer`. One request replaces the
  ten-page walk, the separate `GET …/messages/:mid` lookup the Chat page makes
  to learn whether a link is a thread reply, and is the call search results
  will make.
- **A detached view.** When the target is not in the cached tail, the
  conversation shows a window anchored mid-history, held under its own cache
  key so the tail cache keeps its one invariant (contiguous from its oldest
  row to the newest). The window pages both ways, splices into the tail when
  the two meet, and is dropped by **Jump to latest**. A detached view never
  advances the read position.
- **Jump to date.** The day dividers become a menu: *Today*, *Yesterday*,
  *Last week*, *Last month*, *The beginning*, *Pick a date…*. The client turns
  the choice into an instant at local midnight; the server resolves it to the
  first message at or after it, through a new `(channelId, createdAt)` index.

Link URLs do not change. Every `?message=` link already copied, and every bell
row already written, starts reaching its message.

### Goals

- A message link opens at the message, highlighted and focused, however old it
  is, in one round trip — from the bell, "Copy link", an in-message link, and
  (later) a search result.
- A link to a thread-only reply opens the thread at that reply, with the
  channel beside it showing the thread's root.
- From any day divider or the channel header, jump to a date; land on the
  first message of that day, or the nearest day after it with messages.
- While detached, the conversation stays live: edits, deletes, reply counts
  and reactions update in the window, new messages are counted on the pill,
  and nothing is marked read that the reader has not seen at the tail.
- Works the same in the Chat page, the docked editor panel and on a phone
  (below 640px).
- A server contract search can use as-is: anchor by message id, a result
  context of any size up to the limit, and errors that do not leak what a
  caller cannot read.

### Non-Goals

- **Search itself.** `GET …/chat/search` and `pg_trgm` stay in chat.md's P3.
  This design only makes sure a result can be opened.
- **Partial read positions.** Reading an old stretch of unread messages in a
  detached window does not move `lastReadSeq`. Read is still "the tail has
  been visible" (see [Read position](#read-position-and-the-unread-divider)).
- **Bounding the tail cache.** `chatKeys.messages(channelId)` still grows with
  every "Load older". Only the detached window is capped.
- **Thread windows.** A deep link into a thread reads the thread contiguously
  back to the target (it already has a `floor` for that). A detached view
  inside a thread is left for threads long enough to need one.
- **Jump to date across channels**, a date range filter, or "messages from
  this person". Those are search.
- **Permalinks that survive a channel move.** Messages never move between
  channels; a link is `(channel, message)` and stays that.

## Prior Art

| Product | Reaching an old message | Jump to date |
| --- | --- | --- |
| Slack | Permalink opens the channel scrolled to it, highlighted; scrolled away from the bottom a "Jump to recent messages" bar returns | The day divider is a button: *Most recent*, *Last week*, *Last month*, *The very beginning*, *Jump to a specific date* |
| Discord | `GET /channels/:id/messages?around=<id>&limit≤100` returns both sides of the message; the client shows "You're viewing older messages · Jump to present" until it rejoins | Search filters (`before:` / `during:` / `after:`) only |
| Matrix | `GET /rooms/:id/context/:eventId` returns `events_before`, the event, `events_after` and pagination tokens for both ends | `GET /rooms/:id/timestamp_to_event?ts=&dir=f` (MSC3030) resolves an instant to an event server-side |

What carries over: one call returns both sides of the target (Discord,
Matrix), the timeline is visibly "not at the present" with one way back
(Discord, Slack), and a date is resolved to a position by the server, not by
the client walking (Matrix). Slack's menu wording is what readers know.

## Proposal Details

### URL format

Unchanged, and therefore backward compatible:

| URL | Meaning |
| --- | --- |
| `/w/:wid/chat/:cid` | The channel at its tail (or at its unread divider) — as today |
| `/w/:wid/chat/:cid?message=<id>` | Land on that message. A thread-only reply also opens its thread (the page sets `?thread=` itself) |
| `/w/:wid/chat/:cid?thread=<rootId>&message=<id>` | That thread, at that reply — what the page rewrites the line above to, as today (`packages/frontend/src/app/chat/chat-page.tsx:164-179`) |

`messageLink` (`packages/frontend/src/components/chat/message-links.ts:18-23`)
and the bell's `notificationHref`
(`packages/frontend/src/components/notifications/notification-text.ts:102-108`)
keep writing `?message=` with no thread: the context response says whether
the message is a reply, so the link does not have to.

Jump to date writes nothing to the URL (as in Slack). A reload of a detached
view opened by a link lands on the link again; one opened by a date returns to
the tail. Whether a date jump should be a history entry is an open question.

"Jump to latest" removes `?message=` with `replace`, so reloading after
returning to the present does not pull the reader back.

### API

#### `GET /workspaces/:wid/chat/channels/:cid/context`

A new route rather than a new parameter on `GET …/messages`, for two
reasons. That route answers a bare array whose end the client infers from
its length (`useChannelMessages`, `packages/frontend/src/components/chat/use-chat.ts:64-137`);
a window needs `hasOlder` and `hasNewer` and the resolved anchor, and one
route with two response shapes is a trap for the CLI and `/api/v1`. And the
global `ValidationPipe` runs with `forbidNonWhitelisted`
(`packages/backend/src/main.ts:74-76`), so an old backend would answer a new
`around` parameter with a `400` the client cannot tell from a bad request; a
missing route is at least a plain `404` (see *Rollout* for the deploy order
that makes even that moot).

Query — **exactly one anchor**:

| Param | Type | Anchor |
| --- | --- | --- |
| `message` | message id | That message. A thread-only reply anchors the channel window on its **root** and reports the reply's thread (see response) |
| `around` | `seq` (int ≥ 0, ≤ `MAX_SAFE_INTEGER`) | The first channel-flow message with `seq ≥ around`. A position, not a message: `around = lastReadSeq + 1` is "the first unread", whatever kind of row holds that seq |
| `at` | ISO 8601 instant | The first channel-flow message with `createdAt ≥ at`. Jump to date |

Optional:

| Param | Default | Meaning |
| --- | --- | --- |
| `thread` | — | A thread root id: the window is that thread (root first), as on `GET …/messages`. With `message`, the message must be the root or one of its replies |
| `limit` | 50 | Total rows, 1–100. The anchor plus `floor((limit − 1) / 2)` older and the rest newer. A search result preview asks for 3 or 5 |

"Channel flow" is the existing rule: top-level messages and replies also sent
to the channel (`page`, `chat-message.service.ts:302-337`).

Response:

```ts
interface ChatContextDto {
  /** Ascending `seq`. The channel's flow, or the one thread asked for. */
  messages: ChatMessageDto[];
  /**
   * Null only for an `at` or `around` past the last message: `messages` is
   * then the newest page and `hasNewer` is false.
   */
  anchor: {
    /** The row the window is centred on; always in `messages`. */
    messageId: string;
    /**
     * Set when `message` named a thread-only reply: the thread to open, with
     * `message` as its target. `anchor.messageId` is then the root.
     */
    threadRootId: string | null;
    /**
     * The `seq` of the message `message` named — the reply's own when
     * `threadRootId` is set — so the thread view can read back to it.
     */
    targetSeq: number | null;
  } | null;
  hasOlder: boolean;
  hasNewer: boolean;
}
```

`ChatMessageDto` is built by the same `MESSAGE_INCLUDE` / `toDto` path as
`page` and `get` (`chat-message.service.ts:46-87`), so whatever a sibling
design adds to the DTO (reaction aggregates) arrives in windows with no code
here. Deleted messages come back as they do in a page: `deleted: true`,
`body: ''`.

Errors — the same shapes the chat routes already use, chosen so a window can
never confirm that something unreadable exists:

| Case | Answer |
| --- | --- |
| None, or more than one, of `message` / `around` / `at`; `at` that does not parse; `limit` out of range | `400` |
| Channel unknown, in another workspace than `:wid`, or unreadable (private / DM non-member) | `404 Channel not found` (`ChatChannelService.resolve`, `chat-channel.service.ts:575-605`) |
| `message` unknown, in another channel than `:cid`, or (with `thread`) not in that thread | `404 Message not found` — one answer for all three, as `get` does (`chat-message.service.ts:346-358`) |
| `thread` not a root of this channel | `404 Thread not found` |
| `message` names a **deleted** message | `200`, anchored on the deleted row — the link still goes somewhere useful (its replies, its neighbours) |
| Archived channel | `200`; reads were never refused there |
| Public channel the caller has not joined | `200`; the page shows its Join preview as today |

Throttling: the route sits under the global per-IP bucket like every read.
It costs about what two `page` calls cost, so it needs no bucket of its own.

The existing `GET …/messages?before=` / `?after=` page a window outward. No
change there.

#### `/api/v1` and CLI

When chat's `/api/v1` mirror lands (chat.md P3), `context` is mirrored like
every read. The CLI gains `wafflebase chat read <channel> --around
<messageId|seq> [--limit N]` and `--date <YYYY-MM-DD>` (local midnight, or
`--tz`), which a bot needs to quote the context of a message it was pointed
at. Neither is in this design's first phase; both are a few lines once the
verbs exist.

### Server query plan

`ChatMessageService.context(userId, channelId, query)`:

1. `channels.resolve(userId, channelId, wid)` — authorization, as every read.
2. Resolve the anchor `seq`:
   - `message`: `findUnique({ id })` (primary key). Not in this channel → 404.
     In channel flow → its `seq`. A thread-only reply (and no `thread` param)
     → read its root by id and use the root's `seq`; report
     `threadRootId`. With `thread`, the reply's own `seq` inside the thread.
   - `around`: no lookup; the newer-side query below starts at it.
   - `at`:
     ```sql
     SELECT seq FROM "ChatMessage"
     WHERE "channelId" = $1 AND "createdAt" >= $2
       AND ("threadRootId" IS NULL OR "alsoInChannel")
     ORDER BY "createdAt", seq
     LIMIT 1
     ```
     None → `anchor: null`, return the newest page.
3. Two range reads, each `limit_side + 1` rows so the extra row answers
   `hasOlder` / `hasNewer` without a count:
   ```
   older: channelId = $1 AND seq <  anchor AND <flow or thread> ORDER BY seq DESC LIMIT nOlder + 1
   newer: channelId = $1 AND seq >= anchor AND <flow or thread> ORDER BY seq ASC  LIMIT nNewer + 1
   ```
   These are `page`'s `before` and `after` reads with `after = anchor − 1`;
   `page`'s `where` builder is factored out and shared, not copied.

**Indexes.** Today `ChatMessage` has `@@unique([channelId, seq])`,
`@@index([threadRootId, seq])`, `@@index([channelId, threadRootId, seq])` and
`@@index([agentTaskId])` (`packages/backend/prisma/schema.prisma:609-613`).

- The range reads are the same plans `page` already runs: a scan of the
  `(channelId, seq)` unique index in either direction, filtering the flow
  predicate, stopping after `n + 1` rows. Thread windows use
  `(threadRootId, seq)`. Nothing new.
- The `at` lookup has **no index today**: without one Postgres walks
  `(channelId, seq)` and filters `createdAt`, which is linear in the
  channel's history. Add:

  ```prisma
  @@index([channelId, createdAt])
  ```

  migration `20261203000000_chat_message_created_at`:
  `CREATE INDEX "ChatMessage_channelId_createdAt_idx" ON "ChatMessage"("channelId", "createdAt");`
  The lookup is then an index range scan in `createdAt` order that stops at
  the first flow row.

  A binary search over `seq` using `createdAt` as a key would avoid the index,
  but `createdAt` is only close to monotone in `seq`: two posts queued on the
  channel row lock (`POST_TRANSACTION`, `chat-message.service.ts:39`) and
  replica clock skew can invert neighbours by seconds. The index answers
  exactly what was asked; the search would answer approximately, with more
  code. The inversion itself is harmless to a day-granular jump: it can only
  move the landing by a message or two around the boundary.
- A thread-heavy channel makes the flow filter skip reply rows in both plans.
  That cost already exists in `page`. A partial index
  `(channelId, seq) WHERE "threadRootId" IS NULL OR "alsoInChannel"` would
  remove it for both and is noted, not proposed — measure first.

### Client state model

#### Two caches per channel

| Key | Holds | Written by |
| --- | --- | --- |
| `chatKeys.messages(channelId)` (existing, `packages/frontend/src/components/chat/chat-cache.ts:21`) | **The tail**: one contiguous run of channel flow from its oldest row to the newest | First page, "Load older", stream catch-up, `ready` re-read — all unchanged |
| `chatKeys.window(channelId)` (new) | **The detached window**: one contiguous run of channel flow that does not reach the tail | Landing, paging the window, `update` / reaction refreshes, `ready` re-read |

Why a second key rather than splicing a window into the tail: the tail's
contiguity is load-bearing. `catchUpChannel` reads forward from the cached tail
(`use-chat-stream.ts:108`), `ready` re-reads the whole range from `oldest − 1`
(`:292-313`), and `findUnreadDivider` trusts that a loaded range is complete
(`unread-marker.ts:28-39`). A window with a gap above the tail would make a
reconnect page through every message between them — up to
`MAX_CATCH_UP_PAGES = 20` pages (`:49`), then reset and drop the window
anyway.

```ts
interface ChatWindow {
  messages: ChatMessageDto[]; // ascending, contiguous channel flow
  hasOlder: boolean;
  hasNewer: boolean;          // true while detached; false means it reached the tail
  /** The message landed on: highlighted, `aria-current`, focused. */
  targetId: string | null;
  /** The tail's newest seq when the window opened: arrivals past it are "new". */
  tailSeqAtOpen: number;
}
```

There is at most one window per channel. The conversation is **detached**
exactly when `chatKeys.window(channelId)` holds data; nothing else stores the
mode, so the page and the panel agree by construction.

#### Landing

`Conversation` takes its target from `?message=` (page) or the panel's open
request, keyed on the navigation as well as the value — the
`useAnchorParam` idiom (`use-anchor-param.ts:33-40`) — so following the same
link twice lands twice.

1. Target already in the tail cache → no request. Scroll and highlight as
   today (`useFlashMessage`).
2. Otherwise fetch `context?message=<id>` **and** make sure the tail's first
   page is loaded, in parallel. A cold deep link pays two requests, not
   eleven, and "Jump to latest" is instant afterwards.
3. When both are in, decide by the **meeting rule** below: the window either
   joins the tail (one contiguous run — merge into the tail cache, carry the
   window's `hasOlder` into the tail's `exhausted` flag) or becomes
   `chatKeys.window`.
4. `anchor.threadRootId` set → the page opens that thread (`?thread=`), and
   the channel side is anchored on the root.

The ten-page loop (`conversation.tsx:262-281`) and the Chat page's separate
`fetchMessage` for thread routing (`chat-page.tsx:164-179`) are deleted.

#### The meeting rule

`seq` is allocated per channel across *every* row, thread-only replies
included, so channel flow is not `seq`-contiguous and two runs cannot be
proven adjacent by arithmetic (`window.newest.seq + 1 === tail.oldest.seq`
proves nothing; the seqs between may all be replies). Adjacency is proven only
by a read that crosses the other run's edge:

- A page or window read is complete for flow between its cursor and its last
  row (that is what `ORDER BY seq LIMIT n` over the flow predicate returns).
- So the window meets the tail iff the window's newest `seq` ≥ the tail's
  oldest `seq`, or the window says `hasNewer: false` (it reached the end,
  which the tail also holds).

On meeting, `mergeMessages(tail, window)` (`chat-cache.ts:92-100`) is the
tail and the window key is removed. Pure helpers in `chat-cache.ts` —
`windowMeetsTail`, `spliceWindow`, `trimWindow` — hold these rules so they
are tested without a view.

#### Paging a window

- **Load older**: `GET …/messages?before=<window oldest>`, prepend, keep the
  reader's place with the existing prepend anchor
  (`conversation.tsx:185-203`).
- **Load newer**: `GET …/messages?after=<window newest>`, append. If the page
  crosses the tail's oldest `seq`, or comes back short (it reached the end),
  splice into the tail and leave detached mode. Only rows *below* the reader
  change, so `scrollTop` holds without an anchor.
- **Eviction**: a window holds at most 500 messages (ten pages). Paging past
  that drops rows from the far end and sets that side's `hasOlder` /
  `hasNewer` back to true. The tail cache is not capped (non-goal).
- **Leaving**: unmounting the conversation (channel switch, closing the
  panel) removes the window. Re-entering a channel opens at the tail, as
  Slack does, unless a link says otherwise. "Open in Chat" from a detached
  panel carries `?message=<topmost visible message>` so the page lands where
  the panel was.

#### Live updates while detached

The open-channel registration (`setOpenChatChannel`,
`use-chat-stream.ts:40`) stays on the channel, so the stream keeps the
**tail** current exactly as it does now. The window is patched alongside:

| Stream event | Detached behavior |
| --- | --- |
| `message` (this channel) | Catch-up appends to the tail (unchanged). The window does not grow — its newer side is known not to reach the tail. The pill counts eligible tail rows with `seq > tailSeqAtOpen` (`countNewSince`, `unread-marker.ts:42-54`) |
| `message` (a reply) | `refreshRoot` (`use-chat-stream.ts:178`) also refreshes the root when it is in the window, so its reply count moves |
| `update` (edit / delete) | `refreshMessage` (`use-chat-stream.ts:217`) adds `chatKeys.window(channelId)` to the keys it patches |
| `channel` (archive, rename) | Unchanged: the list refetches and the composer turns read-only; the window stays readable |
| `ready` | The tail is re-read in place as today; the window is re-read over its own range (forward pages from `oldest − 1` until past `newest`, at most ten pages since it is capped at 500), merged by id. The `allMessages` invalidation predicate in `onReady` (`:292-313`) excludes the window key |
| Reaction / presence / typing events (sibling designs) | See *Interactions with sibling designs* |

`applyChatEvent` (`chat-cache.ts:57-85`) does not count arrivals in the open
channel as unread. While detached they *are* unread on the server (nothing
marks them read), and the channel-list refresh every member channel's event
schedules (`use-chat-stream.ts:315-345`) brings the server's count back within
a second, so the open channel's row may turn bold while the reader is in
history. That is true, and matches Slack; no special case.

#### Read position and the unread divider

`markRead` on the server is `GREATEST(current, LEAST(seq, lastSeq))`
(`chat-message.service.ts:466-479`): it never moves back, but it does move
*forward* to any `seq` it is given. A detached window reporting its newest
visible row would mark everything up to that point read — including the
whole unread tail the reader has not seen — whenever that row is past the
current read position. And the client-side `markChannelRead`
(`chat-cache.ts:111-127`) zeroes `unreadCount` and `mentionCount`
regardless of `seq`.

So: **a detached conversation never calls `markRead`.** The effect at
`conversation.tsx:288-305` gains `if (detached) return`. "At the bottom" in a
window means the window's bottom, which is not the tail; only after the window
splices into the tail does the existing rule ("the newest message is in view
and the tab is visible") apply. The composer's own sends still read up to
themselves on the server (`chat-message.service.ts:229-243`), and a send
leaves detached mode first (below), so that path stays honest.

The **New messages** divider needs nothing: `unreadAtOpen` is captured at
mount (`conversation.tsx:149-163`) and `findUnreadDivider` places it on any
partial load, so a window that contains the first unread message draws it.

#### The composer while detached

- **Send** drops the window and returns to the tail *before* the optimistic
  row is drawn (pending rows only ever sit at the tail, `withPending`,
  `chat-cache.ts:287-308`), then follows the send to the bottom as today.
- **↑ in an empty composer** edits the reader's last message in the *tail*
  (`lastOwnMessage` over the tail cache), not the last one in the window.
- Draft, mention autocomplete, typing indicator: unchanged; they belong to
  the channel, not the window.

### UX flows

#### Open a link → land → highlight → scroll

1. The bell row, a copied link, an in-message link, or (later) a search
   result navigates to `?message=<id>`.
2. While the context loads, the log shows "Loading messages…" (as on first
   load), not the tail followed by a jump.
3. The target is scrolled to the centre (`useFlashMessage`, `block:
   "center"`, `auto` under reduced motion), flashed with the selected wash for
   `FLASH_MS` (`use-flash-message.ts:4`, `message-item.tsx:203`), and keeps
   `aria-current="location"` until the view leaves detached mode or another
   target lands.
4. Detached, the log ends in a **Load newer messages** button mirroring
   **Load older messages** at the top (`conversation.tsx:452-463`), and the
   **Jump to latest** pill is shown even at the window's bottom.
5. A thread-only reply: desktop opens the thread column at the reply, with
   the channel anchored on the root; a phone shows the thread (the deepest
   level, `chat-layout.ts`) and Back steps to the channel at the root.

```
┌ conversation ─────────────────────────────┬ thread ──────────────────┐
│            [ Load older messages ]        │ Minji  Oct 2             │
│ ── Thursday, Oct 2 ⌄ ──────────────────── │   Q3 numbers are in      │
│ Minji  10:02                              │ ──── 14 replies ──────── │
│ ▌Q3 numbers are in            14 replies  │ ▌Jae  10:41              │  ← target,
│ Jae  10:30                                │ ▌ The C column is off   │    flashed
│   Thanks!                                 │ …                        │
│            [ Load newer messages ]        │                          │
│                 ( ↓ Jump to latest )      │                          │
│ [ Message #q4-planning                ]   │ [ Reply…               ] │
└───────────────────────────────────────────┴──────────────────────────┘
```

**Thread replies.** The thread cache stays contiguous (no window). A target
reply that the opening read-back (`THREAD_OPEN_PAGES = 10`,
`use-chat.ts:54`) did not reach is reached by passing its `seq` as the
existing `floor` of `readBack` (`use-chat.ts:157-177`), capped at 40 pages
(2,000 replies); past that the thread opens at its newest reply with a toast
"That reply is too far back in this thread to open directly." The reply's
`seq` is the context response's `anchor.targetSeq`, so no second lookup is
needed.

#### Jump to date

- **Entry points.** Every day divider's label becomes a small ghost button
  with a caret (`Thursday, Oct 2 ⌄`), and the channel header's `⋯` menu gains
  **Jump to date…**. The divider stays a list item, not a heading or a
  separator (`conversation.tsx:467-481`).
- **Menu.** *Today*, *Yesterday*, *Last week*, *Last month*, *The beginning*,
  then a rule and *Pick a date…*. *The beginning* is `at=1970-01-01T00:00:00Z`;
  no special case.
- **Picker.** *Pick a date…* opens a popover (a dialog on a phone) holding a
  native `<input type="date">`, max today, and **Go**. No calendar dependency
  is added; the native control is accessible, localized, and opens the OS
  picker on a phone. `date-fns` (already a frontend dependency) computes local
  midnight with `startOfDay`, so DST days are right.
- **Resolve.** `context?at=<local midnight as ISO>`. The answer goes through
  the same meeting rule as a link; *Today* usually lands in the tail without a
  window.
- **Land.** The target day's divider is scrolled to the **top** of the log
  (reading forward from a date is the point), with no flash; the first
  message of the day becomes the roving row.
- **No messages that day.** The anchor's local date is compared to the one
  asked for: "No messages on Tue, Sep 30. Showing Thu, Oct 2." in the polite
  region and as a toast. Past the last message (`anchor: null`): return to
  the tail, "No messages since Oct 2. Showing the latest."

#### Jump to latest

The pill already exists (`conversation.tsx:228-246`, `:514-526`). Detached, it
always shows, labelled **Jump to latest**, or **N new messages** once others
post. Activating it removes the window (the tail is already cached), removes
`?message=` with `replace`, scrolls to the bottom (smooth unless reduced
motion), and — when activated from the keyboard — focuses the composer, as
today. `End` in the roving log still moves to the last *loaded* row; the pill
is the one way to the present.

### Surfaces

- **Chat page.** As above. `chat-page.tsx`'s `linked` query and its thread
  rewrite become the context response's `anchor.threadRootId`.
- **Docked editor panel.** `useChatPanel().open()` gains `messageId`
  (`chat-panel-context.tsx`), passed to the panel's `Conversation`. An
  in-message link to a chat message of the **same workspace**, clicked inside
  the panel, opens in the panel instead of navigating the tab to the Chat
  page (`InAppLink`, `message-body.tsx:80-104`) — otherwise following a quote
  costs the reader their document, which is the hop chat.md's anti-goals
  forbid. Modified clicks and links on the Chat page behave as today. "Open
  in Chat" carries `?message=` while detached (`chat-panel.tsx:119`). The
  panel has no thread column: a thread-reply link opens the thread in place
  with Back, as panel threads already do.
- **Phone (< 640px).** The conversation is full-screen; the pill sits above
  the composer as today with the `pointer-coarse:min-h-11` target. The
  day-divider menu is the same `DropdownMenu`; *Pick a date…* opens a dialog
  whose native date input brings up the OS wheel. In the editor bottom sheet
  the panel rules apply.

Visuals stay inside DESIGN.md: the target is the butter *selected* wash
already used for the flash (never syrup, which in chat means "unread / act
here", chat.md *One accent*); buttons are the existing outline `sm`; the
divider button is ghost with the zinc hover wash; the picker popover takes the
popover elevation; no new colors, shadows or radii.

### Edge cases

| Case | Behavior |
| --- | --- |
| Target deleted | Lands on the "This message was deleted" row (`message-item.tsx:272-274`), highlighted; its thread (if any) still opens |
| Target deleted while detached | `update` → `refreshMessage` blanks it in the window |
| Message unknown, or in another channel than the URL | Channel opens at the tail; toast "That message couldn't be found. It may have been deleted, or the link is incomplete." |
| Channel you cannot read (private you left or were removed from, DM not yours, another workspace) | The existing "channel not found" state. Same `404` as an unknown id, so the link reveals nothing |
| Private channel deleted with its last member | `404`, as above (messages cascade away) |
| Archived channel | Lands normally; the read-only banner (`conversation.tsx:406-415`) shows above the log |
| Public channel not joined (where a `chat_mention` for a non-member lands) | Lands in the preview with **Join channel**, as today; detached works the same since nothing is marked read for a non-member anyway |
| Thread root deleted | Window around the deleted root; thread opens with the deleted root and its replies |
| Reply also sent to channel | In flow: it is its own anchor and no thread opens (today's rule, `chat-page.tsx:174`) |
| Two links in a row, back / forward | Each navigation lands again (keyed on location key + value). A previous window is replaced |
| Target in the tail but scrolled away | No request; scroll and flash as today |
| Window reaches the very first message | `hasOlder: false`; the "Load older" button hides |
| Connection drops while detached | `ConnectionNotice` as today; `ready` re-reads tail and window |
| Channel switch while a context request is in flight | The response is dropped (the conversation is keyed by channel and remounts) |
| Deploy skew: old backend | Prevented by order (see *Rollout*); a `404` from the route is treated as "message not found" and lands on the tail, never a broken view |

### Accessibility

- **Focus moves to the target.** On landing, the target row becomes the
  roving row and takes focus with `preventScroll` (the scroll is ours) —
  *when the landing came from an in-app activation* (bell, link, search,
  date menu). A cold page load keeps today's composer `autoFocus`, because
  stealing focus on load breaks the expectation that typing goes to the
  composer. A date jump focuses the first message of that day.
- **Announcements**, in the existing polite region (`conversation.tsx:527-532`),
  not a live log (chat.md: a live log reads whole pages aloud):
  - link: "Showing a message from Minji, Thursday Oct 2 at 10:02. Newer
    messages are not loaded; Jump to latest returns to the present."
  - date: "Showing messages from Thursday, Oct 2." / the no-messages forms
    above.
  - pill count: unchanged ("3 new messages below.").
- **Not color alone.** The target keeps `aria-current="location"` beyond the
  2 s flash, so a screen reader hears it on the row and the state survives
  the wash fading.
- **The day-divider button** is labelled "Jump to date, from Thursday, Oct 2"
  with `aria-haspopup="menu"`; menu items are plain menuitems; the date input
  has a visible label "Date". Keyboard: Enter/Space opens, arrows move, Esc
  returns focus to the divider.
- **Load newer messages** is a real button, reachable in order after the log.
  Its loading state is announced as "Loading…" exactly like Load older.

### Testing

- **Backend unit** (`chat-message.service.spec.ts`, `chat.controller.spec.ts`):
  anchor resolution for each of `message` / `around` / `at`; a thread-only
  reply anchors on its root and reports `threadRootId`; `thread` + `message`
  outside the thread is `404`; deleted target is `200`; unknown, other
  channel and unreadable channel are the *same* `404`; archived and
  public-non-member are `200`; `hasOlder` / `hasNewer` exactly at both ends
  and at `limit` boundaries (the `+1` row); `limit` split for odd and even;
  `at` before the first message, after the last (`anchor: null` + newest
  page), on a day with only thread-only replies (lands on the next flow
  message); none / two anchors and a malformed `at` are `400`.
- **Backend DB lane**: the migration applies and `EXPLAIN` of the `at` lookup
  on a seeded channel uses `ChatMessage_channelId_createdAt_idx` (one test,
  so an index rename does not silently fall back to a scan).
- **Frontend pure** (`chat-cache` helpers): `windowMeetsTail` true on
  crossing and on `hasNewer: false`, false when only seq arithmetic would say
  so (a gap made of replies); `spliceWindow` keeps one copy per id;
  `trimWindow` flips the far side's `has*` flag at the cap.
- **Frontend view** (`tests/` for `Conversation`, page and panel):
  - a link to a message 2,000 rows back lands with one context request (the
    ten-page loop is gone), flashes, sets `aria-current`, and focuses the row
    after an in-app click but not on a cold load;
  - **no `markRead`, no `markChannelRead`** while detached, including at the
    window's bottom with the tab visible; the first `markRead` after Load
    newer splices into the tail;
  - a `message` event while detached grows the tail and the pill count, not
    the window, and does not move `scrollTop`; an `update` blanks a window
    row; `ready` re-reads the window range;
  - send while detached returns to the tail and draws the pending row;
  - Jump to latest drops the window and `?message=`, focuses the composer on
    a keyboard click only;
  - thread-reply link opens the thread at a reply beyond ten pages via the
    floor; past 40 pages, the toast;
  - jump to date: each menu item computes local midnight (a DST day in a
    fixed TZ), the no-messages and past-the-end messages, divider at the top;
  - panel `open({ messageId })` and the in-panel chat-link interception; the
    phone layout (thread → Back → channel at root).
- **Browser lane** (visual): detached view with both Load buttons and the
  pill, the day-divider menu and date popover, light and dark, desktop and
  393px.

### Rollout

The backend image is pinned by hand after the frontend ships on merge
(chat.md *Deploy skew*), so the server lands, and is deployed, first.

1. **P1 — Server.** `context` route, `ContextQueryDto`, the shared `where`
   builder, `ChatContextDto`, the `(channelId, createdAt)` index migration,
   tests. No client change; ship and deploy the image.
2. **P2 — Deep links.** `chatKeys.window`, the meeting rule helpers,
   detached `Conversation` (landing, Load newer, pill, `markRead` guard,
   stream patches), Chat page `linked` replaced, thread floor, panel
   `open({ messageId })` and in-panel links, accessibility. Delete
   `MAX_DEEP_LINK_PAGES`. Merge only once P1's image is live.
3. **P3 — Jump to date.** Divider menu, header item, picker, announcements.
4. **Later, reusing the same pieces.**
   - *Open at the first unread when it is older than the first page*:
     `context?around=<lastReadSeq + 1>` instead of opening on the top of the
     newest page, which today hides older unread rows behind "Load older"
     with the divider drawn on the first *loaded* one. Detached until the
     reader reaches the tail, which is when it should be marked read anyway.
     *Decided and shipped 2026-12-03* (see the Open Questions entry).
   - *Search* (chat.md P3): a result is `{ messageId, channelId, seq,
     threadRootId }`; clicking it navigates to `?message=`; the result list's
     preview is `context?message=<id>&limit=3`.
     Built 2026-12-03 with a server-side `snippet` per result in place of
     the `context` preview (chat.md *Search*).
   - *CLI / `/api/v1`*: `chat read --around` / `--date` with the mirror.

### Interactions with sibling designs

- **[chat-reactions.md](chat-reactions.md).** A window must carry reaction
  aggregates exactly as a page does: `context` builds rows through the shared
  `MESSAGE_INCLUDE` / `toDto`, so whichever of the two lands second adds the
  aggregate in one place. The reaction stream event (whatever it is named
  there) must patch `chatKeys.window(channelId)` as well as the tail and the
  thread — add the window key to the same key list `refreshMessage` uses, or
  to its successor if reactions introduce one. Optimistic reaction toggles on
  a window row write to the window key.
- **[chat-presence.md](chat-presence.md).** Typing and presence are about the
  channel and its people, not the window: the typing line by the composer and
  online dots on authors show the same detached or not. A detached reader is
  not "reading the tail", so if presence wants a "viewing" or "caught up"
  signal it must take it from the same `detached` flag that suppresses
  `markRead`, never from scroll position alone. `@channel` / `@here` mentions
  in an old window render like any mention and notify nothing new (rendering
  never notifies).
- **[chat-markdown.md](chat-markdown.md).** Rendering is per message
  (`message-body.tsx`), so windows render identically. Two contact points:
  markdown links (`[text](…/chat/…?message=)`) must still go through
  `InAppLink`, which this design teaches to open chat links in the panel; and
  taller rows (code blocks, quotes) do not affect landing since centring and
  prepend anchoring both measure the DOM after render.

**Files expected to collide**, in rough order of risk:

| File | This design | Siblings |
| --- | --- | --- |
| `packages/frontend/src/components/chat/conversation.tsx` | detached mode, landing, Load newer, pill, `markRead` guard | presence (typing line), reactions (row affordances via `message-item`) |
| `packages/frontend/src/components/chat/use-chat-stream.ts` | `refreshMessage` / `refreshRoot` / `onReady` window handling | reactions and presence (new event listeners) |
| `packages/frontend/src/components/chat/chat-cache.ts` | `chatKeys.window`, meeting helpers | reactions (event parsing, patch helpers), presence (event parsing) |
| `packages/backend/src/chat/chat-message.service.ts` | `context`, shared `where` builder | reactions (aggregate in `MESSAGE_INCLUDE` / `toDto`) |
| `packages/backend/src/chat/chat.types.ts`, `packages/frontend/src/api/chat.ts` | `ChatContextDto`, `fetchContext` | reactions (DTO field), presence |
| `packages/backend/prisma/schema.prisma` + `prisma/migrations/` | `@@index([channelId, createdAt])` | reactions (new table) — keep migration timestamps ordered and both additive |
| `packages/frontend/src/components/chat/message-body.tsx` | in-panel chat links | markdown (renderer rewrite) |
| `packages/frontend/src/components/chat/message-item.tsx` | `aria-current` on the target | reactions (reaction row), markdown, presence (author dot) |
| `packages/backend/src/chat/chat.controller.ts`, `chat.dto.ts` | `GET …/context`, `ContextQueryDto` | reactions (routes) |

This design adds **no stream event** and no bus payload.

### As built

P1–P3 shipped; the CLI `chat read --around / --date` is deferred (there is
no chat CLI yet). Where the code differs from the text above:

- **The window key holds rows only.** `chatKeys.window(channelId)` is
  `['chat', 'window', channelId]` and holds a plain `ChatMessageDto[]`, like
  the tail and thread keys, so `replaceMessage`, `markMessageDeleted`,
  `mergeMessages` — and a reaction patch over a shared key list — apply to it
  unchanged. `hasOlder`, `hasNewer`, the target and `tailSeqAtOpen` live in
  `useConversationWindow`'s state (`use-conversation-window.ts`), which owns
  the window for exactly as long as the conversation is mounted. The key's
  own prefix keeps it out of `onReady`'s `allMessages` invalidation without
  touching the predicate.
- **Stream patches** go through `window-refresh.ts`: `refreshMessage` adds
  the window key to its list; a reply whose root is in the window re-reads
  that one row (`GET …/messages/:id`) rather than a page from it; `ready`
  re-reads the window's range and drops rows past its newest, so a re-read
  never grows it or joins it to the tail behind the reader.
- **Server.** `ChatMessageService.context` maps rows in one place
  (`windowDtos`), the call site a batched reaction mapper switches.
  `anchor.targetSeq` is null for `around` / `at`. Unit tests cover the pure
  split and assembly (`chat-context.spec.ts`); the anchor, `+1`, 404 and
  `EXPLAIN` cases run against Postgres in `test/chat-context.e2e-spec.ts`.
- **In-app vs cold load** on the Chat page is `location.key !== "default"`
  (react-router's key for the first entry). The panel always focuses.
- **Thread floor** comes from the landing's `targetSeq`, held by the page
  (or panel) next to `?thread=`. A cold load of `?thread=…&message=…` has
  no `seq`, so it reads the usual ten pages.
- **Phone / panel Back** from a linked reply's thread lands the channel on
  the root: the page rewrites `?message=` to the root, the panel retargets
  its conversation, and the remounted conversation reads it again.
- **Header entry.** The channel header's `⋯` menu now shows on every
  channel, since *Jump to date…* applies to all of them (a DM or a
  non-manager's default channel had no menu before).
- **A landing in the tail** keeps `aria-current` until Jump to latest; a
  window's target loses it when the window joins the tail.

## Risks and Mitigation

- **Marking unseen messages read.** The worst failure here is silent: a
  window reporting a mid-history `seq` past `lastReadSeq` would clear a
  channel's unread and mentions. Mitigation: the detached guard in the one
  effect that calls `markRead`, and a view test that a detached conversation
  issues none, at the window's bottom with the tab visible.
- **Gaps or duplicates where window and tail meet.** Contiguity proven by
  `seq` arithmetic would be wrong (replies consume seqs). Mitigation: the
  meeting rule only trusts reads that cross an edge; it lives in pure,
  tested helpers; merges go through `mergeMessages` (one copy per id).
- **Deploy skew.** A frontend ahead of the backend would get `404` from the
  missing route. Mitigation: P1 deploys before P2 merges; the client treats
  that `404` as "not found" and lands on the tail rather than breaking.
- **Index build on a live table.** `CREATE INDEX` holds a write lock on
  `ChatMessage` while it builds. Chat tables are young and small, so the
  build is short; a large deployment can create it `CONCURRENTLY` by hand
  before migrating (Prisma then records the migration as applied).
- **`createdAt` is not strictly ordered by `seq`.** A jump to date may land a
  message or two from the exact boundary. Accepted and documented; the index
  lookup is exact for what it asks.
- **`conversation.tsx` grows past readability** (620 lines today). Detached
  state, landing and paging move into a `useConversationWindow` hook beside
  `useChannelMessages`, and the view keeps only wiring.
- **Memory.** One capped window per open channel, removed on unmount. The
  tail stays uncapped as today.
- **Focus theft.** Moving focus on landing could fight the composer.
  Mitigation: only on in-app activation, never on a cold load.

## Open Questions

- Should a date jump push a history entry (Back returns to where the reader
  was), and should it be shareable in the URL (`?date=`)? Proposed: no, as in
  Slack.
- ~~Open at the first unread when it is beyond the newest page (Rollout step
  4)?~~ **Decided 2026-12-03: yes**, as Slack does — coming back to a busy
  channel showed the newest page with the unread behind "Load older". When
  more `seq`s are unread at open than a page holds (`lastSeq − lastReadSeq >
  CHAT_PAGE_SIZE`) and the loaded tail does not already reach
  `lastReadSeq + 1`, the conversation lands with `context?around=` as a
  third request kind (`unread`). It opens at the divider with no flash and
  no focus move (an open, not an activation), detached with Load newer and
  the Jump to latest pill, and the `markRead` guard keeps the read position
  until the reader reaches the tail. `seq` counts thread replies, so the
  test may over-ask; a window that meets the tail folds in and the channel
  opens at the divider as before. A link or a date jump wins over it.
- Should a chat link clicked in the editor panel always stay in the panel, or
  only when it points into the panel's current channel?
- Partial read positions: should reading an old unread stretch in a detached
  window count, as Slack's "mark as read up to here" does? Proposed: not in
  this design. *Settled 2026-12-03 in part:* the read position can now move
  backwards by the reader's own act — Mark unread
  ([chat.md](chat.md) § *P1 as built*, `POST …/unread`). Reading inside a
  detached window still does not count.
