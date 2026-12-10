# Workspace Analytics tabs, Realtime, member views

Design: [docs/design/workspace-analytics-tabs.md](../../../../design/workspace-analytics-tabs.md)
Follows #1220 / #1250 (closed) / #1260.

Built by four parallel agents on disjoint files, merged into one branch.

## Backend — insights (Postgres) — agent B1

- [x] `GET /workspaces/:wid/analytics/realtime` (ChatPresence placement, recently edited)
- [x] `GET /workspaces/:wid/analytics/content` (counts, by type, created/edited, stale, most discussed)
- [x] `GET /workspaces/:wid/analytics/sharing` (owner only)
- [x] Non-member → 404; specs incl. self excluded, hidden doc, restricted tab

## Backend — views (StarRocks) — agent B2

- [x] `User.analyticsRecordViews` + migration; `GET/PUT /analytics/record-views`
- [x] `POST /internal/analytics/member-view-events`
- [x] Overview: bySource, viewsByDayBySource, audience, byDocType
- [x] Document: memberViews, memberUniqueViewers; byShareLink excludes ''
- [x] `getLiveShareViewers(documentIds)` warehouse method

## Frontend — analytics page — agent F1

- [x] Tabs Overview | Realtime | Content | Sharing, `?tab=` in URL
- [x] Nav entry no longer gated on warehouse
- [x] Realtime: 20 s poll + SSE invalidation, resolved-id query key
- [x] Document analytics: member views tiles

## Frontend — member recording — agent F2

- [x] Member view tracker in PrivateRoute from the route's document id
- [x] "Record my document views" account-menu toggle

## Integration

- [x] Wire `shareViewersNow` into realtime
- [x] /self-review (3 rounds, bound reached), PR

## Review

Built in parallel by four worktree agents (B1 insights, B2 views and
warehouse, F1 analytics UI, F2 member recording), merged without
conflicts; the integrator wired `shareViewersNow` to the warehouse.

- `pnpm verify:self` green on the merged branch (18 lanes).
- B1's `test/workspace-insights.e2e-spec.ts` ran against a scratch DB
  (33 tests), never the dev DB.
- Browser, against this tree's backend (:3001) and frontend (:5174):
  all four tabs render; Realtime showed two members on "Hello World"
  with avatars and the folder path after two presence rows were inserted
  (then deleted); clicking the row opened `/d/:id`, which posted
  `member-view-events` (201, cookie auth); the account menu shows
  "Record my document views" checked by default.
- Not checked in a browser: the 393px phone layout (the window would not
  resize); covered by the tabs' unit tests only.

PR #1263. CodeRabbit review: 12 findings fixed (warehouse lookup
deadline, eventType 400, Overview 404, UI refresh/range states, record
toggle confirm-before-enable), 8 declined with evidence (revoked-link
sessions cannot continue; member beacons avoid fetchWithAuth's logout;
colocated tests match the area's convention).
