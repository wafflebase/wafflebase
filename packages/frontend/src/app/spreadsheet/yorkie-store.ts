import type { Document } from "@yorkie-js/react";
import {
  CellIndex,
  findEdgeWithIndex,
  toSref,
  parseRef,
  expandUnboundedRanges,
  extractReferences,
  toSrefs,
  getWorksheetCell,
  getWorksheetEntries,
  getWorksheetKeys,
  isCrossSheetRef,
  cloneConditionalFormatRule,
  normalizeConditionalFormatRule,
  cloneDataValidationRule,
  normalizeDataValidationRule,
  cloneRangeStylePatch,
  normalizeRangeStylePatch,
  writeWorksheetCell,
  safeWorksheetRecordEntries,
  safeWorksheetRecordKeys,
  createThread,
  addReply,
  mergeBudgetAdmits,
  mergeBudgetOf,
  resolveUndoSelection,
  AxisIndex,
  ensureWorksheetExtent,
  isSparseWorksheet,
  storedAxisOrder,
} from "@wafflebase/sheets";
import type {
  Store,
  Grid,
  Cell,
  CellStyle,
  CellAnchor,
  RangeAnchor,
  FilterCondition,
  FilterState,
  HiddenState,
  PivotTableDefinition,
  Ref,
  Sref,
  Range,
  Direction,
  Axis,
  ConditionalFormatRule,
  DataValidationRule,
  RangeStylePatch,
  MergeSpan,
  Comment,
  CommentAnchor,
  CommentAuthor,
  Thread,
  UndoOperation,
  UndoResult,
  UndoTabSnapshot,
  WorksheetAxes,
} from "@wafflebase/sheets";
import type { SpreadsheetDocument, Worksheet } from "@/types/worksheet";
import type { UserPresence } from "@/types/users";
import { makeRoomFor } from "./axis-format";
import {
  normalizeStoredCell,
  applyWorksheetMove,
  applyWorksheetShift,
  shiftCrossTabDataRanges,
  moveCrossTabDataRanges,
} from "@wafflebase/sheets";
import { randomUuid } from "@wafflebase/core/uuid";
import {
  applyAddThread,
  applyAddReply,
  applyEditComment,
  applyDeleteComment,
  applyResolveThread,
  copyThread,
} from "./yorkie-worksheet-comments";
import {
  planCommentWrite,
  updateWithCommentNotifications,
  type CommentNotifyContext,
} from "@/components/comments/notify";

/** Worksheet fields that decide the order of its rows and columns. */
const AxisFields = new Set([
  "rowOrder",
  "colOrder",
  "rowAxis",
  "colAxis",
  "axisVersion",
]);

/**
 * Whether an operation certainly leaves the axes of `tabId` alone: it is
 * inside that worksheet, under a field that has no say in the order. Anything
 * else, such as replacing the whole worksheet, answers false.
 */
function sparesAxes(op: { path: string; key?: string }, tabId: string): boolean {
  const sheet = `$.sheets.${tabId}`;
  if (op.path === sheet) return !!op.key && !AxisFields.has(op.key);
  if (!op.path.startsWith(`${sheet}.`)) return false;
  return !AxisFields.has(op.path.slice(sheet.length + 1).split(".", 1)[0]);
}

/**
 * Whether a change made an existing worksheet sparse. A tab that is created
 * sparse, such as a duplicate, does not count.
 */
function switchesAxisFormat(
  operations: ReadonlyArray<{ path: string; key?: string }>,
): boolean {
  return operations.some(
    ({ path, key }) =>
      key === "axisVersion" &&
      !operations.some(
        (op) => op.path === "$.sheets" && path === `$.sheets.${op.key}`,
      ),
  );
}

function sameAxisOrder(a: AxisIndex, b: AxisIndex): boolean {
  if (a.sparse !== b.sparse || a.length !== b.length) return false;
  if (!a.sparse) {
    for (let i = 1; i <= a.length; i++) {
      if (a.idAt(i) !== b.idAt(i)) return false;
    }
    return true;
  }
  // Between the starts of two stretches both sides count up together.
  const starts = a.segmentStarts();
  const others = b.segmentStarts();
  return (
    starts.length === others.length &&
    starts.every((at, i) => at === others[i] && a.idAt(at) === b.idAt(at))
  );
}

/** An axis index and the document state it is known to match. */
type CachedAxis = { index: AxisIndex; root: object; lamport: bigint };

export class YorkieStore implements Store {
  private doc: Document<SpreadsheetDocument, UserPresence>;
  private tabId: string;
  private readOnly: boolean;
  private cellIndex: CellIndex = new CellIndex();
  private dirty = true;
  private axisCache: Partial<Record<Axis, CachedAxis>> = {};

  // Batch state: when non-null, mutations are buffered instead of immediately
  // flushed to doc.update(). endBatch() flushes all ops in a single update.
  private batchOverlay: Map<Sref, Cell | null> | null = null;
  private batchOps: Array<(root: SpreadsheetDocument) => void> | null = null;
  // The merge writes this batch has queued — a span it will store, or null for
  // one it will drop. Read by {@link projectedMerges}, which budgets a new
  // block against the map the batch is building rather than the one on disk.
  private batchMerges: Map<Sref, MergeSpan | null> | null = null;

  /**
   * `readOnly` silences the three writes the grid makes without the user ever
   * running an editing command: the mount-time presence seed below,
   * {@link updateSelection} (every cursor move) and {@link ensureAxisOrder}
   * (which grows `rowOrder`/`colOrder` in the CRDT *root* from that same
   * selection path). All three are `doc.update()`s, so the next `PushPull`
   * carries them with verb `rw` — which the Yorkie auth webhook, enforcing by
   * default, refuses for a share-link `viewer`, wedging the viewer's own sync
   * the moment they open the sheet or press an arrow key. The engine's own
   * `readOnly` bounds the editing commands, not the selection publish, so the
   * gate has to be here. Matches `board-view`'s selection presence,
   * `slides-view`'s broadcast, `pdf-collab`'s `activePage` and
   * `readOnlyNoteStore`'s `setLocalSelection`.
   *
   * Reads are untouched: `getPresences` still renders peer cursors, so a
   * viewer sees the collaborators they cannot announce themselves to.
   */
  constructor(
    doc: Document<SpreadsheetDocument, UserPresence>,
    tabId: string,
    readOnly = false,
  ) {
    this.doc = doc;
    this.tabId = tabId;
    this.readOnly = readOnly;

    // Keep presence aligned with the currently opened tab so peer cursors can
    // be scoped to that tab.
    if (!this.readOnly) {
      this.doc.update((_, p) => {
        p.set({ activeTabId: this.tabId });
      });
    }

    // Mark index as dirty on remote changes so it gets rebuilt lazily.
    // `snapshot` is a distinct event from `remote-change`: a client catching
    // up past the server's snapshot threshold gets the whole root replaced
    // and no `remote-change`, so it has to drop the index too.
    doc.subscribe((e) => {
      // Undo steps from before the switch act on the order it replaced: undoing
      // a row insert would move the formulas back but leave the row. Undoing
      // the switch itself would strand every cell written since.
      if (
        (e.type === "remote-change" || e.type === "local-change") &&
        switchesAxisFormat(e.value.operations)
      ) {
        this.doc.clearHistory();
      }
      if (e.type === "remote-change" || e.type === "snapshot") {
        this.dirty = true;
      } else if (e.type === "local-change") {
        this.keepAxisIndexes(e.value);
      }
    });
  }

