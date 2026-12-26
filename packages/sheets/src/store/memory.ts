import { expandUnboundedRanges, extractReferences } from '../formula/formula';
import {
  isCrossSheetRef,
  parseRef,
  toSref,
  toSrefs,
} from '../model/core/coordinates';
import {
  shiftGrid,
  shiftDimensionMap,
  moveGrid,
  moveDimensionMap,
} from '../model/worksheet/shifting';
import {
  RangeStylePatch,
  cloneRangeStylePatch,
  moveRangeStylePatches,
  normalizeRangeStylePatch,
  shiftRangeStylePatches,
} from '../model/worksheet/range-styles';
import {
  cloneConditionalFormatRule,
  moveConditionalFormatRules,
  normalizeConditionalFormatRule,
  shiftConditionalFormatRules,
} from '../model/worksheet/conditional-format';
import {
  cloneDataValidationRule,
  moveDataValidationRules,
  normalizeDataValidationRule,
  shiftDataValidationRules,
} from '../model/worksheet/data-validation';
import { shiftMergeMap, moveMergeMap } from '../model/worksheet/merging';
import {
  Axis,
  Cell,
  CellStyle,
  ConditionalFormatRule,
  DataValidationRule,
  Grid,
  HiddenState,
  PivotTableDefinition,
  MergeSpan,
  Ref,
  Range,
  Sref,
  Direction,
  FilterState,
} from '../model/core/types';
import type {
  CellAnchor,
  RangeAnchor,
  SelectionPresence,
} from '../model/workbook/anchor-conversion';
import type {
  Worksheet,
  WorksheetFilterState,
} from '../model/workbook/worksheet-document';
import { AxisIndex, worksheetAxes } from '../model/workbook/axis-index';
import { getWorksheetEntries } from '../model/workbook/worksheet-grid';
import {
  createThread as createThreadHelper,
  addReply as addReplyHelper,
  editComment as editCommentHelper,
  deleteComment as deleteCommentHelper,
  setThreadResolved as setThreadResolvedHelper,
} from '../comment/thread';
import type { Comment, CommentAnchor, CommentAuthor, Thread } from '../comment/types';
import { CellIndex } from './cell-index';
import { findEdgeWithIndex } from './find-edge';
import { Store, UndoResult } from './store';

/** No axis IDs: this store tracks cells by position only. */
const NoRowIds = AxisIndex.dense('row');
const NoColumnIds = AxisIndex.dense('column');

/**
 * Maps a per-row or per-column record stored on a `Worksheet` (e.g.
 * `rowHeights`/`colStyles`, keyed by 1-based position) onto the indices
 * `MemStore` keeps the same data under.
 *
 * Both arguments are optional. `Worksheet` declares them required, but a
 * revision snapshot is a root written by some older build, and the type
 * system cannot catch a key that simply is not there — an absent record
 * would throw out of `Object.entries(undefined)` and an absent order out of
 * `.forEach`. Treating either as empty matches how `getWorksheetEntries`
 * already defaults `rowOrder`/`colOrder`.
 */
function resolveByAxis<T>(
  record: { [id: string]: T } | undefined,
  axis: AxisIndex,
): Map<number, T> {
  // Keys are 1-based positions, as `YorkieStore` writes them. An axis id
  // (an older forms build wrote those) maps through `axis` when no
  // position key already sizes that index.
  const out = new Map<number, T>();
  const byId: Array<[number, T]> = [];
  for (const [key, value] of Object.entries(record ?? {})) {
    if (/^[1-9]\d*$/.test(key)) {
      out.set(Number(key), value);
      continue;
    }
    const index = axis.lastIndexOf(key);
    if (index !== undefined) byId.push([index, value]);
  }
  for (const [index, value] of byId) {
    if (!out.has(index)) out.set(index, value);
  }
  return out;
}

/**
 * Converts a worksheet's filter record (`WorksheetFilterState`, the shape
 * persisted on a `Worksheet`) into the `FilterState` shape the `Store`
 * interface exposes (range as an `[Ref, Ref]` pair). Mirrors
 * `YorkieStore.fromWorksheetFilterState` in the frontend package, minus the
 * Yorkie-proxy-to-plain-value normalization that isn't needed here — a
 * loaded `Worksheet` is already plain JS.
 */
