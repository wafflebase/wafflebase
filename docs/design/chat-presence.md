---
title: chat-presence
target-version: 0.7.0
---

# Chat Presence, Typing and Broadcast Mentions

## Summary

[chat.md](chat.md) shipped workspace chat without three things a Slack user
reaches for within the first hour: a dot that says whether the person you are
about to DM is around, a line that says somebody is answering you right now,
and a way to call a whole channel (`@channel`) or whoever is around
(`@here`). chat.md listed typing and presence as non-goals ("easy to add
later over the same stream; not needed to replace Slack for a day"). The
team using chat every day now says otherwise. Without presence, a DM is a
guess about whether anyone will see it. Without `@channel`, a team
announcement is twenty separate `@` mentions or nothing.

This design adds all three, and keeps chat.md's constraints:

- **No new infrastructure.** Presence lives in one small Postgres table.
  Every change crosses replicas on the `chat` `LISTEN/NOTIFY` channel the
  messages already use (`packages/backend/src/chat/chat-bus.ts:15`). There is
  no Redis, no Yorkie document and no new env var.
- **Ids only on the wire.** A typing frame names a user and a channel. A
  presence frame names a user and one of three states. Neither carries
  content.
- **One inbox.** `@channel` and `@here` land in the bell as ordinary
  `chat_mention` rows, deduplicated with a direct `@user` mention of the
  same person in the same message.
- **Transitions, not ticks.** A replica sends a presence frame only when a
  user's aggregate state changes, and only to the people who share a
  workspace with them. A heartbeat refreshes a row and sends nothing, so
  traffic grows with changes, not with workspace size squared.

### Why reverse the non-goal now

chat.md's reason was scope. P1–P3 had to replace Slack "for a day" first.
That has shipped. The same document also said presence would be cheap
"over the same stream", and the code bears that out. `ChatHub` already keeps
the connected users of each replica
(`packages/backend/src/chat/chat-hub.ts:78`). It already caches who shares a
workspace with whom (`chat-hub.ts:80`, `193-210`). The bus already validates
and routes typed payloads (`chat-bus.ts:29-66`). The new parts are a
per-connection row, a sweeper, and two more payload kinds. One more cost
came up while writing this design: `@channel` is pointless if the bell takes
a minute to ring on another replica. That cost is paid here too
([Bell latency](#bell-latency-fixed-here)).

### Goals

- `@channel` notifies every person in the channel. `@here` notifies only
  the people in it who are **active** right now. Both arrive in the bell
  within about a second on any replica.
- Guards against noise: a confirmation before notifying many people, a
  per-author rate limit enforced by the server, no broadcasts from bots or
  API keys, and no broadcasts in DMs or thread-only replies.
- Presence: an **active** (filled) or **away** (ring) mark on people's
  avatars in the DM list, the DM header, the `@` autocomplete, the channel
  members dialog and the new-DM picker. Offline shows no mark. Away is set
  automatically by idleness or a hidden tab, and by hand with
  "Set yourself away".
- Typing: "Minji is typing…" in the channel and in the thread where it is
  happening, on the Chat page, in the editor panel and on a phone.
- Correct across replicas, and after a replica crash within a bounded time.
  Nothing is added to the per-message hot path except the broadcast
  expansion.

### Non-Goals

- **Custom status** (emoji + text, "In a meeting until 3"), do-not-disturb
  schedules, and status expiry. Each is a settings surface plus a schema.
  The one manual control in scope is a single **Away** toggle
  ([Manual away](#manual-away-in-scope-custom-status-out)).
- **Invisible / appear offline.** See [Privacy](#privacy).
- **Per-workspace presence.** A person is active or away in Wafflebase, not
  per workspace (see [Scope of a state](#scope-of-a-state)).
- **Last-seen timestamps.** The server keeps one, the API never returns it.
- **OS-level idle detection** in the desktop app. It behaves like a browser
  tab in v1.
- **`@everyone` as a separate token.** It is an autocomplete alias of
  `@channel` ([Why no `@everyone`](#why-no-everyone)).
- **Push / email** for broadcasts. These stay non-goals as in chat.md.
- **Typing from bots, API keys or the CLI.** Typing is a web-session
  signal.
- **Presence in document editors' collaborator avatars.** Yorkie presence
  keeps that job ([Approaches](#approaches-considered)).

## Prior Art

| Product | Presence | `@here` / `@channel` |
| --- | --- | --- |
| Slack | Active / away. Away after 10 min idle on desktop and when every client is closed or the phone backgrounds. Manual "Set yourself as away" | `@channel` = channel members, `@here` = active channel members, `@everyone` = whole workspace and only in #general. Confirm dialog above 6 members ("notify N people in M time zones"). Admins can restrict who may use them |
| Microsoft Teams | Available / Busy / Away / Offline, driven by calendar and activity | `@channel` / `@team`, which owners can turn off per channel |
| Discord | Online / idle / DnD / invisible | `@everyone` / `@here` gated by a role permission |

What we take: Slack's semantics for the two tokens, its confirmation, and
its "away is about attention, not connection" rule. What we leave: Teams'
calendar-driven states and Discord's invisible mode, since both need
surfaces we do not have.

## Approaches Considered

### Where presence lives

| | Store | For | Against |
| --- | --- | --- | --- |
| A | **Yorkie presence** on a per-workspace "lobby" document every signed-in tab attaches to | Presence and broadcast for free; editors already use Yorkie presence (`packages/frontend/src/types/users.ts:11`) | Yorkie broadcasts every presence change to every peer in the document. A 200-member workspace lobby is O(n²) frames on every cursor-sized update. It needs another attach per tab, an auth-webhook path for a non-document key, and a CRDT document per workspace that holds nothing. `@here` must be computed **on the server** at send time, and the server cannot read Yorkie presence without attaching as a client. chat.md already rejected Yorkie for chat ([Storage](chat.md#storage-postgres-not-yorkie)) |
| B | **Postgres row per connection + NOTIFY on transition** (chosen) | The server can read it with one query (needed for `@here`). It is correct across replicas through the shared table. Fan-out reuses `ChatHub`'s co-member caches. Expiry is a `DELETE … RETURNING` any replica can run | A write per connect, per state change and per heartbeat. A crashed replica's rows linger until the TTL |
| C | **In-memory per replica, NOTIFY-broadcast with TTL** (every replica keeps a full presence map from bus events) | No table | A replica that boots, or reconnects its listener, has an empty map until every client re-announces. `@here` on that replica would notify nobody. Each replica holds every user's state. Correctness depends on no NOTIFY ever being lost, and chat.md says loss is possible (`chat-bus.ts:121-127`) |

**Chosen: B.** The table is the source of truth. NOTIFY only tells other
replicas to look, which is the same split as messages, where the row is the
truth and the NOTIFY carries ids.

### Bell latency

| | Option | For | Against |
| --- | --- | --- | --- |
| 1 | Reference it, fix it later | Smaller change | On another replica, `@here` reaches the bell up to 60 s late (`notification.controller.ts:42`). By then the "active right now" set it picked is stale, which defeats the feature |
| 2 | **A `notification` NOTIFY channel on the shared `PgBus`** (chosen) | One payload kind. The 60 s poll stays as the backstop. Comment mentions get faster too | Touches notifications, a sibling area |

**Chosen: 2**, in phase 1. See [Bell latency](#bell-latency-fixed-here).

## Proposal Details

### Broadcast mentions: `@channel` and `@here`

#### Semantics

| Token | Who is notified | Where it may be used |
| --- | --- | --- |
| `@channel` | Every **person** who is a member of the channel and of its workspace, except the author | Public and private channels: top-level messages, and thread replies sent with "Also send to channel" |
| `@here` | The subset of those people whose presence is **active** when the message commits | Same as `@channel` |

- **Members, not readers.** A public channel is readable by the whole
  workspace (`chat-hub.ts:193-210`). A broadcast still reaches only the
  channel's members, as in Slack. Someone previewing a channel they have not
  joined is not called by it.
- **Not in DMs.** Every DM message already raises the sidebar badge
  (chat.md § Notifications), and a DM has at most 8 people
  (`chat-channel.service.ts:26`). A broadcast token in a DM is flattened to
  text, and the autocomplete does not offer it there.
- **Not in thread-only replies.** A thread-only reply is invisible in the
  channel's own flow. Calling the whole channel to a place it does not see is
  the worst of both. The token is offered in a thread composer only while
  "Also send to channel" is checked. The server flattens it on a thread-only
  reply.
- **Not from bots or API keys.** A broadcast from an automated loop is the
  case that turns into spam: a bot that answers in a loop, or a script that
  posts per row. A post made with an API key (`apiKeyId` set, including
  every bot reply through `/api/v1/…/agent/tasks/:id/reply`) gets its
  broadcast tokens flattened. Bots are never **recipients** either: a
  broadcast creates no `chat_mention` row and no agent task for a bot. Today
  the task trigger filters mentions to numeric ids
  (`chat-agent-tasks.ts:98-104`), so this already holds. A test pins it.
- **Archived channels** refuse posts already (chat.md § P1 as built), so they
  need no rule.

#### Why no `@everyone`

In Slack, `@everyone` exists because #general is the one channel that
reaches the whole workspace. Here, the default channel already holds every
member by construction: `acceptInvite` joins new members to it, and it
cannot be left (chat.md § The default channel). So in #general, `@channel`
*is* `@everyone`. A third token would have the same audience, and a rule
("only in #general") that people would have to learn. The autocomplete
treats `everyone` and `all` as search aliases for `@channel`. In the default
channel the row reads "@channel — Notify everyone in the workspace". A
literal `@everyone` typed without picking stays plain text.

#### Encoding

A broadcast is a mention token with a reserved, non-numeric id:

```
@[channel](!channel)
@[here](!here)
```

- **Reuses the mention grammar.** `MENTION_RE`
  (`packages/sheets/src/comment/mentions.ts:30`) accepts any id without `)`.
  So `parseMentionBody`, `mentionBodyToPlainText` (bell previews: "@channel
  …") and the client's chip renderer handle it unchanged. `!` cannot start
  a user id, because the server keeps only `/^[1-9]\d*$/` ids
  (`chat-message.service.ts:543-574`).
- **Degrades safely across deploy skew.** An old backend's
  `canonicalMentions` (`chat-mentions.ts:42-53`) flattens any token whose id
  did not resolve, so a new client posting to an old backend stores the
  plain text `@channel`. Nothing is notified, and the text says nothing
  false. An old client reading a new body renders an ordinary neutral chip
  "@channel".
- **The display name is fixed by the id.** The canonical pass writes
  `channel` / `here` whatever name the token carried, just as a user token
  is rewritten to the real username. `@[ceo](!channel)` stores as
  `@[channel](!channel)`.

#### Parsing and authorization (server)

`ChatMessageService.canonicalBody` (`chat-message.service.ts:543`) builds a
`names` map of the ids allowed to stay tokens and hands it to
`canonicalMentions`. A broadcast is allowed by adding its entry to that map,
so no second parser exists:

```ts
// in canonicalBody, beside the user lookup
if (mayBroadcast({ channel, threadRootId, alsoInChannel, author, apiKeyId, mode })) {
  names.set('!channel', 'channel');
  names.set('!here', 'here');
}
```

`mayBroadcast` lives in `chat-access.ts`, beside `canRead` / `mentionOutcome`,
so the policy has one author:

- channel kind is `public` or `private`;
- the message is top-level, or a reply with `alsoInChannel`;
- the author is `kind: "person"` and the post carries no `apiKeyId`;
- `mode === 'post'`, or `mode === 'edit'` and the **stored** body already
  holds that broadcast token (see [Edits](#edits));
- the channel has at most `BROADCAST_MAX_RECIPIENTS` (1,000) person members.
  Above that the token is flattened. This keeps one post's notification
  insert bounded. No Wafflebase team is near it today, and the flattened
  text keeps the body honest.

Anything else flattens to plain `@channel` / `@here`, by the same rule that
already flattens an unresolved user token. A stored body therefore never
claims a broadcast that notified nobody, which is chat.md's invariant for
user mentions.

#### Rate limit

A broadcast is refused with `429` (`code: "broadcast_rate_limited"`) when the
same author has already sent **2 broadcasts to the same channel in the last
10 minutes**. The check runs inside the post transaction, after the
`UPDATE "ChatChannel" … RETURNING "lastSeq"` that takes the channel's row lock
(`chat-message.service.ts:146-235`). Two concurrent posts on different
replicas therefore serialize on that lock. The in-memory `UserThrottlerGuard`
could not do this, because its bucket is per replica
(`app.module.ts:103-109`). The query scans the channel's recent tail through
the existing `@@unique([channelId, seq])` index:

```sql
SELECT count(*) FROM "ChatMessage"
WHERE "channelId" = $c AND seq > $lastSeq - 500
  AND "authorId" = $u AND "createdAt" > now() - interval '10 minutes'
  AND "deletedAt" IS NULL AND body ~ '@\[[^]]*\]\(!(channel|here)\)'
```

A throw rolls back the `lastSeq` bump. The client keeps Retry for a 429
(chat.md § P2 as built: "408 / 429 / network / 5xx keep it"). The failed row
reads "You've notified #q4-planning twice in 10 minutes. Remove @channel or
try again later." Deleting a broadcast message does not refund it: the
deleted row is excluded, but a delete is rare, and refunding is the right
direction to err in.

#### Confirmation (client)

Before an optimistic send whose final body (after `applyMentions`) holds a
broadcast token, the composer counts who it would reach:

- `@channel`: the channel's person members other than the author, from
  `useChannelMembers`. That hook is already fetched for private channels in
  `use-mentionable-members.ts:34-38`, and is enabled for public channels
  while the draft holds a broadcast token.
- `@here`: those members whose cached presence is `active`.

When the count is **6 or more** (`BROADCAST_CONFIRM_MIN`, Slack's
threshold), an `AlertDialog` asks before the message is queued:

```
Notify 42 people in #q4-planning?
@channel notifies everyone in this channel, including people who are away.
                                        [Cancel]  [Notify 42 people]
```

For `@here` the copy reads "@here notifies the 5 people active now." The
primary button is the one syrup control in the dialog. Cancel returns focus
to the composer with the draft intact. The dialog is client-side on
purpose: a server round trip would have to fail an optimistic row
(chat.md § Optimistic send) and then resurrect it. The server's guards
(eligibility, cap, rate) do not depend on the dialog.

#### Composer tokenization

People type `@channel` and `@here` from muscle memory instead of picking
them, so `useMentionAutocomplete` (`use-mention-autocomplete.ts:95`) gains a
`broadcasts` option. Where a broadcast is allowed, its `applyMentions`
tokenizes a literal, word-bounded `@channel` or `@here`, as though it had
been picked. The confirmation catches accidents. The `@` list puts the
broadcast rows first when the query matches (`channel`, `everyone`, `all`,
`here`). *Amended 2026-12-03: a bare `@` matches every row, and listing the
broadcasts first there made Enter right after `@` reach for `@channel` when
the person nearly always meant someone. With an empty query the people come
first and the broadcasts last; once a letter is typed (`@ch`, `@he`), a
matching broadcast still leads.* They have their own icon instead of an avatar, plus a secondary
line: "Notify everyone in this channel" / "Notify active members". They are
offered only where the server would accept them: never in a DM, and in a
thread only while "Also send to channel" is checked. Unchecking that box
with a token in the draft leaves the text in place, and the server flattens
it on send. Re-tokenizing as the box toggles would rewrite what the person
typed.

#### Edits

- **An edit cannot introduce a broadcast.** Without this rule, a quiet
  message could be edited into an announcement past both the dialog and the
  rate limit. In `mode: 'edit'`, `mayBroadcast` allows only the tokens the
  stored body already holds. A new one is flattened. The edit box does not
  offer broadcasts in its `@` list.
- **An edit that keeps a broadcast keeps its rows.** `@here` was resolved
  against presence at send time. Recomputing on edit would notify whoever
  is active at edit time and drop people who were notified correctly.
  `syncChatMessage` (`notification.service.ts:431`) gains `keepExisting`.
  When it is set, no `chat_mention` row of the message is deleted, and
  people newly mentioned **by name** are still added.
- **An edit that removes the broadcast retracts it.** `keepExisting` is
  false, and `recipients` holds only the remaining direct mentions. The
  existing "delete rows for people edited out" path removes everyone else.
- Deleting a message already deletes its `chat_mention` rows
  (chat.md § P1 as built).

#### Notification fan-out

`ChatMessageService.mentionRecipients` (`chat-message.service.ts:675`) expands
broadcast tokens after the direct-mention pass:

```
direct     = numeric ids in body, minus author            (today's rule)
channelSet = person members of the channel ∩ workspace members, minus author
hereSet    = channelSet ∩ users whose aggregate presence is 'active'
recipients = direct-recipients ∪ (has !channel ? channelSet : has !here ? hereSet : ∅)
```

- **Dedupe is free.** `chat_mention` rows are keyed
  `@@unique([recipientId, type, dedupeKey])` with `dedupeKey` = message id
  (`schema.prisma:333`, `notification.service.ts:684-707`). Someone named
  directly *and* covered by `@channel` gets one row, and `createMany`
  `skipDuplicates` absorbs the overlap (`notification.service.ts:625-647`).
  `@channel` together with `@here` in one body is `@channel`.
- **The recipient cap.** `createChatMention` slices to `MAX_RECIPIENTS` = 20
  (`notification.service.ts:16`, `395-418`), which suits a client-reported
  comment. Chat recipients are computed by the server. `createChatMention`
  gains a `broadcast: boolean` input. With it, the cap is
  `BROADCAST_MAX_RECIPIENTS` (1,000), and rows go in chunks of 500 per
  `createMany`. The 20 cap stays for direct mentions, so a hand-typed list
  of 300 `@`s is still capped.
- **Thread replies.** For an also-sent reply, `createChatThreadReply`'s
  `excludeUserIds` gets the full broadcast recipient set. Without that, a
  thread participant would get a `chat_mention` and a `chat_thread_reply`
  row for one message.
- **The channel list's mention count.** `mentionCount` is today a regex for
  the reader's own token over unread messages
  (`chat-channel.service.ts:660-690`). It becomes:

  ```sql
  count(*) FILTER (WHERE x.body ~ ${mine}
                      OR x.body ~ '@\[[^]]*\]\(!channel\)'
                      OR (x.body ~ '\(!here\)' AND EXISTS (
                           SELECT 1 FROM "Notification" n
                           WHERE n."recipientId" = ${userId}
                             AND n.type = 'chat_mention'
                             AND n."dedupeKey" = x.id)))
  ```

  `@channel` counts for every member, the same rule as the fan-out minus
  bots, and a bot never reads this list. `@here` counts only for people it
  actually notified. The `EXISTS` is a point lookup on the unique index,
  and it runs only for unread `@here` messages.
- **Rendering.** `MessageBody` (`message-body.tsx:383-398`) renders the token
  as a chip like any mention. For a reader who is a member of the channel,
  `!channel` and `!here` chips take the butter **selected** wash that marks
  "this addresses you" (`data-mention-self`). This follows chat.md's One
  Accent decision for the reader's own mention. A non-member previewer sees
  a neutral chip.
- **Bell copy.** The row is a `chat_mention`, so the dropdown says "mentioned
  you in #q4-planning". The preview already reads "@channel …", which says
  why. No new `Notification.type` is added. The anti-goal is one inbox with
  one vocabulary, and `chat inbox` / `notificationHref` keep working as is.

#### Bell latency (fixed here)

`NotificationService.publishSummary` reaches only the subscribers on its own
replica (`notification.service.ts:649-661`, `notification-hub.ts:59-66`).
Everyone else waits for the 60 s poll (`notification.controller.ts:37-42`).
For `@here`, "the people active now" would hear about it a minute later.

- A `notification` NOTIFY channel on the shared `PgBus`
  (`packages/backend/src/common/pg-bus.ts:53`, `262`), next to `chat`,
  `webhook` and the agent channel. The payload is `{"u":[ids…]}`, the
  recipients whose badge changed, chunked to ≤ 500 ids per payload to stay
  under NOTIFY's 8 kB.
- `insert` and `markRead` send it after commit, best effort, as `ChatBus`
  does (`chat-bus.ts:201-216`). Each replica runs a `NotificationBus`
  listener that calls `publishSummary` for the ids with a local subscriber
  (`subscriberCount > 0`). That is the same guard that keeps a 1,000-row
  broadcast from costing 2,000 summary queries on replicas where nobody is
  connected.
- The poll stays as the backstop for lost NOTIFYs and reconnects, so
  [notifications.md](notifications.md)'s "worst case one minute" still holds.
  The best case becomes instant everywhere instead of only on the sending
  replica. The sending replica also receives its own NOTIFY. Publishing the
  same summary twice is harmless, because the client sets the badge to a
  value.
- This changes notifications.md § Delivery ("correct without a message
  bus"). That doc gets an *as built* note when this phase lands.

### Presence

#### States

| State | Meaning | Mark |
| --- | --- | --- |
| `active` | At least one live connection reports activity | Filled 8px dot in `success` (leaf), 2px `background` ring |
| `away` | Connected, but every live connection is idle or hidden, **or** the person set themselves away | 8px ring: 2px `muted-foreground` stroke, `background` fill |
| `offline` | No live connection | No mark |

Bots have no presence state. See [Bots](#bots).

#### One connection's state (client)

The unit is one `GET /chat/stream`, which `ChatStreamHost` opens once per
signed-in tab from `PrivateRoute` (`PrivateRoute.tsx:41`). So "online" means
"has Wafflebase open", in any editor, not "has the Chat page open". A
`usePresenceReporter` hook, mounted beside the stream, computes:

```
active  ⇐ document visible AND input within IDLE_MS (10 min)
away    ⇐ hidden for ≥ HIDDEN_GRACE_MS (2 min), OR no input for IDLE_MS
```

- **Input** means `pointerdown`, `keydown`, `wheel` and `touchstart` on
  `window`. These are passive listeners, sampled at most once per 15 s.
  Pointer *movement* does not count: a cursor resting on the window is not
  attention.
- **Returning is instant.** Becoming visible with input, or any input
  while away, reports `active` at once. Going away waits for the grace
  period, so an alt-tab to check a terminal does not flicker the dot.
- **Multiple tabs and devices** are separate connections. The server
  aggregates them: active if **any** is active, away if all are away
  ([Aggregation](#aggregation-and-ordering)). Two tabs, one hidden, show
  active. A laptop left idle while the phone is in use shows active.
- **Desktop app** (Tauri, `packages/desktop/README.md`): the frontend runs in
  the webview, so the same rules apply. A minimized window fires
  `visibilitychange`. A window left visible but unattended goes away after
  10 min without input, which is Slack's desktop rule minus OS-wide idle.
  OS-wide idle needs a Tauri plugin and is a follow-up.
- **Phone, and iOS in particular**: backgrounding suspends the page, and with
  it the stream (desktop-app.md: "iOS suspends a backgrounded app within
  seconds"). The connection's row is removed when the server sees the
  stream close. If the close never arrives (the socket was frozen, not
  closed), the row expires at the TTL. A backgrounded phone therefore goes
  offline, not away. That matches what a sender needs to know, because a
  backgrounded phone will not show the message until reopened. On return,
  `use-chat-stream.ts` already reopens the stream on `visibilitychange`
  (`use-chat-stream.ts:444-446`).

#### Reporting (wire)

1. `GET /chat/stream?state=active|away` opens the connection. The server
   mints a `connectionId` (uuid), inserts the row, and sends it in the
   first `ready` event: `ready { connectionId }`. The `ready` the hub sends
   on a bus reset (`chat-hub.ts:146-154`) carries the same id, since the
   connection is the same. The `state` query parameter means a hidden tab
   reconnecting is never briefly reported as active.
2. `PUT /chat/presence { connectionId, state }` reports a change at once, and
   repeats every **45 s** as the heartbeat. The repeat refreshes `seenAt`,
   and an unchanged state sends nothing over the bus. A background tab's
   timers are throttled by the browser to about once per minute, which is
   still within the TTL. A connection id that is not the caller's is a 404.
3. The stream's teardown deletes the row. Nest unsubscribes the handler's
   Observable when the response closes (`chat-stream.controller.ts:29-37`).

Why a client heartbeat instead of a server-side "touch every open
connection": a half-open TCP connection (a phone that lost the network, a
laptop that slept) looks open to the server until a write fails, which can
take minutes. Only the client can say it is still there. The cost is one
indexed `UPDATE` per open tab per 45 s, about 22 writes/s at 1,000 open tabs.

#### Storage

```prisma
/// One open chat stream (one tab or device) and what it last reported.
/// Ephemeral: losing every row only shows everyone offline until their
/// next heartbeat. See docs/design/chat-presence.md.
model ChatPresence {
  connectionId String   @id
  userId       Int
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  /// active | away
  state        String
  /// Last heartbeat or state change. Rows older than PRESENCE_TTL are dead.
  seenAt       DateTime @default(now())

  @@index([userId])
  @@index([seenAt])
}

model User {
  // …existing fields…
  /// "Set yourself away": overrides every connection to away. Survives
  /// reloads and devices; cleared only by the person.
  presenceAway Boolean @default(false)
}
```

Migration `20261203020000_chat_presence` (after the sibling designs' `20261203000000_chat_message_created_at` and `20261203010000_chat_reactions`; whichever lands later re-stamps if order changes) creates the table, adds the column, and
marks the table `UNLOGGED` in raw SQL: no WAL for a table that is fully
rewritten every couple of minutes, and a crash truncating it costs nothing a
heartbeat does not restore. Prisma does not model `UNLOGGED`. The DB lane
must show that `prisma migrate diff` stays clean, and if it does not, the
`ALTER` is dropped. It is an optimization, not a requirement.

#### Aggregation and ordering

A person's state is computed from live rows only:

```sql
SELECT CASE
  WHEN count(p.*) = 0                   THEN 'offline'
  WHEN u."presenceAway"                 THEN 'away'
  WHEN bool_or(p.state = 'active')      THEN 'active'
  ELSE 'away' END
FROM "User" u
LEFT JOIN "ChatPresence" p
  ON p."userId" = u.id AND p."seenAt" > now() - interval '150 seconds'
WHERE u.id = $1
GROUP BY u.id, u."presenceAway"
```

Each write that can change a person's state (connect, state change,
disconnect, manual toggle, sweep) runs in one transaction:

1. `pg_advisory_xact_lock(<presence key>, userId)` serializes that person's
   writes across replicas;
2. compute the aggregate **before**;
3. write the row;
4. compute the aggregate **after**;
5. if it changed, `pg_notify('chat', {"t":"prs","u":userId,"s":after})`
   inside the transaction.

Postgres delivers a transaction's NOTIFYs at commit, in commit order. With
the per-user lock, the last frame any replica sees for a person is the one
computed from every write before it. Two tabs changing state on two replicas
at once cannot leave a stale state behind. A heartbeat that changes only
`seenAt` skips steps 2–5.

#### Expiry

Each replica runs a sweeper every 30 s:

```sql
SELECT DISTINCT "userId" FROM "ChatPresence"
WHERE "seenAt" < now() - interval '150 seconds'
```

For each user, it runs the locked transaction above with the write
"`DELETE` that user's expired rows". When two replicas sweep the same user,
the second deletes nothing, sees no change and stays silent. No leader
election is needed. A crashed replica's connections go offline 150–180 s
after their last heartbeat. A normal close is immediate.

`PRESENCE_TTL` = 150 s is more than three heartbeats. A single lost or
throttled heartbeat never flickers anyone offline.

#### Scope of a state

Presence is **per person, global**: active in one workspace is active in
every workspace you share with them. The stream that produces it is already
per user and spans all workspaces (chat.md § Authorization). The question a
dot answers ("will they see it soon?") is about the person, not the
workspace. Per-workspace presence would need the client to report its
current route and would split a multi-workspace person's state by which tab
they last touched. What a co-member of workspace B learns is that the person
is using Wafflebase right now, not where.

#### Fan-out: who receives whose presence

A `prs` frame for user *u* goes to every connected user who shares at least
one workspace with *u*, once, *u* included (their other tabs show their own
state):

```
route(prs u):
  if no subscribers on this replica: return
  for w in workspacesOf(u):                    # cached, TTL 60 s, evicted on `mem`
    for v in workspaceMembers(w) ∩ subscribers: # existing ChatHub cache
      deliver once per v
```

- **Cost.** One frame per co-member *connected*, per *transition*. A
  heartbeat sends nothing. People make on the order of tens of transitions
  a day (arrive, idle, return, leave). A 200-person workspace with
  everyone connected gets 200 × ~30 × 200 ≈ 1.2 M small frames a day, about
  14/s, spread across replicas. The traffic is O(transitions × co-members),
  never O(members²) per tick.
- `workspacesOf(u)` is a new per-replica cache next to `workspaceMembers`
  (`chat-hub.ts:80`). It has the same 60 s TTL and generation guard
  (`chat-hub.ts:265-289`), and is cleared by `mem` and by reset, like the
  workspace sets. A person removed from a workspace stops being routed to
  it within the bounds chat.md already accepts for messages
  (`chat-hub.ts:17-28`).
- **Snapshot.** `GET /workspaces/:wid/chat/presence` →
  `{ users: [{ userId, state }] }` lists the workspace's members who are not
  offline. It is one query: `WorkspaceMember` joined to the live
  `ChatPresence` rows, aggregated as above. The client fetches it per
  workspace it shows, and refetches on every `ready`, since frames sent while
  the stream was down are lost. Workspace membership gates it
  (`WorkspaceScopeGuard`, chat.md § Authorization).

#### Manual away (in scope); custom status (out)

The one manual control is **Set yourself away** in the account menu
(`components/nav-user.tsx`). It sets `User.presenceAway` through
`PUT /chat/presence/away { away: boolean }`. While it is set, every
connection aggregates to `away`, and `@here` skips the person. It persists
until they turn it off, as in Slack. The menu item shows the current state
("Active · Set yourself away" / "Away · Set yourself active").

Why include it: it is one column and one toggle, and it is the only privacy
control presence needs ([Privacy](#privacy)). It also covers the real case
of a laptop left open in a meeting room. Why stop there: custom status needs
a text field, an emoji picker (which chat-reactions.md is building, so it
could be revisited later), expiry and display rules on every avatar. That is
its own design, and nothing here blocks it.

#### Bots

Bots never open `/chat/stream`. The stream needs a session, and a bot can
never sign in (chat.md § Bot Members). So a bot has no `ChatPresence` rows
and no presence mark. What a bot's "presence" means to a person, whether it
will answer *me* now, is already shown in words by #1219: the `@` list and
the composer say **Listening / Offline / Not connected / Owner only**
(`app/workspaces/bots/bot-status.ts:73-104`,
`components/chat/mention-listbox.tsx:76-88`). That is derived from host polls
within 60 s (`bot-status.ts:10-11`). A presence dot on a bot would show a
second, coarser signal that could contradict the label: a Listening bot
that is Owner only for the reader, say. So bots keep the label and get no
dot. `@channel` and `@here` never reach bots
([Semantics](#semantics)), so their listening state never needs to feed
the server's `@here` set.

### Typing

#### Protocol

```
composer input ──(throttle 3 s)──► POST /workspaces/:wid/chat/channels/:cid/typing { threadRootId? }
server: resolve(canRead) + isChannelMember ──► pg_notify('chat', {"t":"typ","c","w","u","r"})
every replica: ChatHub routes typ to the channel's MEMBERS connected here, minus u
client: "typing" event ──► typers[channelId|threadRootId][u] = now ; expires after 6 s
```

- **Client throttle.** At most one POST per channel/thread per 3 s, sent on
  user input that changes the box's text. An IME composition update
  counts, so Korean input shows typing before the syllable commits. A
  restored draft, a "Send to chat" link appended to the draft, and the edit
  box do not count. An empty box sends nothing. There is no "stopped"
  message. The 6 s expiry (two missed throttle periods) ends the indicator,
  and the typist's own `message` event clears them at once for that
  channel/thread.
- **Server.** The route returns 204 with no body and does no write:
  `ChatChannelService.resolve` for access, then a NOTIFY. It refuses
  non-members of the channel with a 404, even for a public channel,
  because a previewer typing has not joined. It is throttled per user at
  20 / 10 s with `UserThrottlerGuard`, which allows about three channels at
  once, and exists on the web routes only (not `/api/v1`). A bot or script
  has nothing to signal.
- **Routing to members, not readers.** Messages of a public channel go to
  the whole connected workspace (chat.md § P2 as built). Typing goes only to
  the channel's members, through `membersOf` (`chat-hub.ts:251-263`). A
  previewer misses the indicator, and in exchange a 200-person workspace
  does not get a frame every 3 s per typist in every public channel.
- **Ordering relative to the message.** Typing and the message ride the same
  NOTIFY channel, and a replica routes events one at a time in arrival order
  (`chat-hub.ts:71-73`, `95-105`). A late `typing` cannot land after the
  `message` that ends it. The 6 s expiry covers the remaining case.

#### Display

- **Where.** One line between the message list and the composer, in the
  channel and in the thread view. A typist in a thread shows only in that
  thread's view: `threadRootId` matches, and the channel view shows typists
  with `threadRootId = null`. The line has a fixed height of 16px
  (`text-xs`, `muted-foreground`) and sits in the space the composer's top
  edge already reserves, so it appearing never moves the log or the
  "Jump to latest" pill.
- **Copy.** "Minji is typing…", "Minji and Joon are typing…", "Several people
  are typing…" (3 or more). Usernames come from the cached workspace
  members. An unknown id is skipped, not shown as "Someone".
- **Motion.** A three-dot pulse before the text, under
  `motion-safe:` only. With reduced motion it is static text.
- **Chat panel in editors.** Same component and same line. The panel is the
  conversation and composer (chat.md § Chat panel), so nothing differs.
- **Phone (<640px).** Same line above the composer. When the on-screen
  keyboard is up, it is the line people look at, so it is not hidden.
- **Channel list.** No typing state. Slack shows none there, and in a list
  it would be motion without information.

### UI surfaces for presence

| Surface | File | What changes |
| --- | --- | --- |
| DM list (1:1) | `app/chat/channel-list.tsx:364-385` (`DmAvatar`) | Mark at the avatar's bottom-right. Group DMs (2+ others) show none: a mark on a stacked pair would be ambiguous. The row's accessible name gains ", active" / ", away" |
| DM header (1:1) | `app/chat/chat-page.tsx`, `components/chat/chat-panel.tsx` | Visible text after the name: "Active" / "Away", nothing when offline |
| `@` autocomplete | `components/chat/mention-listbox.tsx:55-89` | Mark on people's avatars, plus sr-only state in the option name. Bots keep their reach label and get no mark |
| Channel members dialog | `app/chat/channel-members-dialog.tsx` | Mark plus visible secondary text "Active" / "Away" on each person row. Order unchanged: sorting by presence would reshuffle under the pointer |
| New DM picker | `app/chat/member-picker.tsx` | Mark plus sr-only state |
| Account menu | `components/nav-user.tsx` | Own state and the Away toggle |
| Workspace sidebar "Online" section | `components/workspace-online.tsx` in `components/app-sidebar.tsx` | Who in the workspace is around, always in view. See [Workspace online list](#workspace-online-list) |

- **One component.** `components/chat/presence-mark.tsx` renders the mark
  from `usePresence(workspaceId, userId)`. It returns nothing for offline,
  for bots and while the snapshot is loading, so a slow snapshot shows no
  marks rather than everyone offline. The mark itself is `aria-hidden`.
  The surrounding name carries the state in words.
- **Not by color alone.** Active is a filled dot and away is a ring. The two
  differ in shape at 8px and do not depend on leaf vs zinc. The members
  dialog and the DM header show the word. Elsewhere the state is in the
  accessible name and in a `title` for fine pointers.
- **Design system.** Leaf (`success`) is a status color, which DESIGN.md
  allows in chrome for status only ("status colors … are for status only").
  The mark never uses syrup, so the One Accent Rule holds with the unread
  badges and Send. The ring uses `muted-foreground` (≥ 3:1 on `background`
  in both themes) and not `border` (~1.3:1, too faint for a mark, per
  DESIGN.md § Control Edge).
- **Message authors.** There is no mark on avatars in the message log. A dot
  on every row of history is noise, and it would read as "was active when
  they wrote this".

### Workspace online list

Every surface above shows one person's state where you already look for that
person. None answers "who is around right now?" without opening something.
The app sidebar is in every route (Chat, Documents and each editor), so a
section there keeps the answer in view.

```
 Chat                       3
 Documents
 Online · 4
  (M)● Minji
  (J)● Junho
  (S)○ Sora
  (H)○ Hyun
 › Offline · 12
 ─────────────────
 (me) Youngteac ▾
```

- **Placement.** In `SidebarContent` after `NavMain`, above `NavUser`. A
  `SidebarGroup` labelled "Online · N" in the Label style (sentence case,
  muted; DESIGN.md § Typography). Its tooltip says "People with Wafflebase
  open", since presence is per person, not per workspace
  ([Scope of a state](#scope-of-a-state)).
- **Who.** Workspace members (`useWorkspaceMembersQuery`), minus the
  viewer (their own state and the Away toggle are in `NavUser`) and minus
  bots (no presence; see [Bots](#bots)).
- **Rows.** A 32px sidebar row (44px on a coarse pointer): 20px avatar with
  the `PresenceMark`, then the name. Accessible name "Minji, active".
- **Order.** Active, then away, each alphabetical. Offline is a disclosure,
  "Offline · N", collapsed by default; expanded, names are muted and carry no
  mark. The disclosure state is a per-viewer `localStorage` convenience,
  wrapped in try/catch.
- **Overflow.** Each group shows up to 8 rows, then a "+N more" row that
  expands the group in place.
- **Stable under the pointer.** A presence change moves a row between groups,
  but not while the pointer is over the section, focus is inside it, or a
  card is open. The order freezes and the new order applies when that ends.
  Marks still update live. This is the same rule as the members dialog:
  never reshuffle under the pointer.
- **Click.** A row opens the existing `ProfileCard` beside it (name, state,
  email, Message). Message opens the DM in the editor's chat panel when
  there is one, else on the Chat page. A click in the sidebar never
  navigates away from an editor by itself.
- **States.** While the snapshot or the member list loads, and when presence
  is unsupported (snapshot 404), the section is not rendered: unknown never
  reads as everyone offline. Alone in a workspace: "Only you so far" with an
  "Invite" link to `settings#members`. Nobody else online: "No one else is
  online" above the collapsed Offline disclosure.
- **Not shown.** Last seen, custom status. Which document a person is in
  is not on the row; it is in their card
  ([Where a person is](#where-a-person-is)). The section is not drawn in
  the collapsed (offcanvas) sidebar.

### Where a person is

Issues #1220 and #1256 asked the same question from two sides: "which
document is everyone in?" and "which document is this person in?". The
answer lives in one place, the person's `ProfileCard`, opened from the
Online list (or anywhere else the card opens). There is no "Active now"
page or sidebar entry: the Online list is already the place to look for
people, and a second list of the same presence would compete with it.
The one document-centric view is the Realtime tab of workspace Analytics
([workspace-analytics-tabs.md](workspace-analytics-tabs.md)): it lists
documents with the people placed on them by this same ranking, only while
open, and never a person who hides their document.

```
┌ ProfileCard ─────────────────────┐
│ (M) Minji        ● Active         │
│     minji@team.dev                │
│ In · ▦ Q4 budget               ›  │  ← the whole row is a <Link>
│ [Message]                         │
└───────────────────────────────────┘
```

- **The row stays as it is.** The Online row is 32px, avatar and name; a
  sidebar click still never navigates away from an editor by itself. The
  card is the deliberate step, and its "In" row is the jump: a plain link,
  so Enter opens the document and a modifier-click opens a new tab.
- **States of the "In" row.**

  | Where the person is | Row |
  | --- | --- |
  | A live document of this workspace | `In · {type icon} {title} ›`, a link; the full title on hover |
  | The document the viewer is on | `In · {type icon} This document`, not a link |
  | A list, Chat or settings | `Not in a document`, muted |
  | Another workspace's document, or one in the trash | `In a document you can't open`, no title |
  | Hidden by their setting, offline, a bot, or the viewer | No row |

- **Several tabs.** One live connection speaks for the person: active
  before away, then one on a document this workspace can open, then one on
  any document, then the one whose document or state changed last
  (`movedAt`; a heartbeat does not move it, so two alike tabs do not
  trade places every 45 s).
- **Live.** While the card is open the row follows the person. Every
  presence write compares what `location` answers in each of the person's
  workspaces before and after, and publishes `{t:'loc',u,w}` naming the
  workspaces whose answer changed; the hub delivers it to those
  workspaces' members only, and the stream's `location` event makes the
  card refetch. The frame carries no document, and a move between two
  documents of one workspace reaches nobody outside it, so not even the
  timing of activity crosses a workspace boundary. A rename or a
  trash while the card is open is not announced; the next open refetches.
- **A route change is a report.** A tab reports at once when it moves to
  another document, so the per-person presence throttle is 60 a minute,
  not 30. A backend from before this feature refuses `documentId` (strict
  validation, 400); the client then drops the field for the session, so a
  frontend deployed ahead of its backend keeps presence working.
- **Privacy.** "Show which document I'm in" in account settings → Privacy
  (it moved there from the account menu), on by default. A workspace member can already see
  who is in a document from its own avatars, so on by default shows little
  that was hidden. Off, the server stores no document for that person's
  connections and the endpoint answers nothing.
- **Follow is in the document, not the card.** Following a person inside a
  note stays where it is (`followPeer`, from the editor's collaborator
  avatars). Following someone across documents was considered and left
  out: it needs navigation the viewer did not ask for, and the card already
  makes joining one click.
- **Actions.** Message is the card's one button. Copy email was dropped:
  the address is on the card as selectable text.

### Accessibility

- **Presence:** see above. State in words, shape distinction, the mark
  hidden from assistive tech.
- **Typing:** the visible line is **not** a live region. Re-announcing
  "Minji is typing" every 3 s would drown the arrival announcements that
  `conversation.tsx:527-532` already makes. A separate `sr-only`
  `aria-live="polite"` region announces a typist **once** when they start,
  then not again for that typist in that view for 60 s, and never announces
  a stop. The message arrival announcement (`use-arrival-announcement.ts`)
  is what matters, and it follows.
- **Broadcast confirmation:** an `AlertDialog`, so focus is trapped and Esc
  cancels. The count is in the title, so it is read first.
- **Autocomplete broadcast rows:** the option's name includes the secondary
  text ("channel, Notify everyone in this channel").

### Privacy

- **Visible only to co-members.** A `prs` frame and the snapshot reach only
  people who share a workspace with the person
  ([Fan-out](#fan-out-who-receives-whose-presence)). Guests and share-link
  users have no chat (chat.md § Non-Goals) and see nothing.
- **No timestamps.** The API exposes the state, never `seenAt` or "last
  active 3h ago". The row is deleted at disconnect or expiry, so there is
  no history to leak either.
- **No invisible mode.** "Appear offline" while active makes `@here` and DMs
  lie to the sender: they would wait for someone who is reading. Slack does
  not offer it either. Set yourself away is the control. It says "not
  paying attention" truthfully and takes the person out of `@here`.
- **Typing** is visible to channel members only, and only while it
  happens. Nothing is stored.
- **Which document** a person is in is shown on their card to members of
  the workspace that document belongs to, with its title, and as "a
  document you can't open" to everyone else who shares a workspace with
  them. The person can turn it off ("Show which document I'm in"); off,
  no document is stored. See [Where a person is](#where-a-person-is).
- **Workspace-wide off switch.** A self-hosted deployment that does not
  want presence is an open question, not v1
  ([Open Questions](#open-questions)).

### API and stream summary

Stream events (`GET /chat/stream`, existing names unchanged: `ready`,
`message`, `update`, `channel`, `ping`):

| Event | Data | Bus payload (`chat` channel) | Routed to |
| --- | --- | --- | --- |
| `ready` | `{ connectionId }` (was `{}`) | — | the connection |
| `typing` | `{ workspaceId, channelId, threadRootId, userId }` | `{t:'typ',c,w,u,r}` | channel **members** connected, minus `u` |
| `presence` | `{ userId, state: 'active'\|'away'\|'offline' }` | `{t:'prs',u,s}` | connected co-members of any shared workspace, `u` included |
| `location` | `{ userId }` | `{t:'loc',u,w}` | connected members of the workspaces in `w` (whose answer changed), `u` included |

`prs` has no `c`. `parsePayload` (`chat-bus.ts:42`) currently requires a
string `c` for every kind, so `prs` is matched before that check, and
`ChatHub.route`'s error log reads `event.c` (`chat-hub.ts:100`) and needs a
fallback. `ChatBusEvent`, `ChatHubEvent` and `chatStream`'s mapping
(`chat.types.ts:129-156`, `chat-stream.ts:34-62`) each gain the two kinds.

The second NOTIFY channel is `notification`, payload `{u:number[]}`.

REST (web, JWT):

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/workspaces/:wid/chat/channels/:cid/typing` | `{ threadRootId? }` → 204. Throttled 20 / 10 s per user |
| `PUT` | `/chat/presence` | `{ connectionId, state, documentId? }` → 204. Heartbeat, state change and document change. Throttled 30 / 60 s per user |
| `PUT` | `/chat/presence/away` | `{ away: boolean }` → `{ away }` |
| `GET`/`PUT` | `/chat/presence/show-document` | `{ show: boolean }` → `{ show }` |
| `GET` | `/workspaces/:wid/chat/presence/:userId/location` | `{ location: { kind: 'document', id, type, title } \| { kind: 'restricted' } \| { kind: 'none' } \| null }` |
| `GET` | `/workspaces/:wid/chat/presence` | `{ users: [{ userId, state }] }`, non-offline members only |
| `GET` | `/chat/stream?state=active\|away` | New optional query parameter |
| `POST` | `/workspaces/:wid/chat/channels/:cid/messages` | Unchanged shape. May now answer `429 { code: 'broadcast_rate_limited' }` |

`/api/v1` gains none of these. Presence and typing describe a person at a
screen. The CLI and bots post bodies, whose broadcast tokens are flattened
([Semantics](#semantics)). `chat read` shows a stored broadcast as
"@channel", as `mentionBodyToPlainText` already does.

### Frontend structure

```
components/chat/
  presence-mark.tsx           # the mark; reads usePresence
  use-presence.ts             # snapshot query per workspace + stream merge
  use-presence-reporter.ts    # this tab's state machine + PUT heartbeat
  typing-indicator.tsx        # the line + its once-per-typist sr announcer
  use-typing.ts               # send throttle; typers store with 6 s expiry
  broadcast-confirm-dialog.tsx
```

`use-chat-stream.ts` gains `typing` and `presence` listeners in its
`listeners` table (`use-chat-stream.ts:377-386`), reads `connectionId` from
`ready`, and on `ready` invalidates `chatKeys.presence(*)`. The typers store
is a module-level map with a subscription, like `chat-connection.ts`, not
React Query: it changes every few seconds and must not re-render the log.

### Deploy skew

The frontend ships on merge and the backend later
([chat.md § Risks](chat.md#risks-and-mitigation)):

- **New client, old backend.** The broadcast token is flattened to text by
  the old `canonicalMentions`. `typing` POST gets a 404, so the client stops
  sending for the session. The presence snapshot gets a 404, so no marks
  are shown. `ready` without `connectionId` means no PUTs. A
  `?state=` query parameter on the stream is ignored. Nothing errors.
- **Old client, new backend.** `EventSource` ignores named events it has no
  listener for, so `typing` / `presence` are dropped. The old client opens
  the stream without `?state=` and never heartbeats. Its row is created
  `active` and expires 150 s later. An old client therefore shows active
  for 2.5 minutes per connect, then offline, until it reloads into the new
  build. This is acceptable for one deploy window, and it never shows
  someone falsely *away*.

### Testing

- **Backend unit:**
  - `mayBroadcast` matrix: kind × top-level/also-sent/thread-only × person/bot
    × `apiKeyId` × post/edit-introduce/edit-keep × over cap.
  - `canonicalBody` keeps or flattens `!channel` / `!here` exactly per that
    matrix. A crafted `@[x](!channel)` from a bot stores as plain text.
  - `mentionRecipients` expansion excludes the author, bots and non-workspace
    members. Direct + `@channel` gives one row per person.
  - A broadcast never creates an agent task (`chat-agent-tasks.ts`).
  - The rate limit is enforced under the row lock: two concurrent posts at
    the limit give exactly one 429, and the 429 rolls back `lastSeq`.
  - `syncChatMessage` with `keepExisting` deletes nothing. Removing the
    token retracts all but direct mentions.
  - `mentionCount` counts `@channel` for members, and `@here` only where a
    row exists.
  - Presence aggregate truth table, including manual away and expired rows.
  - Transition-only NOTIFY: a heartbeat with an unchanged state sends
    nothing.
  - Hub routes `prs` to co-members only (two workspaces, one shared member)
    and `typ` to channel members only, never to the typist or a public
    channel's non-member.
  - `parsePayload` accepts `typ` / `prs` and rejects malformed ones.
  - `chatStream` maps them.
- **Backend integration (DB lane):**
  - Two `ChatHub`s on one database. A connection on replica A going away
    reaches a subscriber on B.
  - The sweeper on B expires A's rows after A "crashes" (A's hub destroyed
    without teardown), with exactly one `offline` frame.
  - Advisory-lock ordering: interleaved state changes from two replicas end
    in the state the last commit computed.
  - The notification bus: a `chat_mention` created on A raises the badge of
    a subscriber on B within one second, not 60.
  - `UNLOGGED` leaves `prisma migrate diff` clean.
- **Frontend:**
  - Reporter state machine under fake timers: grace on hidden, idle at
    10 min, instant return, 45 s heartbeat.
  - The typing throttle sends nothing for a restored draft. It does send
    during an IME composition.
  - Typing expiry, and clearing on the typist's message.
  - The "and" / "Several people" copy.
  - Composer literal tokenization only where allowed, with the confirm
    dialog at ≥ 6 and not below.
  - Thread composer offers broadcasts only while "Also send to channel" is
    on.
  - `PresenceMark` gives an accessible name per state and nothing for
    offline or bots.
  - Deploy-skew fallbacks: 404s, `ready {}`.
- **Browser lane:** two contexts in one workspace. B sees A's typing line
  within a second. A's dot goes to a ring when A's page is hidden for the
  grace period (emulated `visibilityState`). `@here` from A notifies B only
  while B is active, and the badge updates without waiting for the poll.

### Rollout

1. **P1: `@channel` and the bell bus.** No presence needed, and no schema
   change. Covers the `notification` NOTIFY channel, broadcast encoding,
   `mayBroadcast`, fan-out with the broadcast cap and dedupe, the rate
   limit, edit rules, `mentionCount`, chip rendering, autocomplete rows,
   literal tokenization and the confirm dialog. `@here` is not offered yet.
   The server flattens `!here` until P3, so a token posted early never
   notifies a set nobody computed.
2. **P2: typing.** Stateless, no schema: the route, the `typ` bus kind, the
   `typing` event, the indicator, and the screen-reader announcer.
3. **P3: presence and `@here`.** The migration (`ChatPresence`,
   `User.presenceAway`), `ready { connectionId }`, the reporter, heartbeat,
   aggregation, sweeper, the `prs` kind, the `presence` event, the snapshot
   route, marks on every surface, the Away toggle, and `!here` enabled in
   `mayBroadcast`.

Each phase is one PR, with docs/design updates and an *as built* section
here, following chat.md's practice.

### As built (P1–P3 together)

All three phases landed in one change, so `!here` was never flattened as P1
alone planned. Where the code departs from or pins down the text above:

- **Server layout.** Broadcast parsing, the rate query and the 429 live in
  `chat/chat-broadcast.ts`; `mayBroadcast` in `chat-access.ts`. Broadcast
  detection is the single function `broadcastsIn(body)`, so chat-markdown's
  `maskChatCode(body)` can be applied in one place. Presence is
  `ChatPresenceService` (`chat-presence.service.ts`); typing is
  `ChatTypingService` (`chat-typing.ts`); the new routes are in
  `ChatLiveController` (`chat-live.controller.ts`), leaving
  `chat.controller.ts` untouched.
- **The sweeper's "before".** An expired, unswept row already counts as
  offline in the TTL-filtered aggregate, so a sweep computed against it would
  never change anything and never announce the crash. The sweep's "before"
  therefore counts the dead rows too; every other write uses live rows only.
  The e2e lane pins exactly one `offline` frame with two replicas sweeping.
- **`GET /chat/presence/away`** was added beside the `PUT`, so the account
  menu can show the current state.
- **Typing route.** A non-member is a 404 as specified; an archived channel
  answers 204 and announces nothing. `threadRootId` is not looked up: the
  frame carries ids only and reaches members only.
- **Client deploy skew.** A typing 404 stops sending for that channel (not
  the whole session), so leaving one channel cannot silence the others. A
  heartbeat for a connection whose row was swept (a tab that missed
  heartbeats past the TTL while its stream survived) re-creates the row for
  the caller, so the tab comes back online on that heartbeat. Only a
  connection that belongs to somebody else is a 404, which stops the
  reporter until the next `ready`.
- **Client presence store** is a module store (`use-presence.ts`), not React
  Query: every `ready` clears it and refetches the snapshots of the
  workspaces on screen, which is the "invalidate `chatKeys.presence(*)`" step.
- **Confirm audience** is read at send time (`queryClient.fetchQuery` of the
  channel's members, presence from the store) instead of enabling
  `useChannelMembers` while the draft holds a token. The composer mounts no
  presence mark, so `@here` first loads the workspace's snapshot
  (`loadPresence`); if presence cannot be known, nothing is asked.
- **Broadcast rows** appear only once the `@` list has people to offer (the
  member list loaded), so a composer never turns into a combobox over an
  empty list.
- **The typing line** reserves its 16px in the composer area at all times
  (`TypingIndicator`), including the editor panel, which renders the same
  `Conversation`.
- **Deferred to the integrator:** running `broadcastsIn` and the canonical
  pass on `maskChatCode(body)` once chat-markdown lands.

## Interactions with sibling designs

These four designs are written in parallel (task
`docs/tasks/archive/2026/12/20261202-chat-gap-designs-todo.md`). The places they
meet:

- **[chat-reactions.md](chat-reactions.md)** adds reaction stream events and
  a bus kind. **Collisions:** `chat.types.ts` (the `ChatBusEvent` /
  `ChatHubEvent` unions), `chat-bus.ts` (`parsePayload`, `notify*`),
  `chat-hub.ts` (`route`), `chat-stream.ts` (event mapping),
  `use-chat-stream.ts` (`listeners`), `api/chat.ts`, `chat-cache.ts`
  (`parseStream*`), `schema.prisma` and the migration order. **Agreements
  needed:**
  - The bus kinds claimed here are `typ` and `prs`, and reactions must pick
    another (e.g. `rxn`).
  - Stream event names claimed here are `typing` and `presence`.
  - `ChatHub.route` should grow a per-kind audience table (readers / members
    / co-members) instead of more `if`s. Reactions likely route to readers,
    like `upd`.
  - Whoever lands second rebases the `parsePayload` change, which is that
    `c` is no longer required for every kind.
  - The reaction emoji picker is the natural base for a later custom status
    emoji (out of scope here).
- **[chat-markdown.md](chat-markdown.md)** renders message bodies.
  **Hard constraint:** `@[channel](!channel)` and every `@[name](id)` token
  are themselves `[text](target)`, which is markdown link syntax. A
  mention must never become a link to `!channel`, and `_` / `*` in a
  username must never start emphasis. chat-markdown.md meets this by making
  the mention token an opaque **atom** of its inline grammar, matched after
  escapes and code spans but before links and emphasis (its inline table,
  row 3). Mentions are therefore *not* split out before markdown: doing so
  would turn ``` `@[kim](7)` ``` inside a code span into a chip, against that
  doc's "code is verbatim" rule. The same rule binds the server: once
  chat-markdown lands, `canonicalBody` and broadcast detection read tokens
  from `maskChatCode(body)`, so `@channel` typed inside code is text and
  notifies no one. Both docs touch
  `message-body.tsx`, which this doc changes for the broadcast chip's
  self-wash, and `composer.tsx`, which this doc changes for literal
  tokenization, the confirm dialog and the typing throttle, while markdown
  may add shortcuts. Bell previews stay `mentionBodyToPlainText`, so markdown
  needs a plain-text stripper there too.
- **[chat-message-links.md](chat-message-links.md)** adds an `around` fetch
  and jump to date. A bell row from `@channel` / `@here` is a `chat_mention`
  and deep-links through the existing `notificationHref`, so it benefits from
  `around` with no change here. **Collisions:** `use-chat-stream.ts`
  (`onReady` catch-up, where this doc adds presence invalidation) and
  `conversation.tsx` (scroll anchoring there, the typing line and its live
  region here). The typing line must stay outside any element whose height
  the `around` scroll restoration measures.
- **Shared, outside chat:** `notification.service.ts` (`createChatMention`
  broadcast cap, `syncChatMessage` `keepExisting`, the bus send),
  `notification.module.ts` (`NotificationBus`), and
  [notifications.md](notifications.md) § Delivery, which gets an *as built*
  note for the bell bus.

## Risks and Mitigation

- **A `@channel` storm.** The person-only, no-API-key, no-edit-introduce
  rules close the automated and sneaky paths. The 2-per-10-minutes limit per
  author and channel is enforced under the channel lock, so it holds across
  replicas. The confirm dialog catches accidents. If a workspace still
  wants `@channel` restricted to owners (Slack's admin setting), that is a
  `Workspace` setting that `mayBroadcast` can read. It is an open question,
  not v1.
- **Accidental literal `@here` in pasted text.** Literal tokenization
  catches pasted text too. The confirm dialog (≥ 6 people) shows before
  anything is sent. Below 6 people the cost of a mistake is small.
- **Fan-out size.** One broadcast is at most 1,000 rows, in chunks of 500,
  with one NOTIFY per 500 ids. `publishSummary` runs only for recipients
  connected to each replica. Above 1,000 members the token is flattened,
  which is visible and honest.
- **Presence write load.** One indexed `UPDATE` per open tab per 45 s, plus
  connects and disconnects. An `UNLOGGED` table where possible. If it ever
  shows up, the heartbeat interval can stretch to 60 s with a TTL of 180 s
  without changing the protocol.
- **Flapping.** The 2-minute hidden grace, transition-only frames, and
  aggregation across tabs keep dots stable. A tab whose heartbeats are
  throttled by the browser stays within the TTL.
- **Half-open connections and frozen phones.** The client-driven heartbeat
  with a TTL bounds a ghost "active" to 150 s. The normal close path is
  immediate.
- **A lost `prs` NOTIFY.** Clients refetch the snapshot on every `ready`, and
  `ready` follows any bus reconnect (`chat-hub.ts:146-154`). A NOTIFY lost
  with the listener still up leaves a stale mark until that person's next
  transition. That is the same best-effort class chat.md accepts for `mem`.
  The server's `@here` reads the table, never the frames, so notification
  correctness does not depend on them.
- **Typing NOTIFY volume.** One small NOTIFY per active typist per 3 s,
  routed only to connected channel members. Postgres handles thousands of
  NOTIFYs per second. The per-user throttle (20 / 10 s) bounds one person.
- **`@here` races presence.** `@here` resolves after commit against rows that
  can be up to 150 s stale for a crashed client. It may notify someone who
  just left, which is harmless (the bell holds it), or miss someone who
  became active a second later. Slack has the same window.
- **Privacy expectations.** Global (not per-workspace) presence tells a
  co-member of workspace B that you are working, perhaps in workspace A.
  This is called out in the Away toggle's help text. Per-workspace presence
  is an open question.
- **Broadcast token in comments.** Comments share `parseMentionBody` and are
  client-reported. A crafted `@[channel](!channel)` in a comment renders as
  a neutral "@channel" chip and notifies nobody: the comment planner keeps
  numeric ids only. A test pins that.

## Open Questions

- **Owner-only `@channel`.** Should a workspace setting restrict broadcasts
  in large channels, or in #general, to owners? (Proposal: not in v1. Add
  it to `mayBroadcast` when a team asks.)
- **Per-workspace presence** for people in several organizations' workspaces,
  or a per-workspace "hide my presence here".
- **A deployment-wide off switch** for presence and typing (an env var, or a
  `Workspace` flag), for self-hosted teams with strict monitoring rules.
- **Time zones in the confirm dialog** ("in 3 time zones"). Slack shows it.
  We have no per-user time zone yet.
- **Bot reach on the server.** Should `@here` ever count a Listening bot as
  "here"? (Proposal: no. Broadcasts never reach bots.)
