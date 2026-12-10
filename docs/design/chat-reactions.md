---
title: chat-reactions
target-version: 0.7.0
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Chat Reactions and the Emoji Picker

## Summary

Workspace chat ([chat.md](chat.md)) shipped without reactions, and a Slack
team feels the gap on the first morning: "👀" for "I'm looking", "✅" for
"done", "👍" for "agreed" are how most messages get answered. Without them
every acknowledgement is a message, and every message is an unread for
somebody. This design adds **message reactions** with Slack's shape and a
**searchable picker over the full Unicode emoji set**:

- **A reaction is a row, not a message.** `(message, emoji, user)` in a new
  `ChatMessageReaction` table, counted per emoji when a page of messages is
  read — one extra query per page, not per message. It never moves `seq`,
  unread state, the channel's `lastMessageAt`, or the bell.
- **Ids-only delivery, like every other chat event.** A new `rct` bus kind
  and `reaction` stream event tell readers that a message's reactions
  changed; the client refetches that message's reaction summary and patches
  its caches, exactly as `update` does for edits.
- **Unicode only, canonical on the server.** The server keeps an allowlist
  from a pinned `emojibase-data` release and stores the fully-qualified
  sequence, so `❤` and `❤️` are one reaction and a reaction cannot smuggle
  arbitrary text.
- **The dataset is never in the main chunk.** Chips, the hover bar's quick
  reactions and the tooltips draw native glyphs and need no data. Only the
  picker loads it, lazily, as a non-JavaScript asset.
- **Recently used is per user and server-side**, so the quick reactions on
  the hover bar follow a person between devices.

### Goals

- Slack parity for reacting: a hover bar with three quick reactions and an
  **Add reaction** button; a chip row under the message (emoji + count,
  highlighted when you reacted, click to toggle, tooltip naming who
  reacted); an add-reaction button at the end of the chip row.
- The full Unicode emoji set (skin tones, ZWJ sequences, flags) behind a
  searchable, keyboard-operable picker with a **Recently used** section.
- Works the same on the Chat page, in the docked editor panel, in threads,
  and on a phone (below 640px) through the long-press action sheet.
- Keyboard and screen reader complete: every reaction can be added, toggled
  and inspected without a pointer.
- No main-chunk growth; the eager script set is unchanged.
- Lives inside chat's existing rules: archived is read-only, a channel you
  cannot read is `404`, deploy skew degrades to "no reactions" rather than
  errors.

### Non-Goals

- **Custom (workspace image) emoji.** No upload, no `:partyparrot:`. A later
  design can add a `WorkspaceEmoji` table and teach the allowlist and picker
  about it; nothing here blocks that (see *Future*).
- **Notifications for reactions.** No bell row, no badge, no unread. The
  anti-goal "a second inbox" (chat.md § Anti-goals) rules out an Activity
  tab, and Slack itself does not push a reaction by default.
- Reactions on document comments, board stamps (the board has its own
  `presence.emote`, `packages/frontend/src/app/board/board-emotes.ts:9`) or
  anything outside chat messages.
- Image emoji sets (Twemoji, Noto sprites). Glyphs are the platform's own
  color emoji font; see *Risks* for what that costs.
- Localized emoji search keywords. The app UI is English; see *Open
  Questions*.
- Reaction webhooks (`chat.reaction.*`). [webhooks.md](webhooks.md) Phase 3
  defines `chat.message.*` only; a reaction event can follow it.
- "Reply with `+:emoji:`" to react to the previous message (a Slack
  shortcut that turns a message into a reaction). It fights the plain-text
  body rule and is rarely discovered.

## Prior Art

| Product | Picker | On the message | Notifies? |
| --- | --- | --- | --- |
| Slack | Full Unicode + custom, search, frequently used, skin-tone default | Chips under the message, highlighted when yours; hover tooltip lists names; hover bar has 3 "one-click" reactions | Activity tab only, no push by default |
| Google Chat | Full Unicode + custom, recents | Chips under the message; hover bar shows recent emoji | No |
| Microsoft Teams | Full Unicode since 2024, six quick reactions | Reactions summary on the message; a sheet lists who reacted per emoji | Activity feed |
| GitHub | Eight fixed reactions | Chips with counts | No |

The common shape is a small set of one-click reactions for the 90% case and
a full picker behind one more click, with chips that double as toggles. The
fixed-set model (GitHub, board emotes) was rejected by the maintainer: a
team's vocabulary grows its own emoji, and a fixed eight cannot carry it.

## Approaches Considered

### Storage

| | Store | For | Against |
| --- | --- | --- | --- |
| A | **A `ChatMessageReaction` row per (message, emoji, user)** | Toggle is an insert or delete with a unique key; idempotent by construction; "who reacted" is a query; user deletion cascades | One aggregate query per page |
| B | A `reactions Json` column on `ChatMessage` (`{ "👍": [3, 9] }`) | Read is free with the message | Every toggle rewrites the row under its lock and races with edits; "who reacted" must be filtered per reader; no FK to `User` |
| C | Counter rows `(message, emoji, count)` + a per-user set | Cheap counts | Two tables to keep in step for no gain at chat's scale |

**Chosen: A.** The aggregate is one indexed `GROUP BY` over at most 50
message ids (`PAGE_SIZE`, `packages/backend/src/chat/chat-message.service.ts:32`).

### Stream event

| | Event | For | Against |
| --- | --- | --- | --- |
| 1 | Reuse `upd` / `update` (the client refetches the whole message) | No new event | `update` means "edited or deleted" (`packages/backend/src/chat/chat.types.ts:169-178`); a webhook or audit consumer mapping `upd` to `chat.message.updated` would fire on every 👍; refetches body and refs for a count change |
| 2 | **New `rct` / `reaction`, ids only** | Clean semantics; the client refetches only the reaction summary and patches one field, so it cannot disturb an open edit or the `update` race guard | One more union member in four files |
| 3 | `reaction` carrying the delta (`emoji`, `userId`, `+1/-1`) | No refetch | Breaks the ids-only rule (chat.md § Delivery); a missed delta leaves a wrong count until `ready`, where a refetch heals itself |

**Chosen: 2.**

### Emoji data source

Measured from the published tarballs (gzip -9 / brotli of the file the
browser would fetch):

| Package (license) | File | Raw | gzip | Emoji version | Notes |
| --- | --- | --- | --- | --- | --- |
| `emojibase-data` 18.0.0 (MIT) | `en/compact.json` | 574 kB | 83 kB | through 18 | label, tags, group, order, skins; 1,958 base + skins = 3,998 sequences |
| `emojibase-data` 18.0.0 | `en/data.json` | 786 kB | 93 kB | through 18 | what `frimousse` loads |
| `emojibase-data` 18.0.0 | `en/shortcodes/iamcal.json` | 48 kB | 15 kB | — | Slack's own shortcode names (`+1`, `tada`, `joy`) |
| `@emoji-mart/data` 1.2.1 (MIT) | `sets/15/native.json` | 433 kB | 81 kB | 15 | last release frozen at Emoji 15 |
| `unicode-emoji-json` 0.9.0 (MIT) | `data-by-emoji.json` | 387 kB | 31 kB | — | name + slug only; no keywords, so search is by name alone |

Picker UI:

| | Picker | For | Against |
| --- | --- | --- | --- |
| a | `emoji-mart` | Familiar | Web-component styling outside our tokens; data frozen at Emoji 15 |
| b | `emoji-picker-element` | Small, IndexedDB-cached | Shadow DOM — DESIGN.md tokens and the focus ring do not reach inside |
| c | **`frimousse` 0.4.0 (MIT)** on self-hosted `emojibase-data` | Headless React (peer `react ^18 \|\| ^19`, no dependencies), 26 kB raw / 10 kB gzip; virtualized list, search, skin tones, keyboard navigation, and emoji-version and country-flag support detection built in; we style every part with app tokens | Pre-1.0; fetches from jsDelivr unless pointed at our copy |
| d | Our own picker on `compact.json` | Full control | A virtualized grid, search ranking and platform-support detection to write and maintain |

**Chosen: c, `frimousse`, self-hosted.** It defaults to
`cdn.jsdelivr.net/npm/emojibase-data@…`; a self-hosted Wafflebase makes no
third-party request for its UI (DESIGN.md § Typography → Loading takes the
same line for fonts), so its data option (`emojibaseUrl`, or the
`resolveEmojiData` hook) points at a copy our build emits. The picker is
wrapped by one file, `emoji-picker.tsx`, the only importer, so falling back
to (d) on the same `emojibase-data` files is a local change. R2 starts with
a spike that gates this choice (see *Rollout*).

**`emojibase-data` is pinned to one exact version in both the backend and
the frontend**, and a unit test asserts the two `package.json` entries are
equal: the server's allowlist and the picker must agree on what exists.

## Proposal Details

### Data Model (Prisma)

```prisma
/// One person's reaction to one message with one emoji. See
/// `docs/design/chat-reactions.md`.
model ChatMessageReaction {
  messageId String
  message   ChatMessage @relation(fields: [messageId], references: [id], onDelete: Cascade)
  /// A reaction is a vote, not authored content: it goes with its user.
  userId    Int
  user      User        @relation(fields: [userId], references: [id], onDelete: Cascade)
  /// The canonical fully-qualified sequence (see Normalization), e.g. "❤️",
  /// "👍🏽", "🏳️‍🌈". At most 10 code points.
  emoji     String
  createdAt DateTime    @default(now())

  @@id([messageId, emoji, userId])
  @@index([userId])
}

/// The emoji a user reacted with (and, from R3, sent), newest first: the
/// picker's Recently used and the hover bar's quick reactions. Per user,
/// across workspaces — a User is global.
model ChatEmojiRecent {
  userId Int
  user   User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  emoji  String
  usedAt DateTime @default(now())

  @@id([userId, emoji])
  @@index([userId, usedAt])
}
```

`ChatMessage` gains `reactions ChatMessageReaction[]` and `User` the two back
relations. One migration, `20261203010000_chat_reactions`, creates both
tables; nothing is backfilled.

- **Primary key order** `(messageId, emoji, userId)` serves all three
  reads: the page aggregate (`messageId = ANY(…)`, grouped by `emoji`), "who
  reacted with this emoji" (`messageId, emoji`), and the toggle's existence
  check. `@@index([userId])` keeps the user-delete cascade off a sequential
  scan.
- **No `channelId` column.** Reactions are only ever read through their
  message, whose channel is already resolved for access.
- **Cascade on message delete.** A hard delete (a private channel emptied by
  a workspace removal, chat.md § Authorization; workspace deletion) takes the
  rows with it through the FK.
- **Soft delete clears them.** `ChatMessageService.remove` already blanks the
  body and deletes the refs and bell rows in one transaction
  (`chat-message.service.ts:409-456`); it also runs
  `chatMessageReaction.deleteMany({ where: { messageId } })` there. A
  deleted message shows no chips, and the reactions are gone from the
  database, not hidden — the same standard the body meets.
- **A removed workspace member's reactions stay**, attributed by name, as
  their messages do (chat.md § Data Model). Deleting the account removes
  them (`onDelete: Cascade`), where messages survive with `authorId = null`:
  a message is content others replied to; a reaction is one person's vote,
  and a "Deleted user" in a tooltip carries nothing.
- **Limits.** At most **20 distinct emoji per message**
  (`MAX_REACTION_KINDS`). Anyone may still add themselves to an existing
  one past that; a 21st kind is `409` "This message has as many kinds of
  reaction as it can take". There is no per-user cap beyond that bound.
  Recents are trimmed to the newest **40** per user on write.

### Normalization

The canonical form of an emoji is **the fully-qualified sequence as
`emojibase-data` writes it** (its `unicode` field, base entries and every
`skins` entry). Normalization, in a data-free module
`@wafflebase/core/emoji` shared by both sides:

1. **Key**: remove every U+FE0F (emoji presentation) and U+FE0E (text
   presentation) from the input. `emojibase` hexcodes drop FE0F the same
   way; over the 3,998 sequences of 18.0.0 the stripped keys collide **zero**
   times, so the key identifies a sequence.
2. **Look up** the key in an index built from the dataset
   (`buildEmojiIndex(entries)`: key → `unicode`). Found: the canonical form.
   Not found: `400` "Unknown emoji".
3. What that settles:
   - **Variation selectors**: `❤` (U+2764), `❤︎` and `❤️` all key to
     `2764` and store `❤️`.
   - **ZWJ sequences** (1,614 of the 3,998, e.g. 🏳️‍🌈 `1F3F3 FE0F 200D
     1F308`): an unqualified or minimally-qualified spelling keys to the
     same sequence; the stored form has every FE0F where the dataset has
     one.
   - **Skin tones are distinct reactions**, as in Slack: 👍 and 👍🏽 are two
     chips. Multi-person mixed tones (🧑🏻‍🤝‍🧑🏿; 19 base emoji carry more than
     five skin variants) are each their own entry.
   - **Keycaps and flags** (`1️⃣`, 🇰🇷) are dataset entries; a lone regional
     indicator (🇦) or component (a bare skin-tone swatch, a hair component —
     emojibase group 2) is **not** in the index, so it cannot be a reaction.
4. **On the wire** an emoji travels in URLs as its **code**: lowercase
   hexadecimal code points of the canonical sequence joined by `-`
   (`2764-fe0f`, `1f44d-1f3fd`). `emojiCode(s)` / `emojiFromCode(code)` live
   in the same module. Responses carry the emoji itself (`"❤️"`), not the
   code. ASCII paths keep access logs readable and spare the CLI any
   percent-encoding.

The backend builds the index once at module init from
`emojibase-data/en/compact.json` (≈4k entries). `@wafflebase/core` stays
dependency-free: the module holds the functions, each side feeds it its
own copy of the data. The backend's `@wafflebase/core/*` tsconfig path is a
wildcard (`packages/backend/tsconfig.json:18`), so the new subpath needs
only its `exports` entry in `packages/core/package.json`.

### Reading reactions with messages

`ChatMessageDto` (`packages/backend/src/chat/chat.types.ts:64-86`, mirrored
in `packages/frontend/src/api/chat.ts`) gains:

```ts
export interface ChatReactionDto {
  /** Canonical sequence, e.g. "👍🏽". */
  emoji: string;
  count: number;
  /** Whether the caller is among them. */
  me: boolean;
  /**
   * The first few who reacted, oldest first (at most 5), for the tooltip.
   * The whole list is `GET …/messages/:mid/reactions/:code`.
   */
  users: ChatUserSummary[];
}

export interface ChatMessageDto {
  // …existing fields…
  /** In order of each emoji's first reaction. Empty when `deleted`. */
  reactions: ChatReactionDto[];
}
```