  private getSheet(): Worksheet {
    return this.doc.getRoot().sheets[this.tabId];
  }

  private worksheetKeys(ws: Worksheet): Sref[] {
    return getWorksheetKeys(ws, this.cachedSparseAxes(ws));
  }

  private worksheetEntries(ws: Worksheet): Array<[Sref, Cell]> {
    return getWorksheetEntries(ws, this.cachedSparseAxes(ws));
  }

  /**
   * The cached axes of this store's worksheet, to resolve cells with. A dense
   * worksheet needs none. A cell write takes them before its `doc.update`:
   * they do not see what an update that edits the order has changed so far.
   */
  private cachedSparseAxes(
    ws: Worksheet = this.getSheet(),
  ): WorksheetAxes | undefined {
    if (!ws || !isSparseWorksheet(ws)) return undefined;
    return {
      rows: this.getAxisIndex("row"),
      cols: this.getAxisIndex("column"),
    };
  }

  private makeRoomFor(row: number, col: number): void {
    makeRoomFor(this.doc, this.tabId, row, col);
  }

  private makeRoomForCells(cells: Iterable<[Sref, Cell | null]>): void {
    let row = 0;
    let col = 0;
    for (const [sref, cell] of cells) {
      // Clearing a cell needs no row.
      if (!cell || !this.normalizeCell(cell)) continue;
      const ref = parseRef(sref);
      row = Math.max(row, ref.r);
      col = Math.max(col, ref.c);
    }
    this.makeRoomFor(row, col);
  }

  private makeRoomForAxis(axis: Axis, length: number): void {
    this.makeRoomFor(
      axis === "row" ? length : 0,
      axis === "column" ? length : 0,
    );
  }

  private getWorksheetCell(
    ws: Worksheet,
    ref: Ref,
    axes?: WorksheetAxes,
  ): Cell | undefined {
    return getWorksheetCell(ws, ref, axes);
  }

  private setWorksheetCell(
    ws: Worksheet,
    ref: Ref,
    cell: Cell | undefined,
    axes?: WorksheetAxes,
  ): void {
    writeWorksheetCell(ws, ref, cell, axes);
  }

  private toPlainString(value: unknown): string {
    if (typeof value === "string") return value;
    if (value === null || value === undefined) return "";
    if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
    if (typeof value === "object") {
      const withValue = value as { value?: unknown; toJSON?: () => unknown };
      if (withValue.value !== undefined && withValue.value !== value) {
        return this.toPlainString(withValue.value);
      }
      if (typeof withValue.toJSON === "function") {
        try {
          const jsonValue = withValue.toJSON.call(value);
          if (jsonValue !== value) {
            return this.toPlainString(jsonValue);
          }
        } catch {
          // Ignore and fall back to generic string conversion.
        }
      }
    }
    return String(value);
  }

  private normalizeFilterCondition(condition: FilterCondition): FilterCondition {
    const normalized: FilterCondition = { op: condition.op };
    if (condition.value !== undefined) {
      normalized.value = this.toPlainString(condition.value);
    }
    if (condition.values !== undefined) {
      normalized.values = condition.values.map((value) =>
        this.toPlainString(value),
      );
    }
    return normalized;
  }

  private toWorksheetFilterState(state: FilterState): NonNullable<Worksheet["filter"]> {
    return {
      startRow: state.range[0].r,
      endRow: state.range[1].r,
      startCol: state.range[0].c,
      endCol: state.range[1].c,
      columns: Object.fromEntries(
        Object.entries(state.columns).map(([key, condition]) => [
          key,
          this.normalizeFilterCondition(condition),
        ]),
      ),
      hiddenRows: [...state.hiddenRows],
    };
  }

  private fromWorksheetFilterState(
    state: Worksheet["filter"] | undefined,
  ): FilterState | undefined {
    if (!state) return undefined;
    return {
      range: [
        { r: state.startRow, c: state.startCol },
        { r: state.endRow, c: state.endCol },
      ],
      columns: Object.fromEntries(
        Object.entries(state.columns || {}).map(([key, condition]) => [
          key,
          this.normalizeFilterCondition(condition as FilterCondition),
        ]),
      ),
      hiddenRows: [...(state.hiddenRows || [])],
    };
  }

  private ensureIndex(): void {
    if (!this.dirty) return;

    const ws = this.getSheet();
    const entries: Array<[number, number]> = [];
    for (const sref of this.worksheetKeys(ws)) {
      const ref = parseRef(sref);
      entries.push([ref.r, ref.c]);
    }
    this.cellIndex.rebuild(entries);
    this.dirty = false;
  }

  /**
   * Normalizes a cell before persistence: drops empty values, formulas and
   * styles, and returns null when nothing meaningful is left. Delegates to
   * the engine so this store and the structural edits that rewrite cells
   * agree on what a stored cell looks like.
   */
  private normalizeCell(cell: Cell): Cell | null {
    return normalizeStoredCell(cell);
  }

