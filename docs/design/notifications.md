---
title: notifications
target-version: 0.6.5
---

# Notifications

## Summary

Add in-app notifications: a bell icon in the app header with an unread badge
and a dropdown listing recent activity directed at the current user. Four
event types ship in v1 — comment mention, comment reply, thread resolved, and
workspace member joined.

Notifications live in Postgres (`Notification`) and reach the browser over an
SSE stream. Comment events written **in a browser** are reported by the client
and authorized by the server: comments live inside Yorkie CRDT documents, so
an editor session is the only party that knows one was posted there.
The workspace-join event is created server-side in `acceptInvite()`, where the
backend already has authority.

Since v0.6.7 that premise has one exception. `/api/v1/.../comments`
(`packages/backend/src/api/v1/comments.controller.ts`) lets an agent or the CLI
open, reply to and resolve a thread, so for *those* writes the backend is the
party that observes the comment and it plans the notifications itself. It does
so by calling the *same function* the frontend's `notify.ts` calls —
`planCommentNotifications`, which lives in `@wafflebase/sheets`
(`src/comment/notify-plan.ts`) beside the `Comment` it reads, the lowest
package both callers already depend on — and the same
`NotificationService.createFromComment`. So who is told, **what excerpt they
see**, membership authorization, the recipient cap and the dedupe keys stay one
implementation. There is no third path: a comment either passes through an
editor session or through that controller, and both notify.

Restating the rule in the controller was tried first and is what the shared
module replaces: the two copies had already diverged on the preview (the
backend stored the raw `@[name](id)` markup where the frontend stored the
flattened `@name`), so a mention notification looked different depending on who
wrote the comment. The mention grammar itself moved for the same reason and now
lives at `@wafflebase/sheets`' `comment/mentions.ts`, which the frontend's
`components/comments/mentions.ts` re-exports.

This closes the follow-up that [comments-mentions.md](comments-mentions.md)
deferred; its `extractMentionedUserIds()` helper — written for "future
notification work" and until now consumed only by a unit test — becomes the
mention source.

## Goals / Non-Goals

### Goals

- A bell in `SiteHeader` (one insertion point, visible on the documents list
  and in every editor) showing an unread count, with a dropdown of the 20 most
  recent notifications, a "Load more" that pages back through the
  `(createdAt, id)` cursor, per-item read and "mark all read". "Mark all
  read" is offered whenever the *badge* is non-zero, not when a loaded row is
  unread: with more recent read rows than one page holds, every unread row
  sits on a page not yet fetched, and gating on the loaded rows left a badge
  nothing could clear.
- Four notification types in v1: `comment_mention`, `comment_reply`,
  `thread_resolved`, `workspace_member_joined`. Later features added their
  own on the same table and stream — `template_approved`,
  `template_rejected`, `template_removed`, `template_needs_review`,
  `template_review_queued` ([template-gallery.md](template-gallery.md)),
  `chat_mention`, `chat_thread_reply`, `chat_dm` ([chat.md](chat.md)),
  `webhook_failing`, `webhook_disabled` ([webhooks.md](webhooks.md)),
  `content_reported`, `content_report_queued`
  ([report-and-block.md](report-and-block.md)), and `form_response`
  ([forms/forms.md](forms/forms.md)) — seventeen in all.
- Clicking a notification opens the referenced document, routed by document
  type through the existing URL prefixes.
- Near-real-time delivery over SSE that stays correct under multiple backend
  replicas, with **no new infrastructure** — no Redis, no Kafka, no new
  environment variable.
- Server-side authorization on every client-reported event: the actor must
  belong to the document's workspace, and so must each recipient.

### Non-Goals

- **Email notifications.** The backend has no mail infrastructure
  (no nodemailer/Resend/SMTP dependency). Adding one is a separate change with
  its own env vars, templates, retry handling, and unsubscribe flow.
- **Per-type preferences.** No settings page, no opt-out. Every recipient of a
  qualifying event gets the notification.
- **A dedicated `/notifications` page.** The dropdown is the whole surface;
  the list API takes a cursor so a page can be added later without a redesign.
- **Thread deep-linking.** Clicking opens the document, not the specific
  comment thread. Scrolling to a thread requires touching all four comment
  controllers (docs, sheets, pdf, board) and is deferred.