**One batched mapper, no N+1.** Today every read maps rows one at a time
through a synchronous `toDto` (`chat-message.service.ts:71-88`). That
becomes `toDtos(rows, viewerId)`, which takes a whole page and adds two
queries regardless of its size:

```sql
SELECT r."messageId", r.emoji,
       count(*)::int                                        AS count,
       bool_or(r."userId" = $viewer)                        AS me,
       min(r."createdAt")                                   AS first,
       (array_agg(r."userId" ORDER BY r."createdAt"))[1:5]  AS "userIds"
FROM "ChatMessageReaction" r
WHERE r."messageId" = ANY($ids)
GROUP BY r."messageId", r.emoji
ORDER BY r."messageId", first;
```

then one `user.findMany` over the union of `userIds` with the existing
`USER_SUMMARY_SELECT`. Worst case is 50 messages × 20 kinds × 5 ids, and in
practice a page's distinct reactors are a handful of channel members.

Every path that returns a `ChatMessageDto` goes through `toDtos`, so none
can forget the field: `page` (channel, thread, `before`/`after`), the
`context` window of [chat-message-links.md](chat-message-links.md), `get`
(`chat-message.service.ts:346-357`, which `update`'s refresh and the bell
deep link use), and **`edit`** (`chat-message.service.ts:367-397`). The last
one matters: the client applies an edit's response over the cached message
(`patchEverywhere`, `packages/frontend/src/components/chat/use-chat.ts:221-235`),
so an edit response without reactions would wipe the chips until the next
refetch. `post` and an idempotent replay return `reactions: []` without a
query — a message that was just created has none, and a replay whose
original has been reacted to is corrected by the stream. The agent-task
thread read (`packages/backend/src/agent/agent-task.service.ts:236`) goes
through `page` and gets reactions for free; a bot can see that a person ✅'d
its answer.

### REST

Web routes (JWT), on `ChatController`
(`packages/backend/src/chat/chat.controller.ts:68-70`, workspace id or
slug, `404` for a message outside it or its channel unreadable — the `get`
rule):

| Method | Route | Purpose |
| --- | --- | --- |
| `PUT` | `…/chat/messages/:mid/reactions/:code` | Add the caller's reaction. Idempotent: an existing one is `200` with no change. Answers the message's `ChatReactionDto[]` |
| `DELETE` | `…/chat/messages/:mid/reactions/:code` | Remove the caller's own. Idempotent: an absent one is `200`. Answers `ChatReactionDto[]` (not `204`: the answer reconciles the optimistic state) |
| `GET` | `…/chat/messages/:mid/reactions` | The summary alone — what the `reaction` stream event refetches |
| `GET` | `…/chat/messages/:mid/reactions/:code` | `{ users: ChatUserSummary[] }`, everyone who reacted with that emoji, oldest first (≤500) — the "who reacted" sheet |
| `GET` | `/chat/emoji/recent` | `{ emoji: string[] }`, the caller's recents, newest first (≤40). User-scoped like `/chat/stream`: a User spans workspaces and so do recents |

`PUT`/`DELETE` rather than a `POST` toggle: a toggle replayed after a lost
response flips back, which is exactly the double-tap bug the `clientId`
work on posts closed (chat.md § P2 as built → *Posts are idempotent*).
`PUT` and `DELETE` are idempotent by method, so a retry is always safe and
needs no client id.

`:code` is validated by a `ParseEmojiCodePipe`:
`^[0-9a-f]{1,6}(?:-[0-9a-f]{1,6}){0,9}$`, then normalized; anything else
is `400`.

**Throttling.** Each write route gets `UserThrottlerGuard` with its own
`REACTION_WRITE_THROTTLE = { default: { ttl: 10_000, limit: 30 } }`, the
message routes' pace (`chat.controller.ts:41-49`). A reaction cannot
notify anybody, so it does not need a tighter bound; what it can do is
fan out a stream frame per toggle, and 30 per 10 s per route caps that.
The reads use the global per-IP bucket.

#### The add, step by step

1. `resolve` the message's channel for the caller (`404` if unreadable),
   then `canPost(ctx)` (`packages/backend/src/chat/chat-access.ts:27-29`):
   an archived channel is `409` "Channel is archived" for adds **and**
   removes — archived is read-only, edits included (chat.md § P1 as built).