  /**
   * `set` method sets the value of a cell.
   */
  async set(ref: Ref, value: Cell): Promise<void> {
    const sref = toSref(ref);
    const normalized = this.normalizeCell(value);

    if (this.batchOverlay) {
      if (normalized) {
        this.batchOverlay.set(sref, normalized);
        if (!this.dirty) {
          this.cellIndex.add(ref.r, ref.c);
        }
      } else {
        this.batchOverlay.set(sref, null);
        if (!this.dirty) {
          this.cellIndex.remove(ref.r, ref.c);
        }
      }
      return;
    }

    if (!normalized) {
      await this.delete(ref);
      return;
    }

    const tabId = this.tabId;
    this.makeRoomFor(ref.r, ref.c);
    const axes = this.cachedSparseAxes();
    this.doc.update((root) => {
      this.setWorksheetCell(root.sheets[tabId], ref, normalized, axes);
    });
    if (!this.dirty) {
      this.cellIndex.add(ref.r, ref.c);
    }
  }

  /**
   * `get` method gets the value of a cell.
   */
  async get(ref: Ref): Promise<Cell | undefined> {
    const sref = toSref(ref);
    if (this.batchOverlay && this.batchOverlay.has(sref)) {
      const val = this.batchOverlay.get(sref);
      return val === null ? undefined : val;
    }
    const ws = this.getSheet();
    return this.getWorksheetCell(ws, ref, this.cachedSparseAxes(ws));
  }

  /**
   * `has` method checks if a cell exists.
   */
  async has(ref: Ref): Promise<boolean> {
    const sref = toSref(ref);
    if (this.batchOverlay && this.batchOverlay.has(sref)) {
      return this.batchOverlay.get(sref) !== null;
    }
    const ws = this.getSheet();
    return (
      this.getWorksheetCell(ws, ref, this.cachedSparseAxes(ws)) !== undefined
    );
  }

