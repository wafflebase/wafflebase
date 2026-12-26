---
title: sparse-axis
target-version: 0.8.0
---

# Sparse Row and Column Axes

Status: **step 1 of the [rollout](#rollout)**. The code reads and edits sparse
worksheets, but nothing creates one yet, so far-out writes still freeze.

## Summary

`rowOrder` and `colOrder` hold one CRDT array entry for every row and column up
to the furthest one used. Typing one character at row 1,000,000 of an empty
sheet therefore creates 1,000,000 entries. In a benchmark of `YorkieStore.set`,
that write had not finished after about nine minutes.

This proposal stops storing untouched rows. An untouched row gets an ID computed
from its number (`r_1000000`). The document stores only what a user changed
about the order: inserted, moved and removed rows. A write then costs the same
at any row, and existing documents keep working without a data migration.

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
  // Listed rows: ones that existed before this change, and rows a user has
  // inserted or moved. Also which numbered rows were deleted. Each entry is an
  // axis token.
  rowOrder: string[];
  colOrder: string[];

  // Set once numbered IDs are in use. Absent means the dense rules apply.
  axisVersion?: 2;

  // everything else is unchanged
};
```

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

An entry in `rowOrder` is `<rowId>`, `<rowId>@<k>` or `-<from>-<to>`:

- `r3k9a` sits in the **listed prefix**, at the top, in array order. All
  entries in existing documents have this form.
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

Example: rows 1–3 predate this change, a row was inserted after `r_2`, and
`r_4` was deleted.

```text
rowOrder:    ["ra1b2", "rc3d4", "re5f6", "rnew1@2", "-4-4"]

Visual row:  1      2      3      4    5    6      7    8    ...
ID:          ra1b2  rc3d4  re5f6  r_1  r_2  rnew1  r_3  r_5  ...
```

Numbering starts after the listed prefix. In an existing 100-row document,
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
`getAxisCoverage()`. `ensureAxisOrder()` and `MaxAxisCoverage` stay for dense
worksheets until step 5. On a sparse worksheet every cell already has an anchor,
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

## Compatibility

### Existing documents

An existing `rowOrder` is already a valid listed prefix, so nothing is migrated.
Random IDs stay valid in cell keys, comment threads, form metadata and chat
links. The first write below the prefix uses a numbered ID and sets
`axisVersion: 2` in the same update.

A document that already has a long `rowOrder` keeps that size and load cost, but
stops growing. Old revisions also stay readable, because they have the same
shape without `axisVersion`.

### Old clients

This is the main risk. A client without this change does two harmful things on a
sparse document. Both were reproduced:

- **It hides cells.** It skips a cell whose row ID is not in `rowOrder`, so
  `r_5` is not shown. The data stays in the document.
- **It moves rows.** It appends random IDs up to the row it writes. Those join
  the listed prefix and push every numbered row down. In the test, one write to
  `A5` moved a cell from row 5 to row 10.

`axisVersion` cannot stop a client that does not know about it, so the rollout
has to.

### Rollout

1. **Read support.** Ship `AxisIndex` to the backend and frontend. Clients read
   sparse documents and follow sparse rules when `axisVersion` is 2, but never
   set it themselves. The frontend deploys on merge and the backend is pinned
   separately, so confirm both are live.
2. **Refuse old clients.** The frontend sends its axis version when it requests
   a Yorkie token, and the backend signs it into that token. The auth webhook
   can then refuse sheet writes from tokens without it. Leave time for open tabs
   to reload first, and use the webhook logs to see how many old clients remain.
3. **New worksheets.** Create new worksheets with `axisVersion: 2`.
4. **Existing worksheets.** Allow the first write below the prefix to switch a
   worksheet over. A build from step 1 still appends random IDs while it sees no
   `axisVersion`, so its write can overlap with the switch and shift rows. Raise
   the version the webhook requires before enabling this.
5. **Cleanup.** Remove the dense write path. Dense reading stays, because it is
   the listed prefix.

The webhook only runs where it is registered on the Yorkie project. A
self-hosted install without it has no protection from old tabs, so the release
notes must ask those operators to have users reload.

A refused client cannot save. It must show a "reload to keep editing" message,
which old builds do not have, so step 2 needs a long enough window before it is
enforced.

**Rollback:** steps 1 and 2 can be reverted freely. From step 3 on, never roll
back to a build older than step 1, or cells in numbered rows disappear from
view.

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
- Rendering, scrolling and undo at row 1,000,000 in a browser

## Alternatives Considered

| Alternative | Why not |
|---|---|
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
| An old client shifts rows in a sparse document | Refuse old clients before the first sparse write (steps 2 and 3) |
| A module keeps reading `rowOrder` directly and treats a token as an ID | `getRowOrder()` is gone. Add a lint rule limiting direct access to `axis-index.ts` and the axis writers before step 3 |
| Removal entries grow with many small deletions | Each entry is small. Measure before adding compaction, since merging entries would break undo |
| A cell is written while another user deletes its row | The cell is orphaned, as today. Restoring the row shows it again |
| Ordering bugs corrupt a sheet's layout | Keep the random-sequence test and the two-client cases as permanent tests before step 3 |

## Decisions

Settled 2026-12-26.

1. **Refusing old clients (step 2).** Enforce it. Waiting alone
   would accept that a tab left open can shift rows.
2. **Existing worksheets (step 4).** Switch them on the first write below the
   prefix, once new worksheets have run cleanly for one release. Until then,
   existing sheets still freeze on far-out writes.
3. **Removal over a concurrent move.** Removal wins. In a dense worksheet the
   move brings the row back, but blank.

## Test Plan

- Unit: `AxisIndex` lookups, token parsing, and range splitting around moved
  rows.
- Random sequences: compare with a plain array, with and without a listed
  prefix, on both axes.
- Two clients: the nine cases above, plus concurrent undo, in the existing
  `YORKIE_RPC_ADDR` tests.
- Compatibility: open fixtures from dense documents and old revisions, and check
  form bindings, comments and chat links.
- Cost: assert that a write at row 1,000,000 leaves `rowOrder` empty. This
  checks the cause without depending on timing.
- Browser: type, insert, delete, undo and comment at row 1,000,000.
