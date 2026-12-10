---
title: share-link-analytics
target-version: 0.6.1
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Share Link Analytics

## Summary

Collect view statistics from documents opened through a **Share Link** and
surface per-document **Analytics** to document managers. Reuse the existing
Yorkie **OLAP stack** (Kafka + StarRocks, running in the `analytics`
Kubernetes namespace) rather than building a new store: the Wafflebase
backend produces view events to a Kafka topic, a StarRocks **Routine Load**
job ingests them into a single flat append-only table, and the backend
queries StarRocks (MySQL protocol) to render a document Analytics dashboard.

The reference implementation is Yorkie's own MAU pipeline (in the `yorkie`
repo: server/backend/messaging/kafka.go, server/backend/warehouse/starrocks.go,
build/docker/analytics init SQL, and docs/design/olap-stack.md). This design
ports that Go pattern to the Wafflebase NestJS backend.

### Goals

- Count views of share-linked documents: total views, unique visitors,
  returning visitors, average dwell time.
- Attribute views per **Share Link** so managers can compare links
  (e.g. marketing link vs. customer link).
- Break engagement down by **tab / sheet / slide** to reveal which parts
  are viewed and where viewers drop off.
- Identify returning **anonymous** visitors via an opaque visitor id, and
  show **logged-in** viewers by name.
- Reuse the existing `analytics`-namespace Kafka + StarRocks cluster; no new
  datastore, no new infra component types.
- Degrade safely: with Kafka/StarRocks unconfigured (local `docker compose`),
  event production is a no-op and the dashboard reports "analytics disabled" —
  the app keeps working.

### Non-Goals

- **Owner / direct edit views** (`/d /s /p /f /n /:id` routes) are out of
  scope for v1. Only share-link access is instrumented. Lifted in
  [workspace-analytics-tabs.md](workspace-analytics-tabs.md): member views
  are recorded with `role = 'member'` and an empty `share_link_id`.
- **Cell / range / scroll-heatmap** granularity. v1 stops at
  tab/sheet/slide level.
- **Raw IP retention.** No client IP is stored; only a coarse user-agent
  string. Visitor identity is an opaque random id, not PII.
- **Real-time streaming dashboard.** Routine Load ingestion is near-real-time
  (seconds), and the dashboard queries on load; no websocket push.
- **Cross-product data mixing.** Wafflebase data lands in a dedicated
  `wafflebase` StarRocks database, separate from Yorkie's `yorkie` database.

## Proposal Details

### Architecture

```text
Frontend  packages/frontend/src/app/shared/shared-document.tsx
  │  emits: open | heartbeat(30s) | tabchange | close(navigator.sendBeacon)
  ▼
POST /internal/analytics/view-events        NestJS AnalyticsModule (new)
  │  kafkajs producer (async, fire-and-forget)   ← ports messaging/kafka.go
  ▼
Kafka topic: wafflebase-view-events         existing analytics-ns Kafka
  │  StarRocks Routine Load (JSON)               ← devops init SQL + watcher
  ▼
StarRocks table: wafflebase.view_events     single flat DUPLICATE KEY table
  ▲  mysql2 string-interpolated query            ← ports warehouse/starrocks.go
  │
GET /documents/:id/analytics                manager-gated read endpoint
  ▼
Analytics dashboard page                    per-document metrics UI
```

Why a **single flat event table** (not the session+event split used for an
OLTP Postgres store): StarRocks is a columnar OLAP engine with `DUPLICATE KEY`
append-only tables. The idiomatic pattern — the one Yorkie already uses — is
one flat event table per event class and **compute aggregates at query time**.
Dwell time is `max(timestamp) - min(timestamp)` grouped by `session_id`;
tab/slide breakdown is `GROUP BY target`. No session table, no rollup job.

### Event schema

Frontend emits JSON events; the backend enriches (share link id, resolved
user id) and produces to Kafka. StarRocks `wafflebase.view_events`:

| Column          | Type          | Notes                                              |
| --------------- | ------------- | -------------------------------------------------- |
| `document_id`   | VARCHAR(64)   | Wafflebase `Document.id`                           |
| `share_link_id` | VARCHAR(64)   | Attribution; empty for non-share access (future)   |
| `session_id`    | VARCHAR(64)   | One browser visit; groups events for dwell         |
| `visitor_id`    | VARCHAR(64)   | Opaque localStorage UUID; returning-visitor id     |
| `user_id`       | VARCHAR(64)   | Logged-in viewer (`sub`); empty for anonymous      |
| `role`          | VARCHAR(16)   | `viewer` \| `editor` (from resolved share link)    |
| `event_type`    | VARCHAR(32)   | `open` \| `heartbeat` \| `tabchange` \| `close`    |
| `target`        | VARCHAR(128)  | tab id / sheet id / slide index being viewed       |
| `doc_type`      | VARCHAR(16)   | `Document.type`: `sheet` \| `doc` \| `slides` \| `pdf` \| `note` |
| `user_agent`    | VARCHAR(64)   | Coarse UA (browser/OS family); no full UA, no IP   |
| `timestamp`     | DATETIME      | Event time (server-stamped on ingest)              |

```sql
-- devops: k8s init (new `wafflebase` database in the same StarRocks cluster)
CREATE DATABASE IF NOT EXISTS wafflebase;
USE wafflebase;
-- DUPLICATE KEY columns must be the leading columns of the schema (StarRocks
-- constraint), so document_id/session_id/timestamp come first. The JSON
-- routine load maps by field name, so column order does not affect ingestion.
CREATE TABLE IF NOT EXISTS view_events (
    document_id   VARCHAR(64),
    session_id    VARCHAR(64),
    timestamp     DATETIME,
    share_link_id VARCHAR(64),
    visitor_id    VARCHAR(64),
    user_id       VARCHAR(64),
    role          VARCHAR(16),
    event_type    VARCHAR(32),
    target        VARCHAR(128),
    doc_type      VARCHAR(16),
    user_agent    VARCHAR(64)
) ENGINE = OLAP
DUPLICATE KEY(document_id, session_id, timestamp)
DISTRIBUTED BY HASH(document_id) BUCKETS 16
PROPERTIES ("replication_num" = "1");

CREATE ROUTINE LOAD wafflebase.view_events ON view_events
PROPERTIES ("format" = "JSON", "desired_concurrent_number" = "1")
FROM KAFKA (
    "kafka_broker_list" = "yorkie-analytics-kafka.analytics.svc.cluster.local:9092",
    "kafka_topic" = "wafflebase-view-events",
    "property.group.id" = "wafflebase_view_events_group"
);
```

### Backend: `AnalyticsModule` (NestJS)

New module mirroring `ApiKeyModule` / `ShareLinkModule` (controller + service +
`PrismaService`, registered in `packages/backend/src/app.module.ts`). New dependencies: `kafkajs`
(producer) and `mysql2` (StarRocks reader).

- **`AnalyticsProducerService`** — wraps a `kafkajs` producer, `send()` to
  `wafflebase-view-events`, fire-and-forget with error logging. Ports
  `messaging/kafka.go` (async, non-blocking; a failed produce never breaks a
  view). No-op when `WAFFLEBASE_KAFKA_ADDRESSES` is unset.
- **`AnalyticsWarehouseService`** — wraps a `mysql2` pool to StarRocks FE
  `9030`, database `wafflebase`. Ports `warehouse/starrocks.go`: **string
  interpolation, not prepared statements** (StarRocks lacks prepared-stmt
  support — see the `//nolint:gosec` notes in the reference). All interpolated
  inputs are server-derived ids / validated date ranges, never raw client
  strings, and each still goes through `mysql2`'s own `escape()` rather than a
  hand-rolled quoter. Returns metric series + counts. No-op → "disabled" when
  `WAFFLEBASE_STARROCKS_DSN` is unset.
- **Controller endpoints**:
  - `POST /internal/analytics/view-events` — accepts a batch of client events,
    resolves `share_link_id` / `user_id` / `role` from the request context
    (share token + optional session cookie), enriches, produces to Kafka.
    `@SkipThrottle()`-style light path; validates document/share-link exists.
  - `GET /documents/:id/analytics?from=&to=` — **manager-gated**
    (`isDocumentManager`, reusing `packages/backend/src/document/document-access.ts`). Queries StarRocks and
    returns the dashboard payload.

Config additions (backend `.env`, documented in README):

```env
WAFFLEBASE_KAFKA_ADDRESSES=yorkie-analytics-kafka.analytics.svc.cluster.local:9092
WAFFLEBASE_KAFKA_TOPIC=wafflebase-view-events
WAFFLEBASE_STARROCKS_DSN=root:@tcp(kube-starrocks-fe-search.analytics.svc.cluster.local:9030)/wafflebase
```

### Frontend: beacon + dashboard