- **Content verification of comment events.** See Authorization depth below.
- **Retention/cleanup.** No age-based cleanup job in v1. Rows are deleted by
  cascade — with their document, workspace, or recipient — and when a member
  is removed from a workspace: their rows there that quote content
  (`comment_mention`, `comment_reply`, `thread_resolved`, `chat_mention`,
  `chat_thread_reply`, `chat_dm`) go in the removal's transaction, since the person can
  no longer read what the preview quotes. Rows that quote nothing (a join,
  their own template decisions, webhook notices) stay. Edits and channel
  access trim chat rows too; see [chat.md](chat.md) § P2 as built.
- **"Document shared with you".** No such event exists — see below.

### Why there is no "shared with you" notification

Sharing and inviting in wafflebase are **entirely link-token based**.
`CreateInviteDto` (`packages/backend/src/workspace/workspace.dto.ts`) accepts
only `{ role, expiration }` and returns a URL; `ShareLink` likewise carries a
token, not a target user. No action in the product names a recipient, so there
is no one to notify. Document access derives from workspace membership, so
members can already open every document in their workspace — "sharing" with an
internal member is not a concept that exists.

The one user-targeted event that *does* exist today is the far side of that
flow: someone accepts an invite link and joins. That becomes
`workspace_member_joined`, delivered to the workspace owners and the invite's
creator.

## Proposal Details

### Data model

One table, added to `packages/backend/prisma/schema.prisma`:

```prisma
model Notification {
  id          String    @id @default(uuid())
  type        String    // comment_mention | comment_reply
                        // thread_resolved | workspace_member_joined
                        // (later: template_*, chat_*, webhook_*; see Goals)
  recipientId Int
  recipient   User      @relation("NotificationRecipient", fields: [recipientId], references: [id], onDelete: Cascade)
  actorId     Int?
  actor       User?     @relation("NotificationActor", fields: [actorId], references: [id], onDelete: SetNull)

  workspaceId String
  workspace   Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  documentId  String?
  document    Document? @relation(fields: [documentId], references: [id], onDelete: Cascade)

  threadId    String?
  commentId   String?
  dedupeKey   String?   // comment id, or "<threadId>:resolved"
  preview     String?   // <= 200 chars, sanitized

  readAt      DateTime?
  createdAt   DateTime  @default(now())

  @@unique([recipientId, type, dedupeKey])
  @@index([recipientId, createdAt])
  // The badge query filters `readAt IS NULL`; without this it scans every
  // row the recipient has ever received.
  @@index([recipientId, readAt])
}
```

Three deliberate choices:

- **`document` cascades.** Deleting a document removes its notifications, so
  the dropdown never offers a dead link.
- **`actor` sets null.** A deleted user must not take other people's
  notifications with them; the item renders with a generic actor.
- **`@@unique([recipientId, type, dedupeKey])`** makes creation idempotent
  against client retries and duplicate submits. `dedupeKey` is separate from
  `commentId` because `thread_resolved` has no comment of its own — it uses
  `"<threadId>:resolved"`, so toggling a thread resolved and unresolved
  repeatedly still notifies once. `workspace_member_joined` leaves it null,
  and Postgres treats NULLs as distinct, so re-joining a workspace correctly
  notifies again.

`threadId`/`commentId` are opaque CRDT identifiers with no foreign key; the
backend never resolves them, it only stores them for the client to use.

### Backend module — `packages/backend/src/notification/`

