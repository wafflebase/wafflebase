---
title: workspace-analytics-tabs
target-version: 0.6.24
---

# Workspace Analytics: Tabs, Realtime, and Member Views

## Summary

The workspace Analytics page today is one screen: a views trend, two stat
tiles, and a "Most viewed documents" table, fed only by share-link opens
(`share-link-analytics.md`). A team workspace's real activity — members
opening documents in the editor, documents being created and edited,
documents discussed in chat, who is in which document right now — never
reaches it.

This change turns the page into four tabs and widens what is recorded:

| Tab | Answers | Source |
|---|---|---|
| **Overview** | How much is the workspace read, by members and by share links? | StarRocks `view_events` (now incl. member views) |
| **Realtime** | Which documents are teammates in right now? What was edited in the last 30 minutes? | Postgres `ChatPresence`, `Document.updatedAt`; StarRocks heartbeats for live share viewers |
| **Content** | What is created, what goes stale, what is discussed? | Postgres `Document`, `ChatDocumentRef` |
| **Sharing** | Which share links are live, with what role, expiring when? Which should be revoked? | Postgres `ShareLink` (owner only) |

and records **member views**: a signed-in member opening `/d /s /p /n /b
/f/:id` now emits the same open/heartbeat/close beacon share-link viewers
do, unless the member turned "Record my document views" off.

### Goals

- One Analytics entry with tabs; the Realtime, Content and Sharing tabs
  work on deployments without a warehouse (StarRocks), Overview degrades
  to its existing "not enabled" message.
- Realtime subsumes #1220 ("which doc is everyone in?") without the cost
  and spoofing problems of #1250: built on `ChatPresence` (server-side
  `userId`, opt-out honoured), not on Yorkie admin presence.
- Member views counted in aggregate, with a per-person opt-out.

### Non-Goals

- **Per-person view history or rankings.** No "who viewed this" list, no
  per-member time spent. Member views are only ever shown as counts.
- **Members active in the last N minutes.** `ChatPresence` keeps no
  history (`chat-presence.md` § Privacy, "No timestamps"); Realtime shows
  only *now*.
- **Who edited.** The Yorkie `DocumentRootChanged` webhook carries no
  actor; "recently edited" lists documents, not people.
- **Tab/slide engagement, referrers, retention cohorts, CSV export.**
  Follow-ups.
- **A sidebar "Active now" entry or badge.** Realtime is a tab of
  Analytics and polls only while open.

## Proposal Details

### Privacy

- **Aggregate only for member views, under a pseudonym.** A member row
  stores no user id (`user_id = ''`). Its `visitor_id` is a keyed
  pseudonym — `m:` + the first 32 hex chars of
  HMAC-SHA256(key, `analytics-member:<userId>`), where key is
  `ANALYTICS_PSEUDONYM_KEY` or, unset, `JWT_SECRET` — stable per person so
  unique viewers count people. It is not reversible, and cannot be
  recomputed without the server's secret — but it is deterministic per
  (user id, key): whoever holds the current key can recompute a member's
  pseudonym from their user id and find every member row of theirs. Rotating the key starts every member over as a new
  unique viewer. No endpoint returns per-user view data. With neither key
  set, or a key under 32 characters (user ids are a small, guessable
  space), no member event is recorded.
