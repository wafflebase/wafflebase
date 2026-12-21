---
title: report-and-block
target-version: 0.6.22
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Report and Block

## Summary

The iOS app shows the web frontend, and Wafflebase has user-generated
content: chat channels, direct messages and document comments. App Store
Review Guideline 1.2 asks an app with user-generated content for four
things:

1. a way to filter objectionable material,
2. a way for users to report offensive content, with the developer acting
   on reports promptly (Apple expects within 24 hours),
3. a way to block abusive users,
4. published contact information.

Before this change only the public template gallery could be reported
(`TemplateReport` and the review queue in
[template-gallery.md](template-gallery.md)). Chat and comments had neither
Report nor Block, and a workspace owner could not delete somebody else's
chat message. This design adds all three, reusing the template report
shapes where they fit:

- **Report** a chat message (channel or DM) or a document comment, with a
  reason and an optional note. The report is a `ContentReport` row with a
  snapshot of the reported text. Workspace owners who can see the content
  get a bell notification; the operator's moderators get one too, plus a
  log line, and work the queue at `/admin/reports`. The reported content is
  hidden for the reporter at once.
- **Block** another user. A `UserBlock` row. Their DMs to you are refused,
  they cannot open a new DM with you, their messages in shared channels
  are collapsed for you, their mentions no longer reach your bell, and the
  list is managed in account Settings.
- **Owners delete any message.** A workspace owner can delete another
  member's chat message in a channel they can read. That closes the open
  reports about it as actioned.

The policy side lives in the static site pages
(`packages/frontend/public/`). `terms.html` § Acceptable use states zero
tolerance for objectionable content and abusive users, lists what is
prohibited (harassment, hate, sexual content, violence, spam, illegal
content), and § Reporting and blocking promises review within 24 hours and
says what follows: a reported message is removed; a reported comment, which
only its author can delete, goes to the workspace owners, who can remove its
author from the workspace; and the operator may end a violator's access to
the Service. There is no in-app account suspension, so the page does not
promise one.
`privacy.html` § Reports and blocks says what a report records, who sees it
and how long it is kept. `support.html` § Report content or block a user
explains how, and gives `support@wafflebase.io` for urgent reports and as
the contact information (4).

### Goals

- Every piece of user-generated content in the iOS app has a Report
  action in its menu: chat messages on the Chat page, in the docked Chat
  panel and in threads, and comments in every editor that shows them.
- A report reaches somebody who can act on it, without anyone having to
  remember to look: workspace owners and the operator's moderators are
  notified (bell and iOS push), and the operator has a queue.
- Blocking takes effect immediately and on the server: a client that
  ignores the UI still cannot DM the person who blocked it.
- Moderators and owners can remove the content: soft-delete a reported
  message, from the queue or from the chat.

### Non-Goals

