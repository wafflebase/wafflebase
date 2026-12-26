---
title: docs-collaboration
target-version: 0.2.0
---

# Docs Collaboration

> **Status (2026-05):** This document captures the original v0.2.0
> Yorkie integration — `YorkieDocStore` over `yorkie.Tree`, block-level
> `updateBlock` writes that replace whole blocks per edit. That model
> shipped and is still in the store interface, but the **editor no
> longer uses it for text edits**. Concurrent same-paragraph edits go
> through the character-level intent-preserving path described in
> [`docs-intent-preserving-edits.md`](docs-intent-preserving-edits.md)
> (Phases 1–8 shipped in v0.4.x). Read this doc for the tree node
> structure, snapshot/restore, and undo strategy; read intent-preserving
> for what actually happens on every keystroke today.

## Summary

Add real-time collaborative editing to the docs (document editor) package using
Yorkie's `Tree` CRDT. The docs editor currently uses an in-memory store
(`MemDocStore`); this design introduces a `YorkieDocStore` that uses
`yorkie.Tree` as the single source of truth and exposes it through the existing
`DocStore` interface.

## Goals / Non-Goals

### Goals

- Real-time collaborative text editing (insert, delete, split/merge blocks)
- Collaborative inline styling (bold, italic, underline, fontSize, etc.)
- Collaborative block styling (alignment, lineHeight, margins)
- Extensible tree structure for future block types (tables, lists, images)
- Local snapshot-based undo/redo as a first step

### Non-Goals (as originally scoped)

- ~~Presence / remote cursor display~~ — **since shipped**: peer carets and
  name labels via `packages/docs/src/view/peer-cursor.ts`, with live presence
  wiring in `packages/frontend/src/app/docs/docs-detail.tsx`.
- ~~Yorkie-based undo/redo~~ — **since shipped**: `YorkieDocStore` delegates
  undo/redo to Yorkie `doc.history` (see the Undo/Redo section below).
- Offline editing with sync (out of scope)
- Conflict resolution UI (Yorkie CRDT handles conflicts automatically)

## Proposal Details

### Approach: Tree as Single Source of Truth

`yorkie.Tree` is the only authoritative data store when `YorkieDocStore` is
active. The `Doc` class delegates all mutations through `DocStore` methods,
which translate to `yorkie.Tree` operations. Reading is done by traversing the
tree and building `Document` objects on demand.

This avoids dual-state synchronization (Document copy + Tree) and eliminates
the need for diffing or operation translation between two representations.

### yorkie.Tree Node Structure

The current `Document → Block → Inline` hierarchy maps directly to tree
element and text nodes:

```xml
<doc>
  <block id="abc123" type="paragraph" alignment="left" lineHeight="1.5">
    <inline bold="true" fontSize="14">Hello </inline>
    <inline italic="true">world</inline>
  </block>
  <block id="def456" type="paragraph">
    <inline>Second paragraph</inline>
  </block>
</doc>
```

- **`<doc>`** — Root element node.
- **`<block>`** — Paragraph element. Attributes carry `id`, `type`, and
  block-level style properties (`alignment`, `lineHeight`, `marginTop`,
  `marginBottom`, `textIndent`, `marginLeft`).
- **`<inline>`** — Styled text run element. Attributes carry inline style
  properties (`bold`, `italic`, `underline`, `strikethrough`, `fontSize`,
  `fontFamily`, `color`).
- **Text nodes** — Leaf nodes inside `<inline>` elements containing the actual
  character data.

#### Attribute encoding contract (block style)

Block-style attributes are **optional on the wire**. `BlockStyle` is a full
shape in the model, but the persisted attribute set is a partial: the v1
content `PUT` API accepts `style: {}`, and documents written before a field
existed simply lack it. So the writer emits an attribute only when it carries a
value the reader can invert — an alignment in
`{left, center, right, justify}`, and a *finite* number for each of
`lineHeight` / `marginTop` / `marginBottom` / `textIndent` / `marginLeft`. An
absent attribute means "unspecified" and reads back as `DEFAULT_BLOCK_STYLE`;
`header`/`footer` `marginFromEdge` follows the same rule with
`DEFAULT_HEADER_MARGIN_FROM_EDGE`. Symmetrically, the reader drops any
attribute the writer would not have emitted (`Number("undefined") → NaN`, an
unknown alignment) rather than passing it to `normalizeBlockStyle`, which is a
bare spread and would carry `NaN` straight into the layout engine.

