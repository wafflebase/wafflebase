# Lessons — Sheets sparse axis

- **Bound the cause, not one caller.** #180 and #980 each fixed one path that
  grew `rowOrder`. Cell writes, far-out inserts and comments kept the same cost.
- **Test concurrency on the baseline too.** Running the write cases on today's
  model showed that concurrent writes to empty space already land in the wrong
  cell. Testing only the new model would have missed it.
- **Convergence is not correctness.** Both clients agreed in that case, on a
  sheet where one value had moved. Assert the position, not just equality.
- **Check what a random test covered.** The first run passed 10,000 steps but
  never split a removal range, because the generator's low bits repeated. Count
  the branches that matter before trusting a pass.
- **Test shared mutations on a Yorkie document, not a plain object.** On a
  proxy, `x.map ??= {}` answers the plain `{}`, so writes to it are lost. Every
  plain-object test passed.
- **A map created on first use is a race.** Two users who each create it end up
  with one map, and the other's entries are gone. Put new shared state in a
  container that already exists.

- **Make the old code fail, not behave.** The first plan refused old clients on
  the server and needed three releases in order. Changing the shape so that their
  writes throw needs no order, no server setting and no waiting.
- **Failing writes are half of it: check what old code reads.** The first check
  of `main` covered writes. Its reads returned empty cells, and it saved those
  into formulas on other sheets.
- **Limit a new format to the case that needs it.** Only far-out writes switch a
  sheet, so ordinary sheets carry none of the risk.

## Review rounds

- **Round 1:** correctness and security blocked. A sparse delete built one ID per
  row, so deleting the whole grid built a million; it now works on ranges. The
  REST insert bound read the number of stored entries as the sheet's length; it
  now refuses an insert that would push data off the grid. Also fixed: a helper
  written twice, outdated docs and comments, and missing tests.
- **Round 2:** blocked on a missing import in `sheet-view.tsx` that broke every
  cross-sheet formula, introduced by the round 1 fix. `verify:fast` was green:
  the frontend has no typecheck. After moving a symbol, compare `tsc` on the
  frontend with `main`. Also fixed: the column insert bound, the cost of finding
  the last cell, and the two-client tests, which CI never ran. Disputed: a bound
  on stored removals, since a write grant already allows as many cells.
- **Round 3:** five lenses passed, security blocked. The round 2 dispute was not
  accepted, so deletes now have a bound on stored entries. Moves got the bound
  that inserts have, and stored anchors are limited so every computed ID parses.
  The question of whether a peer's older clock could leave the cached order
  stale was checked in the SDK (the clock always advances) and has a test. These
  fixes have not been through another round: the limit is three.
- **After the switch:** two local reviews. One found that code from `main` reads
  a switched sheet as empty and saves that elsewhere; the other found that the
  REST API skipped the check added for it. When a guard goes on one writer, list
  every other writer that can take the same step.
