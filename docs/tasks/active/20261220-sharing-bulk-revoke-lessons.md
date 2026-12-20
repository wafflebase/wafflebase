# Sharing tab bulk revoke — lessons

- A selection bar that mounts above a checkbox table pushes every row down
  on the first pick, so a quick second click lands on the wrong row. Unit
  tests can't see it (jsdom has no layout); only clicking in the browser
  did. Put controls that come and go in a row whose height is reserved
  (here: `Section`'s `action` slot beside the heading).
- The `:5173` dev server may be another checkout's. Check the listener's cwd
  (`lsof -a -p <pid> -d cwd`) before trusting it for a manual check; run the
  branch on a spare port with its own backend (`PORT`, `FRONTEND_URL`).
- Round 1: blocked on stale picks (fixed: prune on data change) and N parallel DELETEs draining the 120 req/min bucket (fixed: one bulk `POST .../share-links/revoke`).
- Round 2: blocked on success toast counting ids sent (fixed: server's `revoked`) and `deleteMany` failing open on `ids: undefined` (fixed: service-level non-empty guard + test).
- Round 3: security re-raised the round-2 `in: undefined` finding against the already-added guard (its own summary says the case "is explicitly fail-closed in the service") — disputed, stopped at the 3-round bound. Took the minor: per-id `MaxLength(64)`. Deferred minor: the owner gate is hand-rolled rather than a shared helper.