```
notification.module.ts
notification.service.ts      # create / list / markRead / unreadCount
notification.controller.ts   # REST + SSE
notification.dto.ts
notification-hub.ts          # in-process userId -> Subject fan-out
notification-stream.ts       # merges hub + poll + heartbeat into one stream
user-throttler.guard.ts      # throttle bucket keyed on the caller, not the IP
```

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/notifications/comment` | Client report of a comment event (all three comment types) |
| `GET` | `/notifications` | 20 most recent for the caller, `?before=<createdAt>&beforeId=<id>` cursor |
| `GET` | `/notifications/unread-count` | `{ count }` |
| `POST` | `/notifications/read` | `{ ids? }` — omitted marks everything read |
| `GET` | `/notifications/stream` | SSE summary stream |

All routes sit behind `JwtAuthGuard`. `/stream` is `@SkipThrottle()`.

**`NotificationService` reads membership through Prisma directly rather than
injecting `WorkspaceService`.** `WorkspaceService.acceptInvite()` calls *into*
`NotificationService`, so the reverse dependency would be circular. The check
is one `workspaceMember.findMany` — `memberIdsAmong()` resolves the actor and
every recipient in a single round trip, and the join path reads the
workspace's members the same way. Not worth a module cycle.

### Creating comment notifications

The client reports; the server authorizes.

```ts
POST /notifications/comment
{
  type: 'comment_mention' | 'comment_reply' | 'thread_resolved',
  documentId: string,
  threadId: string,
  commentId?: string,        // absent for thread_resolved
  recipientUserIds: number[],
  preview: string,
}
```

The client computes recipients because the backend cannot: thread participants
exist only inside the CRDT document. Per type, with the actor always removed
server-side:

| Type | Recipients | `dedupeKey` |
|------|-----------|-------------|
| `comment_mention` | user ids from `extractMentionedUserIds(body)` | `commentId` |
| `comment_reply` | authors of every earlier comment in the thread, minus anyone already receiving a mention for this same comment | `commentId` |
| `thread_resolved` | authors of every comment in the thread | `<threadId>:resolved` |

Excluding mention recipients from the reply set is what stops one reply from
producing two notifications for the same person. The preview is
`mentionBodyToPlainText(body).slice(0, 200)`; for `thread_resolved` it is the
thread's first comment, so the item reads as "resolved your comment: …".

`NotificationService.createFromComment(actorId, dto)` then enforces:

1. The document exists (else 404).
2. The actor is a member of the document's workspace (else 403).
3. Each recipient is a member of that same workspace — non-members are
   **silently dropped**, not rejected, so one stale id cannot fail the batch.
4. The actor is removed from the recipient set. You are never notified about
   your own comment.
5. `preview` is truncated to 200 characters, with control characters
   collapsed to spaces and invisible formatting characters (zero-width, bidi
   overrides) removed outright; at most 20 recipients per request.
6. `@Throttle` caps a user at 30 reports per minute. `@nestjs/throttler`'s
   default tracker keys on the request IP, which would both make colleagues
   behind one NAT share a bucket and leave a multi-address attacker uncapped,
   so this route uses a `UserThrottlerGuard` that keys on the authenticated
   caller instead. The global per-IP bucket still applies on top.

`preview` is optional in the DTO even though every planned event supplies one:
`thread_resolved` on an empty first comment legitimately produces none.

Callers are the four comment controllers —
`packages/frontend/src/app/docs/comments/docs-comments-controller.ts`,
`packages/frontend/src/app/files/comments/pdf-comments-controller.ts`,
`packages/frontend/src/app/board/rituals/board-collab-context.tsx` (boards,
whose threads live at `root.comments[threadId]` like pdf and docs), and the
sheets comment path. The endpoint does not look at the document type, so
boards needed no backend change.
Each passes its `documentId` to the comment store's write, which reports
once the CRDT write succeeds — as change events on the write when the server
can take them, else this POST — and ignores failures: the comment is already
saved, so a failed notification must not surface an error to the author. See
"Frontend — comment events on the write" below.

The API comment routes are the fourth caller and the one that does not go
through this endpoint at all: `ApiV1CommentsController` already holds the
caller's identity from `CombinedAuthGuard`, so it calls
`NotificationService.createFromComment` directly rather than issuing an HTTP
request to itself. It keeps the two properties that matter — planned after the
CRDT write, failures logged and swallowed — and it is subject to the same
membership check inside the service. What it is *not* subject to is
`UserThrottlerGuard`, which guards the HTTP route: an API-key caller is already
bounded by the one-comment-per-request shape of these verbs, and each verb
notifies at most the thread's participants.

### Comment events through Yorkie (`DocumentChangeEvent`)

A Yorkie server with the `change-events` capability lets a client attach
app-defined events to a change (`doc.update(updater, { events })`) and
delivers each one through the project's event webhook once the change is
stored. It is the same report as `POST /notifications/comment`, but two of its
fields stop being the client's word:

- **Actor.** The auth webhook answers an allowed request from an end user
  with `subject: "user:<id>"` (`yorkie-auth.controller.ts`, format in
  `src/yorkie/yorkie-subject.ts`). Yorkie keeps it with the auth check and
  puts it on every event pushed under it. Share-link visitors and the
  backend's service token get no subject, so their events have no actor and
  are dropped; so does a request shadow mode lets through despite a deny.
  `DetachDocument` names its user whenever the token verifies, without a
  document check, because a detach can carry the last change pack; that
  attribution, like every event's, still rests on `createFromComment`'s
  membership check.
- **Document.** It is the document Yorkie stored the change in
  (`attributes.key`), not a `documentId` the client names.

`POST /internal/yorkie/events` (`yorkie-event.controller.ts`) maps the event
type — `comment.mention` → `comment_mention`, `comment.reply` →
`comment_reply`, `thread.resolved` → `thread_resolved` — and reads the payload
`{ threadId, commentId?, recipientUserIds, preview }` through the same
`CommentNotificationDto` decorators. It then calls the same
`NotificationService.createFromComment`, so membership, the 20-recipient cap,
preview sanitising and the `dedupeKey` all apply unchanged. An event and a
POST for one comment write one row: same `(recipientId, type, dedupeKey)`,
absorbed by the unique index.

What the webhook answers differs from the route because Yorkie retries a
non-200:

| Case | Answer |
|------|--------|
| No `user:<id>` subject, unknown event type, unknown key | 200, logged |
| Payload fails the DTO | 200, logged |
| Actor over 30 events per minute | 200, logged, dropped |
| Service 4xx other than 429 (trashed document, actor not a member) | 200, logged |
| Service 5xx or 429, any other error (database) | 500 — Yorkie retries, the dedupe key absorbs a repeat |

Unknown payload fields are dropped rather than rejected, unlike the route: a
rejection here is a silently lost notification, and a newer frontend adding a
field would lose every event on an older backend. `type` and `documentId` are
never read from the payload.

Delivery is best effort and at most once (no outbox on either side).
`UserThrottlerGuard` cannot apply — Yorkie is the caller — so the handler keeps
its own fixed window of 30 events per actor per minute, the route's limit
(`ActorRateLimiter`). Like the guard's in-memory store it counts per replica.
Yorkie caps a change at 10 events and a payload at 4 KiB, and the service caps
the fan-out per event at 20 recipients as before.

The frontend attaches these events to the comment write itself and switches
per document on `doc.supportsChangeEvents()`; the POST stays as the fallback
for servers without the capability (see
[Frontend — comment events on the write](#frontend--comment-events-on-the-write)).
Projects opt in by adding `DocumentChangeEvent` to the event webhook's events.

### Creating join notifications

`WorkspaceService.acceptInvite()` (`packages/backend/src/workspace/workspace.service.ts`) already runs
server-side with full authority. After the membership row is created, it emits
`workspace_member_joined` to the union of the workspace owners and the
invite's creator, excluding the joiner. `documentId` is null.

### Creating form response notifications

`FormSubmitService.submit` (`packages/backend/src/form/form-submit.service.ts`)
calls `NotificationService.createFormResponse` after a response commits, when
the published definition has `settings.notify`. It is not awaited: the
respondent's `202` neither waits on nor fails over it. The honeypot's fake
`202` returns before it, so a dropped bot submission never notifies.

- **Recipient**: the form document's author (`Document.authorID`), if they
  are still a workspace member and the form is not trashed. A signed-in
  respondent who is the author is skipped. The respondent of a `members` form
  is the actor; a `link` form's respondent is anonymous, so the actor is
  null.
- **One row per form per recipient**, `dedupeKey` = the form id, like
  `chat_dm`. `threadId` holds the first response seq of the unread run and
  `commentId` the latest, so the client reads the count as
  `latest - first + 1` (seqs are gapless per form). `preview` is the form's
  title.
- **Coalescing**: while the row is unread, a response folds into it
  (`commentId` advances). Within `FORM_RESPONSE_COALESCE_MS` (10 minutes) of
  the row's `createdAt` the fold is silent; past it, the fold moves the row
  to the top (`createdAt` = now) and pushes again. A read row restarts the
  run at this response, unread and pushed. So a busy form is at most one
  unread row and one push per window. Each step is an optimistic
  `updateMany` guarded on the values read, retried (3 times) when a
  concurrent response or a mark-read changed the row first; a first-response
  race on `create` (`P2002`) falls into the fold.
- **Push**: collapsed per form (`apns-collapse-id` `form-response:<formId>`),
  so the newest push replaces the earlier one.
- **Bell**: the sentence is "New form response" / "N new form responses"
  (`components/notifications/notification-text.ts`), with the form title as
  the preview line, and the row opens `/q/<formId>?tab=responses`.

### Authorization depth — what is *not* verified

The server verifies **who may notify whom**, not **what happened**. It does
not attach the Yorkie document to confirm that `commentId` exists or that its
body really contains the mention.

That verification was considered and rejected for v1. `withDocument()` loads
the *entire* document — megabytes for a large spreadsheet — on every comment
post, and the client's write may not have synced to the Yorkie server yet when
the report arrives, which would require retry logic plus a per-document-type
adapter (docs, pdf and board store threads at `root.comments[threadId]`, sheets at
`root.worksheets[tab].comments[threadId]`).

The residual risk is narrow: a malicious client can create a notification with
a fabricated preview, but only targeting users who share a workspace with it —
people it could reach anyway by posting a real comment. Rate limiting and the
length cap bound the abuse. Content verification remains available as a later
upgrade behind the same endpoint.

The change-event path narrows *who* and *where*, not *what*. Its actor is
the end user the auth webhook verified for the push and its document is the
one the change was stored in, so neither can be named by the payload. The
payload — thread, comment, recipients, preview — is still the client's, and
the event is not proof that the stored change contains that comment: Yorkie
never reads either. The residual risk above is unchanged; the per-user
limit is the handler's own window rather than the route's guard.

### Delivery — SSE

`NotificationHub` is an app singleton holding `Map<userId, Set<Subject>>`.
`publish(userId, summary)` reaches subscribers **in the same process**;
`subscribe(userId)` returns an Observable the controller merges into the
stream.

```ts
@Sse('stream')
stream(@Req() req): Observable<MessageEvent> {
  return merge(
    this.hub.subscribe(userId),   // same-replica creations, instant
    this.pollFallback(userId),    // every 60s, rows newer than lastSeen
    this.heartbeat(),             // every 25s, keep-alive comment
  );
}
```

`pollFallback` is what makes this correct without a message bus: a
notification created on another replica arrives within 60 seconds, and a
client that reconnects mid-gap catches up on its first tick. Best case
instant, worst case one minute, zero new infrastructure.

*As built ([chat-presence.md](chat-presence.md) § Bell latency):* the best
case is now instant on every replica, not only the writer's. After a write
that changes badges (`insert`, `markRead`, a chat edit that drops rows),
`NotificationService` NOTIFYs the shared `PgBus` channel `notification` with
`{"u":[recipient ids…]}` (≤ 500 ids per payload), and each replica's
`NotificationBus` listener publishes a fresh summary to the recipients
connected there (`subscriberCount > 0`). The NOTIFY is best effort; the 60 s
poll stays as the backstop, so the worst case is still one minute.

**The stream carries `{ unreadCount, latestId }`, not notification objects.**
The client refreshes the badge from the event and fetches the actual list only
when the dropdown opens. So a dropped event costs at most a stale badge that
self-corrects on open, and no notification content travels over the long-lived
connection.

Responses set `Cache-Control: no-cache` and `X-Accel-Buffering: no` so
intermediaries do not buffer the stream.

### Frontend — `packages/frontend/src/components/notifications/`

```
notification-bell.tsx        # bell + badge + Popover trigger
notification-list.tsx        # items, empty state, "mark all read"
notification-item.tsx        # icon, sentence, relative time, click routing
notification-text.ts         # rowSentence / rowHref: bell-only types
                             # (form_response), else the core helpers