function toFilterState(
  filter: WorksheetFilterState | undefined,
): FilterState | undefined {
  if (!filter) {
    return undefined;
  }
  return {
    range: [
      { r: filter.startRow, c: filter.startCol },
      { r: filter.endRow, c: filter.endCol },
    ],
    columns: Object.fromEntries(
      Object.entries(filter.columns ?? {}).map(([key, condition]) => [
        key,
        { ...condition },
      ]),
    ),
    hiddenRows: [...(filter.hiddenRows ?? [])],
  };
}

/**
 * `MemStore` class represents an in-memory storage.
 * It is used in testing and development.
 */
export class MemStore implements Store {
  private grid: Map<Sref, Cell>;
  private cellIndex: CellIndex = new CellIndex();
  private rowHeights: Map<number, number> = new Map();
  private colWidths: Map<number, number> = new Map();
  private colStyles: Map<number, CellStyle> = new Map();
  private rowStyles: Map<number, CellStyle> = new Map();
  private sheetStyle?: CellStyle;
  private rangeStyles: RangeStylePatch[] = [];
  private conditionalFormats: ConditionalFormatRule[] = [];
  private dataValidations: DataValidationRule[] = [];
  private merges: Map<Sref, MergeSpan> = new Map();
  private filterState?: FilterState;
  private hiddenState?: HiddenState;
  private pivotDefinition?: PivotTableDefinition;
  private frozenRows = 0;
  private frozenCols = 0;
  private threads: Map<string, Thread> = new Map();
  private threadCounter = 0;
  private commentCounter = 0;

  constructor(grid?: Grid) {
    this.grid = grid || new Map();
    this.rebuildIndex();
  }

  /**
   * Replaces every piece of worksheet state in one call.
   *
   * Exists for revision preview: a snapshot arrives as a whole `Worksheet`
   * (parsed out of Yorkie history), and driving the async `Store` API cell
   * by cell would be both slow and unable to reach the private
   * style/merge/freeze state at all — the constructor only accepts a
   * `Grid`.
   *
   * A replace, not a merge: anything absent from `ws` is cleared, so
   * previewing one version after another cannot leak the previous
   * version's freeze pane, merges, or conditional formats.
   */
  load(ws: Worksheet): void {
    const axes = worksheetAxes(ws);
    this.grid = new Map(getWorksheetEntries(ws, axes));
    this.rowHeights = resolveByAxis(ws.rowHeights, axes.rows);
    this.colWidths = resolveByAxis(ws.colWidths, axes.cols);
    this.rowStyles = resolveByAxis(ws.rowStyles, axes.rows);
    this.colStyles = resolveByAxis(ws.colStyles, axes.cols);
    this.sheetStyle = ws.sheetStyle;
    this.rangeStyles = (ws.rangeStyles ?? [])
      .map((patch) => normalizeRangeStylePatch(patch))
      .filter((patch): patch is RangeStylePatch => !!patch)
      .map((patch) => cloneRangeStylePatch(patch));
    this.conditionalFormats = (ws.conditionalFormats ?? [])
      .map((rule) => normalizeConditionalFormatRule(rule))
      .filter((rule): rule is ConditionalFormatRule => !!rule)
      .map((rule) => cloneConditionalFormatRule(rule));
    this.dataValidations = (ws.dataValidations ?? [])
      .map((rule) => normalizeDataValidationRule(rule))
      .filter((rule): rule is DataValidationRule => !!rule)
      .map((rule) => cloneDataValidationRule(rule));
    this.merges = new Map(
      Object.entries(ws.merges ?? {}).map(([sref, span]) => [
        sref,
        { ...span },
      ]),
    );
    this.filterState = toFilterState(ws.filter);
    this.hiddenState =
      ws.hiddenRows !== undefined || ws.hiddenColumns !== undefined
        ? {
            rows: [...(ws.hiddenRows ?? [])],
            columns: [...(ws.hiddenColumns ?? [])],
          }
        : undefined;
    this.pivotDefinition = ws.pivotTable
      ? structuredClone(ws.pivotTable)
      : undefined;
    // `?? 0`, not a straight assignment: every other field here already
    // tolerates an absent key, and a snapshot written by an older build (or
    // any root that predates the freeze-pane fields) would otherwise leave
    // two declared-`number` fields holding `undefined` — a lie the type
    // system cannot catch, since `Worksheet` declares them required.
    this.frozenRows = ws.frozenRows ?? 0;
    this.frozenCols = ws.frozenCols ?? 0;
    this.threads = new Map(Object.entries(ws.comments ?? {}));
    this.rebuildIndex();
  }