Two writers encode this tree — the editor's `YorkieDocStore`
(`packages/frontend/src/app/docs/yorkie-doc-store.ts`) and the backend's
`docs-tree.ts` behind the v1 content REST endpoint — so the codec is a single
shared module, `@wafflebase/docs` `model/crdt-attrs.ts`
(`serializeBlockStyleAttrs` / `parseBlockStyleAttrs` /
`serializeMarginFromEdgeAttrs` / `parseMarginFromEdgeAttr`). Both sides import
it; neither keeps a copy, because a divergence would make one writer's output
unreadable by the other's reader.

Tables have since shipped as `type: 'table'` element nodes (including nested
tables) — see `packages/docs/src/model/document.ts` (`insertTable`,
`insertTableInCell`, `createTableBlock`) and [`docs-tables.md`](docs-tables.md).
Other future block types (`<list-item>`, `<image>`) follow the same pattern of
adding new element types alongside `<block>`.

### Doc Class Refactoring

The `Doc` class currently takes a `Document` object and mutates it directly.
It is refactored to take a `DocStore` and delegate all mutations through store
methods. `Doc` maintains a cached `Document` reference from `store.getDocument()`
for reads (e.g., `TextEditor` accessing `doc.document.blocks` for cursor
movement, word boundary detection). The cache is refreshed after mutations
and on remote changes.

**Before:**

```typescript
class Doc {
  constructor(public document: Document) {}

  insertText(pos, text) {
    const block = this.document.blocks.find(...);
    inline.text = inline.text.slice(0, offset) + text + ...;
  }
}
```

**After:**

```typescript
class Doc {
  private _document: Document;

  constructor(private store: DocStore) {
    this._document = store.getDocument();
  }

  /** Cached document for reads. Refreshed after mutations. */
  get document(): Document {
    return this._document;
  }

  /** Refresh cached document from store (called after mutations and remote changes). */
  refresh(): void {
    this._document = this.store.getDocument();
  }

  insertText(pos, text) {
    const block = this.store.getBlock(pos.blockId);
    // ... compute updated block (same logic)
    this.store.updateBlock(pos.blockId, updatedBlock);
    this.refresh();
  }

  splitBlock(blockId, offset) {
    const block = this.store.getBlock(blockId);
    // ... compute before/after inlines
    this.store.updateBlock(blockId, beforeBlock);
    this.store.insertBlock(blockIndex + 1, afterBlock);
    this.refresh();
  }

  mergeBlocks(blockId, nextBlockId) {
    const block = this.store.getBlock(blockId);
    const nextBlock = this.store.getBlock(nextBlockId);
    // ... merge inlines
    this.store.updateBlock(blockId, mergedBlock);
    this.store.deleteBlock(nextBlockId);
    this.refresh();
  }
}
```

This preserves the existing read pattern (`doc.document.blocks[i]`) used
throughout `TextEditor` while routing all writes through `DocStore`.

Affected mutation methods:
- `insertText()`, `deleteText()`, `deleteBackward()`
- `splitBlock()`, `mergeBlocks()`
- `applyInlineStyle()`, `applyBlockStyle()`
- `deleteRange()` (multi-block selection deletion)

### YorkieDocStore Implementation

Implements `DocStore` with `yorkie.Tree` as the backing store.

The Yorkie document root has a mixed schema:

```typescript
type YorkieDocsDocument = {
  content: yorkie.Tree;    // Document content (blocks/inlines/text)
  pageSetup?: PageSetup;   // Document-level metadata (JSON field)
};
```

#### Reading

- **`getDocument()`** — Traverses the tree root, converting element/text nodes
  to `Block[]` and constructing a `Document`. Results are cached with a dirty
  flag; unchanged trees return the cached copy. Both local and remote changes
  set `dirty = true` to invalidate the cache.