use-notifications.ts         # React Query: list / unread-count / read
use-notification-stream.ts   # EventSource -> queryClient.setQueryData
types.ts
```

`SiteHeader` (`packages/frontend/src/components/site-header.tsx`) is used by `packages/frontend/src/app/Layout.tsx` and by
every editor shell, so mounting the bell there covers the whole app from a
single place. It renders **only for an authenticated session** — anonymous
share-link viewers have no inbox and get no bell.

Relative times use `date-fns`, already a dependency.

#### Where a click goes

`notificationHref` (`@wafflebase/core/notification`, shared with the APNs
push) switches on the **type**, because the destination follows from what
happened and not from which rows the notification happens to carry. Most
types resolve to the document, routed by document type through the existing
prefixes (`/s/` sheet, `/d/` doc, `/p/` slides, `/f/` file, `/n/` note, `/b/`
board) — which is why the list response embeds
`document: { id, title, type }`. An unrecognized type takes that path
too, so a type this client has not learned yet still opens what it is about.

Three are exceptions, and a rule that just opened any attached document got
them all wrong:

- **`workspace_member_joined` → `/w/:workspaceId/settings`.** It has no
  document at all, so under the old rule it rendered a row that marked itself
  read and went nowhere. The member list is a section of the settings page;
  there is no members route. Both recipient classes — workspace owners and the
  invite's creator — are members, so the page is theirs to open.
- **`template_review_queued` → `/admin/templates`.** It carries a document its
  recipient *cannot open*: a reviewer is on the global
  `WAFFLEBASE_TEMPLATE_REVIEWER_IDS` allowlist and belongs to neither the
  publishing workspace nor the document. The queue is the whole reason the
  notification exists.
- **`webhook_failing` / `webhook_disabled` → `/w/:workspaceId/settings/webhooks/:id`.**
  Sent to every workspace owner by the webhook delivery worker, with no
  document and the webhook id in `threadId`; the link opens that webhook's
  detail page, or the `#webhooks` section when `threadId` is missing
  ([webhooks.md](webhooks.md)).