  async set(ref: Ref, value: Cell) {
    this.grid.set(toSref(ref), value);
    this.cellIndex.add(ref.r, ref.c);
  }

  async get(ref: Ref): Promise<Cell | undefined> {
    return this.grid.get(toSref(ref));
  }

  async has(ref: Ref): Promise<boolean> {
    return this.grid.has(toSref(ref));
  }

  async delete(ref: Ref): Promise<boolean> {
    const deleted = this.grid.delete(toSref(ref));
    if (deleted) {
      this.cellIndex.remove(ref.r, ref.c);
    }
    return deleted;
  }

  async deleteRange(range: Range): Promise<Set<Sref>> {
    const deleted = new Set<Sref>();
    const toRemove: Array<[number, number]> = [];

    for (const [row, col] of this.cellIndex.cellsInRange(range)) {
      const sref = toSref({ r: row, c: col });
      this.grid.delete(sref);
      deleted.add(sref);
      toRemove.push([row, col]);
    }

    // Remove from index after iteration to avoid mutating during iteration
    for (const [row, col] of toRemove) {
      this.cellIndex.remove(row, col);
    }

    return deleted;
  }

  async setGrid(grid: Grid): Promise<void> {
    for (const [sref, cell] of grid) {
      this.grid.set(sref, cell);
      const ref = parseRef(sref);
      this.cellIndex.add(ref.r, ref.c);
    }
  }