- **`getBlock(id)`** — Uses a `Map<string, TreeNode>` index of block IDs to
  tree nodes for O(1) lookup. The index is rebuilt when the cache is dirty.
  Converts the found tree node to a `Block`.

#### Writing

All write methods execute inside `doc.update((root) => { ... })` and set
`dirty = true` after mutation:

- **`updateBlock(id, block)`** — Finds the `<block>` element by `id`,
  replaces its children (inline nodes) and updates attributes.
- **`insertBlock(index, block)`** — Inserts a new `<block>` element with
  inline children at the given index position in the tree.
- **`deleteBlock(id)`** — Removes the `<block>` element from the tree.
- **`setDocument(doc)`** — Replaces the entire tree content. Used for
  initial document setup.
- **`replaceDocument(doc)`** — No-op on `YorkieDocStore`. The current
  `packages/docs/src/view/editor.ts` pattern of calling `replaceDocument()` after `Doc` mutations
  (via `syncToStore()`) is unnecessary when `Doc` already writes through
  the store. The `syncToStore()` call is removed from the editor.

#### Remote Change Detection

```typescript
doc.subscribe((event) => {
  if (event.type === 'remote-change') {
    this.dirty = true;
    this.onRemoteChange?.();
  }
});
```

The `onRemoteChange` callback triggers editor re-render. Since
`getDocument()` is dirty, the tree is re-traversed to produce an updated
`Document` for layout and painting.

#### PageSetup

Stored as a JSON field (`pageSetup`) on the Yorkie document root, separate
from the `content` tree. See the root schema above.

#### Undo/Redo

The production `YorkieDocStore` drives undo/redo through **Yorkie
`doc.history`** — `undo()`/`redo()`/`canUndo()`/`canRedo()` delegate to
`this.doc.history.undo()/redo()/canUndo()/canRedo()`
(`packages/frontend/src/app/docs/yorkie-doc-store.ts`). This gives
operation-level undo that respects concurrent edits, rather than restoring a
whole-document snapshot. (Shipped in PR #162, replacing the earlier
snapshot-based scheme.)

The in-package dev store `MemDocStore` still keeps a local snapshot undo
stack — fine for single-user local development, but the collaborative path is
the `doc.history` one described above. `DocStore.snapshot()` is therefore a
no-op on `YorkieDocStore`: it exists for `MemDocStore`, and every call site
that needs a checkpoint on both stores must keep calling it.

Because Yorkie takes one undo unit per `doc.update()`, an action needing two
store writes costs two Cmd+Z. `DocStore.batch(fn)` is the seam that folds
them: one top-level batch opens exactly one `doc.update` (an ambient root
parked in `activeRoot`, with every write routed through `withUpdate`), so N
writes commit as one Yorkie change and one `doc.history` entry. Nested
`batch()` calls short-circuit rather than opening a second update, which
Yorkie does not support — keyed on **`activeRoot`**, the same sentinel
`withUpdate` reads, and deliberately not on a depth counter. A counter would
still read "in a batch" during the SDK's post-updater work (the change push
and the synchronous `local-change` publish), which runs after the ambient
root is already gone; a subscriber re-entering `batch()` there would take the
fast path with no root and get one undo unit per write. `MemDocStore`, whose
undo unit is a checkpoint rather than an update, satisfies the same contract
with a depth counter plus a checkpoint opened up front and materialized by
the body's first write (see the `saveSnapshot()` rule below). The
architecture is `YorkieSlidesStore`'s — see
[slides-native-undo.md](../slides/slides-native-undo.md), whose sketch uses
the counter for both stores.

The contract both implementations enforce:

- One top-level `batch(fn)` = at most one undo unit; a batch that writes
  nothing pushes nothing and leaves redo history alone.
- Nested `batch()` calls do not nest undo units.
- `undo()` / `redo()` must not be called inside a batch.
- `setDocument()` must not be called inside a batch — **both** stores throw.
  It re-arms the undo floor, and `YorkieDocStore` can only read that floor
  once the batch's single `doc.update` has closed, so inside a batch the
  floor would land one unit low and the freshly loaded document itself would
  become undoable. `MemDocStore` throws for parity, so code written against
  the in-package store cannot pass there and fail under this one.