The list response therefore also embeds `workspace: { id, name }`. It is what
identifies a workspace-level notification — a reader belongs to several, and
"someone joined the workspace" names none of them — and it is what the join
href is built from. Nullable on the client, so a workspace deleted since the
row was written degrades to a row that goes nowhere rather than to
`/w/undefined/settings`.

### Frontend — comment events on the write

When the document's server can take change events, a comment's notifications
ride on the comment write itself instead of a separate POST, so the actor is
the user the auth webhook verified, not the client's word.

The seam is the comment stores' three notifying writes — `addThread`,
`addReply` and `setThreadResolved` (resolving only) on the sheets
`YorkieStore`, the docs `YorkieCommentStore`, `PdfCommentStore` and
`BoardCommentStore`. Each takes an optional trailing
`notify: { documentId }`. All four build the new comment's ids before their
`doc.update`, so they plan with `planCommentNotifications` against the thread
as it will be after the write, then hand the update to
`updateWithCommentNotifications` (`components/comments/notify.ts`):

- `doc.supportsChangeEvents()` true and the plans map to events → one
  `doc.update(updater, { events })`, no POST.
- Otherwise → `doc.update(updater)`, then one fire-and-forget POST per plan,
  as before.
- `update` refuses the events (it checks them, and the capability, before the
  updater runs) → the write is retried without events and the plans are
  POSTed. An error from the updater itself is the write's own failure: it
  propagates as it would without events, and nothing is POSTed.

