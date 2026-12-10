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
