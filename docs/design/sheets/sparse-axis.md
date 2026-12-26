---
title: sparse-axis
target-version: 0.8.0
---

# Sparse Row and Column Axes

Status: **shipped**. A worksheet becomes sparse on its first write more than
10,000 rows or columns past the ones it lists, once every open tab can read it. Every other worksheet stays
dense, exactly as before.

## Summary

In a dense worksheet, `rowOrder` and `colOrder` hold one CRDT array entry for every row and column up
to the furthest one used. Typing one character at row 1,000,000 of an empty
sheet therefore creates 1,000,000 entries. In a benchmark of `YorkieStore.set`,
that write had not finished after about nine minutes.

A sparse worksheet does not store untouched rows. An untouched row gets an ID computed
from its number (`r_1000000`). The document stores only what a user changed
about the order: inserted, moved and removed rows. A write then costs the same
at any row, and no cell key changes when a worksheet switches.

Columns work the same way. This document says "row" for both.

### Goals

- Writing a cell adds no axis entries, at any row.
- Inserting or moving rows adds entries for those rows only, wherever they are.
- Deleting a contiguous range of untouched rows adds one entry.
- Concurrent writes to empty space stay in the cells the users chose.
- Existing documents, comment anchors, form bindings and chat links stay valid
  without rewriting stored data.

### Non-Goals

- Re-keying or compacting documents that already have a long `rowOrder`.
- Moving index-keyed metadata (`rowHeights`, `rowStyles`, merges, filters,
  freeze panes) to stable IDs. See [collaboration.md](collaboration.md).
- Changing the 1,000,000 × 18,278 grid.
- Capping far-out writes in the editor as a stopgap.

## Current Behavior