`toCommentChangeEvents` (`components/comments/comment-change-events.ts`) maps
a plan to `{ type, payload }` with the backend's types (`comment.mention`,
`comment.reply`, `thread.resolved`) and payload
`{ threadId, commentId?, recipientUserIds, preview }`, dropping `commentId`
on a resolve. It keeps Yorkie's limits: `preview` is trimmed by code point
until the payload's JSON fits 4,096 UTF-8 bytes, and a write whose plans do
not all fit (more than 10, or too many recipients even without a preview)
falls back to the POST as a whole. Without a `documentId` (an anonymous
share-link session) a write plans nothing.

Because an event and a POST for one comment share the dedupe key, the switch
can happen per document, and a client that both sent an event and POSTed
would still write one row.

**Rollout order.** Ship the backend receiver and enable
`DocumentChangeEvent` in the project's event webhook events *before* this
frontend. `supportsChangeEvents()` reflects the server capability, not the
project's webhook subscription: a frontend on a capable server would stop
POSTing while nothing receives the events, and those notifications would be
lost without an error anywhere.

Tests: `packages/frontend/tests/components/comments/comment-change-events.test.ts`
(the mapping and its limits) and `comment-write-notify.test.ts` (the write
helper, and each of the four stores with the capability, without it, and with
the events refused).

### Testing

- `packages/backend/src/notification/notification.service.spec.ts` — non-member recipients dropped, actor
  excluded from its own event, repeated `commentId` yields one row, preview
  truncation and control-character stripping, 404/403 paths, and that the list
  select carries the workspace while `dedupeKey`/`recipientId` stay server-side.