- **Automatic content filtering** (word lists, ML classifiers). Workspaces
  are invite-only, so the people who can write to you were let in by an
  owner. The filter Apple asks for is met by Block (collapses and refuses
  a person's content) and by Report (hides the item at once). A word
  filter can be added later behind the same viewer flags the client
  already collapses on.
- **Email to the operator.** The backend has no mail transport today.
  Moderators are notified through the bell and APNs push, and every report
  is logged. An email adapter is a follow-up, and the queue is the system
  of record either way.
- **Account suspension.** No admin path disables or deletes another user's
  account. The Terms therefore promise removal of messages and reserve the
  right to end access, rather than promising suspension.
- **Moderator removal of a comment.** Comments live only in the Yorkie
  CRDT. Removing one from the queue needs the `/api/v1` comment
  controller's map-mutation helper moved somewhere the moderation module
  can share. Until then a comment report is actioned by its author, the
  workspace owner (who can remove the member), or the operator by hand,
  and the queue records the outcome.
- **Blocking across documents.** A blocked person can still edit a shared
  document and comment in it; their comments are collapsed for the
  blocker the same way messages are. Removing them from the workspace is
  the owner's tool for that.
- **Unread counts.** A blocked person's messages in a shared channel still
  count toward that channel's unread badge. Collapsing them is enough for
  1.2; filtering the count needs a block-aware `summaries` query.
- **Hiding that you blocked someone.** A refused DM says the person cannot
  be messaged. Apple does not ask for stealth blocking, and a silent drop
  would leave the sender believing they were heard.

## Proposal Details

### Data model

```prisma
model ContentReport {
  id             String    @id @default(uuid())
  workspaceId    String    // the workspace the content belongs to
  reporterId     Int
  targetType     String    // chat_message | comment
  targetId       String    // ChatMessage.id, or the comment id
  channelId      String?   // chat_message: its channel
  documentId     String?   // comment: its document
  threadId       String?   // comment: its thread
  targetAuthorId Int?      // who wrote it (SetNull on delete)
  reason         String    // spam | harassment | hate | sexual | violence | other
  note           String?
  snapshot       String    // the reported text, as it was
  status         String    @default("open") // open | reviewed | actioned
  resolvedBy     Int?
  resolvedAt     DateTime?
  resolutionNote String?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  @@unique([reporterId, targetType, targetId])
  @@index([status, createdAt])
  @@index([targetType, targetId])
}

model UserBlock {
  blockerId Int
  blockedId Int
  createdAt DateTime @default(now())

  @@id([blockerId, blockedId])
  @@index([blockedId])
}
```

- **One report per reporter per target**, as with `TemplateReport`: a
  second report updates the reason and note and never reopens a closed
  one, so one account cannot bury the queue or force re-reviews.
- **The snapshot is the evidence.** A chat snapshot is read from the
  stored body on the server, so it is exactly what was posted. The author
  can still edit or delete the message, and the moderator still sees what
  was reported. A comment snapshot comes from the client, because the
  comment exists only in the CRDT. The reporter is checked to be a member
  and the document to be live in that workspace. As with comment
  notifications ([notifications.md](notifications.md)), the text itself
  cannot be verified without reading the document. It is capped at 4,000
  characters and shown to moderators as reporter-supplied.
- **A block is between people, not inside a workspace.** The same person
  is just as unwelcome in your other workspaces. Blocking requires a
  shared workspace, so the endpoint does not reveal whether arbitrary user
  ids exist.
- Both tables cascade with their users and workspace. Deleting your
  account deletes your reports and blocks. `targetAuthorId` is set to null
  instead, so a report survives its subject's account.

### Who may do what

| Action | Who | Refusal |
| --- | --- | --- |
| Report a chat message | anyone who can read its channel; not its author | 404 when unreadable, 400 for your own |
| Report a comment | a member of the document's workspace, or a signed-in reader with a live share link to it (`shareToken`); not its author | 404 / 400 |
| Block | anyone sharing a workspace with the target; not yourself | 404 / 400 |
| Delete a message | its author (not in an archived channel); **or a workspace owner who can read the channel**, archived or not | 404 / 409 |
| List / resolve reports | `WAFFLEBASE_ADMIN_IDS` (the one admin allowlist, shared with template review) | 403 |

The owner delete reuses chat's access rule: an owner cannot read a DM or a
private channel they are not in, so they cannot delete in one either. A
report about such content reaches the moderators only.

### API

```
POST   /workspaces/:workspaceId/reports            report (10/min per user)
       { targetType, targetId, reason, note?,
         documentId?, threadId?, snapshot?, authorId?,
         shareToken? }                              // last five: comment only
       → { id, status }
POST   /documents/:documentId/reports           the same, for a comment, from an
                                                 editor that knows only its document
GET    /documents/:documentId/reports/mine
       → { targets: [{ targetType, targetId }] }   // the comments you reported there
                                                   // (your own rows only, so no access check)
GET    /users/me/blocks           → { blocks: [{ user, createdAt }] }
PUT    /users/me/blocks/:userId   → 204 (idempotent, 30/min per user)
DELETE /users/me/blocks/:userId   → 204 (idempotent)
GET    /admin/reports?status=open|reviewed|actioned   (moderators)
POST   /admin/reports/:id { outcome: reviewed|actioned, note?, removeContent? }
```

`removeContent` soft-deletes a reported chat message through the same path
an author's delete takes. It clears the body, its document cards,
reactions and the bell rows that quote it. It is refused for a comment (see
Non-Goals). The delete runs first and closes every open report about the
message inside its own transaction, so a failed delete leaves the report
open for a retry instead of marked actioned over a message still visible.

`ChatMessageDto` gains two viewer-relative flags, filled in by `toDtos`
with one query each per page, so every read path carries them:

- `reportedByMe`: the viewer reported this message. The client collapses
  it to "You reported this message · Show".
- `authorBlocked`: the viewer blocked its author. The client collapses it
  to "Message from a blocked user · Show".

The server still returns the body, so "Show" works without a refetch. The
filter is a viewer preference, not access control, and the blocked person's
messages are not secret from the blocker.

### Enforcement of a block

- `ChatChannelService.openDm`: if a block exists in either direction
  between the caller and anyone in the DM, the request is 403. The
  blocker is told to unblock first, and the blocked person is told the
  person cannot be messaged. This covers new DMs and reopening an old one.
- `ChatMessageService.post` in a `dm` channel: the same check against the
  channel's other members. So an already-open DM stops accepting messages
  from the blocked person (and from the blocker until they unblock). A
  client that skips the UI is refused too.
- Mention and thread-reply notifications skip a recipient who has blocked
  the author. The blocker's bell and push do not carry their words.
- Listing: `authorBlocked` as above, including in threads, in the context
  window and in the live-stream refetch, since all of them go through
  `toDtos`.

### Notifications

Two new types, rendered by `@wafflebase/core/notification` so the bell and
the push say the same thing:

- `content_reported`, sent to workspace owners who can read the content,
  other than the reporter and the author. The sentence is "A message in
  {workspace} was reported" or "A comment in {document} was reported". It
  opens the message (chat: `threadId` = channel, `commentId` = message) or
  the document. The reporter is not named (`actorId` null), which protects
  reporters from retaliation. The preview is the reason only, never the
  text. Deduped per target, so ten reports of one message ping once.
- `content_report_queued`, sent to the moderators. The sentence is "A
  report is waiting in the moderation queue", and it opens
  `/admin/reports`. Deduped per report.

Every new report is also logged at `warn` with its id, workspace and
reason. A deployment with no moderators configured logs an `error` per
report, so an unwatched queue is visible in the logs.

### Frontend

- **Report dialog** (`components/moderation/report-dialog.tsx`): a Dialog
  with a radio list of reasons (Spam, Harassment or bullying, Hate speech,
  Sexual content, Violence or threats, Something else) and an optional
  note, with Cancel and Report buttons. It fits phone width like the other
  dialogs. On success it shows the toast "Thanks. Moderators will review
  this within 24 hours." and the item collapses.
- **Chat message**: "Report message" and "Block {name}" / "Unblock
  {name}" in the desktop "⋯" menu and in the touch actions sheet, for
  other people's messages. "Delete message" also appears for workspace
  owners on others' messages, with the same inline confirmation.
  Collapsed rows show one muted line with a "Show" button.
- **Comment**: the "⋯" menu now appears on others' comments too, with
  "Report". Comments you reported, and comments by people you blocked,
  collapse the same way. The document id comes from the editor route
  (`/:type/:id`), so all six comment surfaces get it without plumbing. A
  share link (`/shared/:token`) has no `:id`, so the shared view provides
  the document id and its token through `CommentDocumentContext`: blocks
  apply there too, and a signed-in reader outside the workspace reports
  with the token as proof of access. An anonymous guest has neither.
- **"Show"** holds only for the state it was pressed in (`useReveal`):
  reporting a revealed message, or blocking its author again, collapses it
  again.
- **Settings → Blocked users**: the list with Unblock. It is empty-stated
  and explains what blocking does.
- **`/admin/reports`**: the moderators' queue. Each report shows its
  reason, note, snapshot, where it was posted, who reported it and when,
  with "Remove message" (chat), "Mark actioned" and "Dismiss".

### What a reviewer at Apple sees

1. In any chat message from someone else, "⋯" or a long press offers
   **Report message** and **Block**.
2. Report opens the reason dialog. After sending, the message collapses
   to "You reported this message".
3. Block asks for confirmation. Their messages collapse, and sending them
   a DM fails with "You blocked … Unblock them in Settings to message
   them."
4. **Settings → Blocked users** lists them, with Unblock.
5. Comments in documents have **Report** in their "⋯" menu.
6. The Terms of Use, Privacy Policy and Support pages state the
   zero-tolerance policy, what a report shares, how to report and block,
   and the contact address.

### Risks and Mitigation

- **Nobody watches the queue.** Apple asks for action within 24 hours.
  Admins get a push per report, and the account menu shows them a count
  of open reports. With no admin configured, every report logs an
  `error`. The backend README documents `WAFFLEBASE_ADMIN_IDS`.
- **Report flooding.** One row per reporter per target, and 10 reports a
  minute per user. Owner notifications are deduped per target.
- **Retaliation against reporters.** The reporter is never shown to the
  reported user or to owners, only to moderators.
- **Snapshot privacy.** A report copies DM text to the operator's
  moderators. That is the point of a report, and the Privacy Policy says
  so, with how long the record is kept.
- **Blocked user evades by leaving and rejoining.** The block is on the
  user id, not the membership, so it survives.
