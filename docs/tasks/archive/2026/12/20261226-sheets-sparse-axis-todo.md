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
- [x] Move the sparse order to new fields, so old clients fail instead of
      shifting rows
- [x] Switch a worksheet on its first write past the growth limit
- [x] Do not switch while a tab with older code is open
- [x] Keep the switch out of undo, and drop undo steps from before it
- [x] The editor refuses an insert that pushes data off the grid
- [x] Type `rowOrder` / `colOrder` so that a direct read does not compile
- [x] Type, insert, delete and undo at row 1,000,000 in a browser

The webhook check and the staged rollout were dropped: see "Decisions" in the
design doc.

## Review

### Step 1

Read and edit support, before anything created a sparse worksheet.

- Two clients on a real Yorkie server: the nine cases in the design doc, two
  first deletions at once, and undoing one of two identical deletions.
- A dense sheet with 20,000 rows, before and after (median of three runs):
  selecting a cell 1.5 ms to 0.014 ms, undo 6.9 ms to 2.3 ms. Cell writes, grid
  reads, inserts, deletes and moves did not change measurably.
- `yorkie-concurrency.test.ts`, which only runs with a server, has 13 failures.
  The same 13 fail without this change.

### The switch

- Typing at row 1,000,000 in Chrome on a local Yorkie server: 14 ms, longest
  frame 18 ms. Before, the write had not finished after 590 s.
- The cell, row and column writes of `main` were run against a switched
  document. They throw and change nothing. Its reads return empty cells, which it
  can save elsewhere, so an open old tab blocks the switch.
- Two clients: both switch at once, and one edits while the other switches.
- `=SUM(A1:A1000000)` takes about 3 s on dense and sparse sheets alike. Not
  changed here.