- **Beacon hook** in `packages/frontend/src/app/shared/shared-document.tsx` (the `/shared/:token` route, which
  already knows `resolved.role`, the share `token`, `doc.type`, and
  `activeTabId`):
  - On mount: generate/read `visitor_id` from `localStorage`, generate a
    per-visit `session_id`, POST an `open` event.
  - Every 30s while visible (Page Visibility API): `heartbeat`.
  - On `activeTabId` change: `tabchange` with the new tab as `target`.
    Slide-level `target` uses an optional callback surfaced from `SlidesView`;
    if not wired, slides fall back to tab-level granularity.
    **v1 status:** the hook is mounted at session level in `SharedDocumentInner`
    and does not yet thread `activeTabId`, so no `tabchange` events are emitted
    yet — `open`/`heartbeat`/`close` ship; the per-tab/slide `target` stream is
    a follow-up.
  - On unload / route change: `close` via `navigator.sendBeacon` (survives
    page teardown).
  - Events are batched and sent to `POST /internal/analytics/view-events`.
- **Dashboard** — a per-document Analytics page (reachable at
  `/w/:workspaceId/analytics/:id`,
  manager-gated server-side; a manager entry link from the context menu / share
  dialog is a follow-up) rendering: total & unique views, returning visitors,
  average dwell, a per-share-link comparison table, and — **planned for a
  follow-up, once `tabchange` events are emitted** — a per-tab/slide engagement
  breakdown (the dashboard hides that section while `byTarget` is empty), over a
  selectable date range.

### DevOps (separate repo: `yorkie-team/devops`)

Physically separate from the Wafflebase PR. Landed as the prerequisite infra
change for this feature:

- New `wafflebase` StarRocks database + `view_events` table + Routine Load
  (SQL above), added to the analytics init path.
- The StarRocks routine-load watcher CronJob (devops
  k8s/cluster/starrocks-routine-load-watcher.yaml): add a `wafflebase` DB
  block (or extend the loop) so `wafflebase.view_events` auto-resumes when
  PAUSED, alongside the existing `yorkie` jobs.
- The Wafflebase deployment manifest (devops k8s/wafflebase/deployment.yaml):
  inject `WAFFLEBASE_KAFKA_ADDRESSES`, `WAFFLEBASE_KAFKA_TOPIC`,
  `WAFFLEBASE_STARROCKS_DSN` env.

### Workspace-aggregate view + Analytics tab

Besides the per-document dashboard, the workspace nav exposes an **Analytics**
tab (`/w/:workspaceId/analytics`) backed by `GET /workspaces/:workspaceId/analytics`
(member-gated). It rolls the same `view_events` table up across the workspace's
documents (`document_id IN (...)`) into workspace totals + a per-document
ranking, each row linking to that document's detailed dashboard. Postgres owns
the document set + titles; StarRocks only knows `document_id`, so the controller
fetches titles and enriches the ranking.

Because the roll-up is member-gated while the detail dashboard it links into is
**manager-gated**, each ranking row also carries `canManage` — the same
`isDocumentManager` predicate the detail endpoint enforces, resolved from the
caller's workspace role + the document's `authorID` (the annotation the
documents list already does). The table renders the "Details" link only for
rows where it is true; a member would otherwise be shown a link into a
guaranteed 403. The per-document page treats a 403 as a distinct, explanatory
state so a shared URL or a stale tab still explains itself.

### Local development

The Kafka + StarRocks stack ships as an **opt-in** Docker Compose profile
(`docker/analytics/` + the `analytics` profile in `docker-compose.yaml`):

```bash
docker compose --profile analytics up -d
# then in packages/backend/.env:
#   WAFFLEBASE_KAFKA_ADDRESSES=localhost:29092
#   WAFFLEBASE_KAFKA_TOPIC=wafflebase-view-events
#   WAFFLEBASE_STARROCKS_DSN=root:@tcp(localhost:9030)/wafflebase
```

An init container creates the `wafflebase` database, `view_events` table, and
the Kafka routine load. Omit the profile (the default) and the producer +
warehouse no-op and the dashboard shows "not enabled" (mirrors Yorkie's
`DummyWarehouse`) — the app is unaffected.

### Privacy

- `visitor_id` is an opaque random UUID in `localStorage`, used only for
  returning-visitor counting; it is not linked to any identity.
- Logged-in viewers store `user_id` (`sub`) so managers see real names; this is
  the same identity already exposed to collaborators via presence.
- No raw IP is stored. `user_agent` is reduced to a browser/OS family string.
- Follows the privacy stance of Yorkie's OLAP design (yorkie repo:
  docs/design/olap-stack.md — hash/opaque identifiers, no raw PII in the
  warehouse).