- Whether a partially applied batch is rolled back is store-specific:
  `YorkieDocStore` discards the whole update, `MemDocStore` does not.
  `Doc.batch()` therefore re-reads the store when the body throws, so the
  docs model never outlives writes the CRDT rejected.

Callers: the named-style redefinition entry points (`setDocStyles` /
`updateStyleToMatch` / `resetNamedStyle` / `resetAllNamedStyles`, whose
registry write triggers a second `dropStaleStyleOffAll` sweep), the link-run
writer, and — since issue #1045 — every selection-replacing edit, through
`TextEditor.withUndoUnit()`. All editing paths route their writes through
`withUpdate` instead of calling `doc.update` directly; a nested update inside
an open batch would split its undo unit.

**The toolbar's paths are covered too, one by one.** `withUndoUnit()` is a
`TextEditor` method, so it reaches only the keyboard and clipboard handlers;
the `EditorAPI` operations behind the toolbar buttons write once per selected
block through their own `forEachBlockInSelection` loops. Each of those loops
is batched directly — `doc.batch(...)` around the writes, `docStore.snapshot()`
left outside it, the same ordering the helper enforces: `applyBlockStyle`,
`toggleList`, `indent`, `outdent`, the two cell-rectangle writers
(`applyTableCellStyle`, and `insertLink`'s cell-range arm through
`applyStyleToCellRange`), and `FindReplaceState.replaceActive()` /
`replaceAll()`. Until they were, "Tab is one undo unit but the
Increase-indent button is a hundred" was the shipped behaviour: the same
action on the same selection got a different verdict depending on which
control the user reached for, and past the 50-entry cap the button destroyed
content the key did not.

`insertLink`'s third selection shape — a **plain** cross-block range, which
is what ⌘K over a select-all reaches, since `linkRunCoveringRange` matches
only within one block — is batched for the same reason, with a smaller
consequence: what the cap strands there is an `href` on the earliest blocks,
and a stranded link is repairable by selecting the range and using Remove
link. It is the same defect one severity down, not equivalent data loss.

What is *not* fixed is the duplication underneath. `indent` / `outdent` /
`toggleList` exist three times — `editor.ts`'s `EditorAPI`, `TextEditor`, and
`text-box-editor.ts` — with the same `MAX_LIST_LEVEL` and `INDENT_STEP`, so
the batching shape is now written in each rather than once, and a future
change to the undo-unit rule has to be made three times. Routing the
`EditorAPI` copies through the `TextEditor` ones is not behaviour-preserving
(`TextEditor.toggleList()` acts on the caret's block where the `EditorAPI`
one acts on the whole selection, and `textEditor` is absent on a read-only
mount), so unifying them is its own change. Tracked in issue #1048.

The block-*type* half of that duplication is now shared:
`packages/docs/src/model/block-commands.ts` holds the per-block loops for
`setBlockType` (`setBlocksType`), `toggleList` (`toggleBlocksList`) and the
heading chord's toggle-off test (`allBlocksAtHeadingLevel`). All three
copies call it over their own selection walker inside their own undo unit,
so a multi-block selection gets the same verdict from the keyboard and the
toolbar in the docs editor and in a text box alike. `indent` / `outdent`
remain triplicated.

##### One user action, one undo unit

