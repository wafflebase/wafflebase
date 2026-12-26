# TODO — Sheets sparse axis

Design doc: [sparse-axis.md](../../design/sheets/sparse-axis.md)

Typing at row 1,000,000 freezes the tab, because `rowOrder` stores one CRDT
entry per row up to the furthest one used. Introduced by `a62a39611` (#29).

## Design

- [x] Find the cause and measure it
- [x] List the code that reads or writes the axis
- [x] Prototype the sparse model: random sequences, two clients, cost
- [x] Reproduce what an old client does to a sparse document
- [x] Write the design doc
- [x] Settle the three open decisions in the design doc

## Implementation

- [x] Step 1: `AxisIndex` and read support in the engine, frontend and backend
- [ ] Lint rule against reading `rowOrder` / `colOrder` directly (before step 3)
- [ ] The editor refuses an insert that pushes data off the grid, as the REST
      API does (before step 3)
- [ ] Step 2: axis version in the Yorkie token; webhook refuses old clients
- [ ] Step 3: new worksheets use the sparse axis
- [ ] Step 4: existing worksheets switch on the first write below the prefix
- [ ] Step 5: remove the dense write path

## Review

### Step 1

Nothing sets `axisVersion`, so no document changes format and the freeze at row
1,000,000 is still there. It goes away with steps 3 and 4.

- Two clients on a real Yorkie server: the nine cases in the design doc, two
  first deletions at once, and undoing one of two identical deletions.
- A dense sheet with 20,000 rows, before and after (median of three runs):
  selecting a cell 1.5 ms to 0.014 ms, undo 6.9 ms to 2.3 ms. Cell writes, grid
  reads, inserts, deletes and moves did not change measurably.
- `yorkie-concurrency.test.ts`, which only runs with a server, has 13 failures.
  The same 13 fail without this change.
