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
