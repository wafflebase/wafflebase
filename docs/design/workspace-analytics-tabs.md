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
| **Sharing** | Which share links are live, with what role, expiring when? | Postgres `ShareLink` (owner only) |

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

- **Aggregate only for member views.** `user_id` is stored (as it already
  is for signed-in share viewers) so a member who opts out later is not
  re-counted and so account deletion can scrub rows, but no endpoint
  returns per-user view data.
- **Opt-out.** `User.analyticsRecordViews` (default `true`), toggled from
  the account menu beside "Show which document I'm in". Off: the client
  sends nothing and the server drops member events for that user anyway.
- **Realtime reuses the presence privacy rules.** People who hide their
  document (`presenceShowDocument = false`) count as online but are placed
  on no document; a tab on another workspace's or a trashed document is
  "elsewhere", never its title. The viewer is excluded server-side by
  `userId`. Share-link viewers appear only as a count.
- **Sharing tab is owner-only.** It lists link creators; non-owners get
  404 and the tab is hidden.
- **Gating.** Every new read endpoint is JWT + workspace membership; a
  non-member gets 404 (`.claude/rules/backend.md`).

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
- Server-derived fields: `share_link_id = ''`, `role = 'member'`,
  `user_id = String(userId)`, `visitor_id = 'user:' + userId` (unique
  viewers count people, not browsers), `doc_type`, `user_agent`,
  `timestamp`. Client supplies `sessionId`, `eventType`, `target`.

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

#### Realtime

```
GET /workspaces/:workspaceId/analytics/realtime   JwtAuthGuard, member else 404
```

```ts
interface WorkspaceRealtime {
  generatedAt: string;                // ISO
  othersOnline: number;               // other members not offline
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
same one their profile card shows.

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

### Frontend

- `/w/:workspaceId/analytics` renders tabs Overview | Realtime | Content |
  Sharing (Sharing only for owners). The active tab lives in the URL
  (`?tab=`), so a link opens the right tab.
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
  while "Record my document views" is off.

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