## Dashboard Visualization (v2)

The v1 dashboards render the backend metrics as stat tiles + raw HTML tables.
Several already-computed values are never shown and the read path exposes no
date-range control. v2 closes that gap — **presentation only, no new events or
warehouse columns** — across both the per-document and workspace dashboards.

Scope is deliberately narrowed to visualization; the per-tab/slide `byTarget`
stream (still empty until `tabchange` is wired) stays a follow-up.

### Shared frontend module

A small `packages/frontend/src/app/analytics/` module holds the pieces both
dashboards reuse, so document and workspace views stay visually consistent:

- **`ViewsTrendChart`** — a `recharts` (already a dependency, `^2.15.2`)
  area/line chart over `viewsByDay` (`{ date, value }[]`). Both response
  payloads already carry `viewsByDay`; v1 never rendered it. This is the
  headline change. Renders an empty-state when the series is empty.
- **`DateRangePicker`** — presets (Last 7 / 30 / 90 days, All time) resolving to
  `{ from, to }`. Both API clients (`getDocumentAnalytics`,
  `getWorkspaceAnalytics`) already serialize `from`/`to`; v2 wires the control
  into the react-query key + request so the range actually reaches the server.
  Default stays 30 days (matching backend `resolveWindow`).
- **Formatters** — `formatDwell` (`2m 03s` from seconds) and a returning-rate
  helper (`returningVisitors / uniqueVisitors` as a percentage).

### Per-document dashboard (`/w/:workspaceId/analytics/:id`)

- Trend chart above the stat tiles.
- Stat polish: `Avg. dwell` formatted `2m 03s`; `Returning` shown as count + %
  of unique.
- **Share-link table labels** — `ShareLink` has no `name` column, so v1's opaque
  8-char id becomes **role · creator · date · #id8** (resolved the same way
  workspace `byDocument` resolves titles: StarRocks returns `share_link_id`, the
  controller enriches from Postgres). The short id is kept so two links of the
  same role/creator/day stay distinguishable. No schema change.
- **Navigation fix** — v1 mounted the page at `/analytics/:id` *outside*
  `<Layout>`, so it had no global sidebar and was a dead end. v2 nests it under
  `/w/:workspaceId/analytics/:id` *inside* `<Layout>`: the sidebar + `SiteHeader`
  return, and carrying `workspaceId` in the URL lets `Layout` resolve the current
  workspace (the switcher would otherwise read "Select workspace"). The page's
  own `<h1>` is dropped since `SiteHeader` already shows the title.

### `avgDwell` correctness fix

`buildQueries.dwell` averages `TIMESTAMPDIFF(SECOND, MIN, MAX)` per session over
**all** event types, so open-only sessions (no heartbeat/close) contribute a
0-second dwell and drag the average down. Since v2 surfaces the formatted dwell
prominently, the per-session subquery gains `HAVING COUNT(*) > 1` to exclude
single-event sessions — dwell then reflects sessions that actually spent time.

### Workspace dashboard (`/w/:workspaceId/analytics`)

- The same `ViewsTrendChart` over the workspace `viewsByDay`.
- The same `DateRangePicker`, wired into the workspace query.
- Per-document ranking table keeps its shape; only shared styling/formatting is
  applied for consistency.

### Non-Goals (v2)

- Per-tab/slide `byTarget` visualization (blocked on wiring `tabchange`).
- New warehouse dimensions (browser/OS, anonymous-vs-logged-in, doc-type) —
  captured but still unqueried; a later pass.
- CSV export, real-time activity feed, `ShareLink.name` schema column.

### Risks and Mitigation

- **Cross-namespace reachability** — the `wafflebase` namespace must resolve
  `*.analytics.svc.cluster.local`. Same-cluster DNS works today (no
  NetworkPolicy isolating `analytics`); verify in shadow rollout.
- **Routine Load pausing** — StarRocks Routine Loads can PAUSE on BE restart;
  the existing watcher CronJob already auto-resumes. Extend it to cover
  `wafflebase` so ingestion self-heals.
- **SQL string interpolation** — required (no prepared statements in
  StarRocks). Mitigate by interpolating only server-derived ids and
  server-validated date ranges; never interpolate raw client input.
- **Event loss** — the producer is async fire-and-forget; a Kafka outage drops
  events but never blocks a view. Acceptable for analytics (not billing).
- **Beacon reliability** — `close` uses `navigator.sendBeacon`; dwell is
  computed from `max-min` timestamps so a lost `close` still yields dwell from
  the last `heartbeat`.