2. In one transaction:
   - `SELECT 1 FROM "ChatMessage" WHERE id = $mid AND "deletedAt" IS NULL
     FOR UPDATE`. No row: `409` "That message was deleted". The lock
     serializes against `remove`, whose `updateMany` takes the same row: a
     reaction that waited behind a delete re-evaluates `deletedAt` after the
     lock (READ COMMITTED re-checks the locked row's new version) and is
     refused, so no reaction outlives the delete's cleanup. It also
     serializes the kind cap below.
   - If the emoji is not on the message yet, count its distinct emoji; at
     `MAX_REACTION_KINDS`, `409`.
   - `INSERT … ON CONFLICT DO NOTHING`; remember whether a row was written.
   - Upsert `ChatEmojiRecent (userId, emoji, usedAt = now())`, and when the
     user has more than 40, delete the oldest past 40.
3. After commit, **only if a row was written**, NOTIFY `rct`. A replayed
   `PUT` changes nothing and tells nobody.
4. Answer the fresh summary through the same aggregate as `toDtos`.

The remove is a `deleteMany` on the key (no lock needed: it cannot breach a
cap and a delete-after-delete is a no-op), NOTIFY `rct` when `count > 0`,
then the summary.

A pending or failed send has no server id, so it offers no reactions.

#### `/api/v1` and the CLI

Chat has no `/api/v1` mirror yet: P3 of chat.md lists it, and today the
only API-key chat surface is the agent-task routes
(`packages/backend/src/api/v1/agent-tasks.controller.ts:46`). Bots therefore
**cannot react until that mirror lands**, though nothing in the rules
treats a bot differently: a bot is a `User` and a channel member like
anyone else. When the mirror ships it carries the four message-scoped
routes above (writes behind `ApiKeyWriteScopeGuard`), and the CLI gains
`wafflebase chat react <message-id> <emoji>` and `chat unreact <message-id>
<emoji>`, taking the emoji as a character (the CLI computes the code with
the same code-point mapping; it does not depend on `@wafflebase/core`), and
`chat read` prints a `👍 3  🎉 1` line under a message that has
reactions. The plugin guard table marks `react`/`unreact` as writes. A
reaction never creates an `AgentTask`: tasks come from posts
(`packages/backend/src/chat/chat-agent-tasks.ts:40`).

### Stream

| Layer | Existing | Added |
| --- | --- | --- |
| Bus `t` (`chat.types.ts:129-141`) | `msg`, `upd`, `chn`, `mem` | `{ t: 'rct', c, w, id, r }` — channel, workspace, message id, thread root |
| `parsePayload` (`packages/backend/src/chat/chat-bus.ts:29-66`) | validates each kind | the `rct` shape, same checks as `upd` |
| `ChatBus` (`chat-bus.ts:175-199`) | `notifyMessage`, `notifyUpdate`, `notifyChannel` | `notifyReaction` |
| `ChatRoutedEvent` (`chat.types.ts:147-150`) | `msg \| upd \| chn` | `\| rct` — `ChatHub` routes it by `readersOf`, unchanged: members, or the whole workspace for a public channel |
| SSE (`packages/backend/src/chat/chat-stream.ts:34-62`) | `ready`, `message`, `update`, `channel`, `ping` | `reaction`: `StreamReactionEvent { workspaceId, channelId, messageId, threadRootId }` |

The names follow the house pattern: a three-letter bus kind (`rct`) and a
plain noun for the stream event (`reaction`, beside `message`, `update`,
`channel`).

**Client** (`packages/frontend/src/components/chat/use-chat-stream.ts:377-386`
gains a listener; `chat-cache.ts` gains `parseStreamReaction`): `onReaction`
calls `refreshReactions(queryClient, e)`, modelled on `refreshMessage`
(`use-chat-stream.ts:217-249`):

- The keys are `refreshMessage`'s: the channel log
  (`chatKeys.messages(channelId)`), `chatKeys.thread(threadRootId ??
  messageId)` and, once chat-message-links lands, its detached window
  (`chatKeys.window(channelId)`), so a thread root's chips update in its
  open thread and an also-sent reply's in both places. The key list is one
  shared helper (`messageCacheKeys(e)`) that `refreshMessage`, this, and
  the optimistic toggle all use. Nothing cached: no request.
- **Coalesced per message** for 250 ms, so a burst of ten 🎉 on an
  announcement is one `GET …/reactions` per reader.
- **A generation guard** per message, as `refreshGeneration` does for
  edits: only the newest refresh may land.
- **Deferred while the reader's own toggle on that message is in flight**,
  then run once it settles; otherwise the echo of a peer's reaction could
  land between the optimistic patch and the server's answer and show a
  count the server never had.
- It replaces only the `reactions` field (`replaceReactions`), never the
  message, so it cannot race an edit's body or resurrect a deleted row. A
  `404` is ignored; the delete's own `update` event marks the row.

**A reaction is not activity.** It does not bump `lastSeq` or
`lastMessageAt`, does not count as unread, does not reorder the DM list,
and `onReaction` never touches the channel list. **Catch-up needs nothing
new**: `ready` re-reads the open channel's loaded range through `page`
(chat.md § P1 as built → *`ready` reconciles*), and the rows it merges now
carry reactions, so a reaction missed during a disconnect heals there.

### Notifications

None. No `Notification.type`, no badge, no unread — the bell stays mentions
and thread replies (chat.md § Notifications), and the anti-goal "a second
inbox" is why there is no Activity view collecting reactions instead. This
is Slack's default too: reactions show up when you look at the message, not
in a push. `NotificationService` (`packages/backend/src/notification/notification.service.ts`)
is untouched.

### Authorization

The message's channel decides, through the functions chat already has:

| Caller | Read chips / who reacted | Add / remove own |
| --- | --- | --- |
| Member of the channel | yes | yes, unless archived (`409`) |
| Workspace member, public channel not joined (preview) | yes | yes, **without joining** |
| Non-member of a private channel or DM | `404` | `404` |
| Not a workspace member | `404` | `404` |
| Bot | as its membership allows; no API-key route until `/api/v1` | same |

Posting in a public channel joins it, because posting is taking part
(`chat-message.service.ts:123-131`). A reaction is lighter: putting a
channel in somebody's sidebar because they 👍'd a message they were linked
to would surprise them. `canRead` already lets them read it, and a reaction
discloses nothing a reader could not see. Nobody can remove someone else's
reaction — not the author, not an owner; moderation of reactions is not a
v1 need.

### UI

All of it fits DESIGN.md's editor chrome: zinc surfaces, 1px rules, the
butter **selected** wash for "this one is chosen", ink tooltips, the 3px
syrup focus ring, 28px controls on a fine pointer and 44px targets on a
coarse one. Nothing new is syrup (The One Accent Rule).

#### Hover bar (fine pointer)

The floating toolbar on a hovered or focused row
(`packages/frontend/src/components/chat/message-item.tsx:406-483`, today
Reply and ⋯) becomes:

```
┌───────────────────────────────────────────┐
│ 👍  👀  ✅ │ ☺+  ↩  ⋯ │
└───────────────────────────────────────────┘
  quick ×3    add  reply more
```

- **Three quick reactions**: the caller's three most recent emoji
  (`GET /chat/emoji/recent`, fetched once per session under
  `chatKeys.emojiRecent`, updated locally on every add), filled from the
  fallback `👍 ❤️ 😂` — the first three of the board's emote set
  (`board-emotes.ts:9`), so the app has one default vocabulary. One click
  toggles the reaction (adding one you already have removes it, as the chip
  would). These are glyphs; they load no data.
- **Add reaction** (`IconMoodPlus`, labelled "Add reaction") opens the
  picker anchored to the bar.
- A 1px vertical separator (the toolbar's own, DESIGN.md § Toolbar
  buttons) divides reactions from actions. All buttons stay `size-7`.
- Hidden when the line cannot take reactions: deleted, pending, failed, or
  the channel archived. `LineHost` (`message-item.tsx:79-95`) gains
  `readOnly?: boolean`, which the conversation already knows from the
  channel summary.
- **More actions** gains "View reactions" when the message has any.

#### Chip row

Under the body, above the "N replies" link (Slack's order), in the
`min-w-0 flex-1` column of `MessageLine`:

```
Minji  10:02
  Can you check these numbers?
  [👍 3] [🎉 1] [👀 2] [☺+]
  2 replies · last 10:15
```

- `role="group"`, `aria-label="Reactions"`, `flex flex-wrap gap-1 mt-1`.
- **Chip**: `h-6` (24px), `px-1.5`, `gap-1`, `rounded-md` (2.8px — app
  chips, not brand pills), 1px `border`, the emoji at 16px and the count in
  `text-xs tabular-nums`. At rest `bg-background`; hover the zinc
  `bg-muted` wash. **Yours** is the selected wash — `bg-selected
  text-selected-foreground` with a `border-selected-foreground/40` edge,
  the `toggle-on` pair, because a chip *is* a toggle. The edge keeps a
  yours-chip distinct on a row that is itself washed because it mentions
  the reader (`message-item.tsx:202`, `bg-selected/40`).
- A `button` with `aria-pressed={me}`; click toggles. On a coarse pointer
  it keeps its 24px look and grows its hit area to 44px with a transparent
  `::before`, so a two-line chip row does not double in height.
- **Tooltip** (ink, `components/ui/tooltip.tsx`): "You, Minji and Joe
  reacted with 👍", "Minji, Joe, Sam, Ana, Lee and 7 others reacted with
  🎉" — "You" first when `me`, then `users` in order, "and N others" for the
  rest of `count`. It names what the DTO carries; no request on hover.
- **Who reacted, in full**: right-click a chip, or "View reactions" in More
  actions, opens a popover (a bottom sheet on a phone) with a tab per emoji
  and its full list from `GET …/reactions/:code`, fetched on open.
- The trailing **☺+** button (same 24px, ghost) opens the picker; shown
  only when there is at least one chip and the line can take reactions —
  an empty message gets its "add" from the hover bar, as in Slack.
- Archived: chips stay, as read-only text (`aria-disabled`, no hover wash),
  with the tooltip still naming who.
- `prefers-reduced-motion: no-preference` only: a 120 ms scale-in on a new
  chip. Counts change in place without animation.

#### The picker

Built on `frimousse`, wrapped in `emoji-picker.tsx` and loaded with
`React.lazy`:

```
┌─────────────────────────────────────┐
│ 🔍 Search emoji               ✋🏽 ▾ │  input + skin-tone menu
│ Recently used                       │
│ 👍 👀 ✅ 🎉 🙏 ❤️ 😂 🔥 💯          │  ours, from /chat/emoji/recent
│ Smileys & emotion                   │  sticky category headers
│ 😀 😃 😄 😁 😆 😅 🤣 😂 🙂          │  virtualized grid, 9 columns
│ …                                   │
│ 👍  thumbs up  :+1:                 │  footer: active emoji
└─────────────────────────────────────┘
```

- A Radix `Popover` (DESIGN.md popover surface and elevation), 352px wide
  (9 × 36px cells + padding) and 360px tall, capped at the viewport width
  less the 16px gutters so it fits the docked panel and the thread column;
  collision handling flips it above or beside the anchor.
- **Search** matches the emojibase label and tags (`+1`, `good`, `like`
  find 👍) and, from R3, iamcal shortcodes. An empty result says "No emoji
  match "xyz"".
- **Recently used** is our own row above the library's list, so it comes
  from the server rather than the library's per-browser store.
- **Skin tone**: the menu sets a default tone for every emoji that has
  skins; it is a per-viewer convenience in `localStorage` (read and written
  in `try/catch`), because losing it costs one click.
- **Platform support**: the library hides emoji newer than the platform's
  color font can draw and country flags where the platform draws letters
  (Windows), so the picker never offers tofu.
- **Picking** adds the reaction (or, opened from the composer in R3,
  inserts the character), closes the picker and returns focus to whatever
  opened it. Shift+Enter or Shift+click adds and keeps it open, for
  several.
- **Loading**: hovering or focusing an Add-reaction control warms both the
  chunk (`import()`) and the data `fetch`, so the first open is usually
  ready; otherwise a 352 × 360 skeleton with the search box already
  focusable holds the space.

**Data delivery.** `emojibase-data/en/data.json` (93 kB gzip) and
`messages.json` (2 kB) are emitted by the build as hashed static assets
(Vite `?url` imports, or a copy step into `dist/emoji/<version>/` if the
library's `emojibaseUrl` needs its directory layout), fetched only when the
picker first opens and cached by the browser like any hashed asset. They
are not JavaScript, so `scripts/verify-frontend-chunks.mjs` neither counts
them as chunks (it counts `.js` only, line 160) nor sees them in the eager
set. The picker chunk itself (the library plus our wrapper, ≈12 kB gzip)
is one new lazy chunk, which needs `maxChunkCount` in `harness.config.json`
(275 today) raised by the measured before/after difference with a
`maxChunkCountChatReactionsReason`, as each chat phase has done.

#### Chat page, docked panel, threads

One component tree serves all three (chat.md § Frontend Structure):
`MessageLine` renders the chip row and hover bar wherever it is drawn.

- **Docked editor panel**: the hover bar's six 28px buttons (≈180px) fit
  the panel; the picker caps at the panel's viewport and flips as needed.
  The panel is lazy already (chat.md § P2 as built), and the picker is a
  further lazy import inside it, so editor chunks do not grow.
- **Threads**: the root and every reply take reactions. The root's chips
  show in the channel log and at the head of its thread (both caches are
  patched); an also-sent reply's in both places.

#### Phone (< 640px) and touch

The long-press action sheet (`TouchActions`, `message-item.tsx:515-620`,
opened by `useLongPress` or the tap-revealed ⋯) gains, above its items:

```
┌──────────────────────────────────────┐
│ Message actions                      │
│ Can you check these numbers?         │
│  👍   ❤️   😂   🎉   👀   ☺+          │  44px targets
│ ↩ Reply in thread                    │
│ ⧉ Copy text                          │
│ …                                    │
└──────────────────────────────────────┘
```

- **Six quick reactions** (the phone has the width and no hover bar):
  recents, then the fallback `👍 ❤️ 😂 🎉 🤔 👀` (the board set). A tap
  toggles and closes the sheet.
- **☺+** closes the action sheet and opens the picker as its own bottom
  sheet, `70dvh`, search on top at 16px (no iOS zoom on focus, DESIGN.md §
  Typography), the grid at 44px cells (8 columns at 393px), and the
  safe-area inset at the bottom. When the chat panel is itself a bottom
  sheet the picker replaces it for the duration rather than stacking a
  third sheet.
- **Tap a chip** toggles it. **Long-press a chip** opens the "who reacted"
  sheet on that emoji's tab, the touch equivalent of the tooltip.

### Accessibility

- **Keyboard on the log.** Messages are one roving tab stop
  (`packages/frontend/src/components/chat/use-roving-messages.ts:57-80`:
  ↑/↓/Home/End, Enter opens the thread, Esc returns to the composer). It
  gains **R** on the focused row: open the picker for it (with no
  modifiers, so it never collides with typing). The row's chips, ☺+ and
  hover-bar buttons follow the existing rule: in the tab order only while
  the row is the active stop (`tabIndex`, `message-item.tsx:155-156`).
- **From the composer**, **Mod+Shift+\\** opens the picker on the
  channel's newest message (Slack's "react to last message"). Both keys are
  added to the Chat page's shortcut sheet
  (`packages/frontend/src/app/chat/chat-shortcuts.ts`).
- **Chips** are toggle buttons: `aria-pressed`, and an accessible name that
  carries the count and the reader's state — "👍, 3 reactions, including
  you" — with the tooltip's names as `aria-describedby`. The emoji is read
  by the platform's own name for it.
- **The picker**: the search box is labelled "Search emoji" and owns the
  grid through `aria-activedescendant`, so arrows move the active emoji
  while focus stays in the box; the footer names the active emoji; Enter
  picks; Esc closes and returns focus to the opener (the row, when opened
  by R). The R2 spike checks that the library's markup gives exactly this
  to VoiceOver and NVDA, or the wrapper supplies it.
- **Announcements**: the reader's own toggle is announced by the chip's
  pressed state changing; a peer's reaction is **not** announced. The
  existing polite region (`use-arrival-announcement.ts`) is for new
  messages, and reading every 👍 aloud would drown them.

### Optimistic toggles

`useToggleReaction(workspaceId)` (`use-chat.ts`):

1. **onMutate**: patch `reactions` in every cached copy of the message (the
   keys `refreshReactions` uses) — add the caller to an emoji (count + 1,
   `me`, prepend "you" for the tooltip) or remove them (a chip at zero
   disappears) — and, on an add, move the emoji to the front of
   `chatKeys.emojiRecent`.
2. **mutationFn**: `PUT` or `DELETE` by intent, never "toggle": the
   client decides the direction from what it showed when clicked.
3. **onSuccess**: replace `reactions` with the server's summary — unless a
   newer toggle on the same message is queued, which will answer later.
4. **onError**: refetch the summary rather than inverting the patch (a
   stream event may have changed it meanwhile), and toast through
   `userFacingError(err, "Couldn't add the reaction. Try again.")`.

Toggles on one message run **in order** through a per-message queue, so a
quick on-off-on lands as the last intent; because the routes are
idempotent, replaying any of them is harmless. `useDeleteMessage`'s local
blanking (`use-chat.ts:494-506`) and `markMessageDeleted`
(`chat-cache.ts:143-152`) also set `reactions: []`.

### Composer: `:shortcode:` autocomplete — in scope, in R3

**Decision: in scope, shipped after reactions and after
[chat-markdown.md](chat-markdown.md).** The reasons to take it:

- The picker already brings the dataset; Slack's names cost one more asset,
  `emojibase-data/en/shortcodes/iamcal.json` (48 kB raw, 15 kB gzip), which
  is the iamcal set Slack itself uses, so `:+1:`, `:tada:`, `:joy:` mean
  what a Slack user's fingers expect.
- **It changes nothing about storage or rendering.** The composer replaces
  `:tada:` with 🎉 when an item is picked, and on the closing colon of an
  exact match; the body stays plain Unicode text, the server sees no
  shortcode, and `message-body.tsx` draws nothing new. A `:word:` left in a
  body because nothing matched is just text.

The reasons to sequence it last:

- It edits the same keystroke path the markdown work does: `composer.tsx`
  and the combobox hook (`use-mention-autocomplete.ts`, which the composer
  and the edit box share). The trigger must not fire inside an inline code
  span or code block, and those are defined by the markdown doc's
  tokenizer. Landing after it means one rebase onto settled code instead of
  two features editing the key handler at once.
- The trigger: `:` at the start or after whitespace or `(`, then at least
  two of `[a-z0-9_+-]` — so `10:30` and `https://` never open it. One
  listbox at a time: `@` and `:` share the hook's keyboard handling and
  the `MentionListbox` combobox pattern, generalized to a trigger
  character.
- R3 also adds a ☺ button to the composer (and the edit box) that opens
  the same picker in insert mode, and **counts sent emoji in recents**: on
  post and edit the server scans the canonical body for allowlisted
  sequences and upserts them into `ChatEmojiRecent`, so "recently used"
  means reacted *or* sent, as in Slack, with no extra route.

Out of scope even then: rendering `:shortcode:` text at display time, and
"jumbomoji" (enlarging an emoji-only message), which belongs to the
markdown doc's rendering rules if anywhere — where it landed on
2026-12-03 (chat-markdown.md § Rendering).

### Interactions with sibling designs

Four designs are being written against chat at once
(`docs/tasks/archive/2026/12/20261202-chat-gap-designs-todo.md`). Where they meet:

**[chat-markdown.md](chat-markdown.md)** — Slack-style markdown rendered in
`message-body.tsx`.

- Reactions R1/R2 do **not** touch `message-body.tsx`; the chip row is a
  sibling of `MessageBody` in `message-item.tsx` (`:283-295`). No conflict
  there.
- Shortcodes: settled above as composer-side conversion to Unicode, which
  is what chat-markdown.md asks for (§ Interactions → chat-reactions.md):
  the renderer never expands `:name:` and gains no rule for it. R3's
  trigger uses that doc's `caretInCode` to stay quiet inside code, as `@`
  does.
- That doc gives `MessageBody` a `suffix` slot for "(edited)". The chip
  row does **not** use it: it stays a separate row after the body, as both
  docs propose.
- Shared files: `composer.tsx`, `use-mention-autocomplete.ts`,
  `mention-listbox.tsx` (R3 only); `message-item.tsx` if markdown changes
  "Copy text" to strip syntax (adjacent lines to the new More-actions item).
- **Order: markdown before reactions R3.** Independent of R1/R2.

**[chat-presence.md](chat-presence.md)** — presence, typing, `@channel` /
`@here`.

- Both add stream events, so both edit the same unions and switches:
  `chat.types.ts` (`ChatBusEvent`, `ChatRoutedEvent`, stream event types),
  `chat-bus.ts` (`parsePayload`, a `notify*` method), `chat-stream.ts`
  (the `map`), `chat-hub.ts` if presence routes differently,
  `use-chat-stream.ts` (`listeners`) and `chat-cache.ts` (a `parseStream*`
  each), plus the frontend `api/chat.ts` mirror. The conflicts are
  additive — a union member, a branch, a listener each — and resolve by
  keeping both.
- **Bus kinds and event names do not collide.** Presence claims `typ` /
  `typing` and `prs` / `presence` (chat-presence.md § API and stream
  summary); this doc claims `rct` / `reaction`. The cross-check step should add a table of
  every bus kind and stream event to chat.md so the next design reads it
  instead of grepping.
- Both add a migration and `schema.prisma` relations on `User`
  (`ChatPresence` there; `ChatMessageReaction` and `ChatEmojiRecent` here):
  adjacent lines, additive.
- Presence may decorate the avatar in `message-item.tsx` (`ChatAvatar`,
  `:68-76`); reactions edit the toolbar and add the chip row further down
  the same file. Different hunks.
- **Order: either first.** Whichever lands second rebases the unions.

**[chat-message-links.md](chat-message-links.md)** — a `context` read
(`message` / `around=<seq>` / `at=<date>`) that lands a detached window,
and jump to date.

- A window is just more rows, and **its rows must carry reactions**. That
  doc builds them through the same row include and mapper as `page`; this
  doc turns that mapper into the batched `toDtos(rows, viewerId)`, so
  `context` inherits reactions by calling it.
- **The window is a second cache**, `chatKeys.window(channelId)`. Reaction
  refreshes and optimistic toggles must patch it too; both go through the
  shared `messageCacheKeys` helper above, which gains the window key in
  whichever PR lands second.
- Shared files: `chat-message.service.ts` (`page`, `context`, and the
  `toDto` → `toDtos` change), `chat.dto.ts`, `chat.controller.ts`,
  `chat.types.ts`, frontend `api/chat.ts`, `chat-cache.ts`,
  `use-chat-stream.ts` (`refreshMessage`'s key list), `use-chat.ts`, and
  `message-item.tsx` (that doc's `aria-current` on the landed row, a
  different hunk from the chip row), plus `schema.prisma` and a migration.
- **Order: reactions R1 first** if both are ready, because it introduces
  the batched mapper `context` should call; otherwise message-links lands
  first and R1 converts its new call site along with the others.

**Migrations.** chat-message-links.md already names
`20261203000000_chat_message_created_at`, so this doc takes
`20261203010000_chat_reactions`; presence leaves its timestamp open. Each
must be distinct and, since Prisma applies them by name, renamed to sort
after whatever landed before it.

### Testing

**Backend unit (Jest)**

- Normalization table (`@wafflebase/core/emoji`, run in core's Vitest):
  `❤`/`❤︎`/`❤️` → `❤️`; 🏳‍🌈 without FE0F → 🏳️‍🌈; 👍 ≠ 👍🏽; mixed-tone
  🧑🏻‍🤝‍🧑🏿 accepted; `1️⃣` and 🇰🇷 accepted; a lone 🇦, a bare 🏽 and
  red-hair component refused; ASCII text, a combining mark, an 11-code-point
  code and uppercase hex refused; `emojiCode(emojiFromCode(x)) === x`.
- The two `emojibase-data` versions (backend, frontend) are equal.
- `ChatReactionService`: access matrix (member, public preview without a
  join row afterwards, private non-member `404`, archived `409` for add and
  remove, deleted message `409`, another workspace's message `404`);
  idempotent `PUT` twice = one row and one NOTIFY; `DELETE` of nothing =
  `200`, no NOTIFY; the 20-kind cap; recents upsert and trim at 40.
- `toDtos`: order by first reaction, `me`, `users` capped at 5 and oldest
  first, `[]` on a deleted message; **two queries for a 50-message page**
  (asserted on a Prisma spy); `edit` returns reactions.
- `remove` deletes the message's reactions in its transaction.
- `parsePayload` accepts `rct` and rejects it with a missing `w` or `id`;
  `chatStream` maps it to `reaction`; `ChatHub` routes it like `upd`
  (members, or the workspace for a public channel).

**Backend e2e** (`packages/backend/test/chat.e2e-spec.ts`,
`chat-bus.e2e-spec.ts`; scratch database)

- React over HTTP, page and thread reads include it; user B's stream
  receives `reaction`; delete-vs-react race leaves no reaction on a deleted
  message (parallel requests); two new kinds racing at 19 → exactly one
  `409`; deleting a user removes their reactions.

**Frontend (Vitest)**

- `chat-cache`: `parseStreamReaction`, `replaceReactions`, the optimistic
  add/remove helper (new chip, increment, decrement to removal, `me`).
- `refreshReactions`: skips when nothing is cached, coalesces a burst into
  one fetch, holds while an own toggle is in flight, drops a stale answer.
- `useToggleReaction`: sends `PUT`/`DELETE` by intent, serializes per
  message, reconciles to the server summary, refetches on error.
- `MessageLine`: chips render with `aria-pressed` and names; tooltip text
  ("You, Minji and 3 others…"); hover bar quick slots from recents and the
  fallback; nothing reaction-related when `reactions` is `undefined` (old
  backend), on a pending, failed or deleted line, or `readOnly` buttons
  absent with chips still shown; R opens the picker, Esc returns focus to
  the row; the touch sheet's quick row and ☺+.
- The picker wrapper: lazy (a static import of it from the conversation
  tree fails the test), recents row first, skin tone persists and survives a
  throwing `localStorage`.

**Build**: `pnpm verify:self`'s chunk lane — the eager set unchanged, the
picker its own chunk, the data files outside `.js`.

**Browser lane** (`pnpm verify:browser:docker`): the chip row and the
picker in light and dark, and a 393×659 phone run of the action sheet for
the PR's Before → After pairs.

### Rollout

1. **R1 — Reactions.** Schema + migration, `@wafflebase/core/emoji`,
   backend allowlist on pinned `emojibase-data`, the routes, `rct` /
   `reaction`, `toDtos`, recents (reaction-fed). Frontend: chips, tooltips,
   the hover bar's three quick reactions, the touch sheet's quick row, "who
   reacted", optimistic toggles, `refreshReactions`, keyboard on chips. The
   Add-reaction buttons are absent until R2: a working subset on its own,
   but R1 and R2 are meant for the same release.
2. **R2 — The picker.** Spike first (self-hosted data through the
   library's option, screen-reader semantics, the recents row); then the
   lazy picker, Add reaction on the bar, chip row and sheet, R and
   Mod+Shift+\\, the phone picker sheet, the chunk-count bump. If the spike
   fails, the wrapper is rebuilt on `compact.json` (approach d) behind the
   same interface.
3. **R3 — The composer.** After chat-markdown: ☺ in the composer and edit
   box, `:shortcode:` autocomplete on iamcal names, sent emoji into
   recents.
4. **R4 — API.** With chat's `/api/v1` mirror (chat.md P3): the four
   message routes for API keys, CLI `react`/`unreact`, reactions in `chat
   read`, the plugin guard table.

**Deploy skew** (chat.md § Risks: the frontend ships on merge, the backend
image is pinned by hand later):

- New frontend, old backend: messages arrive **without** a `reactions`
  field, and the UI treats `undefined` (not `[]`) as "this server has no
  reactions" — no chips, no quick reactions, no ☺+. Nothing is ever sent
  to a route that would `404`.
- Old frontend, new backend: the extra DTO field is ignored, and an
  `EventSource` with no `reaction` listener drops the event.
- A newer frontend dataset than the backend's (only if the version-equality
  test were bypassed): the server answers `400` "Unknown emoji" and the
  toast says "That emoji isn't available yet."

### R1/R2 as built

Shipped on branch `chat-impl/reactions`; R3 and R4 are still to come.

- **Routes live in their own controllers**, `ChatReactionController`
  (`workspaces/:workspaceId/chat/messages/:messageId/reactions`) and
  `ChatEmojiController` (`chat/emoji/recent`), in
  `packages/backend/src/chat/chat-reactions.controller.ts`, not on
  `ChatController`. The paths, guards and throttles are the ones above. The
  service, the pipe and the batched aggregate are in `chat-reactions.ts`.
- **The batched mapper** is `ChatMessageService.toDtos(rows: MessageRow[],
  viewerId: number)`; `MessageRow` and `MESSAGE_INCLUDE` are exported, so
  the chat-message-links `context` window reads its rows with
  `MESSAGE_INCLUDE` and maps them through it. The aggregate itself is the
  free function `reactionSummaries(prisma, messageIds, viewerId)`. The
  five-user slice is written into the SQL as `[1:5]`: a bound parameter there
  arrives as a bigint, which Postgres refuses as an array subscript.
- **The allowlist** is read with `fs` from
  `emojibase-data/en/compact.json` (the backend's CommonJS build has no
  `resolveJsonModule`). `emojibase-data` is pinned to `18.0.0` in the
  backend, the frontend and, as a devDependency for its tests, core; the
  equality test is in `packages/core/test/emoji.test.ts` and checks all
  three. The core module also exports `emojiKey`, `EMOJI_CODE_PATTERN` and
  `MAX_EMOJI_CODE_POINTS`; `emojiFromCode` refuses a surrogate or a code
  point past U+10FFFF as well as a malformed code.
- **Data delivery took the copy step.** A Vite plugin (`emojibaseAssets` in
  `packages/frontend/vite.config.ts`) serves `data.json` and
  `messages.json` from the installed package in dev and copies them to
  `dist/emoji/<version>/en/`, the layout `frimousse`'s `emojibaseUrl`
  wants. The version in the path, not a content hash, busts caches;
  `__EMOJIBASE_VERSION__` is a build-time define.
- **Spike results for `frimousse` 0.4.0.** Self-hosting through
  `emojibaseUrl` works, and the library keeps its emoji-version and
  country-flag filtering that way (a custom `resolveEmojiData` would lose
  it). Its list is a `role="grid"` of `gridcell`s with `aria-selected`, but
  the search box does not own it through `aria-activedescendant`; the
  wrapper adds `aria-controls` to the search and makes the footer that names
  the active emoji an `aria-live="polite"` region, so arrows are heard while
  focus stays in the box. Screen-reader passes on VoiceOver/NVDA are still
  owed by the browser lane.
- **The lazy boundary** is `emoji-picker-loader.ts` (the one dynamic
  `import("./emoji-picker")`, plus `warmEmojiPicker`); `reaction-picker.tsx`
  is the popover / bottom-sheet shell around it. A unit test scans
  `components/chat` and fails if anything else imports the picker or
  `frimousse` statically.
- **Skin tone** is one button that cycles none → five tones, not a menu,
  stored under `wafflebase.chat.skinTone`.
- **Frontend files.** State per line: `use-line-reactions.ts`; drawing:
  `message-reactions.tsx` (hover-bar buttons, chip row, picker, touch-sheet
  row) and `reaction-row.tsx` (chips, "who reacted"); cache helpers:
  `reaction-cache.ts`; the stream refresh: `reaction-refresh.ts`; the
  optimistic toggle: `use-reactions.ts`; keys: `react-shortcut.ts`.
  `messageCacheKeys` is in `chat-cache.ts` and `refreshMessage` uses it; the
  chat-message-links window key joins it there.
- **Who reacted** opens from "View reactions" in More actions and the touch
  sheet, a right-click on a chip, or a long-press on a chip (whose touches
  stop at the chip, so the row's own hold stays out).
- **Mod+Shift+\\** is a document-level listener that acts only when the key
  comes from inside the view's composer, and opens the picker on the newest
  row marked `data-can-react` (so a pending send at the tail is skipped).
- **Chip motion** plays only for an emoji that appeared after the line
  mounted, so opening a channel does not set every chip moving.
- **Chunk budget.** One new lazy chunk, `emoji-picker` (30 kB raw); see
  `maxChunkCountChatReactionsReason` in `harness.config.json`.

### R3 as built

Shipped on branch `chat-impl/reactions-r3`; R4 is still to come.

- **Core, data-free** (`packages/core/src/emoji/shortcodes.ts`):
  `buildShortcodes` joins `data.json` to `shortcodes/iamcal.json` (one row
  per name, aliases included, with the five single-tone skins);
  `detectShortcodeQuery` / `detectShortcodeClose` implement the trigger;
  `searchShortcodes` ranks exact, then prefix, then substring, and
  (since 2026-12-03) within each group the reader's recent emoji, then a
  short popular list (`POPULAR_EMOJI` in `use-shortcode-autocomplete.ts`:
  👍 ❤️ 😂 🎉 👀 ✅ 🙏 🔥), before name order, so `:thu` offers 👍 before 👎;
  `emojiInText` finds the canonical emoji in a body by longest match against
  the allowlist index. A text-default character (`©`, `™`, a bare `❤`)
  counts only when written with U+FE0F, so prose records nothing. Names
  match case-insensitively (`:Tada` opens the list).
- **The names are not bundled.** `emojibaseAssets` also serves and copies
  `shortcodes/iamcal.json`; `shortcode-data.ts` fetches it with the
  picker's own `data.json` (same URL, so one download for both) the first
  time a shortcode is typed. The plugin also appends each emoji's iamcal
  names to its `tags` in the served `data.json`, so the picker's search
  finds `tada` and `+1` — the library searches label and tags only, and a
  custom `resolveEmojiData` would lose its platform filtering.
- **One keyboard, two lists.** `useShortcodeAutocomplete` wraps the `@`
  hook's `inputProps` rather than generalizing it: it takes a key only while
  its own list is open and passes everything else (the `@` list, Enter to
  send, format keys, ↑ to edit) through. Only one list can be open, since
  the token before the caret starts with either `@` or `:`. Its listbox is
  `shortcode-listbox.tsx`, the `MentionListbox` pattern. Where nobody can
  be mentioned the box is a plain textbox until the `:` list opens. A pick
  inserts the emoji in the picker's skin tone plus a space; the closing `:`
  of an exact name converts in place (not on a deletion); nothing happens
  in code or during an IME composition.
- **☺** is `emoji-insert-button.tsx`, beside Send in the composer and at
  the end of the edit box's button row. It opens `ReactionPicker` (now
  taking `label` and `returnFocus`) mounted only while open, inserts over
  the selection the box had, and puts the caret back after the emoji.
- **Sent emoji into recents** is `recordSentEmoji` in `chat-reactions.ts`,
  called from `ChatMessageService.post` and `.edit` (one line each). It
  skips code (`maskChatCode`), counts at most 10 per message, and for an
  edit only what the edit added; the last emoji in a body is newest
  (`usedAt` spaced a millisecond apart, the column's precision). It is best
  effort: a failure is logged, never fails the send. The add path shares its
  upsert-and-trim (`touchEmojiRecents`). The client's recents cache is not
  bumped on send (it is fetched once per session), so a sent emoji shows in
  Recently used from the next session.
- **Chunk budget.** R3 adds no chunk; see
  `maxChunkCountChatReactionsR3Reason` for the cap its base already needed.

## Risks and Mitigation

- **A hot message serializes on its row lock.** Every add takes
  `FOR UPDATE` on the message, so a hundred people reacting to an
  announcement within a second queue on one row. Each transaction is a few
  milliseconds and the per-user throttle bounds any one caller; the lock is
  what makes the kind cap and the delete race exact. If it ever shows,
  drop the lock for an existing kind (no cap check needed) and keep it only
  for a new one.
- **Fan-out of refetches.** In a public channel every connected workspace
  member receives `reaction` (chat.md § P2 as built), and each one holding
  that message refetches its summary. The 250 ms per-message coalescing
  turns a burst into one request per reader, the fetch is skipped when the
  message is not cached, and the summary is one indexed aggregate. The
  delta-carrying event (approach 3) is the fallback if it does not hold.
- **Glyphs differ by platform.** Native color emoji fonts draw differently
  and lag Unicode releases; a chip someone made on a newer phone can show
  as tofu on an older desktop. The picker never offers what the platform
  cannot draw; a chip's tooltip and accessible name still identify it. An
  image set (Twemoji) would fix it at the cost of a sprite download and a
  third-party art dependency — not now.
- **Dataset drift between server and client.** One exact pinned version on
  both sides, a test that fails when they differ, and an upgrade that is a
  single PR touching both `package.json` files.
- **Chunk budget.** One new lazy JS chunk, measured and recorded in
  `harness.config.json`; the 93 kB of data are a non-JS asset outside both
  budgets and outside the eager set.
- **A pre-1.0 picker library.** One wrapper file is its only importer, its
  data is ours (self-hosted `emojibase-data`), and the fallback is named.
- **Reactions as a side channel.** The allowlist means a reaction can only
  ever be one of ~4k known emoji, never arbitrary text or a zalgo string,
  and 20 kinds per message bounds the row. They notify nobody, so they
  cannot be used to ping.
- **Edit wiping chips.** Caught in design: `edit` returns reactions
  through `toDtos`, and a test asserts it.
- **Scope creep toward Slack parity.** Custom emoji, reaction
  notifications and `+:emoji:` are named non-goals above.

## Future

- **Workspace custom emoji**: a `WorkspaceEmoji (workspaceId, name, image)`
  table; reactions would store `:name:` for those, the allowlist check
  would consult the workspace's set, and the picker would add a Custom
  category. The `emoji` column and code format leave room (a code that is
  not hex would name a custom emoji).
- `chat.reaction.added` / `.removed` webhooks after webhooks.md Phase 3.
- A "most reacted" sort or filter in search.

## Open Questions

- **Quick-reaction fallback set.** `👍 ❤️ 😂` (board emotes' first three)
  versus Slack's work-flavoured `✅ 👀 🙌`. The latter reads as "seen / done"
  better in a workplace; the former keeps one vocabulary across the app.
- **Should a bot acknowledge a task with 👀?** Agent hosts could react when
  they claim a task (agent-runner.md), a cheap "I'm on it". It needs an
  API-key route before chat's `/api/v1` mirror, e.g. on the agent-task
  controller. Worth it, or wait for R4?
- **Localized search.** `emojibase-data` ships `ko/compact.json`
  (605 kB raw / 93 kB gzip) and CLDR names in other locales. Load the
  reader's locale in addition to English when the app gains a locale
  setting?
- **Reactions to my messages.** No notification by decision; if teams ask
  "did anyone see my message?", is a quiet per-message "seen by" (not a
  bell row) the better answer than reaction notifications?
- **Removing others' reactions.** Nobody can today. Does a workspace owner
  need it for abuse, or is deleting the message enough?
