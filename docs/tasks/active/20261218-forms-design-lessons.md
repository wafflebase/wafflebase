# Forms Design — Lessons

## Findings

- Server cell writes address cells by A1 index and grow the axis on demand,
  so two writers computing "first empty row" from stale snapshots can land
  on the same existing row id and silently overwrite each other. Appends
  must create fresh row ids, never resolve an index.
- Sort rewrites cells but only deletes cells the sorting client knows
  about, so rows appended concurrently under fresh ids survive it.
- Any share-link token attaches the Yorkie document read-only. A public
  form must not reuse share links: respondents get a REST-only published
  snapshot.
- Yorkie's per-cell cost is dominated by TimeTicket metadata (24 B each in
  size accounting), not cell text; capacity is bounded by cell count.
- When the user is unsure between builder paradigms, a decision page with
  three rendered first-viewport sketches settles it faster than prose
  pros/cons; they picked the outline · editor · preview structure on sight.
- Parallel agents with disjoint file ownership worked, but cross-agent
  contracts drift at the seams: a service method without its controller
  route, a client page size above the server cap. Exercise every seam end to
  end before trusting per-package green tests.
- A hand-signed test JWT must carry the same claims as a real session
  (`email`): editors gate on `/auth/me` fields and otherwise spin on
  "Loading…" with no error.
- Self-review round 1: docs (README limits stale), correctness (individual view assumed Timestamp at column 0), design-fit (a deleted response column was never recreated, so answers vanished) — all fixed; test-adequacy, blast-radius and security lenses failed on infra and rerun in round 2.
- UI check (impeccable harden + clarify, keyboard + 393px): option labels collapsed to 19px beside the Go-to select (blocking), theme panel unreachable under 1280px, respondent chrome ignored the browser language, faint focus ring, invalid listbox structure, delete-undo reverted the wrong edit, silent bad validation rules, dead-end unlinked responses tab — all fixed by the owning agents.
- Self-review round 2: security (server ran author regex on respondent text = ReDoS → server skips patterns, 200-char cap; headerImage accepted any URL), correctness (republish mid-session stranded respondents; materializer starvation and backoff-after-take), blast-radius (share-card Record missing form; trashed docs still written), test-adequacy (no controller specs, no real-Yorkie or Postgres-lock tests) — fixing all; disputing route-level @Throttle (global ThrottlerGuard already covers it).
