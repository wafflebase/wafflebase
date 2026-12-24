# Backend event-loop stalls on large Yorkie documents

## Problem

The single backend process stopped answering for seconds at a time. While it
was stalled Yorkie could not reach the auth webhook the same process serves, so
the request that caused the stall failed too.

- The nightly demo reset failed on three nights (`EOF`, `connection refused`),
  after 7-9 s without a log line right after the document attach.
- A batch cell `PATCH` on one large sheet returned 500 after 34-41 s, at least
  five times between 2026-12-11 and 2026-12-17.

## Causes

1. `withDocument` loads the document through the SDK. Each restore stores a
   full rewrite as one change, so the attach replays one more copy every night.
2. `batchUpdate` grew the row axis once per new row, and each growth scans the
   whole axis through the Yorkie proxy: O(new rows x sheet rows).
3. Node closes idle connections after 5 s, Yorkie's Go client keeps them for
   90 s and does not retry `EOF`. A request sent right after a stall can land
   on a connection the backend is closing.

## Todo

- [x] Reproduce each cause locally
- [x] `YorkieService.withRevisions`: revision RPCs without loading the document;
      used by demo reset and the v1 revisions endpoints
- [x] Grow the axes once in `batchUpdate` and `replaceWorksheetCells`
- [x] Refuse one far-away cell (`assertAxisGrowth`), not counting rows it fills
- [x] Keep idle connections open longer than any caller does
- [x] Before/after run on Yorkie v0.7.34 with an auth webhook registered
- [x] `pnpm verify:fast`, self review, PR

## Not covered

- Loading a large sheet still blocks, about 1.5 s for 40,000 cells on an M-series
  Mac. Moving document work off the event loop needs its own design.
- A very large dense batch still blocks, now mostly in the SDK applying it.
  There is no absolute cap on rows per request, as before.
- Browsers opening the homepage demo still replay the restore history.