- `packages/backend/src/document/yorkie-event.controller.spec.ts` — a
  `DocumentChangeEvent` becomes `createFromComment` with the subject as actor
  and the mapped type; no subject, unknown type or key, and an invalid payload
  are ignored with 200; an event and a POST for one comment write the same row.
- `packages/backend/src/document/yorkie-auth.controller.spec.ts` — `subject`
  only for a verified end user on an allowed answer (shadow mode and
  `DetachDocument` included), never for share links or the service token.
- `packages/backend/src/notification/notification-hub.spec.ts` — publish reaches subscribers, unsubscribe stops
  delivery, no cross-user leakage.
- `packages/backend/src/notification/notification-stream.spec.ts` — the SSE
  composition: the summary sent on connect, hub and poll results forwarded, an
  unchanged poll tick suppressed, pings not disturbing change detection.
- `packages/backend/src/notification/user-throttler.guard.spec.ts` — the
  bucket keys on the caller, not their address.
- `packages/backend/test/notification.e2e-spec.ts` — routes through the JWT
  guard against a real database (`RUN_DB_INTEGRATION_TESTS`).
- Frontend unit tests for route-URL construction and read-state transitions,
  written without JSX rendering (JSX render tests are flaky in this repo).
- The browser end of the stream is verified by manual smoke in `pnpm dev`.
  Server-side composition has unit coverage (above); what a unit test of an
  `EventSource` would add over that is nothing.
- `pnpm verify:fast` green on every commit.

### Rollout

Three PRs, each independently green:

1. **Backend core** — Prisma model + migration, module, REST + SSE,
   `acceptInvite()` hook, unit + e2e tests.
2. **Bell UI** — components, React Query hooks, EventSource, header mount.
3. **Comment wiring** — the three comment controllers report events.

Merging only 1 and 2 leaves an empty but functional inbox; nothing breaks.

No new environment variable and no new service, so this needs no devops
version bump.

## Risks and Mitigation

- **A proxy buffers the SSE stream.** The response headers disable buffering,
  but a deployment's reverse proxy may still need configuring. *Mitigation:*
  the 60-second `pollFallback` means a buffered or failed stream degrades to
  polling rather than to silence, and the badge is always correct once the
  dropdown opens.
- **One SSE connection per tab.** A user with many tabs holds many
  connections. *Mitigation:* accepted for v1; if it becomes a problem,
  `BroadcastChannel` can elect one tab to hold the connection and fan out to
  the rest without any server change.
- **Forged previews.** Bounded to workspace peers and rate limited (see
  Authorization depth). *Mitigation:* content verification can be added behind
  the same endpoint later without a schema or client change.
- **Unbounded growth.** Nothing is deleted. *Mitigation:* the list is capped
  at 20 per fetch and covered by `(recipientId, createdAt)`, and the badge
  query is covered by `(recipientId, readAt)` — without that second index the
  unread count would scan every row a user has ever received. A retention job
  is a later, isolated change.
- **Inbox flooding by a workspace peer.** The per-user throttle permits a
  sustained 30 × 20 rows per minute, `dedupeKey` is attacker-supplied so the
  unique index is no brake, and nothing is deleted. *Mitigation:* none in v1
  beyond the throttle — the abuse is attributable (every row carries
  `actorId`) and confined to workspace peers. A per-recipient-per-day ceiling
  or the retention job would bound it; both are deferred. The change-event
  path has the same 30-per-minute limit per actor, counted per replica, and
  the route and the events count separately, so one user can reach twice it.
- **Cursor ties.** One report inserts its whole batch at a single `createdAt`,
  so a timestamp-only cursor would skip every row sharing a page boundary.
  *Mitigation:* the cursor is the composite `(createdAt, id)` pair
  (`?before=&beforeId=`) and `orderBy` breaks ties on `id`, so paging is both
  complete and stable. `beforeId` without `before` is rejected rather than
  silently ignored.
- **Client-computed recipients drift.** A client bug could omit a legitimate
  recipient, and no server-side check would catch it. *Mitigation:* recipient
  computation lives in the shared comments module, not per-consumer, so the
  three controllers cannot diverge; the mention path reuses the already-tested
  `extractMentionedUserIds`.