- **Opt-out.** `User.analyticsRecordViews` (default `true`), toggled in
  account settings → Privacy beside "Show which document I'm in". Off: the client
  sends no member events and the server drops any a stale tab still
  sends; the same person's share-link views are recorded as anonymous
  (`user_id = ''`, the browser's random visitor id), like any signed-out
  viewer's.
- **Share-link rows still name signed-in viewers.** Unchanged from
  `share-link-analytics.md` § Privacy: a signed-in share-link viewer who
  has not opted out is stored with their `user_id`.
- **No retention yet.** `view_events` has no retention policy or
  per-account scrub; rows persist (pre-existing, see
  `share-link-analytics.md`). Member rows carry no user id, but they are
  findable: with the current key, a deleted account's pseudonym can be
  recomputed from its user id. Nothing scrubs them today — neither member
  rows (by pseudonym) nor share-link rows (by `user_id`) are removed on
  account deletion.
- **No identity link on the wire.** The member beacon sends no
  `visitorId`, so the browser's anonymous share-link visitor id is never
  sent alongside the signed-in session.
- **Realtime reuses the presence privacy rules.** People who hide their
  document (`presenceShowDocument = false`) count as online but are placed
  on no document; a tab on another workspace's or a trashed document is
  "elsewhere", never its title. The viewer is excluded server-side by
  `userId`. Share-link viewers appear only as a count.
- **Sharing tab is owner-only.** It lists link creators; non-owners get
  404 and the tab is hidden.
- **Gating.** Every read endpoint, Overview's included, is JWT + workspace
  membership; a non-member gets 404 (`.claude/rules/backend.md`).

### API

All new routes live in `packages/backend/src/analytics/`. Types are mirrored
in the frontend `src/api/`.

#### Member view ingest

```
POST /internal/analytics/member-view-events      JwtAuthGuard
body (text/plain JSON): { documentId: string, events: ViewEventInput[] }   // 1..50
→ { ok: true }
```

- Producer disabled → `{ok:true}` before any lookup (same as share ingest).
- Document must be live and the caller a member of its workspace, else 404.
- `User.analyticsRecordViews = false` → `{ok:true}`, nothing produced.
- No pseudonym key (`ANALYTICS_PSEUDONYM_KEY`, else `JWT_SECRET`) →
  `{ok:true}`, nothing produced.
- Throttled per user (120 per minute), not only per IP.
- Server-derived fields: `share_link_id = ''`, `role = 'member'`,
  `user_id = ''`, `visitor_id = memberVisitorId(userId, key)` (the
  keyed pseudonym of § Privacy; unique viewers count people, not
  browsers), `doc_type`, `user_agent`, `timestamp`. Client supplies
  `sessionId`, `eventType`, `target`; a `visitorId` is neither sent nor
  read.
- The share ingest (`POST /internal/analytics/view-events`) now honours
  the same opt-out: a signed-in viewer with `analyticsRecordViews = false`
  is recorded with `user_id = ''` and the client visitor id.

#### Record-views setting

```
GET /analytics/record-views   JwtAuthGuard → { recordViews: boolean }
PUT /analytics/record-views   JwtAuthGuard  body { recordViews: boolean } → { recordViews: boolean }
```

#### Overview (extends `GET /workspaces/:workspaceId/analytics`)

New fields on `WorkspaceAnalytics` (existing fields keep their meaning,
now counting both sources):

```ts
bySource: {
  members:    { views: number; uniqueVisitors: number };
  shareLinks: { views: number; uniqueVisitors: number };
};
viewsByDayBySource: { date: string; members: number; shareLinks: number }[];
audience: {                 // share-link opens only
  signedIn: number;         // user_id != ''
  anonymous: number;
  byBrowser: { key: string; views: number }[];
};
byDocType: { key: string; views: number }[];   // both sources
```

`DocumentAnalytics` gains `memberViews` and `memberUniqueViewers`;
`byShareLink` excludes `share_link_id = ''`.

A non-member now gets 404 here too (it was 403), like the new routes.

#### Realtime

```
GET /workspaces/:workspaceId/analytics/realtime   JwtAuthGuard, member else 404
```

```ts
interface WorkspaceRealtime {
  generatedAt: string;                // ISO
  othersOnline: number;               // other (non-bot) members not offline
  documents: {                        // ≥1 other member placed here, most people first
    id: string; type: string; title: string; folderId: string | null;
    userIds: number[];                // never the viewer
  }[];
  othersElsewhere: number;            // online, not placed on a document here
  recentlyEdited: {                   // updatedAt ≥ now-30m, newest first, ≤20
    id: string; type: string; title: string; folderId: string | null;
    updatedAt: string;
  }[];
  shareViewersNow: number | null;     // distinct share sessions with an event
                                      // in the last 120 s and no close; null
                                      // when the warehouse is off
}
```

Placement uses the existing per-person tab ranking (`tabRank` in
`chat-presence.service.ts`), so a person is on at most one document, the
same one their profile card shows. Bots (`User.kind = 'bot'`) are left out
of `othersOnline` and placement.

#### Content

```
GET /workspaces/:workspaceId/analytics/content?from&to   member else 404
```

```ts
interface WorkspaceContent {
  totalDocuments: number;
  storageBytes: number;                              // SUM(fileSize)
  byType: { type: string; count: number }[];         // live docs
  createdByDay: { date: string; value: number }[];   // createdAt in window
  createdInRange: number;
  editedInRange: number;                             // updatedAt in window
  stale: {                                           // not edited ≥ 90 days, oldest first, ≤20
    id: string; type: string; title: string; folderId: string | null;
    updatedAt: string;
  }[];
  mostDiscussed: {                                   // ChatDocumentRef in window, public channels only, ≤10
    id: string; type: string; title: string; mentions: number;
  }[];
}
```

#### Sharing

```
GET /workspaces/:workspaceId/analytics/sharing   owner else 404
```

```ts
interface WorkspaceSharing {
  totalLinks: number;
  byRole: { role: string; count: number }[];
  neverExpiring: number;
  expiringSoon: number;                 // expiresAt within 7 days
  links: {                              // live docs only, newest first, ≤100
    id: string; role: string; createdAt: string; expiresAt: string | null;
    creator: string | null;
    document: { id: string; type: string; title: string };
  }[];
}
```

```
POST /workspaces/:workspaceId/share-links/revoke   owner else 404
body { ids: string[] }                             // 1–100 unique, else 400
→    { revoked: number }
```

Revoking takes one request, not one `DELETE /share-links/:id` per link:
every route shares a 120 req/min throttle bucket, so revoking a full page
of 100 links one by one would hit 429 halfway and starve the rest of the
app for a minute. The route deletes, in one `deleteMany`, the listed ids
whose live document is in the workspace; ids already gone or on a trashed
document are skipped.

### Frontend

- `/w/:workspaceId/analytics` renders tabs Overview | Realtime | Content |
  Sharing (Sharing only for owners). The active tab lives in the URL
  (`?tab=`), so a link opens the right tab.
- Sharing is not read-only: the owner checks links (a header checkbox
  picks every listed one), confirms, and the selected links are revoked in
  one request; on failure they stay selected for a retry. Select-all
  covers only the listed links (≤100, newest first); older links are
  revoked from each document's share dialog.
- The Analytics nav entry shows whenever a workspace is resolved, no
  longer gated on `/analytics/enabled`; Overview shows the existing "not
  enabled" message when the warehouse is off.
- Realtime polls every 20 s while visible (`refetchIntervalInBackground:
  false`) and is invalidated by the chat stream's existing `presence` and
  `location` frames. Its query key is built from the *resolved* workspace
  id, never the URL slug (#1250's blocker).
- Member views: one tracker mounted inside `PrivateRoute` derives the
  document id from the route (as the presence reporter does) and runs the
  open/heartbeat/close session against the member ingest. It does nothing
  while "Record my document views" is off, and fetches that setting only
  on a document route.

### Relation to other docs

- `chat-presence.md` § "Where a person is" ruled out an "Active now" page
  as a second *people* list. Realtime is document-centric and lives inside
  Analytics; the Online list stays the place to look for people.
- `share-link-analytics.md` listed owner/member views as a v1 non-goal;
  this doc lifts it.

### Risks and Mitigation

- **Event volume.** Member views multiply events by the number of members.
  A heartbeat every 30 s per open document tab; the table is still
  un-partitioned (existing risk, tracked in share-link-analytics.md).
- **Presence-dependent Realtime.** A deployment without chat presence
  (snapshot 404) shows an empty Realtime "now" section, not an error.
