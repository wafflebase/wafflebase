# Workspace Analytics tabs, Realtime, member views

Design: [docs/design/workspace-analytics-tabs.md](../../design/workspace-analytics-tabs.md)
Follows #1220 / #1250 (closed) / #1260.

Built by four parallel agents on disjoint files, merged into one branch.

## Backend — insights (Postgres) — agent B1

- [ ] `GET /workspaces/:wid/analytics/realtime` (ChatPresence placement, recently edited)
- [ ] `GET /workspaces/:wid/analytics/content` (counts, by type, created/edited, stale, most discussed)
- [ ] `GET /workspaces/:wid/analytics/sharing` (owner only)
- [ ] Non-member → 404; specs incl. self excluded, hidden doc, restricted tab

## Backend — views (StarRocks) — agent B2

- [ ] `User.analyticsRecordViews` + migration; `GET/PUT /analytics/record-views`
- [ ] `POST /internal/analytics/member-view-events`
- [ ] Overview: bySource, viewsByDayBySource, audience, byDocType
- [ ] Document: memberViews, memberUniqueViewers; byShareLink excludes ''
- [ ] `getLiveShareViewers(documentIds)` warehouse method

## Frontend — analytics page — agent F1

- [ ] Tabs Overview | Realtime | Content | Sharing, `?tab=` in URL
- [ ] Nav entry no longer gated on warehouse
- [ ] Realtime: 20 s poll + SSE invalidation, resolved-id query key
- [ ] Document analytics: member views tiles

## Frontend — member recording — agent F2

- [ ] Member view tracker in PrivateRoute from the route's document id
- [ ] "Record my document views" account-menu toggle

## Integration

- [ ] Wire `shareViewersNow` into realtime
- [ ] verify:self, browser check of each tab, /self-review, PR

## Review