  /**
   * `delete` method deletes a cell.
   */
  async delete(ref: Ref): Promise<boolean> {
    const sref = toSref(ref);
    if (this.batchOverlay) {
      // Check if cell exists (in overlay or document)
      let exists = false;
      if (this.batchOverlay.has(sref)) {
        exists = this.batchOverlay.get(sref) !== null;
      } else {
        const ws = this.getSheet();
        exists =
          this.getWorksheetCell(ws, ref, this.cachedSparseAxes(ws)) !==
          undefined;
      }
      if (!exists) return false;

      this.batchOverlay.set(sref, null);
      if (!this.dirty) {
        this.cellIndex.remove(ref.r, ref.c);
      }
      return true;
    }

    let deleted = false;
    const tabId = this.tabId;
    const axes = this.cachedSparseAxes();
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      if (this.getWorksheetCell(ws, ref, axes) !== undefined) {
        this.setWorksheetCell(ws, ref, undefined, axes);
        deleted = true;
      }
    });
    if (deleted && !this.dirty) {
      this.cellIndex.remove(ref.r, ref.c);
    }
    return deleted;
  }

  /**
   * `deleteRange` method deletes all cells within the given range in a single transaction.
   */
  async deleteRange(range: Range): Promise<Set<Sref>> {
    this.ensureIndex();

    const cellsToDelete = Array.from(this.cellIndex.cellsInRange(range));
    const deleted = new Set<Sref>();

    if (this.batchOverlay) {
      for (const [row, col] of cellsToDelete) {
        const sref = toSref({ r: row, c: col });
        // Skip cells already deleted in overlay
        if (
          this.batchOverlay.has(sref) &&
          this.batchOverlay.get(sref) === null
        ) {
          continue;
        }
        this.batchOverlay.set(sref, null);
        deleted.add(sref);
      }
      for (const [row, col] of cellsToDelete) {
        this.cellIndex.remove(row, col);
      }
      return deleted;
    }

    const tabId = this.tabId;
    const axes = this.cachedSparseAxes();
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      for (const [row, col] of cellsToDelete) {
        const ref = { r: row, c: col };
        this.setWorksheetCell(ws, ref, undefined, axes);
        deleted.add(toSref(ref));
      }
    });

    for (const [row, col] of cellsToDelete) {
      this.cellIndex.remove(row, col);
    }

    return deleted;
  }

  /**
   * `setGrid` method sets the grid.
   */
  async setGrid(grid: Grid): Promise<void> {
    if (this.batchOverlay) {
      for (const [sref, cell] of grid) {
        const ref = parseRef(sref);
        const normalized = this.normalizeCell(cell);
        if (normalized) {
          this.batchOverlay.set(sref, normalized);
          if (!this.dirty) {
            this.cellIndex.add(ref.r, ref.c);
          }
        } else {
          this.batchOverlay.set(sref, null);
          if (!this.dirty) {
            this.cellIndex.remove(ref.r, ref.c);
          }
        }
      }
      return;
    }

    const tabId = this.tabId;
    this.makeRoomForCells(grid);
    const axes = this.cachedSparseAxes();
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      for (const [sref, cell] of grid) {
        const ref = parseRef(sref);
        const normalized = this.normalizeCell(cell);
        if (normalized) {
          this.setWorksheetCell(ws, ref, normalized, axes);
        } else {
          this.setWorksheetCell(ws, ref, undefined, axes);
        }
      }
    });
    if (!this.dirty) {
      for (const [sref, cell] of grid) {
        const ref = parseRef(sref);
        if (this.normalizeCell(cell)) {
          this.cellIndex.add(ref.r, ref.c);
        } else {
          this.cellIndex.remove(ref.r, ref.c);
        }
      }
    }
  }

  /**
   * `getGrid` method gets the grid.
   */
  async getGrid(range: Range): Promise<Grid> {
    this.ensureIndex();

    const ws = this.getSheet();
    const axes = this.cachedSparseAxes(ws);
    const grid: Grid = new Map();

    for (const [row, col] of this.cellIndex.cellsInRange(range)) {
      const sref = toSref({ r: row, c: col });
      if (this.batchOverlay && this.batchOverlay.has(sref)) {
        const val = this.batchOverlay.get(sref);
        if (val !== null) {
          grid.set(sref, val);
        }
        continue;
      }
      const value = this.getWorksheetCell(ws, { r: row, c: col }, axes);
      if (value !== undefined) {
        grid.set(sref, value);
      }
    }

    return grid;
  }

  /**
   * `findEdge` method finds the edge of the grid.
   * Style-only cells are excluded from navigation.
   */
  async findEdge(
    ref: Ref,
    direction: Direction,
    dimension: Range,
  ): Promise<Ref> {
    this.ensureIndex();
    const ws = this.getSheet();
    const axes = this.cachedSparseAxes(ws);
    return findEdgeWithIndex(
      this.cellIndex,
      ref,
      direction,
      dimension,
      (r, c) => {
        const cell = this.getWorksheetCell(ws, { r, c }, axes);
        return cell !== undefined && (!!cell.v || !!cell.f);
      },
    );
  }

  async shiftCells(axis: Axis, index: number, count: number): Promise<void> {
    const tabId = this.tabId;
    const applyShift = (root: SpreadsheetDocument) => {
      applyWorksheetShift({
        ws: root.sheets[tabId],
        axis,
        index,
        count,
        normalizeCell: this.normalizeCell.bind(this),
      });
      shiftCrossTabDataRanges(root.sheets, tabId, axis, index, count);
    };
    if (count > 0) this.makeRoomForAxis(axis, index - 1);

    if (this.batchOps) {
      this.batchOps.push(applyShift);
      this.dirty = true;
      return;
    }

    this.doc.update((root) => {
      applyShift(root);
    });

    this.dirty = true;
  }

  async moveCells(
    axis: Axis,
    srcIndex: number,
    count: number,
    dstIndex: number,
  ): Promise<void> {
    const tabId = this.tabId;
    const applyMove = (root: SpreadsheetDocument) => {
      applyWorksheetMove({
        ws: root.sheets[tabId],
        axis,
        srcIndex,
        count,
        dstIndex,
        normalizeCell: this.normalizeCell.bind(this),
      });
      moveCrossTabDataRanges(root.sheets, tabId, axis, srcIndex, count, dstIndex);
    };
    this.makeRoomForAxis(axis, Math.max(srcIndex + count - 1, dstIndex - 1));

    if (this.batchOps) {
      this.batchOps.push(applyMove);
      this.dirty = true;
      return;
    }

    this.doc.update((root) => {
      applyMove(root);
    });

    this.dirty = true;
  }

  async getFormulaGrid(): Promise<Map<Sref, Cell>> {
    const grid = new Map<Sref, Cell>();
    const ws = this.getSheet();
    for (const [sref, cell] of this.worksheetEntries(ws)) {
      if (cell.f) {
        grid.set(sref, cell as Cell);
      }
    }
    return grid;
  }

  async buildDependantsMap(
    srefs: Iterable<Sref>,
  ): Promise<Map<Sref, Set<Sref>>> {
    void srefs;
    this.ensureIndex();
    const dependantsMap = new Map<Sref, Set<Sref>>();
    const ws = this.getSheet();
    const bounds = this.cellIndex.bounds();

    if (this.batchOverlay) {
      // Iterate document cells, skipping those deleted in overlay
      for (const [sref, cell] of this.worksheetEntries(ws)) {
        if (this.batchOverlay.has(sref)) continue;
        if (!cell.f) continue;
        for (const r of toSrefs(
          extractReferences(expandUnboundedRanges(cell.f, bounds)),
        )) {
          if (isCrossSheetRef(r)) continue;
          if (!dependantsMap.has(r)) dependantsMap.set(r, new Set());
          dependantsMap.get(r)!.add(sref);
        }
      }
      // Iterate overlay cells (skip deleted ones)
      for (const [sref, cell] of this.batchOverlay) {
        if (cell === null || !cell.f) continue;
        for (const r of toSrefs(
          extractReferences(expandUnboundedRanges(cell.f, bounds)),
        )) {
          if (isCrossSheetRef(r)) continue;
          if (!dependantsMap.has(r)) dependantsMap.set(r, new Set());
          dependantsMap.get(r)!.add(sref);
        }
      }
      return dependantsMap;
    }

    for (const [sref, cell] of this.worksheetEntries(ws)) {
      if (!cell.f) {
        continue;
      }

      for (const r of toSrefs(
        extractReferences(expandUnboundedRanges(cell.f, bounds)),
      )) {
        if (isCrossSheetRef(r)) continue;
        if (!dependantsMap.has(r)) {
          dependantsMap.set(r, new Set());
        }
        dependantsMap.get(r)!.add(sref);
      }
    }
    return dependantsMap;
  }

  async getUsedBounds(): Promise<Range | undefined> {
    this.ensureIndex();
    return this.cellIndex.bounds();
  }

  async setDimensionSize(
    axis: Axis,
    index: number,
    size: number,
  ): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        const map =
          axis === "row"
            ? root.sheets[tabId].rowHeights
            : root.sheets[tabId].colWidths;
        map[String(index)] = size;
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      const map =
        axis === "row"
          ? root.sheets[tabId].rowHeights
          : root.sheets[tabId].colWidths;
      map[String(index)] = size;
    });
  }

  async clearDimensionSize(axis: Axis, index: number): Promise<void> {
    const tabId = this.tabId;
    const mutate = (root: SpreadsheetDocument) => {
      // A worksheet written before the map existed has none, the same case
      // `getDimensionSizes` guards on reading it back.
      const map =
        axis === "row"
          ? root.sheets[tabId].rowHeights
          : root.sheets[tabId].colWidths;
      if (!map) return;
      delete map[String(index)];
    };

    if (this.batchOps) {
      this.batchOps.push(mutate);
      return;
    }

    this.doc.update(mutate);
  }

  async getDimensionSizes(axis: Axis): Promise<Map<number, number>> {
    const ws = this.getSheet();
    const obj = axis === "row" ? ws.rowHeights : ws.colWidths;
    const result = new Map<number, number>();
    if (obj) {
      for (const [key, value] of safeWorksheetRecordEntries(obj)) {
        // Keys are 1-based positions. Skip anything else (an axis id an
        // older forms build wrote): a NaN index breaks the whole layout.
        const index = Number(key);
        if (Number.isInteger(index) && index > 0) result.set(index, value);
      }
    }
    return result;
  }

  updateSelection(
    activeCell: CellAnchor | null,
    ranges: RangeAnchor[],
    activeCellRef: Ref,
  ) {
    // A read-only mount announces nothing — see the constructor.
    if (this.readOnly) return;

    // Always emit the legacy activeCell Sref so peer cursors render even
    // when activeCell sits beyond axis-ID coverage (e.g. after Cmd+Down on
    // an empty sheet). Emit `selection` only when an anchor is available.
    this.doc.update((_, p) => {
      p.set({
        selection: activeCell ? { activeCell, ranges } : undefined,
        activeCell: toSref(activeCellRef),
        activeTabId: this.tabId,
      });
    });
  }

  /**
   * The cached index is only returned for the document state it was checked
   * against. Yorkie's lamport clock advances with every change to the root,
   * local or remote, and not with presence, so a cursor move costs nothing.
   * After any other change the order is read again and compared, which keeps
   * the same object when it did not change. Checking here rather than dropping
   * the cache from an event means a subscriber that runs before this store's
   * own still gets the current order.
   */
  getAxisIndex(axis: Axis): AxisIndex {
    const root = this.doc.getRootObject();
    const lamport = this.doc.getChangeID().getLamport();
    const cached = this.axisCache[axis];
    if (cached && cached.root === root && cached.lamport === lamport) {
      return cached.index;
    }

    const ws = this.getSheet();
    let index = ws ? AxisIndex.from(ws, axis) : AxisIndex.dense(axis);
    if (cached && sameAxisOrder(cached.index, index)) index = cached.index;
    this.axisCache[axis] = { index, root, lamport };
    return index;
  }

  /**
   * Carries the cached indexes over a local change that leaves the axes alone,
   * so typing in a long sheet does not read its order again. Only when that
   * change is the single step between the state they match and the current one;
   * otherwise {@link getAxisIndex} finds them outdated and checks.
   */
  private keepAxisIndexes(change: {
    clientSeq: number;
    operations: ReadonlyArray<{ path: string }>;
  }): void {
    const id = this.doc.getChangeID();
    if (change.clientSeq !== id.getClientSeq()) return;

    const root = this.doc.getRootObject();
    const lamport = id.getLamport();
    const behind = Object.values(this.axisCache).filter(
      (cached) =>
        cached.root === root && cached.lamport + BigInt(1) === lamport,
    );
    if (behind.length === 0) return;
    if (!change.operations.every((op) => sparesAxes(op, this.tabId))) return;
    for (const cached of behind) cached.lamport = lamport;
  }

  ensureAxisOrder(minRows: number, minCols: number): void {
    // Growing the axis is a write to the document root, not presence, and it
    // is reached from the selection path — so on a read-only mount it is both
    // a write a viewer must not make and one the webhook would refuse.
    if (this.readOnly) return;

    // Most calls need nothing new — every arrow key re-publishes the
    // selection. Bail before `doc.update`, whose `new Set(rowOrder)` below
    // would otherwise walk the whole axis on each keystroke.
    // `length` on a Yorkie array is O(1).
    const current = this.getSheet();
    if (current && isSparseWorksheet(current)) return;
    if (
      current &&
      (storedAxisOrder(current, "row")?.length ?? 0) >= minRows &&
      (storedAxisOrder(current, "column")?.length ?? 0) >= minCols
    ) {
      return;
    }

    this.doc.update((root) => {
      const ws = root.sheets[this.tabId];
      if (ws) ensureWorksheetExtent(ws, { r: minRows, c: minCols });
    });
  }

  getPresences(): Array<{ clientID: string; presence: UserPresence }> {
    return this.doc
      .getOthersPresences()
      .filter((data) => data.presence?.activeTabId === this.tabId);
  }

  async setColumnStyle(col: number, style: CellStyle): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        if (!root.sheets[tabId].colStyles) {
          root.sheets[tabId].colStyles = {};
        }
        root.sheets[tabId].colStyles[String(col)] = style;
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      if (!root.sheets[tabId].colStyles) {
        root.sheets[tabId].colStyles = {};
      }
      root.sheets[tabId].colStyles[String(col)] = style;
    });
  }

  async getColumnStyles(): Promise<Map<number, CellStyle>> {
    const ws = this.getSheet();
    const result = new Map<number, CellStyle>();
    if (ws.colStyles) {
      for (const [key, value] of safeWorksheetRecordEntries(ws.colStyles)) {
        result.set(Number(key), value);
      }
    }
    return result;
  }

  async setRowStyle(row: number, style: CellStyle): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        if (!root.sheets[tabId].rowStyles) {
          root.sheets[tabId].rowStyles = {};
        }
        root.sheets[tabId].rowStyles[String(row)] = style;
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      if (!root.sheets[tabId].rowStyles) {
        root.sheets[tabId].rowStyles = {};
      }
      root.sheets[tabId].rowStyles[String(row)] = style;
    });
  }

  async getRowStyles(): Promise<Map<number, CellStyle>> {
    const ws = this.getSheet();
    const result = new Map<number, CellStyle>();
    if (ws.rowStyles) {
      for (const [key, value] of safeWorksheetRecordEntries(ws.rowStyles)) {
        result.set(Number(key), value);
      }
    }
    return result;
  }

  async setSheetStyle(style: CellStyle): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        root.sheets[tabId].sheetStyle = style;
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      root.sheets[tabId].sheetStyle = style;
    });
  }

  async getSheetStyle(): Promise<CellStyle | undefined> {
    const ws = this.getSheet();
    return ws.sheetStyle ? { ...ws.sheetStyle } : undefined;
  }

  async addRangeStyle(patch: RangeStylePatch): Promise<void> {
    const normalized = normalizeRangeStylePatch(patch);
    if (!normalized) {
      return;
    }

    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        if (!root.sheets[tabId].rangeStyles) {
          root.sheets[tabId].rangeStyles = [];
        }
        root.sheets[tabId].rangeStyles.push(cloneRangeStylePatch(normalized));
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      if (!root.sheets[tabId].rangeStyles) {
        root.sheets[tabId].rangeStyles = [];
      }
      root.sheets[tabId].rangeStyles.push(cloneRangeStylePatch(normalized));
    });
  }

  async setRangeStyles(patches: RangeStylePatch[]): Promise<void> {
    const normalized = patches
      .map((patch) => normalizeRangeStylePatch(patch))
      .filter((patch): patch is RangeStylePatch => !!patch)
      .map((patch) => cloneRangeStylePatch(patch));

    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        if (normalized.length === 0) {
          delete root.sheets[tabId].rangeStyles;
          return;
        }
        root.sheets[tabId].rangeStyles = normalized.map((patch) =>
          cloneRangeStylePatch(patch),
        );
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      if (normalized.length === 0) {
        delete root.sheets[tabId].rangeStyles;
        return;
      }
      root.sheets[tabId].rangeStyles = normalized.map((patch) =>
        cloneRangeStylePatch(patch),
      );
    });
  }

  async getRangeStyles(): Promise<RangeStylePatch[]> {
    const ws = this.getSheet();
    if (!ws.rangeStyles || ws.rangeStyles.length === 0) {
      return [];
    }
    return (ws.rangeStyles as RangeStylePatch[]).map((patch) =>
      cloneRangeStylePatch(patch),
    );
  }

  async setConditionalFormats(rules: ConditionalFormatRule[]): Promise<void> {
    const normalized = rules
      .map((rule) => normalizeConditionalFormatRule(rule))
      .filter((rule): rule is ConditionalFormatRule => !!rule)
      .map((rule) => cloneConditionalFormatRule(rule));

    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        if (normalized.length === 0) {
          delete root.sheets[tabId].conditionalFormats;
          return;
        }
        root.sheets[tabId].conditionalFormats = normalized.map((rule) =>
          cloneConditionalFormatRule(rule),
        );
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      if (normalized.length === 0) {
        delete root.sheets[tabId].conditionalFormats;
        return;
      }
      root.sheets[tabId].conditionalFormats = normalized.map((rule) =>
        cloneConditionalFormatRule(rule),
      );
    });
  }

  async getConditionalFormats(): Promise<ConditionalFormatRule[]> {
    const ws = this.getSheet();
    if (!ws.conditionalFormats || ws.conditionalFormats.length === 0) {
      return [];
    }
    return (ws.conditionalFormats as ConditionalFormatRule[]).map((rule) =>
      cloneConditionalFormatRule(rule),
    );
  }

  async setDataValidations(rules: DataValidationRule[]): Promise<void> {
    const normalized = rules
      .map((rule) => normalizeDataValidationRule(rule))
      .filter((rule): rule is DataValidationRule => !!rule)
      .map((rule) => cloneDataValidationRule(rule));

    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        if (normalized.length === 0) {
          delete root.sheets[tabId].dataValidations;
          return;
        }
        root.sheets[tabId].dataValidations = normalized.map((rule) =>
          cloneDataValidationRule(rule),
        );
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      if (normalized.length === 0) {
        delete root.sheets[tabId].dataValidations;
        return;
      }
      root.sheets[tabId].dataValidations = normalized.map((rule) =>
        cloneDataValidationRule(rule),
      );
    });
  }

  async getDataValidations(): Promise<DataValidationRule[]> {
    const ws = this.getSheet();
    if (!ws.dataValidations || ws.dataValidations.length === 0) {
      return [];
    }
    return (ws.dataValidations as DataValidationRule[]).map((rule) =>
      cloneDataValidationRule(rule),
    );
  }

  /**
   * `projectedMerges` is the worksheet's merge map as this batch will leave it:
   * what the document holds now, with the blocks the batch has already queued
   * written over it. A paste is the one gesture that queues many blocks in one
   * update, and the document does not carry them until `endBatch` flushes, so
   * without the overlay each of them would be budgeted against the same
   * starting map and the batch could overspend.
   */
  private projectedMerges(): Map<Sref, MergeSpan> {
    const merges = new Map<Sref, MergeSpan>(
      safeWorksheetRecordEntries(this.getSheet().merges ?? {}) as Array<
        [Sref, MergeSpan]
      >,
    );
    if (this.batchMerges) {
      for (const [sref, span] of this.batchMerges) {
        if (span) {
          merges.set(sref, span);
        } else {
          merges.delete(sref);
        }
      }
    }
    return merges;
  }

  /**
   * `setMerge` stores one merged block, bounded by the same merge budget every
   * other writer of this field spends — `Sheet.canMergeSelection` before the
   * toolbar gesture, the XLSX importer per `mergeCell`, the v1 API for a whole
   * `PUT merges` body. The engine refuses first, so this is the floor under a
   * path that reaches the CRDT directly: without it the cap would be a rule the
   * REST client obeys and the editor does not, which is how an API caller ends
   * up locked out of a document the editor was allowed to grow.
   *
   * The budget is spent at call time rather than inside the queued update, so
   * the refusal can be *returned*: a caller that mirrors the merge map in
   * memory has to learn that the block was dropped, and a closure running at
   * flush time has nobody left to tell. Its cost is one walk of a map this very
   * check keeps under `MaxMergeEntries`.
   */
  async setMerge(anchor: Ref, span: MergeSpan): Promise<boolean> {
    const tabId = this.tabId;
    const sref = toSref(anchor);

    // Budget the map without whatever this anchor holds today: re-anchoring an
    // existing block spends its span, it does not add to it.
    const projected = this.projectedMerges();
    const others: MergeSpan[] = [];
    for (const [key, existing] of projected) {
      if (key !== sref) others.push(existing);
    }
    if (!mergeBudgetAdmits(mergeBudgetOf(others), [span])) {
      return false;
    }

    const stored: MergeSpan = { ...span };
    const write = (root: SpreadsheetDocument) => {
      const ws = root.sheets[tabId];
      if (!ws.merges) {
        ws.merges = {};
      }
      ws.merges[sref] = { ...stored };
    };

    if (this.batchOps) {
      this.batchMerges?.set(sref, stored);
      this.batchOps.push(write);
      return true;
    }

    this.doc.update(write);
    return true;
  }

  async deleteMerge(anchor: Ref): Promise<boolean> {
    const sref = toSref(anchor);
    if (this.batchOps) {
      const tabId = this.tabId;
      const exists = this.projectedMerges().has(sref);
      if (!exists) return false;
      this.batchMerges?.set(sref, null);
      this.batchOps.push((root) => {
        if (root.sheets[tabId].merges?.[sref]) {
          delete root.sheets[tabId].merges[sref];
        }
      });
      return true;
    }

    let deleted = false;
    const tabId = this.tabId;
    this.doc.update((root) => {
      if (root.sheets[tabId].merges?.[sref]) {
        delete root.sheets[tabId].merges[sref];
        deleted = true;
      }
    });
    return deleted;
  }

  async getMerges(): Promise<Map<Sref, MergeSpan>> {
    const ws = this.getSheet();
    const result = new Map<Sref, MergeSpan>();
    if (!ws.merges) return result;
    for (const [sref, span] of safeWorksheetRecordEntries(ws.merges)) {
      result.set(sref, { ...span });
    }
    return result;
  }

  async setFilterState(state: FilterState | undefined): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        const ws = root.sheets[tabId];
        if (!state) {
          delete ws.filter;
          return;
        }
        ws.filter = this.toWorksheetFilterState(state);
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      if (!state) {
        delete ws.filter;
        return;
      }
      ws.filter = this.toWorksheetFilterState(state);
    });
  }

  async getFilterState(): Promise<FilterState | undefined> {
    return this.fromWorksheetFilterState(this.getSheet().filter);
  }

  async setPivotDefinition(def: PivotTableDefinition | undefined): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        const ws = root.sheets[tabId];
        if (!def) {
          delete ws.pivotTable;
          return;
        }
        ws.pivotTable = def;
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      if (!def) {
        delete ws.pivotTable;
        return;
      }
      ws.pivotTable = def;
    });
  }

  async getPivotDefinition(): Promise<PivotTableDefinition | undefined> {
    const ws = this.getSheet();
    const pt = ws.pivotTable;
    if (!pt) return undefined;

    // Read properties directly from Yorkie CRDT proxy to avoid
    // structuredClone failures on proxy objects.
    const readField = (f: { sourceColumn: number; label: string; sort?: string }) => ({
      sourceColumn: f.sourceColumn,
      label: f.label,
      sort: f.sort as 'asc' | 'desc' | undefined,
    });
    return {
      id: pt.id,
      sourceTabId: pt.sourceTabId,
      sourceRange: pt.sourceRange,
      rowFields: Array.from(pt.rowFields ?? []).map(readField),
      columnFields: Array.from(pt.columnFields ?? []).map(readField),
      valueFields: Array.from(pt.valueFields ?? []).map((f: Record<string, unknown>) => ({
        ...readField(f as { sourceColumn: number; label: string; sort?: string }),
        aggregation: (f as { aggregation: string }).aggregation,
      })),
      filterFields: Array.from(pt.filterFields ?? []).map((f: Record<string, unknown>) => ({
        ...readField(f as { sourceColumn: number; label: string; sort?: string }),
        hiddenValues: Array.from((f as { hiddenValues?: string[] }).hiddenValues ?? []),
      })),
      showTotals: pt.showTotals
        ? { rows: pt.showTotals.rows, columns: pt.showTotals.columns }
        : { rows: true, columns: true },
      ...(pt.locale ? { locale: pt.locale } : {}),
    } as PivotTableDefinition;
  }

  async setHiddenState(state: HiddenState | undefined): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        const ws = root.sheets[tabId];
        if (!state) {
          delete ws.hiddenRows;
          delete ws.hiddenColumns;
          return;
        }
        ws.hiddenRows = [...state.rows];
        ws.hiddenColumns = [...state.columns];
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      if (!state) {
        delete ws.hiddenRows;
        delete ws.hiddenColumns;
        return;
      }
      ws.hiddenRows = [...state.rows];
      ws.hiddenColumns = [...state.columns];
    });
  }

  async getHiddenState(): Promise<HiddenState | undefined> {
    const ws = this.getSheet();
    const rows = ws.hiddenRows;
    const columns = ws.hiddenColumns;
    if (!rows && !columns) return undefined;
    return {
      rows: rows ? [...rows] : [],
      columns: columns ? [...columns] : [],
    };
  }

  async setFreezePane(frozenRows: number, frozenCols: number): Promise<void> {
    if (this.batchOps) {
      const tabId = this.tabId;
      this.batchOps.push((root) => {
        root.sheets[tabId].frozenRows = frozenRows;
        root.sheets[tabId].frozenCols = frozenCols;
      });
      return;
    }

    const tabId = this.tabId;
    this.doc.update((root) => {
      root.sheets[tabId].frozenRows = frozenRows;
      root.sheets[tabId].frozenCols = frozenCols;
    });
  }

  async getFreezePane(): Promise<{ frozenRows: number; frozenCols: number }> {
    const ws = this.getSheet();
    return {
      frozenRows: ws.frozenRows ?? 0,
      frozenCols: ws.frozenCols ?? 0,
    };
  }

  beginBatch(): void {
    this.batchOverlay = new Map();
    this.batchOps = [];
    this.batchMerges = new Map();
  }

  endBatch(): void {
    const overlay = this.batchOverlay;
    const ops = this.batchOps;
    this.batchOverlay = null;
    this.batchOps = null;
    this.batchMerges = null;

    const hasOverlay = overlay && overlay.size > 0;
    const hasOps = ops && ops.length > 0;
    if (!hasOverlay && !hasOps) return;

    const tabId = this.tabId;
    if (overlay) this.makeRoomForCells(overlay);
    const axes = this.cachedSparseAxes();
    this.doc.update((root) => {
      const ws = root.sheets[tabId];
      // Apply cell overlay: deletes first, then sets
      if (overlay) {
        for (const [sref, cell] of overlay) {
          const ref = parseRef(sref);
          if (cell === null) {
            this.setWorksheetCell(ws, ref, undefined, axes);
          } else {
            const normalized = this.normalizeCell(cell);
            this.setWorksheetCell(ws, ref, normalized ?? undefined, axes);
          }
        }
      }

      // Apply non-cell ops (styles, freeze pane, dimensions)
      if (ops) {
        for (const op of ops) {
          op(root);
        }
      }
    });
    this.dirty = true;
  }

  async undo(): Promise<UndoResult> {
    if (!this.doc.history.canUndo()) return { success: false };
    return this.replayHistory(() => this.doc.history.undo());
  }

  async redo(): Promise<UndoResult> {
    if (!this.doc.history.canRedo()) return { success: false };
    return this.replayHistory(() => this.doc.history.redo());
  }

  /**
   * Runs an undo or a redo and reports where it landed.
   *
   * The affected range is read from the replay's **own operations** rather
   * than by diffing document state either side of it. Yorkie publishes a
   * `local-change` synchronously from `history.undo()`, and its operation
   * paths name the tab, the field and — for cells — the axis-id key:
   *
   *   $.sheets.<tabId>.cells         key "r3|c2"
   *   $.sheets.<tabId>.cells.r3|c2   key "v"
   *   $.sheets.<tabId>.colWidths     key "4"
   *
   * State diffing cannot answer this. A cell overwritten with a new value
   * leaves the key set identical, and a style or a column width never enters
   * it at all, so the selection used to stay put for most edits.
   * Reading operations also costs the replayed step rather than the grid,
   * and it sees changes in *other* tabs, which is what makes a cross-tab
   * undo visible at all.
   */
  private replayHistory(run: () => void): UndoResult {
    // Array operations carry neither index nor value, so the two fields
    // written that way are snapshotted for a before/after diff. These are one
    // entry per used row/column and per compacted style region — strictly
    // less work than the per-cell scan this replaced.
    const before = this.snapshotTabs();

    const ops: Array<UndoOperation> = [];
    const unsubscribe = this.doc.subscribe((event) => {
      if (event.type !== "local-change") return;
      // Appended one at a time: undoing a bulk import replays an operation
      // per cell, and spreading that many arguments into `push` overflows
      // the call stack.
      for (const op of event.value.operations) ops.push(op);
    });
    try {
      run();
    } finally {
      unsubscribe();
    }
    this.dirty = true;

    const selection = resolveUndoSelection(
      ops,
      before,
      this.snapshotTabs(),
      this.tabId,
    );
    return { success: true, selection };
  }

  /**
   * The per-tab state {@link resolveUndoSelection} diffs. Covers every tab,
   * not just this store's: one undo step is one batch, but a structural edit
   * rewrites dependent formulas wherever they live.
   */
  private snapshotTabs(): Map<string, UndoTabSnapshot> {
    const snapshots = new Map<string, UndoTabSnapshot>();
    const root = this.doc.getRoot();
    if (!root?.sheets) return snapshots;

    // `safeWorksheetRecordKeys`, not `Object.keys`: the Yorkie proxy can
    // report duplicate own keys, which makes a bare enumeration throw — the
    // same guard every other reader of this record uses.
    for (const tabId of safeWorksheetRecordKeys(root.sheets)) {
      const ws = root.sheets[tabId];
      if (!ws) continue;
      const own = tabId === this.tabId;
      snapshots.set(tabId, {
        rows: own ? this.getAxisIndex("row") : AxisIndex.from(ws, "row"),
        cols: own ? this.getAxisIndex("column") : AxisIndex.from(ws, "column"),
        rangeStyles: ws.rangeStyles
          ? [...ws.rangeStyles].map(cloneRangeStylePatch)
          : [],
      });
    }
    return snapshots;
  }

  canUndo(): boolean {
    return this.doc.history.canUndo();
  }

  canRedo(): boolean {
    return this.doc.history.canRedo();
  }

  /**
   * Refuse a comment write on a read-only mount.
   *
   * The comment mutators below are the one write path the grid exposes that
   * does **not** run through the engine's own `readOnly` — the popover calls
   * this store directly — so nothing else stands between a viewer-role
   * share-link visitor and a `doc.update()` on the CRDT root. `CommentPopover`
   * now hides the affordances (`readOnly` in `sheet-view.tsx`), but a UI gate
   * is the wrong last line: this throws so a future caller that forgets it
   * fails loudly instead of writing where the Yorkie auth webhook will refuse
   * it and wedge the viewer's sync.
   */
  private assertWritable(action: string): void {
    if (this.readOnly) {
      throw new Error(`${action}: this document is open read-only`);
    }
  }

  async addThread(
    anchor: CommentAnchor,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Thread> {
    this.assertWritable('addThread');
    if (anchor.kind === 'sheet-cell' && anchor.tabId !== this.tabId) {
      throw new Error(
        `addThread: anchor.tabId (${anchor.tabId}) does not match store tabId (${this.tabId})`,
      );
    }
    const thread = createThread(
      anchor,
      body,
      author,
      () => randomUuid(),
      () => randomUuid(),
      () => Date.now(),
    );
    const plans = planCommentWrite(notify, () => ({
      event: "thread",
      actorUserId: author.userId,
      thread,
      comment: thread.comments[0],
    }));
    updateWithCommentNotifications(
      this.doc,
      (root) => {
        const ws = root.sheets[this.tabId];
        applyAddThread(ws, thread);
      },
      plans,
    );
    return thread;
  }

  async addReply(
    threadId: string,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Comment> {
    this.assertWritable('addReply');
    // Built before the write, so the notifications planned from it can ride
    // on the write's own change.
    const existing = this.doc.getRoot().sheets[this.tabId]?.comments?.[threadId];
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    const next = addReply(
      copyThread(existing as Thread),
      body,
      author,
      () => randomUuid(),
      () => Date.now(),
    );
    const reply = next.comments[next.comments.length - 1];
    const plans = planCommentWrite(notify, () => ({
      event: "reply",
      actorUserId: author.userId,
      thread: next,
      comment: reply,
    }));
    updateWithCommentNotifications(
      this.doc,
      (root) => {
        applyAddReply(root.sheets[this.tabId], threadId, reply);
      },
      plans,
    );
    return reply;
  }

  async editComment(threadId: string, commentId: string, body: string): Promise<void> {
    this.assertWritable('editComment');
    if (body.trim().length === 0) throw new Error('Comment body cannot be empty');
    this.doc.update((root) => {
      applyEditComment(root.sheets[this.tabId], threadId, commentId, body, Date.now());
    });
  }

  async deleteComment(threadId: string, commentId: string): Promise<void> {
    this.assertWritable('deleteComment');
    this.doc.update((root) => {
      applyDeleteComment(root.sheets[this.tabId], threadId, commentId);
    });
  }

  async setThreadResolved(
    threadId: string,
    resolved: boolean,
    by: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<void> {
    this.assertWritable('setThreadResolved');
    // Only resolving is worth a notification; reopening is not an event
    // anyone is waiting on.
    const plans = resolved
      ? planCommentWrite(notify, () => {
          const stored =
            this.doc.getRoot().sheets[this.tabId]?.comments?.[threadId];
          return stored
            ? {
                event: "resolve",
                actorUserId: by.userId,
                thread: copyThread(stored as Thread),
              }
            : undefined;
        })
      : [];
    updateWithCommentNotifications(
      this.doc,
      (root) => {
        applyResolveThread(
          root.sheets[this.tabId],
          threadId,
          resolved,
          by,
          Date.now(),
        );
      },
      plans,
    );
  }

  async listThreads(opts?: {
    tabId?: string;
    cellAnchor?: { rowId: string; colId: string };
    resolved?: boolean;
  }): Promise<Thread[]> {
    const root = this.doc.getRoot();
    const tabId = opts?.tabId ?? this.tabId;
    const ws = root.sheets[tabId];
    // Yorkie CRDT proxies cannot be passed to structuredClone, so detach
    // each thread by reading its fields into a plain object.
    let threads = Object.values(ws?.comments ?? {}).map((t) =>
      copyThread(t as Thread),
    );
    if (opts?.cellAnchor) {
      threads = threads.filter(
        (t) =>
          t.anchor.kind === 'sheet-cell' &&
          t.anchor.rowId === opts.cellAnchor!.rowId &&
          t.anchor.colId === opts.cellAnchor!.colId,
      );
    }
    if (opts?.resolved !== undefined) {
      threads = threads.filter((t) => t.resolved === opts.resolved);
    }
    return threads;
  }

  invalidate(): void {
    this.dirty = true;
  }
}