`a62a39611` (#29, 2026-03-14) moved cells from coordinate keys (`A5`) to
`rowId|colId` keys, so a row insert no longer rewrites every cell below it.
Position comes from an ID's index in `rowOrder`, so row N needs N entries.

Time for the first write to an empty sheet, `YorkieStore` on a detached
document, SDK 0.7.34:

| Row | First write | Document size (live) |
|---|---|---|
| 1,000 | 0.06 s | 0.04 MB |
| 10,000 | 0.5 s | 0.3 MB |
| 100,000 | 14 s | 3.4 MB |
| 200,000 | 37 s | 6.8 MB |
| 1,000,000 | stopped after about 9 min | about 34 MB (extrapolated) |

A faster loop would not be enough. The extrapolated size is well over the 10 MB
document cap, so the write would probably be refused by the server. That refusal
has not been tested.

### Concurrent writes land in the wrong cell

The dense axis also misplaces data today. If two users write below the used area
at the same time, each client appends its own IDs for the same rows. The merge
keeps both sets. Measured with two clients on a real Yorkie server:

| Concurrent edits on an empty sheet | Dense (today) | Sparse prototype |
|---|---|---|
| A writes `A5`, B writes `A9` | `A9=b`, **`B14=a`** | `A5=a`, `A9=b` |
| A and B both write `A5` | `A5=b`, **`B10=a`** | `A5=b` (last writer wins) |

Both clients converge, but on a sheet where one user's value has moved.
Computed IDs remove the cause: both clients use the same ID for the same row.

## Proposed Model

### Stored shape

```typescript
type Worksheet = {
  axisVersion?: 2;      // set on a sparse worksheet, absent on a dense one

  // Sparse only. Listed rows: ones that existed before the switch, and rows a
  // user has inserted or moved. Also which numbered rows were deleted. Each
  // entry is an axis token.
  rowAxis?: string[];
  colAxis?: string[];

  // Dense: the row IDs in order. Sparse: `{}`, see "Old clients".
  rowOrder: string[] | {};
  colOrder: string[] | {};

  // everything else is unchanged
};
```

The type of `rowOrder` makes reading it directly a compile error in the engine
and the backend. Read it through `AxisIndex` or `storedAxisOrder`.

### Row IDs

| Kind | Example | Created by |
|---|---|---|
| Random | `r3k9a` | Inserting a row, and every row in existing documents |
| Numbered | `r_5` | Nobody. It is computed, so it is never stored until a cell, comment or move refers to it |

Cell keys keep the form `rowId|colId`, for example `r_1000000|c_1`.

`_` is not in the random-ID alphabet (`a-z0-9`), so the two kinds cannot
collide. It is safe in a URL. `.` was rejected because Yorkie operation paths
use it as a separator and undo selection parses those paths.

### Axis tokens

An entry in `rowAxis` is `<rowId>`, `<rowId>@<k>` or `-<from>-<to>`:

- `r3k9a` sits in the **listed prefix**, at the top, in array order. All
  entries copied from a dense order have this form.
- `r3k9a@19999` sits directly after numbered row 19999. Rows that share an
  anchor keep their array order.
- `-4-6` says numbered rows 4 to 6 were deleted. It is not a row, and its place
  in the array means nothing.

Deletions are kept in the array rather than in a record of their own, because
the array always exists. A record would be created by the first deletion, and if
two users each made their first deletion at once, one record would replace the
other and its rows would come back.

The anchor describes placement only. The ID is the part before `@`, so moving a
row changes its token but not its cells, comments or links.

### Reading the order

```text
1. Listed rows without an anchor, in array order.
2. For k = 1, 2, 3, ...
     a. Numbered row k, unless it is removed or has its own token.
     b. Rows anchored at k, in array order.
```

Three rules settle concurrent results:

- **Repeated ID:** the first token wins.
- **Removed and moved:** removal wins.
- **Anchor removed or moved away:** the slot keeps its place, so rows anchored
  there stay put.

Numbered rows never run out. Deleting rows brings later ones up, and the grid
size only limits what is displayed.

Example: rows 1–3 predate the switch, a row was inserted after `r_2`, and
`r_4` was deleted.

```text
rowAxis:     ["ra1b2", "rc3d4", "re5f6", "rnew1@2", "-4-4"]

Visual row:  1      2      3      4    5    6      7    8    ...
ID:          ra1b2  rc3d4  re5f6  r_1  r_2  rnew1  r_3  r_5  ...
```

Numbering starts after the listed prefix. In a worksheet that had 100 rows,
visual row 101 is `r_1`.

### Editing

| Edit | Stored change |
|---|---|
| Write a cell | The cell only |
| Insert after a prefix row, or at the top | Random IDs without an anchor, as today |
| Insert after numbered row k | `<new>@k`, before other rows anchored at k |
| Insert after a row anchored at k | `<new>@k`, directly after that row's token |
| Delete a listed row | Remove its token, as today |
| Delete numbered rows | One `-<from>-<to>` entry per contiguous range |
| Delete a numbered row that was moved | Remove its token and add a removal entry |
| Move rows | Remove any existing tokens, then insert tokens at the destination |

A removal range must not cover a numbered row that has moved elsewhere, or
that row would disappear too. The writer splits the range around it.

Each deletion adds its own entries. If two users delete the same rows and one
undoes it, the other deletion still applies.

Moving *n* rows costs *n* tokens. This matches today's cost, so the REST API
keeps its cap on `count` for moves.

### Reading and writing through one index

About a dozen modules read `rowOrder` directly or copy it with `getRowOrder()`.
They now use one class in `packages/sheets/src/model/workbook/axis-index.ts`:

```typescript
class AxisIndex {
  static from(ws: WorksheetGridShape, axis: Axis): AxisIndex;
  idAt(index: number): string | undefined;    // undefined past a dense end
  indexOf(id: string): number | undefined;    // undefined when deleted
}
```

It keeps sorted breakpoints with running totals. With E tokens and removals,
building takes O(E log E) and each lookup O(log E). `YorkieStore` caches it
for the document state it was read from, identified by Yorkie's lamport clock.
After a change that may touch the order it reads again, and keeps the same
object when the order is the same.

`Store.getAxisIndex(axis)` replaces `getRowOrder()`, `getColOrder()` and
`getAxisCoverage()`. `ensureAxisOrder()` stays for dense
worksheets. On a sparse worksheet every cell already has an anchor,
so neither applies. This resolves all three cases listed in
[axis-id-selection.md](axis-id-selection.md#what-this-does-not-bound) for sparse
worksheets.

### Affected code

| Area | Change |
|---|---|
| `worksheet-grid.ts`, `worksheet-axis.ts` | Resolve through `AxisIndex`; write tokens and removals |
| `anchor-conversion.ts`, `comment/anchor.ts` | Take an index in place of order arrays |
| `sheet.ts`, `worksheet.ts`, `gridcanvas.ts`, `overlay.ts` | Stop copying the order on each render |
| `undo-selection.ts` | Compare sparse axes by index |
| `memory.ts`, `readonly.ts`, `yorkie-store.ts` | Implement `getAxisIndex` |
| `sheet-view.tsx`, `chat-anchor.ts`, `document-detail.tsx` | Resolve anchors through the index |
| Backend cells, comments, structure and style controllers | Same. A sparse insert is refused when it would push data off the grid |
| `form-sheet.ts` | Resolve `headerRowId` and column IDs through the index |
| `seed-templates.ts` | Normalize IDs by resolved position |

Formula evaluation and sorting do not change. Both work on visual coordinates,
and sorting rewrites cell values, not the order.

## Switching a worksheet

`coverAxis` runs before every write that needs row N. If N is at most
`MaxAxisCoverage` (10,000) past the last listed row, it adds the missing IDs, as
it always did. Past that, `makeWorksheetSparse` switches the worksheet: it copies
the order to `rowAxis` / `colAxis`, replaces `rowOrder` / `colOrder` with `{}`,
and sets `axisVersion`. Every row keeps its ID.

Copying the order happens once: 0.08 s for 10,000 listed rows, 1 s for 100,000.

The limit keeps the format away from ordinary sheets. Those behave as before,
including for old clients, and adding 10,000 IDs is still quick.

**The REST API never switches a worksheet.** It cannot see which tabs are open,
and it already limits how far one request may extend a dense sheet. It reads and
writes sheets that are already sparse.

**Size.** Yorkie counts the replaced order until it is collected, so the switch
briefly adds to the document's size. In a test, a sheet with 55,000 rows went
over the 10 MB limit when 10,001 rows were pasted into it, where a dense sheet
would have needed about 9.1 MB.

**Undo.** `YorkieStore` switches in a change of its own, ahead of the write, and
then clears the undo stack. So does every client that receives the switch. An
older undo step acts on the replaced order: undoing a row insert would move the
formulas back but leave the row. Undoing the switch itself would strand every
cell written since. The far-out write itself can be undone.

### Old clients

Tabs left open run old code, and the backend is deployed separately from the
frontend. Two rules protect a sparse worksheet from them.

**No switch while an old tab is open.** Each tab publishes `readsSparseAxis` in
its presence. If any peer with a user name lacks it, the write lists every row,
as slowly as before, and the worksheet stays dense until that tab is gone.

This is needed because old code reads a sparse worksheet as empty cells. An old
tab on another sheet with `=S!A1` would then save 0 as that formula's value. It
would also save an empty pivot, or a filter that hides every row. Making its
reads throw would not help: the formula evaluator stores a caught error as the
value.

**Old writes fail.** An old client that treated a sparse order as a dense one
would append random IDs and push every numbered row down. In a test, one write
to `A5` moved a cell from row 5 to row 10. That is why the order moves to new
fields: old code starts every cell, row and column write with
`new Set(rowOrder)`, `rowOrder.forEach` or `rowOrder.splice`, and each throws on
`{}` before anything is written.

What remains:

- **An old tab that was offline during the switch**, such as on a sleeping
  laptop, is not in the presence list. When it returns it can save the wrong
  formula, pivot, filter or range style values described above. Cells are safe.
  Formula values are recalculated the next time a current tab opens the sheet.
- **An old backend** answers writes to a switched worksheet with an error, reads
  its cells as empty, and reports a delete or clear that did nothing as done. It
  recalculates no formulas, so it saves nothing wrong.

### Writes that overlap the switch

- **Two users switch at once.** One order wins. When both copied the same rows,
  both writes stay where they were made. If one had just added *n* rows that the
  other had not seen, the other's far-out cell can land *n* rows lower. A row
  that the losing user inserts after switching, but before syncing, is lost.
- **A user adds rows while another switches.** Edits to rows that were already
  there are kept. A row that a client added to the dense order without having
  seen the switch is lost, and its cells stay in the document but are not shown.
  The window is one sync, or longer for a client that is offline.

### Existing documents

Nothing is migrated. A worksheet that already lists many rows keeps that size
and load cost, but stops growing. Old revisions stay readable.

**Rollback:** a build without this change cannot open a switched worksheet. Fix
forward instead of reverting.

## Evidence

The model was tested with a throwaway prototype that is not in the repository.
It used `#` where this document uses `_`. That does not affect ordering.

**Ordering.** 400 random sequences of 25 inserts, deletes and moves, half of
them starting from a listed prefix, matched a plain array after all 10,000
steps. The run included 1,747 multi-row range removals, 212 of which had to
split around a moved row.

**Concurrency.** Nine cases ran on two real Yorkie clients, on both models. All
converged. The two write cases are above; these are the rest:

| Case (rows 1–10 filled) | Dense (today) | Sparse prototype |
|---|---|---|
| Insert at 3 / insert at 7 | Both rows land where intended | Same |
| Insert at 5 / insert at 5 | Both rows are kept | Same |
| Insert at 3 / edit row 8 | The edit follows its row to 9 | Same |
| Delete 3–5 / delete 4–6 | Rows 3–6 are removed | Same |
| Delete 5 / insert at 6 | The new row sits between 4 and 6 | Same |
| Move 2 before 9 / move 2 before 6 | **The row's ID is listed twice** | One move wins |
| Move 2 before 9 / delete 2 | **A blank row is left behind** | The row is deleted |

**Cost** on a detached document:

| Operation | Dense | Sparse |
|---|---|---|
| Write one cell at row 1,000,000 | over 9 min | 0.1 ms |
| Insert a row at 1,000,000 | not measured | 0.1 ms |
| Fill 10,000 rows, one column | 0.29 s, 1.3 MB | 0.09 s, 1.0 MB |
| Fill 50,000 rows, one column | 5.7 s, 6.6 MB | 1.6 s, 4.9 MB |

The sparse rows measure the stored operation, not a full editor write.

**Not tested yet:**

- Three or more clients, and concurrent undo
- `AxisIndex` speed with many tokens

## Alternatives Considered

| Alternative | Why not |
|---|---|
| Refuse old clients in the auth webhook | Runs only where the webhook is registered, needs a waiting period, and shifts rows if the order of deployment slips |
| Create every new worksheet sparse | Exposes every new sheet to old tabs, for no gain below 10,000 rows |
| Set a flag and keep the order in `rowOrder` | Rows added during the switch survive, but an old client then shifts rows |
| Assign the whole array at once | About 3.6 times faster at 50,000 rows, but the document is just as large |
| Refuse writes far below the data | Stops the freeze, but those cells become unusable and concurrent writes still move |
| Return to coordinate keys | Restores the insert and delete conflicts that #29 fixed |
| Store blank runs in `rowOrder` (`gap:999999`) | Two users splitting one run each add both halves, so the blank rows double |
| Runs of numbered rows in `rowOrder` | Repeats can be dropped, but a concurrent insert can end up after the whole run |
| Add numbered rows to `rowOrder` when first needed | Inserting at row 40,000 would still add 40,000 entries |
| Convert existing documents to numbered IDs | Rewrites every cell key and breaks IDs held in comments, forms and chat links |

## Risks and Mitigation

| Risk | Mitigation |
|---|---|
| An old client shifts rows in a sparse document | The order moves to new fields, so its cell, row and column writes throw |
| An old tab saves values read from a sparse sheet as empty | No switch while one is open. One that was offline can still do it |
| A module keeps reading `rowOrder` directly | Its type is not an array, so the engine and the backend do not compile. The frontend has no typecheck lane |
| Removal entries grow with many small deletions | Each entry is small. Measure before adding compaction, since merging entries would break undo |
| A cell is written while another user deletes its row | The cell is orphaned, as today. Restoring the row shows it again |
| Ordering bugs corrupt a sheet's layout | The random-sequence test and the two-client cases are permanent tests |

## Decisions

Settled 2026-12-26.

1. **When to switch.** On the first write past the growth limit, new and existing
   worksheets alike.
2. **Old clients.** No switch while an old tab is open, and an old write to a
   switched worksheet fails. This replaces the staged rollout and the webhook check planned at first.
3. **Removal over a concurrent move.** Removal wins. In a dense worksheet the
   move brings the row back, but blank.
4. **Inserts that push data off the grid.** Refused, in the editor and the REST
   API.

## Test Plan

- Unit: `AxisIndex` lookups, token parsing, and range splitting around moved
  rows.
- Random sequences: compare with a plain array, with and without a listed
  prefix, on both axes.
- Two clients: the nine cases above, plus concurrent undo, in the existing
  `YORKIE_RPC_ADDR` tests.
- Compatibility: open fixtures from dense documents and old revisions, and check
  form bindings, comments and chat links.
- Cost: assert that a write at row 1,000,000 leaves `rowAxis` empty. This
  checks the cause without depending on timing.
- Browser: type, insert, delete and undo at row 1,000,000. In Chrome, on a local
  Yorkie server, typing there took 14 ms with no frame over 20 ms.
