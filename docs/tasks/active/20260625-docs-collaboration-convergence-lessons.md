# Docs Collaboration Convergence — Lessons

Split out from the docs-comments follow-up. Capture findings here as each
convergence bug is diagnosed and fixed.

## Inherited context

- The bugs were surfaced, not caused, by the comments integration lane.
  They live in the docs Tree-editing path (intent-preserving edits),
  independent of comments anchoring.
- The lane keeps them visible via `{ skip: KNOWN_BUG }` rather than
  deletion — green CI without hiding the failures.

## Findings

### Table cells: attributes nobody edited were re-sent

Tree attributes resolve last-writer-wins per key. `applyCellStyle` serialized
the whole merged cell, so a background change also re-sent `colSpan` and every
other style, and undid a peer's concurrent change to them. An attribute write
must carry only the keys the user changed.

The `rowHeights` case always converged. Its assertion expected `undefined`
where the JSON clone in `getDocument()` yields `null`. Read the failure before
trusting the skip label.

### Split / merge: moved text is a copy, not the same text

`splitBlock` deletes the tail and inserts a new block holding a copy;
`mergeBlock` deletes the second block and inserts copies of its inlines. The
copies are new CRDT nodes with no link to the originals, so:

- split + split: both clients copy the shared tail, and it appears twice;
- merge + insert: the insert lands in the deleted block and disappears;
- split + delete: the delete hits the originals, the copy survives.

No ordering of these two edits fixes that. It needs the native Tree
split/merge, where the nodes keep their identity.

Probed on `@yorkie-js/sdk` 0.7.34 with two raw clients: native
`editByPath(..., undefined, 2)` for split and a cross-boundary `editByPath`
for merge converge with the right text in all three cases. What still blocks
them is undo:

- undo of a merge recreates the second block with the *first* block's
  attributes, so its id is lost and two blocks share one id;
- undo of a split after a peer deleted text across the split point does not
  rejoin the blocks, and also leaves a duplicate id; redo then adds a stray
  empty block;
- two splits at the same offset leave an empty block sharing the other's id.

Block ids address every edit in the store, so a duplicate id sends later edits
to the wrong block. Either Yorkie restores the attributes on undo, or the store
repairs ids afterwards; decide that before switching.

### Review log

- Table-cell fix, round 1: the panel could not run (no Claude login in the
  cloud container), so an independent reviewer agent read the diff. No
  blocking findings; one wording nit in the todo file, fixed.