  async getGrid(range: Range): Promise<Grid> {
    const grid: Grid = new Map();

    for (const [row, col] of this.cellIndex.cellsInRange(range)) {
      const sref = toSref({ r: row, c: col });
      const value = this.grid.get(sref);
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
    return findEdgeWithIndex(
      this.cellIndex,
      ref,
      direction,
      dimension,
      (r, c) => {
        const cell = this.grid.get(toSref({ r, c }));
        return cell !== undefined && (!!cell.v || !!cell.f);
      },
    );
  }

  async shiftCells(axis: Axis, index: number, count: number): Promise<void> {
    this.grid = shiftGrid(this.grid, axis, index, count);
    this.rebuildIndex();

    // Shift dimension sizes for the affected axis
    if (axis === 'row') {
      this.rowHeights = shiftDimensionMap(this.rowHeights, index, count);
      this.rowStyles = shiftDimensionMap(this.rowStyles, index, count);
    } else {
      this.colWidths = shiftDimensionMap(this.colWidths, index, count);
      this.colStyles = shiftDimensionMap(this.colStyles, index, count);
    }
    this.rangeStyles = shiftRangeStylePatches(
      this.rangeStyles,
      axis,
      index,
      count,
    );
    this.conditionalFormats = shiftConditionalFormatRules(
      this.conditionalFormats,
      axis,
      index,
      count,
    );
    this.dataValidations = shiftDataValidationRules(
      this.dataValidations,
      axis,
      index,
      count,
    );
    this.merges = shiftMergeMap(this.merges, axis, index, count);

    if (this.hiddenState) {
      const key = axis === 'row' ? 'rows' : 'columns';
      const map = new Map<number, number>();
      for (const idx of this.hiddenState[key]) {
        map.set(idx, 1);
      }
      const shifted = shiftDimensionMap(map, index, count);
      this.hiddenState[key] = Array.from(shifted.keys()).sort((a, b) => a - b);
    }

    // NOTE: Pivot table sourceRange is NOT shifted here because it references
    // a different tab (sourceTabId). Cross-tab range shifting is handled at
    // the document level in YorkieStore via shiftCrossTabDataRanges().
  }

  async moveCells(
    axis: Axis,
    srcIndex: number,
    count: number,
    dstIndex: number,
  ): Promise<void> {
    this.grid = moveGrid(this.grid, axis, srcIndex, count, dstIndex);
    this.rebuildIndex();

    if (axis === 'row') {
      this.rowHeights = moveDimensionMap(
        this.rowHeights,
        srcIndex,
        count,
        dstIndex,
      );
      this.rowStyles = moveDimensionMap(
        this.rowStyles,
        srcIndex,
        count,
        dstIndex,
      );
    } else {
      this.colWidths = moveDimensionMap(
        this.colWidths,
        srcIndex,
        count,
        dstIndex,
      );
      this.colStyles = moveDimensionMap(
        this.colStyles,
        srcIndex,
        count,
        dstIndex,
      );
    }
    this.rangeStyles = moveRangeStylePatches(
      this.rangeStyles,
      axis,
      srcIndex,
      count,
      dstIndex,
    );
    this.conditionalFormats = moveConditionalFormatRules(
      this.conditionalFormats,
      axis,
      srcIndex,
      count,
      dstIndex,
    );
    this.dataValidations = moveDataValidationRules(
      this.dataValidations,
      axis,
      srcIndex,
      count,
      dstIndex,
    );
    this.merges = moveMergeMap(this.merges, axis, srcIndex, count, dstIndex);

    if (this.hiddenState) {
      const key = axis === 'row' ? 'rows' : 'columns';
      const map = new Map<number, number>();
      for (const idx of this.hiddenState[key]) {
        map.set(idx, 1);
      }
      const moved = moveDimensionMap(map, srcIndex, count, dstIndex);
      this.hiddenState[key] = Array.from(moved.keys()).sort((a, b) => a - b);
    }

    // NOTE: Pivot table sourceRange is NOT moved here — see shiftCells comment.
  }

  /**
   * `getFormulaGrid` returns all cells that have formulas.
   */
  async getFormulaGrid(): Promise<Grid> {
    const grid: Grid = new Map();
    for (const [sref, cell] of this.grid) {
      if (cell.f) {
        grid.set(sref, cell);
      }
    }
    return grid;
  }

  /**
   * `getUsedBounds` returns the bounding range of all populated cells.
   */
  async getUsedBounds(): Promise<Range | undefined> {
    return this.cellIndex.bounds();
  }

  /**
   * `buildDependantsMap` method builds a map of dependants. Unlike the
   * `IDBStore` implementation, this builds the map from the entire grid.
   */
  async buildDependantsMap(_: Array<Sref>): Promise<Map<Sref, Set<Sref>>> {
    const entries = Array.from(this.grid.entries());
    const bounds = this.cellIndex.bounds();

    const dependantsMap = new Map<Sref, Set<Sref>>();
    for (const [ref, cell] of entries) {
      if (!cell.f) {
        continue;
      }

      for (const r of toSrefs(extractReferences(expandUnboundedRanges(cell.f, bounds)))) {
        if (isCrossSheetRef(r)) continue; // skip cross-sheet deps
        if (!dependantsMap.has(r)) {
          dependantsMap.set(r, new Set());
        }
        dependantsMap.get(r)!.add(ref);
      }
    }
    return dependantsMap;
  }

  /**
   * `getPresences` method gets the user presences.
   * For MemStore, this returns an empty array since it's not connected to real-time collaboration.
   */
  getPresences(): Array<{
    clientID: string;
    presence: {
      selection?: SelectionPresence;
      activeCell?: string;
      username?: string;
    };
  }> {
    return [];
  }

  async setDimensionSize(
    axis: Axis,
    index: number,
    size: number,
  ): Promise<void> {
    const map = axis === 'row' ? this.rowHeights : this.colWidths;
    map.set(index, size);
  }

  async clearDimensionSize(axis: Axis, index: number): Promise<void> {
    const map = axis === 'row' ? this.rowHeights : this.colWidths;
    map.delete(index);
  }

  async getDimensionSizes(axis: Axis): Promise<Map<number, number>> {
    return new Map(axis === 'row' ? this.rowHeights : this.colWidths);
  }

  updateSelection(
    _activeCell: CellAnchor | null,
    _ranges: RangeAnchor[],
    _activeCellRef: Ref,
  ): void {
    // No-op for memory store
  }

  getAxisIndex(axis: Axis): AxisIndex {
    return axis === 'row' ? NoRowIds : NoColumnIds;
  }

  ensureAxisOrder(_minRows: number, _minCols: number): void {
    // No-op for memory store
  }

  async setColumnStyle(col: number, style: CellStyle): Promise<void> {
    this.colStyles.set(col, style);
  }

  async getColumnStyles(): Promise<Map<number, CellStyle>> {
    return new Map(this.colStyles);
  }

  async setRowStyle(row: number, style: CellStyle): Promise<void> {
    this.rowStyles.set(row, style);
  }

  async getRowStyles(): Promise<Map<number, CellStyle>> {
    return new Map(this.rowStyles);
  }

  async setSheetStyle(style: CellStyle): Promise<void> {
    this.sheetStyle = style;
  }

  async getSheetStyle(): Promise<CellStyle | undefined> {
    return this.sheetStyle ? { ...this.sheetStyle } : undefined;
  }

  async addRangeStyle(patch: RangeStylePatch): Promise<void> {
    const normalized = normalizeRangeStylePatch(patch);
    if (!normalized) {
      return;
    }
    this.rangeStyles.push(cloneRangeStylePatch(normalized));
  }

  async setRangeStyles(patches: RangeStylePatch[]): Promise<void> {
    this.rangeStyles = patches
      .map((patch) => normalizeRangeStylePatch(patch))
      .filter((patch): patch is RangeStylePatch => !!patch)
      .map((patch) => cloneRangeStylePatch(patch));
  }

  async getRangeStyles(): Promise<RangeStylePatch[]> {
    return this.rangeStyles.map((patch) => cloneRangeStylePatch(patch));
  }

  async setConditionalFormats(rules: ConditionalFormatRule[]): Promise<void> {
    this.conditionalFormats = rules
      .map((rule) => normalizeConditionalFormatRule(rule))
      .filter((rule): rule is ConditionalFormatRule => !!rule)
      .map((rule) => cloneConditionalFormatRule(rule));
  }

  async getConditionalFormats(): Promise<ConditionalFormatRule[]> {
    return this.conditionalFormats.map((rule) =>
      cloneConditionalFormatRule(rule),
    );
  }

  async setDataValidations(rules: DataValidationRule[]): Promise<void> {
    this.dataValidations = rules
      .map((rule) => normalizeDataValidationRule(rule))
      .filter((rule): rule is DataValidationRule => !!rule)
      .map((rule) => cloneDataValidationRule(rule));
  }

  async getDataValidations(): Promise<DataValidationRule[]> {
    return this.dataValidations.map((rule) => cloneDataValidationRule(rule));
  }

  async setMerge(anchor: Ref, span: MergeSpan): Promise<boolean> {
    this.merges.set(toSref(anchor), { ...span });
    return true;
  }

  async deleteMerge(anchor: Ref): Promise<boolean> {
    return this.merges.delete(toSref(anchor));
  }

  async getMerges(): Promise<Map<Sref, MergeSpan>> {
    return new Map(this.merges);
  }

  async setFilterState(state: FilterState | undefined): Promise<void> {
    if (!state) {
      this.filterState = undefined;
      return;
    }
    this.filterState = {
      range: [{ ...state.range[0] }, { ...state.range[1] }],
      columns: Object.fromEntries(
        Object.entries(state.columns).map(([key, condition]) => [
          key,
          { ...condition },
        ]),
      ),
      hiddenRows: [...state.hiddenRows],
    };
  }

  async getFilterState(): Promise<FilterState | undefined> {
    if (!this.filterState) {
      return undefined;
    }
    return {
      range: [
        { ...this.filterState.range[0] },
        { ...this.filterState.range[1] },
      ],
      columns: Object.fromEntries(
        Object.entries(this.filterState.columns).map(([key, condition]) => [
          key,
          { ...condition },
        ]),
      ),
      hiddenRows: [...this.filterState.hiddenRows],
    };
  }

  async setHiddenState(state: HiddenState | undefined): Promise<void> {
    if (!state) {
      this.hiddenState = undefined;
      return;
    }
    this.hiddenState = {
      rows: [...state.rows],
      columns: [...state.columns],
    };
  }

  async getHiddenState(): Promise<HiddenState | undefined> {
    if (!this.hiddenState) return undefined;
    return {
      rows: [...this.hiddenState.rows],
      columns: [...this.hiddenState.columns],
    };
  }

  async setPivotDefinition(
    def: PivotTableDefinition | undefined,
  ): Promise<void> {
    this.pivotDefinition = def ? structuredClone(def) : undefined;
  }

  async getPivotDefinition(): Promise<PivotTableDefinition | undefined> {
    return this.pivotDefinition
      ? structuredClone(this.pivotDefinition)
      : undefined;
  }

  async setFreezePane(frozenRows: number, frozenCols: number): Promise<void> {
    this.frozenRows = frozenRows;
    this.frozenCols = frozenCols;
  }

  async getFreezePane(): Promise<{ frozenRows: number; frozenCols: number }> {
    return { frozenRows: this.frozenRows, frozenCols: this.frozenCols };
  }

  beginBatch(): void {
    // No-op for memory store (no history tracking)
  }

  endBatch(): void {
    // No-op for memory store (no history tracking)
  }

  async undo(): Promise<UndoResult> {
    return { success: false };
  }

  async redo(): Promise<UndoResult> {
    return { success: false };
  }

  canUndo(): boolean {
    return false;
  }

  canRedo(): boolean {
    return false;
  }

  invalidate(): void {
    // MemStore has no lazy cache; rebuild index immediately.
    this.rebuildIndex();
  }

  private rebuildIndex(): void {
    this.cellIndex.rebuild(
      Array.from(this.grid.keys()).map((sref) => {
        const ref = parseRef(sref);
        return [ref.r, ref.c];
      }),
    );
  }

  private newThreadId(): string {
    return `t_${++this.threadCounter}`;
  }

  private newCommentId(): string {
    return `c_${++this.commentCounter}`;
  }

  async addThread(
    anchor: CommentAnchor,
    body: string,
    author: CommentAuthor,
  ): Promise<Thread> {
    const thread = createThreadHelper(
      anchor,
      body,
      author,
      () => this.newThreadId(),
      () => this.newCommentId(),
      () => Date.now(),
    );
    this.threads.set(thread.id, thread);
    return thread;
  }

  async addReply(
    threadId: string,
    body: string,
    author: CommentAuthor,
  ): Promise<Comment> {
    const t = this.threads.get(threadId);
    if (!t) throw new Error(`Thread not found: ${threadId}`);
    const next = addReplyHelper(t, body, author, () => this.newCommentId(), () => Date.now());
    this.threads.set(threadId, next);
    return next.comments[next.comments.length - 1];
  }

  async editComment(threadId: string, commentId: string, body: string): Promise<void> {
    const t = this.threads.get(threadId);
    if (!t) throw new Error(`Thread not found: ${threadId}`);
    this.threads.set(threadId, editCommentHelper(t, commentId, body, () => Date.now()));
  }

  async deleteComment(threadId: string, commentId: string): Promise<void> {
    const t = this.threads.get(threadId);
    if (!t) throw new Error(`Thread not found: ${threadId}`);
    const next = deleteCommentHelper(t, commentId);
    if (next === null) this.threads.delete(threadId);
    else this.threads.set(threadId, next);
  }

  async setThreadResolved(
    threadId: string,
    resolved: boolean,
    by: CommentAuthor,
  ): Promise<void> {
    const t = this.threads.get(threadId);
    if (!t) throw new Error(`Thread not found: ${threadId}`);
    this.threads.set(threadId, setThreadResolvedHelper(t, resolved, by, () => Date.now()));
  }

  async listThreads(opts?: {
    tabId?: string;
    cellAnchor?: { rowId: string; colId: string };
    resolved?: boolean;
  }): Promise<Thread[]> {
    let result = Array.from(this.threads.values()).map((t) => structuredClone(t));
    if (opts?.tabId !== undefined) {
      result = result.filter(
        (t) => t.anchor.kind === 'sheet-cell' && t.anchor.tabId === opts.tabId,
      );
    }
    if (opts?.cellAnchor) {
      result = result.filter(
        (t) =>
          t.anchor.kind === 'sheet-cell' &&
          t.anchor.rowId === opts.cellAnchor!.rowId &&
          t.anchor.colId === opts.cellAnchor!.colId,
      );
    }
    if (opts?.resolved !== undefined) {
      result = result.filter((t) => t.resolved === opts.resolved);
    }
    return result;
  }
}
