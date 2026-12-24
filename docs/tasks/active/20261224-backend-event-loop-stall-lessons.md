# Lessons — backend event-loop stalls

- A gap in the logs is evidence. Every stall showed up as seconds with no line
  from any request, and the first line after the gap named the request.
- `connection refused` from a running pod can mean "not ready": three missed
  1 s readiness probes remove the only endpoint of a one-replica Service.
- Growing an axis inside `doc.update` scans it through a proxy. Bulk writers
  call `ensureWorksheetExtent` once before the loop.
- When running a second Yorkie server locally, set `--backend-rpc-addr` and
  `--backend-gateway-addr` too. They default to `localhost:8080`, so its cluster
  calls went to the docker server and failed with `client not found`.

## Self review

- Round 1: 3 blocking findings, all fixed. Two were the same gap: one cell at
  `A1000000` still created a million rows. The third asked for a test against a
  real Yorkie server, since the unit fake accepts any request shape.
- Not changed: `disableGc` was reported as holding garbage collection back. The
  server skips a client that sets it (`server/packs/pushpull.go`).
- Round 2: 2 blocking findings. The growth allowance counted batch entries, so
  free deletes could buy rows; it now counts the rows actually written. The
  other, a sparse `sheets import` now being refused, is intended: growing past
  10,000 empty rows is the stall. Documented with the way around it.
