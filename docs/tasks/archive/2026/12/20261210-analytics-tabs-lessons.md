# Lessons — Workspace Analytics tabs

- Presence for "who is where" must come from `ChatPresence` (server-side
  userId, opt-out honoured), not Yorkie admin presence: #1250 sent every
  document key every 5 s and trusted client-asserted identity.
- Four agents on disjoint files merged with zero conflicts because the
  design doc fixed every route and type first; cross-agent seams (B1's
  `shareViewersNow`) were left as a provider hook for the integrator.
- A view-recording feature is a privacy feature: storing `user_id` "so
  deletion can scrub it" is only true if a scrub path exists. Keep no
  identity at rest when only aggregates are shown (keyed pseudonym), and
  apply an opt-out on every ingest that can see the user, not just the
  new one.
- Run prettier per package: the backend's single-quote config silently
  rewrote a frontend file when run from the wrong cwd.

## Self-review

- Round 1: blocked by test-adequacy (warehouse success path untested →
  added per-query mapping tests, mutation-checked), security (member rows
  kept user_id with no erasure path → keyed pseudonym, no user_id) and
  blast-radius (share ingest ignored the opt-out → anonymous when off).
  Minors fixed: error state spinner, shared empty singletons, cutoff test
  bracketing, live-viewer IN list limited to shared docs, window clamp,
  bot filter, visitorId off the member wire, record-views fetched only on
  document routes, stale comments. Deferred: opt-in default (product
  call), broad `["workspaces"]` invalidations, 403 on legacy Overview.
- Round 2: blocked by correctness (Content's window compared `<= to` on a
  UTC-midnight bound, dropping today → whole UTC days, `< to + 1 day`, as
  the warehouse does; test fails without it). Minors fixed: record-views
  PUT 500 on a gone account → 404, per-user throttle on member ingest,
  `ANALYTICS_PSEUDONYM_KEY` separate from `JWT_SECRET`, README routes,
  traversal registry, one sender per session, partial-response guard,
  fresh densified points. Deferred: placement SQL living in analytics
  rather than ChatPresenceService, duplicated byte/folder helpers (chunk
  budget), the realtime key inlined in the chat stream (keeps the
  always-loaded module off the analytics client).
- Impeccable harden + clarify (findings by a subagent, fixes applied):
  stale data kept on a failed refetch, `keepPreviousData` so the range
  picker survives a change, `LoadErrorState` with retry, no developer
  setup steps on Overview, notes where lists are capped, locale numbers,
  clearer Realtime/Content labels, accessible Details links. Phone width
  was not checked in a browser (window would not resize).
- Round 3 (the bound): blocked by security twice. Fixed: the pseudonym
  key must be ≥32 chars or no member views are recorded, and a missing
  user row now fails closed on both ingests. Deferred to the PR's known
  limitations: no k-anonymity floor on small-workspace view counts, and
  the JWT_SECRET fallback (domain-separated, overridable by
  ANALYTICS_PSEUDONYM_KEY). Loop stopped at the bound, not clean.