`deleteSelection()` removes a multi-block selection with one store write per
block. Outside a batch that is one undo unit per block, and the cost is not
merely a granularity annoyance: Yorkie caps the undo stack at 50 entries
(`MaxUndoRedoStackDepth`) and `pushUndo` `shift()`s the **oldest** entry once
it is full. Select-all + type on a 100-paragraph document cost ~102 units, so
the entries dropped first were the ones holding the tail of the document —
and because the delete runs backwards, more than half the content became
unrecoverable by any number of Cmd+Z presses (issue #1045).

`TextEditor.withUndoUnit(fn)` runs `fn` inside `Doc.batch()`.
`deleteSelection()` wraps itself in one, so every call site is at most one
unit; the composite actions — typing, the programmatic `insertText`, paste,
Enter, page break, the Hangul syllable commit — wrap the delete together with
the writes that follow, and the nested batch short-circuits so the pair is
still one unit. Two rules the helper enforces:

- **The paint stays outside the batch**, the same rule
  `withNamedStyleChange` follows. Interior `requestRender()` calls are held
  and replayed once after the outermost unit commits, including after a
  throw, so the screen always shows what the store really holds. The
  **layout is not held with it**: a held render still calls the host's
  `requestLayoutRefresh()` (`recomputeLayout({ keepDirty: true })` in
  `view/editor.ts`),
  because the remainder of the unit reads `getLayout()` — `blockParentMap`,
  which `isInCell` / `getCellInfo` and therefore the paste path branch on,
  and wrap affinity. Hosts whose own `requestRender` is already asynchronous
  (the slides text-box editor rAF-schedules it) leave the seam unwired; they
  never had a fresh mid-action layout to lose.

  `keepDirty` exists because that mid-unit pass is now the *second* layout
  pass of the same edit, and the two must not both be full-document ones.
  `recomputeLayout` ends by clearing `dirtyBlockIds`, and `computeLayout`
  only consults its incremental cache while that set is non-null — so an
  ordinary call here would leave the deferred paint re-measuring the whole
  document on every batched edit, keystrokes included. The option puts the
  set back (an `undefined` one, i.e. a requested full recompute, restores as
  *empty*: the pass just run rebuilt every cache entry), so the paint's pass
  stays incremental. It is an option on the layout owner rather than a
  wrapper in the seam so that the rule about when the cache may be consulted
  lives in one place — beside the `dirtyBlockIds` assignment it is the
  exception to.
- **`saveSnapshot()` is called before the unit opens, never inside it.** On
  `MemDocStore` it is just a checkpoint, but on `YorkieDocStore` it also
  flushes the *pre-edit* caret and selection into presence, which is what
  Yorkie records as the reverse of the change's `addToHistory` set. Inside an
  open batch `skipNonHistoryPresence()` drops that write, so batching it
  would silently make undo restore the *post*-edit caret.

  That ordering has to cost nothing on either store. On `YorkieDocStore` it
  is free — `snapshot()` is a no-op there. On `MemDocStore` it is what forced
  the store's one real design decision: **the write, not `snapshot()`, is
  what costs an undo unit and what drops redo.** `snapshot()` *records* a
  checkpoint (`pendingSnapshot`); the first mutator that follows
  (`willWrite()`, called by every one of them) pushes it onto the undo stack
  and clears redo. `batch()` opens a checkpoint the same way and adopts a
  pending one rather than recording a second, identical one — which is
  precisely the `saveSnapshot(); withUndoUnit(…)` shape, and pushing twice
  there would cost a dead Cmd+Z on every batched edit in a slides text box or
  the demo app. `link-run.ts` solves the same collision the other way (it
  snapshots *inside* its batch) because it has no pre-edit presence to flush.

  Deferring is not only about the collision. A checkpoint holds exactly the
  current document, so until something is written it is a Cmd+Z that changes
  nothing — and an action that snapshots and then writes nothing is ordinary
  (the indent button with every list item already at `MAX_LIST_LEVEL`, a
  Replace All with no matches). Pushed eagerly, that action cost the user a
  dead Cmd+Z and then, because redo survives, a dead Cmd+Shift+Z after it,
  leaving the real redo entry one press further away than it looked.
  `YorkieDocStore` answers "nothing to undo" there by construction, and
  deferring is what makes this store agree. `undo()` / `redo()` discard a
  pending checkpoint, since they are the only other things that move the
  document and a checkpoint of the state being left cannot be the "before" of
  what comes next.

  Adoption is a loan, not a transfer: a batch only ever gives back a
  checkpoint it opened **itself**. An adopted one belongs to the
  `saveSnapshot()` before it, and that snapshot covers the whole action —
  including writes the caller makes *after* the unit closes, which is exactly
  the shape of `handleBackspace` / `handleDelete` (snapshot,
  `deleteSelection()`, then more writes when it returns false). Reclaiming it
  because the unit itself wrote nothing would leave those trailing writes
  unundoable.

  `MemSlidesStore.batch()` is **not** the same shape, though the two stores
  agree on what a user sees. That store has no `snapshot()` seam at all — its
  mutators `requireBatch()`, so a write outside a batch is an error rather
  than an undo unit — which leaves it no ordering to reconcile: it pushes
  unconditionally and clears redo inside `batch()`. The shared contract is the
  list above, not the implementation.

##### The undo floor is an entry, not a depth

`setDocument()` re-arms an undo floor so users cannot undo past the initial
document load. It used to record the stack's *length*, and `canUndo()`
compared the current length against it. Once the 50-entry cap starts dropping
entries from the bottom — the floor's own entries first — that comparison
stops describing the same boundary, and undo stopped one press early per
dropped entry, stranding edits still on the stack.

`YorkieDocStore` therefore holds the floor by the **identity** of the stack's
top entry at load time (`undoFloorMark`) and asks where it is now. An entry
that has itself been dropped is simply not found, which is exactly the "the
floor is gone, so everything left is above it" answer a depth cannot give.

### Data Flow

#### Local Edit

```
User types
  → TextEditor.handleInput()
  → store.snapshot()
  → Doc.insertText(pos, text)
    → store.updateBlock(id, updatedBlock)
      → YorkieDocStore: doc.update() → tree.edit()
  → editor.render()
    → store.getDocument()  // tree traversal → Document (cached)
    → computeLayout() → paint()
```

#### Remote Change

```
Other client edits
  → Yorkie server propagates ops
  → yorkie.Tree auto-updated
  → doc.subscribe() → dirty = true → onRemoteChange()
  → editor.render()
    → store.getDocument()  // dirty → re-traverse tree
    → computeLayout() → paint()
```

### Editor Integration

- **`initialize(container, store?, theme?, readOnly?, options?)`** — `store` is
  optional and defaults to a new `MemDocStore()`; the collaborative caller
  passes a `YorkieDocStore`. `options` is how it opens (`viewMode`, `reading`),
  see [document-zoom.md](../document-zoom.md), "Docs on a phone".
- **`Doc`** — Created with the store: `new Doc(store)`.
- **`syncToStore()` removed** — No longer needed since `Doc` writes through
  the store directly. `replaceDocument()` calls are removed from the editor.
- **Remote change handler** — On `onRemoteChange`, call `doc.refresh()` to
  update the cached document, then re-render.
- **Unchanged**: `TextEditor`, `Layout`, `Pagination`, `DocCanvas`, `Cursor`,
  `Selection` — the rendering and input pipeline is unaffected.

Impact is confined to three areas: `Doc`, `DocStore`/`YorkieDocStore`, and
editor initialization.

### MemDocStore Compatibility

`MemDocStore` continues to work unchanged for tests and offline use:
- It maintains its own `Document` in memory.
- `getBlock()`, `updateBlock()`, `insertBlock()`, `deleteBlock()` operate on
  the internal `Document.blocks` array.
- Snapshot-based undo/redo remains as-is.

The `Doc` class works identically with either store implementation since it
only calls `DocStore` interface methods.

### Concurrent Block Operations

Block IDs must be globally unique (nanoid with sufficient entropy). When two
users simultaneously split the same block or one splits while another deletes,
Yorkie's Tree CRDT resolves conflicts automatically. The resulting block order
is determined by Yorkie's merge semantics.

## Risks and Mitigation

| Risk | Mitigation |
|------|------------|
| `getDocument()` tree traversal cost on large docs | Dirty-flag cache; only re-traverse on actual changes. Incremental layout (dirty block tracking) already minimizes downstream cost. |
| `getBlock(id)` O(n) scan per call on hot path | `Map<string, TreeNode>` index rebuilt on dirty; O(1) lookup. |
| Local snapshot undo overwrites concurrent users' changes | **Resolved.** `YorkieDocStore` delegates undo/redo to Yorkie `doc.history` unconditionally (`snapshot()` is a no-op there), so undo applies the reverse ops of the local client's last change and leaves a peer's concurrent edit intact. Snapshot undo survives only in `MemDocStore`, which is single-client by construction. See the Undo/Redo section above. |
| `yorkie.Tree` API constraints (edit by path vs index) | Prototype key operations early to validate API fit. |
| Doc refactoring breaks existing tests | MemDocStore preserves identical behavior; tests update constructor only. |
