import { Store, UndoResult, UndoSelection } from '../../store/store';
import { calculate } from './calculator';
import {
  cloneRange,
  inRange,
  isCollapsedRange,
  isIntersectRanges,
  isRangeInRange,
  isSameRef,
  rangeOf,
  toRange,
  toSref,
  toSrefs,
  parseRef,
  toBorderRanges,
  isSameRange,
  mergeRanges,
  formatCrossSheetRef,
  isCrossSheetRef,
  parseCrossSheetRef,
} from '../core/coordinates';
import { extractReferences } from '../../formula/formula';
import {
  Axis,
  BorderPreset,
  Grid,
  GridResolver,
  FormulaResolver,
  Cell,
  CellStyle,
  ConditionalFormatRule,
  DataValidationRule,
  FilterCondition,
  FilterState,
  MergeSpan,
  PivotTableDefinition,
  Ref,
  Sref,
  Range,
  Ranges,
  Direction,
  NumberFormat,
  SelectionType,
} from '../core/types';
import {
  moveRef,
  remapIndex,
  shiftDimensionMap,
  moveDimensionMap,
  redirectFormula,
} from './shifting';
import {
  buildMergeCoverMap,
  crossesFreezePane,
  isMergeSplitByMove,
  mergeBudgetAdmits,
  mergeBudgetOf,
  moveMergeMap,
  moveStraddlingFreeze,
  shiftMergeMap,
  snapFreezePastMerges as snapFreezePastMergesOf,
  toMergeRange,
  type MergeBudget,
} from './merging';
import {
  grid2string,
  string2grid,
  html2grid,
  isSpreadsheetHtml,
} from './grids';
import { DimensionIndex } from './dimensions';
import {
  MAX_DECIMAL_PLACES,
  clampDecimals,
  decimalsInValue,
  formatValue,
  renderedDecimals,
} from './format';
import { cellFromInput } from './input';
import { DefaultCellFontFamily, DefaultCellFontSize } from '../core/cell-font';
import { RangeFontSizes } from './range-font-sizes';
import {
  cloneConditionalFormatRule,
  moveConditionalFormatRules,
  normalizeConditionalFormatRule,
  shiftConditionalFormatRules,
} from './conditional-format';
import {
  checkboxValue,
  cloneDataValidationRule,
  isCheckboxChecked,
  moveDataValidationRules,
  normalizeDataValidationRule,
  resolveDataValidationAt,
  shiftDataValidationRules,
  toggleCheckboxValue,
} from './data-validation';
import {
  RangeStylePatch,
  clipRangeStylePatches,
  mergeStylePatch,
  moveRangeStylePatches,
  normalizeRangeStylePatch,
  normalizeStylePatch,
  omitStyleKeys,
  pruneShadowedRangeStylePatches,
  resolveRangeStyleAt,
  shiftRangeStylePatches,
  stylesEqual,
  subtractRange,
  translateRangeStylePatches,
} from './range-styles';
import {
  normalizeFilterText,
  normalizeFilterCondition,
  matchesFilterCondition,
  shiftFilterBoundary,
  buildFilterStatePayload,
  normalizeFilterColumnsToRange,
  pruneHiddenRowsOutsideFilter,
} from './filter';
import {
  relocateGrid,
  buildCutRefMap,
  computeAutofillRange,
  positiveMod,
  cloneCellForAutofill,
  computeLinearTrend,
  isNumericValue,
} from './clipboard';
import {
  type CellAnchor,
  type RangeAnchor,
  refToAnchor,
  anchorToRef,
  rangeToRangeAnchor,
  rangeAnchorToRange,
} from '../workbook/anchor-conversion';
import { MaxAxisCoverage, type AxisIndex } from '../workbook/axis-index';
import {
  containsRange,
  hasCellContent,
  isEmptyCell,
  rangesIntersect,
  compactCell,
  tryMergeRangeStylePatches,
  sameRangeStylePatchList,
  pruneRedundantDefaultStyleKeys,
  isDefaultStyleValue,
  toBorderPatchForPreset,
  type StyleSources,
} from './style-mutation';

/**
 * `Dimensions` represents the dimensions of the sheet.
 * This is used when the sheet is created for the first time.
 * It represents cells from A1 to ZZZ1000000.
 */
const Dimensions = { rows: 1000000, columns: 18278 };

/**
 * `MaxAxisCoverage` bounds how far a selection may *extend* axis-ID coverage.
 * A dense axis is materialized — covering visual row N costs N CRDT array
 * entries — so a selection out in empty space would otherwise materialize to
 * the grid boundary: Shift+Arrow at row 1,000,000 measured ~7 minutes of
 * Yorkie pushes, and left every later keystroke walking a 1M-entry array.
 *
 * It does not bound what a selection may *use*. Cell writes grow the axis to
 * reach their ref, so a sheet with 50,000 rows of data already has 50,000 row
 * IDs; a selection over them is anchored as before, and one reaching a little
 * past them pays only for the rows it adds. Only a selection that would push
 * coverage this far past what exists degrades: it publishes no anchors
 * and falls back to the legacy `activeCell` Sref presence field, the same
 * degradation the design specifies for an activeCell beyond coverage. Axis IDs
 * exist so a selection survives a peer's row/column insert or delete, which
 * only happens where the sheet has content — so nothing tracked is lost out in
 * empty space.
 *
 * A sparse axis has an ID at every index, so none of this applies to it.
 */
export { MaxAxisCoverage };
const MaxBorderSelectionCells = 50000;
// Cap for a range checkbox toggle (Space). Bounds the scan so a whole-column
// checkbox rule cannot freeze the tab; beyond it the toggle is a no-op.
const MaxCheckboxToggleCells = 50000;
const DefaultResetStylePatch: Partial<CellStyle> = {
  b: false,
  i: false,
  u: false,
  st: false,
  bt: false,
  br: false,
  bb: false,
  bl: false,
  tc: '',
  bg: '',
  al: 'left',
  va: 'top',
  nf: 'plain',
  ff: DefaultCellFontFamily,
  fs: DefaultCellFontSize,
};

/**
 * `withoutSetDefaults` drops the keys a caller only meant as a default for a
 * layer that already sets them, so the layer keeps its own value instead of
 * being overwritten by one that was never about it.
 */
function withoutSetDefaults(
  style: Partial<CellStyle>,
  layer: CellStyle | undefined,
  defaultKeys?: Array<keyof CellStyle>,
): Partial<CellStyle> {
  if (!defaultKeys?.length || !layer) {
    return style;
  }

  let next = style;
  for (const key of defaultKeys) {
    if (style[key] === undefined || layer[key] === undefined) {
      continue;
    }
    // A layer holding the default is not a format worth defending — see
    // `isDefaultStyleValue`. Keeping it would drop the patch's real value
    // and leave the layer's `nf: 'plain'` in place.
    if (isDefaultStyleValue(key, layer[key])) {
      continue;
    }
    if (next === style) {
      next = { ...style };
    }
    delete next[key];
  }
  return next;
}

/**
 * `RangeOpRefusal` names why a gesture (drag-move, autofill, insert) declined to
 * run. The model refuses these to keep merges and cells reachable; the reason
 * travels to the view so the gesture explains itself instead of looking like
 * it did nothing.
 */
export type RangeOpRefusal =
  | 'merge-source-split'
  | 'merge-dest-partial'
  | 'merge-paste-partial'
  | 'merge-paste-frozen'
  | 'merge-move-frozen'
  | 'merge-autofill'
  | 'insert-off-grid';

/**
 * `Sheet` class represents a sheet with rows and columns.
 */
export class Sheet {
  /**
   * `grid` is a 2D grid that represents the sheet.
   */
  private store: Store;

  /**
   * `dimension` is the dimensions of the sheet that are currently visible.
   */
  private dimension: { rows: number; columns: number };

  /**
   * `activeCell` is the currently selected cell.
   */
  private activeCell: Ref;

  /**
   * `ranges` is the list of ranges that are currently selected.
   * An empty array means no range is selected (only activeCell).
   */
  private ranges: Ranges = [];

  private activeCellAnchor: CellAnchor | null = null;
  private rangeAnchors: RangeAnchor[] = [];

  /**
   * `selectionType` indicates whether whole rows/columns or individual cells are selected.
   */
  private selectionType: SelectionType = 'cell';

  /**
   * `rowDimensions` manages variable row heights.
   */
  private rowDimensions?: DimensionIndex;

  /**
   * `colDimensions` manages variable column widths.
   */
  private colDimensions?: DimensionIndex;

  /**
   * `frozenRows` is the number of frozen rows from the top.
   */
  private frozenRows = 0;

  /**
   * `frozenCols` is the number of frozen columns from the left.
   */
  private frozenCols = 0;

  /**
   * `colStyles` caches column-level styles.
   */
  private colStyles: Map<number, CellStyle> = new Map();

  /**
   * `rowStyles` caches row-level styles.
   */
  private rowStyles: Map<number, CellStyle> = new Map();

  /**
   * `sheetStyle` caches the sheet-level default style.
   */
  private sheetStyle: CellStyle | undefined;

  /**
   * `rangeStyles` stores range-level style patches in apply order.
   */
  private rangeStyles: RangeStylePatch[] = [];

  /**
   * `conditionalFormats` stores conditional formatting rules in apply order.
   */
  private conditionalFormats: ConditionalFormatRule[] = [];

  /**
   * `dataValidations` stores data-validation rules (checkbox/list/date).
   */
  private dataValidations: DataValidationRule[] = [];

  /**
   * `merges` stores merged range spans keyed by anchor sref.
   */
  private merges: Map<Sref, MergeSpan> = new Map();

  /**
   * `mergeCoverMap` maps covered non-anchor srefs to their anchor sref.
   */
  private mergeCoverMap: Map<Sref, Sref> = new Map();

  /**
   * `mergeBudget` is what {@link rebuildMergeCoverMap} just paid: the map's
   * entry count and the cells it covers between them. Kept so the writers below
   * can refuse to grow the map past what that walk can afford without walking
   * it again themselves — `canMergeSelection` is asked on every toolbar render.
   */
  private mergeBudget: MergeBudget = { entries: 0, coveredCells: 0 };

  /**
   * `filterRange` represents the filtered table range (header row included).
   */
  private filterRange?: Range;

  /**
   * Maps a blocker cell Sref → the spill anchor Sref it is blocking.
   * Used to trigger anchor recalculation when a blocker is cleared.
   */
  private spillBlockers = new Map<Sref, Sref>();

  /**
   * Called when a range gesture is refused, so the view can tell the user.
   */
  private onRefusal?: (refusal: RangeOpRefusal) => void;

  /**
   * Called when an undone or redone step landed in another tab, so the view
   * can switch to it — this `Sheet` only holds one tab and cannot show it.
   */
  private onUndoTabJump?: (selection: UndoSelection) => void;

  /**
   * `filterColumns` stores column-specific criteria keyed by absolute column index.
   */
  private filterColumns: Map<number, FilterCondition> = new Map();

  /**
   * `hiddenRows` stores row indices hidden by the active filter.
   */
  private hiddenRows: Set<number> = new Set();

  /**
   * `userHiddenRows` stores row indices manually hidden by the user.
   */
  private userHiddenRows: Set<number> = new Set();

  /**
   * `userHiddenColumns` stores column indices manually hidden by the user.
   */
  private userHiddenColumns: Set<number> = new Set();

  /**
   * `pivotDefinition` stores the pivot table definition if this sheet is a pivot sheet.
   */
  private pivotDefinition?: PivotTableDefinition;

  /**
   * `copyBuffer` stores the source range and grid from the last copy operation.
   * Used for internal formula-aware paste with reference relocation.
   *
   * `merges` holds the merged blocks that were inside the copied range at copy
   * time. Like `grid`, `rangeStyles` and `text`, it is a snapshot of that
   * moment: unmerging afterwards does not retro-edit the clipboard, so the
   * paste reproduces the layout that was copied just as it reproduces the
   * values that were copied.
   *
   * `sourceAnchors` records the axis IDs of the source range's corners, which
   * is how `revalidateCopyBuffer` notices that a *remote* structural edit has
   * renumbered the snapshotted cells out from under the index-based
   * `sourceRange`. It is absent when the copied range sits past axis-ID
   * coverage, the same condition the selection anchors fall back on.
   */
  private copyBuffer?: {
    sourceRange: Range;
    sourceAnchors?: { start: CellAnchor; end: CellAnchor };
    grid: Grid;
    rangeStyles: RangeStylePatch[];
    merges: Array<{ anchor: Ref; span: MergeSpan }>;
    text: string;
    isCut: boolean;
  };

  /**
   * `gridResolver` resolves cell data from other sheets for cross-sheet formula references.
   */
  private gridResolver?: GridResolver;

  /**
   * `formulaResolver` returns formula strings from other sheets
   * for cross-sheet cycle detection.
   */
  private formulaResolver?: FormulaResolver;

  /**
   * `sheetName` is this sheet's name (uppercased) used to recognize
   * when a cross-sheet reference points back to this sheet.
   */
  private sheetName?: string;

  /**
   * `crossSheetFormulaSrefs` caches the set of cell srefs that contain
   * cross-sheet formula references. `null` means the cache is stale and
   * must be rebuilt on next `recalculateCrossSheetFormulas()` call.
   */
  private crossSheetFormulaSrefs: Set<Sref> | null = null;

  /** Index behind `getFontSizeLookup`, and the list it was made from. */
  private rangeFontSizes?: {
    patches: RangeStylePatch[];
    sizes: RangeFontSizes;
  };

  /**
   * `constructor` creates a new `Sheet` instance.
   * @param grid optional grid to initialize the sheet.
   */
  constructor(store: Store) {
    this.store = store;
    this.dimension = { ...Dimensions };
    this.activeCell = { r: 1, c: 1 };
    // Initialize anchor from the default activeCell
    this.activeCellAnchor = refToAnchor(
      this.activeCell,
      this.store.getAxisIndex('row'),
      this.store.getAxisIndex('column'),
    );
  }

  /**
   * `getDimensionRange` returns the range of the dimensions.
   */
  get dimensionRange(): Range {
    return [
      { r: 1, c: 1 },
      { r: this.dimension.rows, c: this.dimension.columns },
    ];
  }

  /**
   * `getDimension` returns the row size of the sheet.
   */
  getDimension(): { rows: number; columns: number } {
    return this.dimension;
  }

  /**
   * `setDimensions` sets the dimension indices for variable row/column sizes.
   */
  setDimensions(rowDim: DimensionIndex, colDim: DimensionIndex): void {
    this.rowDimensions = rowDim;
    this.colDimensions = colDim;
  }

  /**
   * `getRowDimensions` returns the row dimension index.
   */
  getRowDimensions(): DimensionIndex | undefined {
    return this.rowDimensions;
  }

  /**
   * `getColDimensions` returns the column dimension index.
   */
  getColDimensions(): DimensionIndex | undefined {
    return this.colDimensions;
  }

  /**
   * `setRowHeight` sets the height of a row.
   */
  setRowHeight(row: number, height: number): void {
    this.rowDimensions?.setSize(row, height);
    this.store.setDimensionSize('row', row, height);
  }

  /**
   * `clearRowHeight` drops a row's explicit height, returning it to the
   * automatic height its content implies.
   */
  clearRowHeight(row: number): void {
    if (this.rowDimensions) {
      this.rowDimensions.setSize(row, this.rowDimensions.getDefaultSize());
    }
    this.store.clearDimensionSize('row', row);
  }

  /**
   * `setColumnWidth` sets the width of a column.
   */
  setColumnWidth(col: number, width: number): void {
    this.colDimensions?.setSize(col, width);
    this.store.setDimensionSize('column', col, width);
  }

  /**
   * `loadDimensions` loads saved dimension sizes from the store into the DimensionIndex.
   *
   * Only the stored layer is replaced. Row heights fitted to their content
   * are not in the store, so they stay, moved to wherever their rows now sit:
   * the change being loaded may have inserted, deleted or moved rows without
   * this `DimensionIndex` seeing it (`DimensionIndex.realignFitted`).
   */
  async loadDimensions(): Promise<void> {
    if (this.rowDimensions) {
      // Cleared before the read: a height set locally while it is awaited
      // lands in the store and in the layer, and stays even if the read
      // missed it.
      this.rowDimensions.clear();
      const rowHeights = await this.store.getDimensionSizes('row');
      // Before the stored sizes go in: each drops the fitted size at its
      // index, which must by then be the fitted size of the row that is there.
      if (this.rowDimensions.hasFittedSizes()) {
        const rows = this.store.getAxisIndex('row');
        if (!rows.empty) {
          this.rowDimensions.realignFitted(rows);
        } else {
          // No axis IDs (a read-only result set, the memory store): nothing
          // says where a fitted row went, and a read-only view reloads to show
          // different rows altogether. Its rows are measured again.
          this.rowDimensions.clearFitted();
        }
      }
      for (const [index, size] of rowHeights) {
        this.rowDimensions.setSize(index, size);
      }
    }
    if (this.colDimensions) {
      this.colDimensions.clear();
      const colWidths = await this.store.getDimensionSizes('column');
      for (const [index, size] of colWidths) {
        this.colDimensions.setSize(index, size);
      }
    }
  }

  /**
   * `getFreezePane` returns the current freeze pane position.
   */
  getFreezePane(): { frozenRows: number; frozenCols: number } {
    return { frozenRows: this.frozenRows, frozenCols: this.frozenCols };
  }

  /**
   * `setFreezePane` sets the freeze pane position.
   *
   * The boundary is pushed past any merged block it would cut in half: a block
   * that straddles it is not drawable (the renderer paints the frozen pane and
   * the scrolling body from a single block), and it is the state
   * `canMergeSelection`, `planPasteMerges` and `moveRangeTo` all refuse to
   * create. Freezing is the one path that can reach it without moving a block,
   * so it snaps the line rather than refusing the gesture — the whole block
   * ends up frozen, which is what the user asked for plus the rows the layout
   * makes inseparable from them.
   */
  async setFreezePane(frozenRows: number, frozenCols: number): Promise<void> {
    const snapped = this.snapFreezePastMerges(frozenRows, frozenCols);
    this.frozenRows = snapped.frozenRows;
    this.frozenCols = snapped.frozenCols;
    await this.store.setFreezePane(this.frozenRows, this.frozenCols);
  }

  /**
   * `snapFreezePastMerges` grows the given freeze counts until no merged block
   * straddles either boundary. The algorithm is shared with the backend's
   * worksheet settings API (`snapFreezePastMergesOf` in `merging.ts`), so a
   * freeze written through `PUT .../freeze` lands on the same boundary the
   * editor would have chosen.
   */
  private snapFreezePastMerges(
    frozenRows: number,
    frozenCols: number,
  ): { frozenRows: number; frozenCols: number } {
    return snapFreezePastMergesOf(this.merges, frozenRows, frozenCols);
  }

  /**
   * `loadFreezePane` loads the freeze pane position from the store.
   */
  async loadFreezePane(): Promise<void> {
    const { frozenRows, frozenCols } = await this.store.getFreezePane();
    this.frozenRows = frozenRows;
    this.frozenCols = frozenCols;
  }

  /**
   * `loadStyles` loads column/row/sheet styles from the store into local caches.
   */
  async loadStyles(): Promise<void> {
    this.colStyles = await this.store.getColumnStyles();
    this.rowStyles = await this.store.getRowStyles();
    this.sheetStyle = await this.store.getSheetStyle();
    this.rangeStyles = await this.store.getRangeStyles();
    this.conditionalFormats = await this.store.getConditionalFormats();
    this.dataValidations = await this.store.getDataValidations();
  }

  /**
   * `loadMerges` loads merged range metadata from the store into local caches.
   */
  async loadMerges(): Promise<void> {
    this.merges = await this.store.getMerges();
    this.rebuildMergeCoverMap();
  }

  /**
   * `loadFilterState` loads filter metadata from the store.
   */
  async loadFilterState(): Promise<void> {
    const state = await this.store.getFilterState();
    if (!state) {
      this.filterRange = undefined;
      this.filterColumns.clear();
      this.hiddenRows.clear();
      return;
    }

    this.filterRange = toRange(state.range[0], state.range[1]);
    this.filterColumns = new Map();
    for (const [key, condition] of Object.entries(state.columns)) {
      const col = Number(key);
      if (!Number.isFinite(col)) continue;
      this.filterColumns.set(col, { ...condition });
    }
    this.normalizeFilterColumnsToRange();
    this.hiddenRows = new Set(state.hiddenRows.filter((row) => row > 0));
    this.pruneHiddenRowsOutsideFilter();
    this.ensureActiveCellVisibleAfterFiltering();
  }

  /**
   * `loadHiddenState` loads manually hidden rows/columns from the store.
   */
  async loadHiddenState(): Promise<void> {
    const state = await this.store.getHiddenState();
    this.userHiddenRows.clear();
    this.userHiddenColumns.clear();
    if (!state) return;
    for (const row of state.rows) {
      if (row >= 1) this.userHiddenRows.add(row);
    }
    for (const col of state.columns) {
      if (col >= 1) this.userHiddenColumns.add(col);
    }
  }

  /**
   * `isPivotSheet` returns true if this sheet has a pivot table definition.
   */
  isPivotSheet(): boolean {
    return this.pivotDefinition !== undefined;
  }

  /**
   * `invalidateStore` marks the store's cell index as stale.
   */
  invalidateStore(): void {
    this.store.invalidate();
  }

  /**
   * `getPivotDefinition` returns a clone of the pivot definition, or undefined.
   */
  getPivotDefinition(): PivotTableDefinition | undefined {
    return this.pivotDefinition
      ? structuredClone(this.pivotDefinition)
      : undefined;
  }

  /**
   * `loadPivotDefinition` loads the pivot table definition from the store.
   */
  async loadPivotDefinition(): Promise<void> {
    const def = await this.store.getPivotDefinition();
    this.pivotDefinition = def ? structuredClone(def) : undefined;
  }

  /**
   * `hideRows` manually hides the given row indices.
   */
  async hideRows(indices: number[]): Promise<void> {
    for (const row of indices) {
      if (row >= 1) this.userHiddenRows.add(row);
    }
    await this.persistHiddenState();
    this.ensureActiveCellVisibleAfterHiding();
  }

  /**
   * `showRows` unhides the given manually hidden row indices.
   */
  async showRows(indices: number[]): Promise<void> {
    for (const row of indices) {
      this.userHiddenRows.delete(row);
    }
    await this.persistHiddenState();
  }

  /**
   * `hideColumns` manually hides the given column indices.
   */
  async hideColumns(indices: number[]): Promise<void> {
    for (const col of indices) {
      if (col >= 1) this.userHiddenColumns.add(col);
    }
    await this.persistHiddenState();
    this.ensureActiveCellVisibleAfterHiding();
  }

  /**
   * `showColumns` unhides the given manually hidden column indices.
   */
  async showColumns(indices: number[]): Promise<void> {
    for (const col of indices) {
      this.userHiddenColumns.delete(col);
    }
    await this.persistHiddenState();
  }

  /**
   * `persistHiddenState` writes the current hidden state to the store.
   */
  private async persistHiddenState(): Promise<void> {
    if (this.userHiddenRows.size === 0 && this.userHiddenColumns.size === 0) {
      await this.store.setHiddenState(undefined);
      return;
    }
    await this.store.setHiddenState({
      rows: Array.from(this.userHiddenRows).sort((a, b) => a - b),
      columns: Array.from(this.userHiddenColumns).sort((a, b) => a - b),
    });
  }

  /**
   * `hasFilter` returns whether a filter range is active.
   */
  hasFilter(): boolean {
    return !!this.filterRange;
  }

  /**
   * `getFilterRange` returns the active filter range.
   */
  getFilterRange(): Range | undefined {
    return this.filterRange ? cloneRange(this.filterRange) : undefined;
  }

  /**
   * `getHiddenRows` returns all hidden row indices (filter ∪ user-hidden).
   */
  getHiddenRows(): Set<number> {
    if (this.userHiddenRows.size === 0) {
      return new Set(this.hiddenRows);
    }
    const combined = new Set(this.hiddenRows);
    for (const row of this.userHiddenRows) {
      combined.add(row);
    }
    return combined;
  }

  /**
   * `getHiddenColumns` returns manually hidden column indices.
   */
  getHiddenColumns(): Set<number> {
    return new Set(this.userHiddenColumns);
  }

  /**
   * `getUserHiddenRows` returns only manually hidden row indices.
   */
  getUserHiddenRows(): Set<number> {
    return new Set(this.userHiddenRows);
  }

  /**
   * `getFilteredColumns` returns columns that currently have filter criteria.
   */
  getFilteredColumns(): Set<number> {
    return new Set(this.filterColumns.keys());
  }

  /**
   * `getColumnFilterCondition` returns the current condition for `col`.
   */
  getColumnFilterCondition(col: number): FilterCondition | undefined {
    const condition = this.filterColumns.get(col);
    if (!condition) return undefined;
    return {
      ...condition,
      values: condition.values ? [...condition.values] : undefined,
    };
  }

  /**
   * `isColumnInFilter` returns whether `col` is inside the active filter range.
   */
  isColumnInFilter(col: number): boolean {
    if (!this.filterRange) return false;
    return col >= this.filterRange[0].c && col <= this.filterRange[1].c;
  }

  /**
   * `getFilterState` returns the current persisted filter state payload.
   */
  getFilterState(): FilterState | undefined {
    return this.buildFilterStatePayload();
  }

  /**
   * `getColStyles` returns the column-level style map for rendering.
   */
  getColStyles(): Map<number, CellStyle> {
    return this.colStyles;
  }

  /**
   * `getRowStyles` returns the row-level style map for rendering.
   */
  getRowStyles(): Map<number, CellStyle> {
    return this.rowStyles;
  }

  /**
   * `getSheetStyle` returns the sheet-level default style for rendering.
   */
  getSheetStyle(): CellStyle | undefined {
    return this.sheetStyle;
  }

  /**
   * `getRangeStyles` returns the range-level style patches for rendering.
   */
  getRangeStyles(): RangeStylePatch[] {
    return this.rangeStyles.map((patch) => ({
      range: cloneRange(patch.range),
      style: { ...patch.style },
    }));
  }

  /**
   * `getConditionalFormats` returns conditional formatting rules in apply order.
   */
  getConditionalFormats(): ConditionalFormatRule[] {
    return this.conditionalFormats.map((rule) =>
      cloneConditionalFormatRule(rule),
    );
  }

  /**
   * `getDataValidations` returns data-validation rules in apply order.
   */
  getDataValidations(): DataValidationRule[] {
    return this.dataValidations.map((rule) => cloneDataValidationRule(rule));
  }

  /**
   * `getDataValidationAt` returns the rule applying to a cell, if any
   * (last matching rule wins).
   */
  getDataValidationAt(ref: Ref): DataValidationRule | undefined {
    return resolveDataValidationAt(ref, this.dataValidations);
  }

  /**
   * `getMerges` returns merged range metadata for rendering.
   */
  getMerges(): Map<Sref, MergeSpan> {
    return this.merges;
  }

  /**
   * `rebuildMergeCoverMap` rebuilds covered-cell -> anchor lookup.
   *
   * This is the walk the merge budget exists to protect, so it spends the
   * budget itself rather than trusting that whoever wrote the map already did —
   * see `buildMergeCoverMap`, which holds that reasoning and is shared with the
   * frontend's cross-sheet formula resolver, the other reader of the same raw
   * CRDT map.
   *
   * A span the budget refuses is dropped from the in-memory map as well as from
   * the cover map, so the two never disagree about what is merged. Nothing is
   * written back: this is one client clamping what it will render, not a repair
   * of the document, and a repair written from here would race every other
   * replica reading the same map.
   */
  private rebuildMergeCoverMap(): void {
    const { coverToAnchor, admitted, budget } = buildMergeCoverMap(this.merges);
    this.mergeCoverMap = coverToAnchor;
    if (admitted.size !== this.merges.size) {
      this.merges = admitted;
    }
    this.mergeBudget = budget;
  }

  /**
   * `getAnchorSrefForRef` returns anchor sref if ref is in a merge.
   */
  private getAnchorSrefForRef(ref: Ref): Sref {
    const sref = toSref(ref);
    if (this.merges.has(sref)) return sref;
    return this.mergeCoverMap.get(sref) || sref;
  }

  /**
   * `normalizeRefToAnchor` maps covered refs to their merge anchor ref.
   */
  private normalizeRefToAnchor(ref: Ref): Ref {
    return parseRef(this.getAnchorSrefForRef(ref));
  }

  /**
   * `getMergeForRef` returns merge metadata if `ref` is in a merged block.
   */
  private getMergeForRef(
    ref: Ref,
  ): { anchorSref: Sref; anchor: Ref; span: MergeSpan; range: Range } | undefined {
    const anchorSref = this.getAnchorSrefForRef(ref);
    const span = this.merges.get(anchorSref);
    if (!span) return undefined;
    const anchor = parseRef(anchorSref);
    return { anchorSref, anchor, span, range: toMergeRange(anchor, span) };
  }

  /**
   * `getMergeRangeForRef` returns the full merged range if `ref` is inside a
   * merged block (resolving covered cells to their anchor), else undefined.
   * Public so the view can align in-cell control hit-tests with the glyph the
   * renderer draws over the whole merged rect.
   */
  getMergeRangeForRef(ref: Ref): Range | undefined {
    return this.getMergeForRef(ref)?.range;
  }

  /**
   * `expandRangeToMergedBoundaries` expands a range to include full intersecting merges.
   */
  private expandRangeToMergedBoundaries(range: Range): Range {
    let expanded = cloneRange(range);
    let changed = true;

    while (changed) {
      changed = false;
      for (const [anchorSref, span] of this.merges) {
        const mergeRange = toMergeRange(parseRef(anchorSref), span);
        if (!inRange(mergeRange[0], expanded) && !inRange(mergeRange[1], expanded)) {
          const intersects =
            mergeRange[0].r <= expanded[1].r &&
            mergeRange[1].r >= expanded[0].r &&
            mergeRange[0].c <= expanded[1].c &&
            mergeRange[1].c >= expanded[0].c;
          if (!intersects) continue;
        }
        const next = mergeRanges(expanded, mergeRange);
        if (!isSameRange(next, expanded)) {
          expanded = next;
          changed = true;
        }
      }
    }

    return expanded;
  }

  /**
   * `mergeCoveredSrefs` yields all srefs in the given merged block (including anchor).
   */
  private *mergeCoveredSrefs(anchor: Ref, span: MergeSpan): Generator<Sref> {
    for (let r = anchor.r; r < anchor.r + span.rs; r++) {
      for (let c = anchor.c; c < anchor.c + span.cs; c++) {
        yield toSref({ r, c });
      }
    }
  }

  /**
   * `expandChangedSrefsWithMergeAliases` expands refs to include merge aliases.
   */
  private expandChangedSrefsWithMergeAliases(srefs: Iterable<Sref>): Set<Sref> {
    const changed = new Set<Sref>();
    for (const sref of srefs) {
      const anchorSref = this.getAnchorSrefForRef(parseRef(sref));
      const span = this.merges.get(anchorSref);
      if (!span) {
        changed.add(sref);
        continue;
      }
      const anchor = parseRef(anchorSref);
      for (const covered of this.mergeCoveredSrefs(anchor, span)) {
        changed.add(covered);
      }
    }
    return changed;
  }

  /**
   * `getMergesIntersecting` returns merged blocks intersecting `range`.
   */
  private getMergesIntersecting(
    range: Range,
  ): Array<{ anchorSref: Sref; anchor: Ref; span: MergeSpan; range: Range }> {
    const result: Array<{
      anchorSref: Sref;
      anchor: Ref;
      span: MergeSpan;
      range: Range;
    }> = [];
    for (const [anchorSref, span] of this.merges) {
      const anchor = parseRef(anchorSref);
      const mergeRange = toMergeRange(anchor, span);
      const intersects =
        mergeRange[0].r <= range[1].r &&
        mergeRange[1].r >= range[0].r &&
        mergeRange[0].c <= range[1].c &&
        mergeRange[1].c >= range[0].c;
      if (!intersects) continue;
      result.push({ anchorSref, anchor, span, range: mergeRange });
    }
    return result;
  }

  /**
   * `resolveEffectiveStyle` merges sheet → column → row → range → cell styles.
   * Later levels override earlier ones.
   */
  resolveEffectiveStyle(
    row: number,
    col: number,
    cellStyle?: CellStyle,
  ): CellStyle | undefined {
    const s = this.sheetStyle;
    const c = this.colStyles.get(col);
    const r = this.rowStyles.get(row);
    const range = resolveRangeStyleAt(this.rangeStyles, row, col);
    if (!s && !c && !r && !range && !cellStyle) return undefined;
    return { ...s, ...c, ...r, ...range, ...cellStyle };
  }

  /**
   * `getFontSizeLookup` returns how to look up the font size the static styles
   * give a cell, or undefined while none of the layers around the cells sets
   * one, which leaves only the cells' own `s`.
   */
  getFontSizeLookup():
    | ((row: number, col: number, cellStyle?: CellStyle) => number | undefined)
    | undefined {
    // Replaced on most changes; the two edits made in place drop the index.
    if (this.rangeFontSizes?.patches !== this.rangeStyles) {
      this.rangeFontSizes = {
        patches: this.rangeStyles,
        sizes: new RangeFontSizes(this.rangeStyles),
      };
    }
    const { sizes } = this.rangeFontSizes;
    const sets = (styles: Map<number, CellStyle>) => {
      for (const style of styles.values()) {
        if (style.fs !== undefined) return true;
      }
      return false;
    };
    if (
      sizes.empty &&
      this.sheetStyle?.fs === undefined &&
      !sets(this.colStyles) &&
      !sets(this.rowStyles)
    ) {
      return undefined;
    }
    return (row, col, cellStyle) =>
      cellStyle?.fs ??
      sizes.at(row, col) ??
      this.rowStyles.get(row)?.fs ??
      this.colStyles.get(col)?.fs ??
      this.sheetStyle?.fs;
  }

  /**
   * `getCell` returns the cell at the given row and column.
   */
  async getCell(ref: Ref): Promise<Cell | undefined> {
    return this.store.get(this.normalizeRefToAnchor(ref));
  }

  /**
   * `setCell` sets the cell at the given row and column.
   */
  async setCell(ref: Ref, cell: Cell): Promise<void> {
    await this.store.set(this.normalizeRefToAnchor(ref), cell);
  }

  /**
   * `setGrid` sets the grid of cells.
   */
  async setGrid(grid: Grid): Promise<void> {
    await this.store.setGrid(grid);
  }

  /**
   * `deleteCell` removes a cell entirely (used to clear spill ghost cells).
   */
  async deleteCell(ref: Ref): Promise<void> {
    await this.store.delete(ref);
  }

  /**
   * Records that `blockerSref` is preventing the spill anchored at `anchorSref`.
   * Called by the calculator when it detects a conflict.
   */
  registerSpillBlocker(blockerSref: Sref, anchorSref: Sref): void {
    this.spillBlockers.set(blockerSref, anchorSref);
  }

  /**
   * Removes all blocker registrations for the given anchor (called when spill
   * succeeds or the anchor is deleted).
   */
  clearSpillBlockers(anchorSref: Sref): void {
    for (const [blocker, anchor] of this.spillBlockers) {
      if (anchor === anchorSref) this.spillBlockers.delete(blocker);
    }
  }

  /**
   * If `sref` was blocking a spill, returns the anchor that was waiting.
   * Clears the registration so the next recalculation starts fresh.
   */
  private consumeSpillBlocker(sref: Sref): Sref | undefined {
    const anchor = this.spillBlockers.get(sref);
    if (anchor !== undefined) this.spillBlockers.delete(sref);
    return anchor;
  }

  /**
   * `clearSpillGhosts` is the cleanup owed before a spill anchor at `ref` is
   * overwritten or deleted: drop its blocker registrations and, if it spilled,
   * the ghost cells it still owns. Blocked anchors wrote no ghosts, and only
   * cells pointing back at THIS anchor are deleted — see calculator.ts cleanup
   * contract. Cleared ghost positions are added to `changedSrefs` when given.
   */
  private async clearSpillGhosts(
    ref: Ref,
    cell: Cell | undefined,
    changedSrefs?: Set<Sref>,
  ): Promise<void> {
    if (!cell) return;
    const anchorSref = toSref(ref);
    if (cell.spillRows && cell.spillCols && !cell.spillBlocked) {
      this.clearSpillBlockers(anchorSref);
      for (let dr = 0; dr < cell.spillRows; dr++) {
        for (let dc = 0; dc < cell.spillCols; dc++) {
          if (dr === 0 && dc === 0) continue;
          const ghostRef = { r: ref.r + dr, c: ref.c + dc };
          const ghostCell = await this.store.get(ghostRef);
          if (ghostCell?.spillAnchor === anchorSref) {
            await this.store.delete(ghostRef);
            changedSrefs?.add(toSref(ghostRef));
          }
        }
      }
    } else if (cell.spillBlocked) {
      this.clearSpillBlockers(anchorSref);
    }
  }

  /**
   * `setOnRefusal` registers a callback fired when a range gesture is refused
   * (used to surface a message instead of a silent no-op).
   */
  setOnRefusal(
    callback: ((refusal: RangeOpRefusal) => void) | undefined,
  ): void {
    this.onRefusal = callback;
  }

  /**
   * `setOnUndoTabJump` registers a callback fired when an undo or redo
   * replayed a step belonging to a different tab. Switching tabs is the
   * view's business, so the model only reports it.
   */
  setOnUndoTabJump(
    callback: ((selection: UndoSelection) => void) | undefined,
  ): void {
    this.onUndoTabJump = callback;
  }

  /**
   * `refuse` reports a declined range gesture to the registered listener.
   */
  private refuse(refusal: RangeOpRefusal): void {
    this.onRefusal?.(refusal);
  }

  /**
   * `hasFormula` checks if the given row and column has a formula.
   */
  async hasFormula(ref: Ref): Promise<boolean> {
    const cell = await this.getCell(ref);
    return cell && cell.f ? true : false;
  }

  /**
   * `toInputString` returns the input string at the given row and column.
   */
  async toInputString(ref: Ref): Promise<string> {
    const cell = await this.getCell(ref);
    return !cell ? '' : cell.f ? cell.f : cell.v || '';
  }

  /**
   * `toDisplayString` returns the display string at the given row and column.
   */
  async toDisplayString(ref: Ref): Promise<string> {
    const anchor = this.normalizeRefToAnchor(ref);
    const cell = await this.store.get(anchor);
    if (!cell || !cell.v) return '';
    const effective = this.resolveEffectiveStyle(anchor.r, anchor.c, cell.s);
    return formatValue(cell.v, effective?.nf, effective?.dp, {
      currency: effective?.cu,
    });
  }

  /**
   * `applyInputInferenceToGrid` normalizes pasted external cell input values.
   */
  private applyInputInferenceToGrid(grid: Grid): Grid {
    const normalized: Grid = new Map();
    for (const [sref, cell] of grid) {
      if (cell.f) {
        normalized.set(sref, { ...cell });
        continue;
      }

      normalized.set(sref, cellFromInput(cell.v ?? '', cell.s));
    }
    return normalized;
  }

  /**
   * `setData` sets the data at the given row and column. `style`, when given,
   * is merged over the style inferred from the value (Mod+Shift+; writes a
   * date-time shown as a time).
   */
  async setData(
    ref: Ref,
    value: string,
    style?: Partial<CellStyle>,
  ): Promise<void> {
    if (this.pivotDefinition) return;
    this.invalidateCrossSheetCache();
    const target = this.normalizeRefToAnchor(ref);
    this.store.beginBatch();
    try {
      // 01. Update the cell with normalized inferred value and style metadata.
      const existing = await this.store.get(target);

      // Ghost cells are read-only — only the anchor (formula cell) may be edited.
      if (existing?.spillAnchor) return;

      // Clear ghost cells from any previous spill before overwriting the anchor.
      await this.clearSpillGhosts(target, existing);

      const inferred = cellFromInput(value, existing?.s);
      const cell = style
        ? compactCell(inferred, { ...inferred.s, ...style })
        : inferred;

      // If the cell is effectively empty (no value, no formula, no style), delete it.
      if (isEmptyCell(cell)) {
        await this.store.delete(target);
      } else {
        await this.store.set(target, cell);
      }

      // 02. Update the dependencies.
      const targetSref = toSref(target);
      const changedSrefs = this.expandChangedSrefsWithMergeAliases([targetSref]);
      const dependantsMap = await this.store.buildDependantsMap(changedSrefs);

      // 03. If this cell was blocking a spill, include that anchor in recalculation.
      const blockedAnchor = this.consumeSpillBlocker(targetSref);
      if (blockedAnchor) {
        changedSrefs.add(blockedAnchor);
        dependantsMap.set(blockedAnchor, new Set());
      }

      // 04. Calculate the cell and its dependencies.
      await calculate(this, dependantsMap, changedSrefs);

      // 05. Recompute active filter visibility if needed.
      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `removeData` removes the data (value/formula) at the given range,
   * but preserves cell styles. If a cell has no style, it is deleted entirely.
   * Uses getGrid() to iterate only over populated cells for efficiency.
   */
  async removeData(): Promise<boolean> {
    if (this.pivotDefinition) return false;
    this.invalidateCrossSheetCache();
    this.store.beginBatch();
    try {
      const range: Range = this.getRangeOrActiveCell();

      const grid = await this.store.getGrid(range);
      const removeds = new Set<Sref>();

      const unblockedAnchors = new Set<Sref>();

      for (const [sref, cell] of grid) {
        // Ghost cells are read-only — skip silently.
        if (cell.spillAnchor) continue;

        const ref = parseRef(sref);

        // Anchor cell being deleted: clear all its ghost cells first.
        await this.clearSpillGhosts(ref, cell);

        if (cell.s && Object.keys(cell.s).length > 0) {
          // Preserve style, clear value and formula.
          await this.store.set(ref, { s: cell.s });
        } else {
          await this.store.delete(ref);
        }
        removeds.add(sref);

        // If this cell was blocking a spill, queue the anchor for recalculation.
        const blockedAnchor = this.consumeSpillBlocker(sref);
        if (blockedAnchor) unblockedAnchors.add(blockedAnchor);
      }

      if (removeds.size === 0) {
        return false;
      }

      const changedSrefs = this.expandChangedSrefsWithMergeAliases(removeds);
      const dependantsMap = await this.store.buildDependantsMap(changedSrefs);

      // Include previously-blocked anchors so they can re-attempt the spill.
      for (const anchor of unblockedAnchors) {
        changedSrefs.add(anchor);
        if (!dependantsMap.has(anchor)) dependantsMap.set(anchor, new Set());
      }

      await calculate(this, dependantsMap, changedSrefs);

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
      return true;
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `insertRows` inserts rows at the given index.
   */
  async insertRows(index: number, count: number = 1): Promise<void> {
    if (this.pivotDefinition) return;
    await this.shiftCells('row', index, count);
  }

  /**
   * `deleteRows` deletes rows at the given index.
   */
  async deleteRows(index: number, count: number = 1): Promise<void> {
    if (this.pivotDefinition) return;
    await this.shiftCells('row', index, -count);
  }

  /**
   * `insertColumns` inserts columns at the given index.
   */
  async insertColumns(index: number, count: number = 1): Promise<void> {
    if (this.pivotDefinition) return;
    await this.shiftCells('column', index, count);
  }

  /**
   * `deleteColumns` deletes columns at the given index.
   */
  async deleteColumns(index: number, count: number = 1): Promise<void> {
    if (this.pivotDefinition) return;
    await this.shiftCells('column', index, -count);
  }

  /**
   * `moveRows` moves `count` rows starting at `src` to before `dst`. Returns
   * whether the rows actually moved: the reorder is refused when it would
   * split a merged block or land one across a frozen boundary, and a caller
   * that repositions the selection afterwards has to be able to tell that from
   * success.
   */
  async moveRows(src: number, count: number, dst: number): Promise<boolean> {
    return this.moveCells('row', src, count, dst);
  }

  /**
   * `moveColumns` moves `count` columns starting at `src` to before `dst`.
   * Returns whether the columns actually moved; see `moveRows`.
   */
  async moveColumns(src: number, count: number, dst: number): Promise<boolean> {
    return this.moveCells('column', src, count, dst);
  }

  /**
   * Whether an insert would move a stored cell past the last row or column,
   * where nothing could reach it any more. Such an insert is refused, as the
   * REST API does.
   */
  private async pushesOffGrid(
    axis: Axis,
    index: number,
    count: number,
  ): Promise<boolean> {
    const bounds = await this.store.getUsedBounds();
    if (!bounds) return false;
    const last = axis === 'row' ? bounds[1].r : bounds[1].c;
    const limit =
      axis === 'row' ? this.dimension.rows : this.dimension.columns;
    return last >= index && last + count > limit;
  }

  /**
   * `shiftCells` shifts cells along the given axis, then recalculates all formulas.
   */
  private async shiftCells(
    axis: Axis,
    index: number,
    count: number,
  ): Promise<void> {
    if (count > 0 && (await this.pushesOffGrid(axis, index, count))) {
      this.refuse('insert-off-grid');
      return;
    }
    this.invalidateCrossSheetCache();
    // A structural edit renumbers the cells the copy buffer snapshotted, so
    // its source range, grid and merge snapshot no longer describe anything on
    // this sheet. Drop it rather than let a later paste relocate — and now
    // re-create merged blocks — from stale coordinates.
    this.clearCopyBuffer();
    await this.store.shiftCells(axis, index, count);

    // Shift dimension custom sizes
    if (axis === 'row') {
      this.rowDimensions?.shift(index, count);
      this.rowStyles = shiftDimensionMap(this.rowStyles, index, count);
    } else {
      this.colDimensions?.shift(index, count);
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
    this.rebuildMergeCoverMap();
    this.shiftFilterState(axis, index, count);
    this.shiftUserHiddenState(axis, index, count);

    // ActiveCell adjustment is handled by resolveAnchorsToRefs() via axis IDs.
    // For local edits, re-resolve immediately since rowOrder has already changed.
    this.resolveAnchorsToRefs();

    // Batch the freeze pane adjustment and formula recalculation together
    this.store.beginBatch();
    try {
      // Extend continuous outline borders into newly inserted rows/columns
      // so an outer border that ran across the insertion seam stays unbroken.
      if (count > 0) {
        await this.extendBordersAcrossInsertion(axis, index, count);
      }

      // Adjust freeze pane when inserting/deleting near the freeze boundary
      const frozenBefore = { rows: this.frozenRows, cols: this.frozenCols };
      const frozen = axis === 'row' ? this.frozenRows : this.frozenCols;
      if (frozen > 0) {
        if (count > 0 && index <= frozen) {
          // Insert within frozen area: expand frozen region
          const newFrozen = frozen + count;
          if (axis === 'row') {
            this.frozenRows = newFrozen;
          } else {
            this.frozenCols = newFrozen;
          }
        } else if (count < 0) {
          const absCount = Math.abs(count);
          // Delete within frozen area: shrink frozen region
          if (index <= frozen) {
            const deletedInFrozen = Math.min(absCount, frozen - index + 1);
            const newFrozen = Math.max(0, frozen - deletedInFrozen);
            if (axis === 'row') {
              this.frozenRows = newFrozen;
            } else {
              this.frozenCols = newFrozen;
            }
          }
        }
      }

      // Both the boundary and the merge map have moved, so either edge can now
      // cut a block in half — the state `planPasteMerges` and `moveRangeTo`
      // refuse to create. Snap the boundary past it, as `setFreezePane` does.
      const snapped = this.snapFreezePastMerges(
        this.frozenRows,
        this.frozenCols,
      );
      this.frozenRows = snapped.frozenRows;
      this.frozenCols = snapped.frozenCols;
      if (
        frozenBefore.rows !== this.frozenRows ||
        frozenBefore.cols !== this.frozenCols
      ) {
        await this.store.setFreezePane(this.frozenRows, this.frozenCols);
      }

      await this.recalculateAllFormulaCells();

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `extendBordersAcrossInsertion` writes continuous outline borders into
   * rows/columns just inserted by `shiftCells`. When both cells flanking
   * the insertion seam share a vertical border (for row inserts) or a
   * horizontal border (for column inserts), the inserted cells inherit
   * that border so the outline does not break — matching the behavior of
   * Google Sheets.
   */
  private async extendBordersAcrossInsertion(
    axis: Axis,
    index: number,
    count: number,
  ): Promise<void> {
    if (count <= 0 || index <= 1) return;

    // Border keys that span the insertion seam:
    //   row insert -> vertical borders (bl, br) running through the seam
    //   col insert -> horizontal borders (bt, bb) running through the seam
    const keys: Array<'bt' | 'bb' | 'bl' | 'br'> =
      axis === 'row' ? ['bl', 'br'] : ['bt', 'bb'];

    // `cellsInRange` only iterates populated rows/cols, so an open-ended
    // bound here just means "every populated cell on this seam line".
    const upper = Number.MAX_SAFE_INTEGER;
    const beforeRange: Range = axis === 'row'
      ? [{ r: index - 1, c: 1 }, { r: index - 1, c: upper }]
      : [{ r: 1, c: index - 1 }, { r: upper, c: index - 1 }];
    const afterRange: Range = axis === 'row'
      ? [{ r: index + count, c: 1 }, { r: index + count, c: upper }]
      : [{ r: 1, c: index + count }, { r: upper, c: index + count }];

    const before = await this.store.getGrid(beforeRange);
    const after = await this.store.getGrid(afterRange);

    const candidates = new Set<number>();
    for (const sref of before.keys()) {
      const ref = parseRef(sref);
      candidates.add(axis === 'row' ? ref.c : ref.r);
    }
    for (const sref of after.keys()) {
      const ref = parseRef(sref);
      candidates.add(axis === 'row' ? ref.c : ref.r);
    }

    for (const other of candidates) {
      const beforeRef: Ref = axis === 'row'
        ? { r: index - 1, c: other }
        : { r: other, c: index - 1 };
      const afterRef: Ref = axis === 'row'
        ? { r: index + count, c: other }
        : { r: other, c: index + count };

      const beforeStyle = await this.getStyle(beforeRef);
      const afterStyle = await this.getStyle(afterRef);

      const inheritedKeys = keys.filter(
        (key) => beforeStyle?.[key] === true && afterStyle?.[key] === true,
      );
      if (inheritedKeys.length === 0) continue;

      for (let i = 0; i < count; i++) {
        const insertedRef: Ref = axis === 'row'
          ? { r: index + i, c: other }
          : { r: other, c: index + i };
        const existing = await this.getStyle(insertedRef);

        const patch: Partial<CellStyle> = {};
        for (const key of inheritedKeys) {
          if (existing?.[key] !== true) {
            patch[key] = true;
          }
        }
        if (Object.keys(patch).length > 0) {
          await this.setStyle(insertedRef, patch);
        }
      }
    }
  }

  /**
   * `moveCells` moves cells along the given axis, then recalculates all
   * formulas. Returns whether anything moved: a no-op destination, a split
   * merged block and a block that would land across a frozen boundary all
   * leave the sheet untouched, and the caller has to be able to tell that from
   * a move that happened.
   */
  private async moveCells(
    axis: Axis,
    src: number,
    count: number,
    dst: number,
    options?: { skipPostRecalculate?: boolean },
  ): Promise<boolean> {
    this.invalidateCrossSheetCache();
    // No-op if source and destination are the same
    if (dst >= src && dst <= src + count) {
      return false;
    }

    for (const [anchorSref, span] of this.merges) {
      const anchor = parseRef(anchorSref);
      if (isMergeSplitByMove(anchor, span, axis, src, count)) {
        return false;
      }
    }

    // A reordered block may not land across a freeze boundary — the invariant
    // `canMergeSelection` enforces for the merge button, `planPasteMerges` for
    // a paste and `moveRangeTo` for a drag-move. The reorder does not move the
    // boundary, so the check runs against the merge map the move would
    // produce, before anything is written — and against each block's own
    // position before it, so a block that already straddled (freely creatable
    // before this invariant existed) does not refuse every reorder on the tab.
    if (
      moveStraddlingFreeze(
        this.merges,
        axis,
        src,
        count,
        dst,
        this.frozenRows,
        this.frozenCols,
      )
    ) {
      this.refuse('merge-move-frozen');
      return false;
    }

    // The reorder renumbers the cells the copy buffer snapshotted; see
    // `shiftCells`.
    this.clearCopyBuffer();

    await this.store.moveCells(axis, src, count, dst);

    // Move dimension custom sizes
    if (axis === 'row') {
      this.rowDimensions?.move(src, count, dst);
      this.rowStyles = moveDimensionMap(this.rowStyles, src, count, dst);
    } else {
      this.colDimensions?.move(src, count, dst);
      this.colStyles = moveDimensionMap(this.colStyles, src, count, dst);
    }
    this.rangeStyles = moveRangeStylePatches(
      this.rangeStyles,
      axis,
      src,
      count,
      dst,
    );
    this.conditionalFormats = moveConditionalFormatRules(
      this.conditionalFormats,
      axis,
      src,
      count,
      dst,
    );
    this.dataValidations = moveDataValidationRules(
      this.dataValidations,
      axis,
      src,
      count,
      dst,
    );
    this.merges = moveMergeMap(this.merges, axis, src, count, dst);
    this.rebuildMergeCoverMap();
    this.moveFilterState(axis, src, count, dst);
    this.moveUserHiddenState(axis, src, count, dst);

    // Remap activeCell
    this.activeCell = this.normalizeRefToAnchor(
      moveRef(this.activeCell, axis, src, count, dst),
    );

    // Remap ranges
    if (this.ranges.length > 0) {
      this.ranges = this.ranges.map((r) =>
        this.expandRangeToMergedBoundaries([
          moveRef(r[0], axis, src, count, dst),
          moveRef(r[1], axis, src, count, dst),
        ]),
      );
    }

    if (options?.skipPostRecalculate) {
      return true;
    }

    // Batch the formula recalculation
    this.store.beginBatch();
    try {
      await this.recalculateAllFormulaCells();
      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }
    return true;
  }

  /**
   * `recalculateAllFormulaCells` recalculates all formula cells in the worksheet.
   */
  private async recalculateAllFormulaCells(): Promise<void> {
    const formulaGrid = await this.store.getFormulaGrid();
    const allSrefs = new Set<Sref>(formulaGrid.keys());

    if (allSrefs.size > 0) {
      const dependantsMap = await this.store.buildDependantsMap(allSrefs);
      await calculate(this, dependantsMap, allSrefs);
    }
  }

  /**
   * `buildFilterStatePayload` serializes in-memory filter state for persistence.
   */
  private buildFilterStatePayload(): FilterState | undefined {
    return buildFilterStatePayload(
      this.filterRange,
      this.filterColumns,
      this.hiddenRows,
      (col) => this.isColumnInFilter(col),
    );
  }

  /**
   * `normalizeFilterColumnsToRange` removes criteria outside the active filter range.
   */
  private normalizeFilterColumnsToRange(): void {
    normalizeFilterColumnsToRange(
      this.filterRange,
      this.filterColumns,
      (col) => this.isColumnInFilter(col),
    );
  }

  /**
   * `pruneHiddenRowsOutsideFilter` keeps hidden rows within filter data rows only.
   */
  private pruneHiddenRowsOutsideFilter(): void {
    this.hiddenRows = pruneHiddenRowsOutsideFilter(
      this.filterRange,
      this.hiddenRows,
    );
  }

  /**
   * `rowMatchesFilters` evaluates all column criteria for a row.
   * `excludedCol` is ignored (used for filter dropdown option derivation).
   */
  private async rowMatchesFilters(
    row: number,
    excludedCol?: number,
  ): Promise<boolean> {
    for (const [col, condition] of this.filterColumns) {
      if (col === excludedCol) continue;
      const cell = await this.getCell({ r: row, c: col });
      const value = normalizeFilterText(
        (cell as { v?: unknown } | undefined)?.v,
      );
      if (!matchesFilterCondition(value, condition)) {
        return false;
      }
    }
    return true;
  }

  /**
   * `recomputeFilterHiddenRows` recalculates hidden rows for the active filter.
   */
  private async recomputeFilterHiddenRows(): Promise<void> {
    if (!this.filterRange) {
      this.hiddenRows.clear();
      await this.store.setFilterState(undefined);
      return;
    }

    // Keep range bounded to valid dimensions.
    this.filterRange = toRange(
      {
        r: Math.max(1, this.filterRange[0].r),
        c: Math.max(1, this.filterRange[0].c),
      },
      {
        r: Math.min(this.dimension.rows, this.filterRange[1].r),
        c: Math.min(this.dimension.columns, this.filterRange[1].c),
      },
    );

    // Require at least one data row.
    if (this.filterRange[1].r <= this.filterRange[0].r) {
      this.filterRange = undefined;
      this.filterColumns.clear();
      this.hiddenRows.clear();
      await this.store.setFilterState(undefined);
      return;
    }

    this.normalizeFilterColumnsToRange();
    const nextHidden = new Set<number>();
    const dataStart = this.filterRange[0].r + 1;
    const dataEnd = this.filterRange[1].r;

    if (this.filterColumns.size > 0) {
      for (let row = dataStart; row <= dataEnd; row++) {
        if (!(await this.rowMatchesFilters(row))) {
          nextHidden.add(row);
        }
      }
    }

    this.hiddenRows = nextHidden;
    this.ensureActiveCellVisibleAfterFiltering();
    await this.store.setFilterState(this.buildFilterStatePayload());
  }

  /**
   * `shiftFilterState` remaps filter metadata for insert/delete operations.
   */
  private shiftFilterState(axis: Axis, index: number, count: number): void {
    if (!this.filterRange) {
      return;
    }

    if (axis === 'row') {
      const startRow = shiftFilterBoundary(this.filterRange[0].r, index, count);
      const endRow = shiftFilterBoundary(this.filterRange[1].r, index, count);
      this.filterRange = toRange(
        { r: Math.max(1, startRow), c: this.filterRange[0].c },
        { r: Math.max(1, endRow), c: this.filterRange[1].c },
      );

      const hiddenMap = new Map<number, number>();
      for (const row of this.hiddenRows) {
        hiddenMap.set(row, 1);
      }
      const shifted = shiftDimensionMap(hiddenMap, index, count);
      this.hiddenRows = new Set(shifted.keys());
      this.pruneHiddenRowsOutsideFilter();
      return;
    }

    const startCol = shiftFilterBoundary(this.filterRange[0].c, index, count);
    const endCol = shiftFilterBoundary(this.filterRange[1].c, index, count);
    this.filterRange = toRange(
      { r: this.filterRange[0].r, c: Math.max(1, startCol) },
      { r: this.filterRange[1].r, c: Math.max(1, endCol) },
    );

    const columnMap = new Map<number, FilterCondition>();
    for (const [col, condition] of this.filterColumns) {
      columnMap.set(col, condition);
    }
    this.filterColumns = shiftDimensionMap(columnMap, index, count);
    this.normalizeFilterColumnsToRange();
  }

  /**
   * `moveFilterState` remaps filter metadata for move operations.
   */
  private moveFilterState(axis: Axis, src: number, count: number, dst: number): void {
    if (!this.filterRange) {
      return;
    }

    if (axis === 'row') {
      const startRow = remapIndex(this.filterRange[0].r, src, count, dst);
      const endRow = remapIndex(this.filterRange[1].r, src, count, dst);
      this.filterRange = toRange(
        { r: startRow, c: this.filterRange[0].c },
        { r: endRow, c: this.filterRange[1].c },
      );

      const hiddenMap = new Map<number, number>();
      for (const row of this.hiddenRows) {
        hiddenMap.set(row, 1);
      }
      const moved = moveDimensionMap(hiddenMap, src, count, dst);
      this.hiddenRows = new Set(moved.keys());
      this.pruneHiddenRowsOutsideFilter();
      return;
    }

    const startCol = remapIndex(this.filterRange[0].c, src, count, dst);
    const endCol = remapIndex(this.filterRange[1].c, src, count, dst);
    this.filterRange = toRange(
      { r: this.filterRange[0].r, c: startCol },
      { r: this.filterRange[1].r, c: endCol },
    );

    const columnMap = new Map<number, FilterCondition>();
    for (const [col, condition] of this.filterColumns) {
      columnMap.set(col, condition);
    }
    this.filterColumns = moveDimensionMap(columnMap, src, count, dst);
    this.normalizeFilterColumnsToRange();
  }

  /**
   * `shiftUserHiddenState` remaps user-hidden indices for insert/delete operations.
   */
  private shiftUserHiddenState(axis: Axis, index: number, count: number): void {
    if (axis === 'row' && this.userHiddenRows.size > 0) {
      const map = new Map<number, number>();
      for (const row of this.userHiddenRows) map.set(row, 1);
      const shifted = shiftDimensionMap(map, index, count);
      this.userHiddenRows = new Set(shifted.keys());
    }
    if (axis === 'column' && this.userHiddenColumns.size > 0) {
      const map = new Map<number, number>();
      for (const col of this.userHiddenColumns) map.set(col, 1);
      const shifted = shiftDimensionMap(map, index, count);
      this.userHiddenColumns = new Set(shifted.keys());
    }
  }

  /**
   * `moveUserHiddenState` remaps user-hidden indices for move operations.
   */
  private moveUserHiddenState(axis: Axis, src: number, count: number, dst: number): void {
    if (axis === 'row' && this.userHiddenRows.size > 0) {
      const map = new Map<number, number>();
      for (const row of this.userHiddenRows) map.set(row, 1);
      const moved = moveDimensionMap(map, src, count, dst);
      this.userHiddenRows = new Set(moved.keys());
    }
    if (axis === 'column' && this.userHiddenColumns.size > 0) {
      const map = new Map<number, number>();
      for (const col of this.userHiddenColumns) map.set(col, 1);
      const moved = moveDimensionMap(map, src, count, dst);
      this.userHiddenColumns = new Set(moved.keys());
    }
  }

  /**
   * `isRowHidden` checks if a row is hidden by filter or user.
   */
  private isRowHidden(row: number): boolean {
    return this.hiddenRows.has(row) || this.userHiddenRows.has(row);
  }

  /**
   * `isColumnHidden` checks if a column is manually hidden by the user.
   */
  private isColumnHidden(col: number): boolean {
    return this.userHiddenColumns.has(col);
  }

  /**
   * `ensureActiveCellVisibleAfterFiltering` moves active cell off hidden rows.
   */
  private ensureActiveCellVisibleAfterFiltering(): void {
    if (!this.isRowHidden(this.activeCell.r)) {
      return;
    }

    let targetRow: number | undefined;
    if (
      this.filterRange &&
      this.activeCell.r > this.filterRange[0].r &&
      this.activeCell.r <= this.filterRange[1].r
    ) {
      targetRow = this.filterRange[0].r;
    } else {
      for (let r = this.activeCell.r + 1; r <= this.dimension.rows; r++) {
        if (!this.isRowHidden(r)) {
          targetRow = r;
          break;
        }
      }
      if (targetRow === undefined) {
        for (let r = this.activeCell.r - 1; r >= 1; r--) {
          if (!this.isRowHidden(r)) {
            targetRow = r;
            break;
          }
        }
      }
    }

    if (targetRow === undefined) {
      return;
    }

    this.ranges = [];
    this.setActiveCell({ r: targetRow, c: this.activeCell.c });
  }

  /**
   * `ensureActiveCellVisibleAfterHiding` moves active cell off hidden rows/columns.
   */
  private ensureActiveCellVisibleAfterHiding(): void {
    let { r, c } = this.activeCell;
    let moved = false;

    if (this.isRowHidden(r)) {
      const next = this.findNextVisibleRow(r, 'down')
        ?? this.findNextVisibleRow(r, 'up');
      if (next === undefined) return;
      r = next;
      moved = true;
    }

    if (this.isColumnHidden(c)) {
      const next = this.findNextVisibleColumn(c, 'right')
        ?? this.findNextVisibleColumn(c, 'left');
      if (next === undefined) return;
      c = next;
      moved = true;
    }

    if (moved) {
      this.ranges = [];
      this.setActiveCell({ r, c });
    }
  }

  /**
   * `findNextVisibleRow` returns the next non-hidden row from `row` in `direction`.
   */
  private findNextVisibleRow(
    row: number,
    direction: 'up' | 'down',
  ): number | undefined {
    const delta = direction === 'down' ? 1 : -1;
    let current = row;
    while (current >= 1 && current <= this.dimension.rows) {
      if (!this.isRowHidden(current)) {
        return current;
      }
      current += delta;
    }
    return undefined;
  }

  /**
   * `findNextVisibleColumn` returns the next non-hidden column from `col` in `direction`.
   */
  private findNextVisibleColumn(
    col: number,
    direction: 'left' | 'right',
  ): number | undefined {
    const delta = direction === 'right' ? 1 : -1;
    let current = col;
    while (current >= 1 && current <= this.dimension.columns) {
      if (!this.isColumnHidden(current)) {
        return current;
      }
      current += delta;
    }
    return undefined;
  }

  /**
   * `createGrid` fetches the grid by the given range.
   */
  async fetchGrid(range: Range): Promise<Grid> {
    return this.store.getGrid(range);
  }

  private normalizeStylePatch(
    style: Partial<CellStyle>,
  ): CellStyle | undefined {
    return normalizeStylePatch(style);
  }

  private mergeStylePatch(
    base: CellStyle | undefined,
    patch: Partial<CellStyle>,
  ): CellStyle | undefined {
    return mergeStylePatch(base, patch);
  }



  private getStyleSources(): StyleSources {
    return {
      sheetStyle: this.sheetStyle,
      colStyles: this.colStyles,
      rowStyles: this.rowStyles,
      rangeStyles: this.rangeStyles,
    };
  }

  private compactShadowedRangeStyles(): boolean {
    const compacted = pruneShadowedRangeStylePatches(this.rangeStyles);
    if (sameRangeStylePatchList(compacted, this.rangeStyles)) {
      return false;
    }
    this.rangeStyles = compacted;
    return true;
  }

  private async addRangeStylePatch(
    range: Range,
    patch: Partial<CellStyle>,
  ): Promise<void> {
    const normalizedStyle = this.normalizeStylePatch(patch);
    if (!normalizedStyle) {
      return;
    }

    const normalizedPatch = normalizeRangeStylePatch({
      range: cloneRange(range),
      style: normalizedStyle,
    });
    if (!normalizedPatch) {
      return;
    }

    const current = this.rangeStyles;
    const sources = this.getStyleSources();

    // If the style only sets defaults and no layer needs overriding, skip.
    const prunedStyle = pruneRedundantDefaultStyleKeys(
      normalizedPatch.range,
      normalizedPatch.style,
      sources,
    );
    if (!prunedStyle) {
      return;
    }
    normalizedPatch.style = prunedStyle;

    // If the newest patch targets the exact same range, merge style payloads
    // in place so repeated toggles do not keep appending redundant patches.
    const tail = current[current.length - 1];
    if (tail && isSameRange(tail.range, normalizedPatch.range)) {
      const mergedTailStyle = this.mergeStylePatch(
        tail.style,
        normalizedPatch.style,
      );
      if (!mergedTailStyle) {
        return;
      }

      const normalizedTailStyle = pruneRedundantDefaultStyleKeys(
        tail.range,
        mergedTailStyle,
        sources,
        current.length - 1,
      );
      if (!normalizedTailStyle) {
        this.rangeStyles = current.slice(0, -1);
        this.compactShadowedRangeStyles();
        await this.store.setRangeStyles(this.rangeStyles);
        return;
      }

      if (stylesEqual(normalizedTailStyle, tail.style)) {
        return;
      }
      tail.style = { ...normalizedTailStyle };
      this.rangeFontSizes = undefined;
      this.compactShadowedRangeStyles();
      await this.store.setRangeStyles(this.rangeStyles);
      return;
    }

    let nextPatch = normalizedPatch;
    let replaceFrom = current.length;

    for (let i = current.length - 1; i >= 0; i--) {
      const prev = current[i];
      const merged = tryMergeRangeStylePatches(prev, nextPatch);
      if (!merged) {
        break;
      }

      // New patch is fully absorbed by existing tail patch: no-op.
      if (isSameRange(merged.range, prev.range)) {
        if (i === current.length - 1) {
          return;
        }

        this.rangeStyles = current.slice(0, i + 1);
        this.compactShadowedRangeStyles();
        await this.store.setRangeStyles(this.rangeStyles);
        return;
      }

      nextPatch = merged;
      replaceFrom = i;
    }

    if (replaceFrom === current.length) {
      this.rangeStyles.push(nextPatch);
      this.rangeFontSizes = undefined;
      await this.store.addRangeStyle(nextPatch);
      if (this.compactShadowedRangeStyles()) {
        await this.store.setRangeStyles(this.rangeStyles);
      }
      return;
    }

    this.rangeStyles = [...current.slice(0, replaceFrom), nextPatch];
    this.compactShadowedRangeStyles();
    await this.store.setRangeStyles(this.rangeStyles);
  }

  private async applyStylePatchToExistingCells(
    range: Range,
    patch: Partial<CellStyle>,
  ): Promise<void> {
    const normalizedStyle = this.normalizeStylePatch(patch);
    if (!normalizedStyle) {
      return;
    }

    const grid = await this.store.getGrid(range);
    const visited = new Set<Sref>();
    for (const [sref] of grid) {
      const ref = parseRef(sref);
      const anchor = this.normalizeRefToAnchor(ref);
      const anchorSref = toSref(anchor);
      if (visited.has(anchorSref)) {
        continue;
      }
      visited.add(anchorSref);

      const existing = await this.store.get(anchor);
      if (!existing?.s) {
        continue;
      }

      const conflictPatch: Partial<
        Record<keyof CellStyle, CellStyle[keyof CellStyle]>
      > = {};
      for (const key of Object.keys(normalizedStyle) as Array<keyof CellStyle>) {
        const prev = existing.s[key];
        const next = normalizedStyle[key];
        if (prev === undefined || prev === next) {
          continue;
        }
        conflictPatch[key] = next as CellStyle[keyof CellStyle];
      }

      if (Object.keys(conflictPatch).length === 0) {
        continue;
      }

      await this.setStyle(anchor, conflictPatch as Partial<CellStyle>);
    }
  }

  private async clearCellStylesInRange(range: Range): Promise<void> {
    const grid = await this.store.getGrid(range);
    const visited = new Set<Sref>();
    for (const [sref] of grid) {
      const ref = parseRef(sref);
      const anchor = this.normalizeRefToAnchor(ref);
      const anchorSref = toSref(anchor);
      if (visited.has(anchorSref)) {
        continue;
      }
      visited.add(anchorSref);

      const existing = await this.store.get(anchor);
      if (!existing?.s) {
        continue;
      }

      const nextCell = compactCell(existing);
      if (isEmptyCell(nextCell)) {
        await this.store.delete(anchor);
      } else {
        await this.store.set(anchor, nextCell);
      }
    }
  }


  /**
   * `getCopyRange` returns the source range from the last copy operation,
   * or undefined if no copy buffer exists.
   */
  public getCopyRange(): Range | undefined {
    return this.copyBuffer?.sourceRange;
  }

  /**
   * `isCutMode` returns true if the current copy buffer is from a cut operation.
   */
  public isCutMode(): boolean {
    return this.copyBuffer?.isCut === true;
  }

  /**
   * `clearCopyBuffer` clears the internal copy buffer. A paste no longer
   * clears it — repeat pastes stay internal — so the buffer outlives the
   * gesture that filled it, and every edit that renumbers the cells it
   * snapshotted must call this: `shiftCells`, `moveCells`,
   * `sortFilterByColumn`, and `undo` / `redo`, which replay any of them.
   * Edits made by *peers* arrive as a reload rather than a call, so they are
   * caught by `revalidateCopyBuffer` instead. Escape clears it from the view.
   */
  public clearCopyBuffer(): void {
    this.copyBuffer = undefined;
  }

  /**
   * `anchorsForRange` records the axis IDs at a range's corners, so a later
   * pass can tell whether the rows and columns it named are still the ones at
   * those indices. Returns undefined past axis-ID coverage, where there is
   * nothing to compare against.
   */
  private anchorsForRange(
    range: Range,
  ): { start: CellAnchor; end: CellAnchor } | undefined {
    const rows = this.store.getAxisIndex('row');
    const cols = this.store.getAxisIndex('column');
    const start = refToAnchor(range[0], rows, cols);
    const end = refToAnchor(range[1], rows, cols);
    return start && end ? { start, end } : undefined;
  }

  /**
   * `revalidateCopyBuffer` drops the copy buffer when the rows or columns it
   * snapshotted have been renumbered underneath it — the same invariant
   * `shiftCells` and `moveCells` keep by clearing outright, but for edits this
   * replica did not make: a peer's row insert or reorder arrives as a reload,
   * not as a call into those methods, and the buffer's `sourceRange` is plain
   * indices. Pasting from a stale one relocates formulas — and now re-creates
   * merged blocks — at the wrong place.
   *
   * A remote edit that renumbers nothing (a cell value, a style) leaves the
   * anchors resolving to the same refs, so the buffer survives: a peer typing
   * must not empty the user's clipboard.
   */
  public revalidateCopyBuffer(): void {
    const buffer = this.copyBuffer;
    if (!buffer?.sourceAnchors) return;

    const rows = this.store.getAxisIndex('row');
    const cols = this.store.getAxisIndex('column');
    const start = anchorToRef(buffer.sourceAnchors.start, rows, cols);
    const end = anchorToRef(buffer.sourceAnchors.end, rows, cols);
    if (
      !start ||
      !end ||
      !isSameRef(start, buffer.sourceRange[0]) ||
      !isSameRef(end, buffer.sourceRange[1])
    ) {
      this.clearCopyBuffer();
    }
  }

  /**
   * `copy` copies the selected range and returns the TSV text for the system clipboard.
   * Also stores the full grid (with formulas and styles) in an internal buffer
   * for formula-aware paste.
   */
  public async copy(): Promise<{ text: string }> {
    const range: Range = this.getRangeOrActiveCell();
    const grid = await this.fetchGrid(range);
    const rangeStyles = clipRangeStylePatches(this.rangeStyles, range);
    const merges = this.snapshotMergesIn(range);
    const text = grid2string(grid);
    this.copyBuffer = {
      sourceRange: range,
      sourceAnchors: this.anchorsForRange(range),
      grid,
      rangeStyles,
      merges,
      text,
      isCut: false,
    };
    return { text };
  }

  /**
   * `cut` cuts the selected range and returns the TSV text for the system clipboard.
   * Like copy, but marks the buffer so paste will clear the source cells.
   */
  public async cut(): Promise<{ text: string }> {
    const range: Range = this.getRangeOrActiveCell();
    const grid = await this.fetchGrid(range);
    const rangeStyles = clipRangeStylePatches(this.rangeStyles, range);
    const merges = this.snapshotMergesIn(range);
    const text = grid2string(grid);
    this.copyBuffer = {
      sourceRange: range,
      sourceAnchors: this.anchorsForRange(range),
      grid,
      rangeStyles,
      merges,
      text,
      isCut: true,
    };
    return { text };
  }

  /**
   * `snapshotMergesIn` returns the merged blocks that lie entirely inside
   * `range`, as the copy buffer records them. A block the range only clips is
   * left out: its layout cannot be reproduced from a partial copy, and a copy
   * — unlike a drag-move — destroys nothing at the source, so there is nothing
   * to refuse. (`getRangeOrActiveCell` expands a selection to merged
   * boundaries, so the UI cannot reach that case; the filter guards a
   * programmatic caller.)
   */
  private snapshotMergesIn(
    range: Range,
  ): Array<{ anchor: Ref; span: MergeSpan }> {
    return this.getMergesIntersecting(range)
      .filter((m) => isRangeInRange(m.range, range))
      .map((m) => ({ anchor: m.anchor, span: m.span }));
  }

  /**
   * `paste` pastes content with three-tier logic:
   * 1. Internal paste (copyBuffer matches clipboard text) — relocates formula references
   * 2. Spreadsheet HTML paste (Google Sheets / Excel) — parses HTML table with styles
   * 3. Plain TSV paste — existing behavior
   *
   * Merged blocks travel with an internal paste only: the copy buffer knows
   * which blocks were copied and which region they came from. An external
   * grid carries no merge metadata, and its bounding box is not the region
   * the user pasted, so external pastes leave the merge layout alone (see
   * `docs/design/sheets/sheet.md`).
   */
  public async paste(options: { text?: string; html?: string }): Promise<void> {
    if (this.pivotDefinition) return;
    this.invalidateCrossSheetCache();
    const { text, html } = options;
    let grid: Grid;
    let rangeStylePatches: RangeStylePatch[] = [];
    let shouldInferPastedInput = false;
    let isCut = false;
    let cutSourceRange: Range | undefined;
    let cutRefMap: Map<Sref, Sref> | undefined;
    // Merged blocks the paste re-creates at the destination, and the ones it
    // replaces there. Both stay empty for an external paste.
    let pastedMerges: Array<{ anchor: Ref; span: MergeSpan }> = [];
    let replacedMerges: Array<{
      anchorSref: Sref;
      anchor: Ref;
      span: MergeSpan;
    }> = [];

    // The region the paste wrote, for the post-paste selection. An internal
    // paste knows it exactly; an external one only has its grid's bounding box.
    let pastedRange: Range | undefined;

    // A paste that writes a *single* cell starts at the merge anchor, never at
    // a cell a block covers: a value written to a covered cell is hidden under
    // the block and resurfaces only on unmerge. A multi-cell paste keeps
    // `activeCell` as its top-left — `selectRow`, `selectColumn` and
    // `selectAllCells` place `activeCell` at the head of the selection without
    // normalizing, so normalizing here would slide the whole grid up or left
    // off the cells the user selected and overwrite unrelated ones.
    const anchorStart = this.normalizeRefToAnchor(this.activeCell);

    if (this.copyBuffer && text === this.copyBuffer.text) {
      const sourceRange = this.copyBuffer.sourceRange;
      const destStart = isCollapsedRange(sourceRange)
        ? anchorStart
        : this.activeCell;

      // Internal paste: relocate formulas based on position delta
      grid = relocateGrid(this.copyBuffer.grid, sourceRange, destStart);
      const deltaRow = destStart.r - sourceRange[0].r;
      const deltaCol = destStart.c - sourceRange[0].c;
      rangeStylePatches = translateRangeStylePatches(
        this.copyBuffer.rangeStyles,
        deltaRow,
        deltaCol,
      );

      const plan = this.planPasteMerges(
        sourceRange,
        this.copyBuffer.merges,
        deltaRow,
        deltaCol,
        grid.size > 0,
        this.copyBuffer.isCut,
      );
      // A paste that would split a merged block at the destination, or land one
      // across a freeze boundary, is refused whole rather than corrupting the
      // merge map — the rule `moveRangeTo` follows. Nothing has been written
      // yet, so returning here leaves the sheet untouched.
      if (!plan.ok) {
        this.refuse(plan.refusal);
        return;
      }
      pastedMerges = plan.pasted;
      replacedMerges = plan.replaced;

      // The pasted region is the copied *range* translated by the delta, not
      // the grid's bounding box: a merged block's covered cells hold nothing,
      // so the grid omits them and its box is smaller than what was pasted.
      if (grid.size > 0 || pastedMerges.length > 0) {
        pastedRange = [
          { r: sourceRange[0].r + deltaRow, c: sourceRange[0].c + deltaCol },
          { r: sourceRange[1].r + deltaRow, c: sourceRange[1].c + deltaCol },
        ];
      }

      if (this.copyBuffer.isCut) {
        isCut = true;
        cutSourceRange = sourceRange;
        cutRefMap = buildCutRefMap(sourceRange, deltaRow, deltaCol);
        // Cut pastes only once
        this.copyBuffer = undefined;
      }
    } else if (html && isSpreadsheetHtml(html)) {
      // Spreadsheet HTML paste (Google Sheets / Excel)
      grid = this.normalizeSingleCellGrid(
        html2grid(html, this.activeCell),
        anchorStart,
      );
      shouldInferPastedInput = true;
    } else if (text) {
      // Plain TSV paste
      grid = this.normalizeSingleCellGrid(
        string2grid(this.activeCell, text),
        anchorStart,
      );
      shouldInferPastedInput = true;
    } else {
      return;
    }

    if (shouldInferPastedInput) {
      grid = this.applyInputInferenceToGrid(grid);
    }

    this.store.beginBatch();
    try {
      await this.setGrid(grid);

      // Cut-paste: remove source styles BEFORE adding destination styles
      // to avoid removing newly added patches that overlap the source range.
      if (isCut && cutSourceRange) {
        this.subtractRangeFromStyles(cutSourceRange);
      }

      for (const patch of rangeStylePatches) {
        await this.addRangeStylePatch(patch.range, patch.style);
        await this.applyStylePatchToExistingCells(patch.range, patch.style);
      }

      // Recalculate from all changed refs, not only pasted formulas.
      // This ensures pasting plain values triggers dependant formula chains.
      const changedSrefs = new Set<Sref>();
      for (const [sref] of grid) {
        changedSrefs.add(sref);
      }

      // Anchors whose blocker the paste cleared — they get another attempt at
      // spilling, the same contract `removeData` follows.
      const unblockedAnchors = new Set<Sref>();

      // Propagate merges before the recalculation below, which expands changed
      // refs through merge aliases and so must see the new layout.
      await this.applyPasteMerges(
        pastedMerges,
        replacedMerges,
        grid,
        changedSrefs,
        unblockedAnchors,
      );

      if (changedSrefs.size > 0 || unblockedAnchors.size > 0) {
        const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
        const dependantsMap = await this.store.buildDependantsMap(expanded);

        // Include previously-blocked anchors so they can re-attempt the spill.
        for (const anchor of unblockedAnchors) {
          expanded.add(anchor);
          if (!dependantsMap.has(anchor)) dependantsMap.set(anchor, new Set());
        }

        await calculate(this, dependantsMap, expanded);
      }

      // Cut-paste: clear source cells, remove source styles, redirect references.
      // Only delete source cells that don't overlap with the pasted destination
      // to avoid erasing values that were just written by setGrid above.
      if (isCut && cutSourceRange && cutRefMap) {
        for (let r = cutSourceRange[0].r; r <= cutSourceRange[1].r; r++) {
          for (let c = cutSourceRange[0].c; c <= cutSourceRange[1].c; c++) {
            const sref = toSref({ r, c });
            if (!grid.has(sref)) {
              const sourceCell = await this.store.get({ r, c });
              if (sourceCell?.spillAnchor) continue;
              await this.store.delete({ r, c });
            }
          }
        }
        await this.store.setRangeStyles(this.rangeStyles);
        await this.redirectFormulasForCut(cutRefMap);
      }

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }

    // Select the pasted range
    this.selectPastedRange(grid, pastedRange);
  }

  /**
   * `pasteValues` pastes values only (Mod+Shift+V): the computed values of an
   * internal copy, or the clipboard text of an external one, written into the
   * destination cells without formulas, formatting or merges. The destination
   * keeps its own formatting, as Google Sheets' "Paste values only" does, and
   * the copy buffer — even a cut — is left in place: nothing moves.
   */
  public async pasteValues(options: { text?: string }): Promise<void> {
    if (this.pivotDefinition) return;
    const { text } = options;
    const anchorStart = this.normalizeRefToAnchor(this.activeCell);

    const values = new Map<Sref, string>();
    if (this.copyBuffer && text === this.copyBuffer.text) {
      const sourceRange = this.copyBuffer.sourceRange;
      const destStart = isCollapsedRange(sourceRange)
        ? anchorStart
        : this.activeCell;
      const deltaRow = destStart.r - sourceRange[0].r;
      const deltaCol = destStart.c - sourceRange[0].c;
      for (const [sref, cell] of this.copyBuffer.grid) {
        const { r, c } = parseRef(sref);
        values.set(toSref({ r: r + deltaRow, c: c + deltaCol }), cell.v ?? '');
      }
    } else if (text) {
      const grid = this.normalizeSingleCellGrid(
        string2grid(this.activeCell, text),
        anchorStart,
      );
      for (const [sref, cell] of grid) {
        values.set(sref, cell.v ?? '');
      }
    } else {
      return;
    }

    this.invalidateCrossSheetCache();
    const written: Grid = new Map();
    this.store.beginBatch();
    try {
      for (const [sref, value] of values) {
        const ref = parseRef(sref);
        if (!inRange(ref, this.dimensionRange)) continue;
        const existing = await this.store.get(ref);
        if (existing?.spillAnchor) continue;
        await this.clearSpillGhosts(ref, existing);
        // A value that reads as a formula stays the text it is: values only.
        const cell = value.startsWith('=')
          ? compactCell({ v: value }, existing?.s)
          : cellFromInput(value, existing?.s);
        if (isEmptyCell(cell)) {
          await this.store.delete(ref);
        } else {
          await this.store.set(ref, cell);
        }
        written.set(sref, cell);
      }

      const changedSrefs = this.expandChangedSrefsWithMergeAliases([
        ...written.keys(),
      ]);
      const dependantsMap = await this.store.buildDependantsMap(changedSrefs);
      for (const sref of written.keys()) {
        const blockedAnchor = this.consumeSpillBlocker(sref);
        if (blockedAnchor) {
          changedSrefs.add(blockedAnchor);
          dependantsMap.set(blockedAnchor, new Set());
        }
      }
      await calculate(this, dependantsMap, changedSrefs);

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }

    this.selectPastedRange(written);
  }

  /**
   * `normalizeSingleCellGrid` re-keys a one-cell grid onto `anchor`, the merge
   * anchor of the cell it landed on. Only a single-cell write is moved this
   * way: it has no shape to distort, and writing it to a covered cell would
   * hide it under the block until an unmerge. A grid of more than one cell
   * keeps the origin the caller chose.
   */
  private normalizeSingleCellGrid(grid: Grid, anchor: Ref): Grid {
    if (grid.size !== 1) return grid;
    const anchorSref = toSref(anchor);
    for (const [sref, cell] of grid) {
      if (sref === anchorSref) return grid;
      return new Map([[anchorSref, cell]]);
    }
    return grid;
  }

  /**
   * `planPasteMerges` decides what an internal paste does to the merge map:
   * which copied blocks it re-creates at the destination, and which blocks it
   * replaces — at the destination, and, for a cut, at the source it vacates.
   * It reports a refusal instead when the paste would only partially overwrite
   * a destination block (splitting it), or would land a block across a freeze
   * boundary; the caller refuses the paste whole.
   *
   * The destination region is the copied *range* translated by the paste
   * delta, not the pasted grid's bounding box: a merged block's covered cells
   * hold nothing, so the grid omits them and its box is smaller than the
   * block being reproduced.
   */
  private planPasteMerges(
    sourceRange: Range,
    sourceMerges: Array<{ anchor: Ref; span: MergeSpan }>,
    deltaRow: number,
    deltaCol: number,
    hasContent: boolean,
    isCut: boolean,
  ):
    | {
        ok: true;
        pasted: Array<{ anchor: Ref; span: MergeSpan }>;
        replaced: Array<{ anchorSref: Sref; anchor: Ref; span: MergeSpan }>;
      }
    | { ok: false; refusal: RangeOpRefusal } {
    // A paste that carries neither content nor merge layout writes nothing, so
    // it must not drop a destination block either.
    if (!hasContent && sourceMerges.length === 0) {
      return { ok: true, pasted: [], replaced: [] };
    }

    const destRange: Range = [
      { r: sourceRange[0].r + deltaRow, c: sourceRange[0].c + deltaCol },
      { r: sourceRange[1].r + deltaRow, c: sourceRange[1].c + deltaCol },
    ];

    const pasted = sourceMerges.map((m) => ({
      anchor: { r: m.anchor.r + deltaRow, c: m.anchor.c + deltaCol },
      span: m.span,
    }));

    // A merged block may not straddle a freeze boundary — the rule
    // `canMergeSelection` enforces for the merge button, and the one the
    // renderer assumes when it paints a frozen pane and the scrolling body
    // from a single block.
    if (
      pasted.some((m) => this.crossesFreezePane(toMergeRange(m.anchor, m.span)))
    ) {
      return { ok: false, refusal: 'merge-paste-frozen' };
    }

    // A cut vacates its source, so the blocks it moves are dropped there. Only
    // blocks the live merge map still holds exactly as recorded are dropped:
    // the copy buffer is a snapshot, and the layout can be edited under it
    // between the cut and the paste, so a recorded anchor may now be gone or
    // hold a different block that this paste has no business deleting.
    const sourceDrops = isCut ? this.liveMergesAmong(sourceMerges) : [];
    const droppedAtSource = sourceDrops.map((m) => ({
      anchorSref: toSref(m.anchor),
      anchor: m.anchor,
      span: m.span,
    }));

    // A single-cell destination is exempt: a collapsed destination means a
    // collapsed source, which is the one case `paste` starts at the merge
    // anchor, so the write lands on the anchor, the block keeps its layout,
    // and pasting a value into a merged cell keeps working.
    if (isCollapsedRange(destRange)) {
      return { ok: true, pasted, replaced: droppedAtSource };
    }

    // A block this paste deletes at the source cannot be split by the
    // destination clipping it — the exclusion `moveRangeTo` makes with
    // `movedAnchors`. A copy's blocks survive, so they stay in the check, and
    // so does any block the cut no longer actually removes.
    const travelling = new Set<Sref>(droppedAtSource.map((m) => m.anchorSref));
    const replaced = this.getMergesIntersecting(destRange).filter(
      (m) => !travelling.has(m.anchorSref),
    );
    if (replaced.some((m) => !isRangeInRange(m.range, destRange))) {
      return { ok: false, refusal: 'merge-paste-partial' };
    }

    return {
      ok: true,
      pasted,
      replaced: [
        ...droppedAtSource,
        ...replaced.map((m) => ({
          anchorSref: m.anchorSref,
          anchor: m.anchor,
          span: m.span,
        })),
      ],
    };
  }

  /**
   * `liveMergesAmong` keeps the recorded blocks the live merge map still holds
   * unchanged — same anchor, same span. A block that was unmerged, or replaced
   * by a different one at the same anchor, is not one this operation may treat
   * as its own.
   */
  private liveMergesAmong(
    merges: Array<{ anchor: Ref; span: MergeSpan }>,
  ): Array<{ anchor: Ref; span: MergeSpan }> {
    return merges.filter((m) => {
      const live = this.merges.get(toSref(m.anchor));
      return !!live && live.rs === m.span.rs && live.cs === m.span.cs;
    });
  }

  /**
   * `crossesFreezePane` returns whether the given range straddles a frozen
   * row or column boundary.
   */
  private crossesFreezePane(range: Range): boolean {
    return crossesFreezePane(range, this.frozenRows, this.frozenCols);
  }

  /**
   * `applyPasteMerges` drops the blocks the paste replaces, re-creates the
   * copied ones at the destination, and clears the cells they newly hide.
   * Every deleted and created block's covered srefs land in `changedSrefs`:
   * they stop (or start) aliasing an anchor, so formulas reading through the
   * alias need recalculating even where no cell object changed.
   */
  private async applyPasteMerges(
    pasted: Array<{ anchor: Ref; span: MergeSpan }>,
    replaced: Array<{ anchorSref: Sref; anchor: Ref; span: MergeSpan }>,
    written: Grid,
    changedSrefs: Set<Sref>,
    unblockedAnchors: Set<Sref>,
  ): Promise<void> {
    if (pasted.length === 0 && replaced.length === 0) return;

    // A cut whose destination overlaps its source can name the same block
    // twice; deleting it once is enough.
    const dropped = new Map<Sref, { anchor: Ref; span: MergeSpan }>();
    for (const merge of replaced) {
      dropped.set(merge.anchorSref, { anchor: merge.anchor, span: merge.span });
    }
    for (const [anchorSref, merge] of dropped) {
      for (const sref of this.mergeCoveredSrefs(merge.anchor, merge.span)) {
        changedSrefs.add(sref);
      }
      await this.store.deleteMerge(merge.anchor);
      this.merges.delete(anchorSref);
    }

    // A paste is the one gesture that adds many blocks at once, so it is where
    // the map's budget is most easily overspent. Spend it against what survives
    // the deletions above, and drop the blocks that no longer fit rather than
    // storing a map the next load cannot walk: the cells still paste, only
    // their merge does not.
    let budget = mergeBudgetOf(this.merges.values());
    for (const merge of pasted) {
      if (!mergeBudgetAdmits(budget, [merge.span])) continue;
      // The store budgets the stored map, which a collaborator may have grown
      // past what this sheet last read, so it can refuse a block this loop
      // admitted. Record only what it took — and leave the cells the refused
      // block would have covered alone, since nothing now hides them.
      if (!(await this.store.setMerge(merge.anchor, merge.span))) continue;
      budget = {
        entries: budget.entries + 1,
        coveredCells: budget.coveredCells + merge.span.rs * merge.span.cs,
      };
      this.merges.set(toSref(merge.anchor), merge.span);
      await this.clearCellsUnderMerge(
        merge.anchor,
        merge.span,
        written,
        changedSrefs,
        unblockedAnchors,
      );
    }

    this.rebuildMergeCoverMap();
  }

  /**
   * `clearCellsUnderMerge` empties the cells a newly created merged block
   * covers. Covered cells hold no content — the invariant `mergeSelection`
   * establishes — so cells the operation did not itself write are cleared;
   * otherwise they stay hidden under the merge and reappear when it is
   * removed. Cell styles survive, as they do on `mergeSelection`.
   */
  private async clearCellsUnderMerge(
    anchor: Ref,
    span: MergeSpan,
    written: Grid,
    changedSrefs: Set<Sref>,
    unblockedAnchors: Set<Sref>,
  ): Promise<void> {
    const anchorSref = toSref(anchor);
    for (const sref of this.mergeCoveredSrefs(anchor, span)) {
      // The block now aliases these cells to the anchor.
      changedSrefs.add(sref);
      if (sref === anchorSref || written.has(sref)) continue;
      const ref = parseRef(sref);
      const cell = await this.store.get(ref);
      if (!cell) continue;
      // Ghost cells are read-only; their anchor owns their lifetime.
      if (cell.spillAnchor) continue;
      // Clearing a spill anchor would orphan its ghosts, so drop them first —
      // the same cleanup contract `removeData` follows.
      await this.clearSpillGhosts(ref, cell, changedSrefs);
      if (cell.s && Object.keys(cell.s).length > 0) {
        await this.store.set(ref, { s: cell.s });
      } else {
        await this.store.delete(ref);
      }
      const blockedAnchor = this.consumeSpillBlocker(sref);
      if (blockedAnchor) unblockedAnchors.add(blockedAnchor);
    }
  }

  /**
   * `selectPastedRange` selects the region a paste wrote. `pastedRange` is the
   * region when the caller knows it — an internal paste does, and its grid's
   * bounding box would be too small, since a re-created merged block
   * contributes only its anchor to the grid. Otherwise the box is all there is.
   */
  private selectPastedRange(grid: Grid, pastedRange?: Range): void {
    if (!pastedRange && grid.size === 0) return;

    const [from, to] = pastedRange ?? rangeOf(grid);

    if (from.r === to.r && from.c === to.c) {
      // Single cell pasted — just move active cell there
      this.selectStart(from);
    } else {
      this.selectionType = 'cell';
      this.activeCell = from;
      this.ranges = [[from, to]];
      this.syncSelectionToPresence();
    }
  }

  /**
   * `moveRangeTo` moves a rectangular cell range to a new position.
   * Unlike copy-paste, drag-move preserves formula text as-is (Google Sheets
   * behavior). For example, `=SUM(A10:I10)` stays `=SUM(A10:I10)` after move.
   * Other cells that referenced the moved cells are redirected to the new
   * positions. Merged blocks travel with the move: a merge fully inside the
   * source range is re-created at the destination (Google Sheets merge
   * propagation).
   */
  async moveRangeTo(sourceRange: Range, destStart: Ref): Promise<void> {
    if (this.pivotDefinition) return;
    this.invalidateCrossSheetCache();

    const srcMinR = Math.min(sourceRange[0].r, sourceRange[1].r);
    const srcMinC = Math.min(sourceRange[0].c, sourceRange[1].c);
    const srcMaxR = Math.max(sourceRange[0].r, sourceRange[1].r);
    const srcMaxC = Math.max(sourceRange[0].c, sourceRange[1].c);
    const normalizedSource: Range = [
      { r: srcMinR, c: srcMinC },
      { r: srcMaxR, c: srcMaxC },
    ];

    const deltaRow = destStart.r - srcMinR;
    const deltaCol = destStart.c - srcMinC;

    // No-op if destination is same as source
    if (deltaRow === 0 && deltaCol === 0) return;

    const destEnd: Ref = {
      r: destStart.r + (srcMaxR - srcMinR),
      c: destStart.c + (srcMaxC - srcMinC),
    };
    const destRange: Range = [destStart, destEnd];

    // Merged blocks fully inside the source travel with the move; blocks the
    // move would only partially cover — split at the source, or partially
    // overwritten at the destination — would corrupt the merge state, so the
    // whole move is rejected instead. The refusal is reported so the view can
    // explain it rather than leave the drag looking like a no-op.
    const movedMerges = this.getMergesIntersecting(normalizedSource);
    if (movedMerges.some((m) => !isRangeInRange(m.range, normalizedSource))) {
      this.refuse('merge-source-split');
      return;
    }
    const movedAnchors = new Set(movedMerges.map((m) => m.anchorSref));
    const overwrittenMerges = this.getMergesIntersecting(destRange).filter(
      (m) => !movedAnchors.has(m.anchorSref),
    );
    if (overwrittenMerges.some((m) => !isRangeInRange(m.range, destRange))) {
      this.refuse('merge-dest-partial');
      return;
    }
    // A moved block may not land across a freeze boundary, the same invariant
    // `canMergeSelection` enforces for the merge button and `planPasteMerges`
    // for a paste: the renderer paints a frozen pane and the scrolling body
    // from a single block, so a straddling one is not drawable. Checked on the
    // translated range, since only the destination can straddle.
    if (
      movedMerges.some((m) =>
        this.crossesFreezePane([
          { r: m.range[0].r + deltaRow, c: m.range[0].c + deltaCol },
          { r: m.range[1].r + deltaRow, c: m.range[1].c + deltaCol },
        ]),
      )
    ) {
      this.refuse('merge-move-frozen');
      return;
    }

    const grid = await this.fetchGrid(normalizedSource);

    // Build destination grid preserving formula text as-is (no relocation).
    // Only cell positions change; formula references within the cell stay intact.
    const movedGrid: Grid = new Map();
    for (const [sref, cell] of grid) {
      const ref = parseRef(sref);
      const newRef = { r: ref.r + deltaRow, c: ref.c + deltaCol };
      const newSref = toSref(newRef);
      movedGrid.set(newSref, { ...cell });
    }

    const cutRefMap = buildCutRefMap(normalizedSource, deltaRow, deltaCol);
    const sourceStyles = clipRangeStylePatches(this.rangeStyles, normalizedSource);

    this.store.beginBatch();
    try {
      // Write moved cells to destination
      await this.setGrid(movedGrid);

      // Remove source range styles before adding destination styles
      this.subtractRangeFromStyles(normalizedSource);

      // Add translated style patches at destination
      const translatedStyles = translateRangeStylePatches(
        sourceStyles,
        deltaRow,
        deltaCol,
      );
      for (const patch of translatedStyles) {
        await this.addRangeStylePatch(patch.range, patch.style);
        await this.applyStylePatchToExistingCells(patch.range, patch.style);
      }

      // Recalculate formulas for all changed cells
      const changedSrefs = new Set<Sref>();
      for (const [sref] of movedGrid) {
        changedSrefs.add(sref);
      }

      // Anchors whose blocker this move cleared — they get another attempt at
      // spilling, the same contract `removeData` follows.
      const unblockedAnchors = new Set<Sref>();

      // Clear source cells that don't overlap with destination
      for (let r = srcMinR; r <= srcMaxR; r++) {
        for (let c = srcMinC; c <= srcMaxC; c++) {
          const sref = toSref({ r, c });
          if (!movedGrid.has(sref)) {
            const sourceCell = await this.store.get({ r, c });
            if (sourceCell?.spillAnchor) continue;
            await this.store.delete({ r, c });
            changedSrefs.add(sref);
            const blockedAnchor = this.consumeSpillBlocker(sref);
            if (blockedAnchor) unblockedAnchors.add(blockedAnchor);
          }
        }
      }

      await this.store.setRangeStyles(this.rangeStyles);

      // Propagate merges: drop them at the source and at the overwritten
      // destination, then re-create the source layout at the destination.
      // This runs before the recalculation below, which expands changed refs
      // through merge aliases and so must see the new layout.
      if (movedMerges.length > 0 || overwrittenMerges.length > 0) {
        for (const merge of [...movedMerges, ...overwrittenMerges]) {
          // Every cell the block covered stops aliasing to its anchor, so
          // formulas reading through the alias have to be recalculated even
          // where no cell object changed — the same invalidation
          // `unmergeSelection` performs.
          for (const sref of this.mergeCoveredSrefs(merge.anchor, merge.span)) {
            changedSrefs.add(sref);
          }
          await this.store.deleteMerge(merge.anchor);
          this.merges.delete(merge.anchorSref);
        }
        for (const merge of movedMerges) {
          const anchor: Ref = {
            r: merge.anchor.r + deltaRow,
            c: merge.anchor.c + deltaCol,
          };
          // A move deletes each block before re-creating it, so the map it is
          // budgeted against is the one it left; a refusal here means a
          // collaborator filled the room in between. Drop the block rather
          // than remembering one the store does not hold.
          if (!(await this.store.setMerge(anchor, merge.span))) continue;
          this.merges.set(toSref(anchor), merge.span);
          await this.clearCellsUnderMerge(
            anchor,
            merge.span,
            movedGrid,
            changedSrefs,
            unblockedAnchors,
          );
        }
        this.rebuildMergeCoverMap();
      }

      // Redirect formula references that pointed to moved cells
      await this.redirectFormulasForCut(cutRefMap);

      // Recalculate dependants
      if (changedSrefs.size > 0 || unblockedAnchors.size > 0) {
        const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
        const dependantsMap = await this.store.buildDependantsMap(expanded);

        // Include previously-blocked anchors so they can re-attempt the spill.
        for (const anchor of unblockedAnchors) {
          expanded.add(anchor);
          if (!dependantsMap.has(anchor)) dependantsMap.set(anchor, new Set());
        }

        await calculate(this, dependantsMap, expanded);
      }

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }

    // Select the destination range
    this.selectionType = 'cell';
    this.activeCell = destStart;
    this.ranges = [[destStart, destEnd]];
    this.syncSelectionToPresence();
  }

  /**
   * `subtractRangeFromStyles` subtracts a range from all style patches,
   * keeping the portions that fall outside the given range.
   */
  private subtractRangeFromStyles(range: Range): void {
    const result: RangeStylePatch[] = [];
    for (const patch of this.rangeStyles) {
      result.push(...subtractRange(patch, range));
    }
    this.rangeStyles = result;
  }

  /**
   * `redirectFormulasForCut` scans all formula cells and rewrites references
   * that point to cells that were moved by a cut-paste operation.
   */
  private async redirectFormulasForCut(
    refMap: Map<Sref, Sref>,
  ): Promise<void> {
    const formulaGrid = await this.store.getFormulaGrid();
    const updatedGrid: Grid = new Map();
    const changedSrefs = new Set<Sref>();

    for (const [sref, cell] of formulaGrid) {
      if (!cell.f) continue;
      const newFormula = redirectFormula(cell.f, refMap);
      if (newFormula !== cell.f) {
        updatedGrid.set(sref, { ...cell, f: newFormula });
        changedSrefs.add(sref);
      }
    }

    if (updatedGrid.size > 0) {
      await this.store.setGrid(updatedGrid);
      const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
      const dependantsMap = await this.store.buildDependantsMap(expanded);
      await calculate(this, dependantsMap, expanded);
    }
  }

  /**
   * `getAutofillPreviewRange` returns the current preview range for fill-handle drag.
   */
  public getAutofillPreviewRange(target: Ref): Range | undefined {
    if (this.selectionType !== 'cell') {
      return undefined;
    }
    const sourceRange = this.getRangeOrActiveCell();
    return computeAutofillRange(sourceRange, target);
  }

  /**
   * `autofill` fills from the current selected range to include `target`.
   * For columns/rows where all source cells are numeric (no formulas),
   * OLS linear regression is used to extrapolate the trend. Otherwise,
   * pattern repeats by wrapping source rows/columns; formulas are relocated.
   */
  public async autofill(target: Ref): Promise<boolean> {
    if (this.selectionType !== 'cell') {
      return false;
    }

    const sourceRange = cloneRange(this.getRangeOrActiveCell());
    const fillRange = computeAutofillRange(sourceRange, target);
    if (!fillRange) {
      return false;
    }

    // Keep first version conservative: block autofill across merged blocks.
    if (this.getMergesIntersecting(fillRange).length > 0) {
      this.refuse('merge-autofill');
      return false;
    }

    const sourceGrid = await this.store.getGrid(sourceRange);
    const sourceRowCount = sourceRange[1].r - sourceRange[0].r + 1;
    const sourceColCount = sourceRange[1].c - sourceRange[0].c + 1;
    const changedSrefs = new Set<Sref>();

    // Determine fill direction: vertical if rows expanded, horizontal if cols.
    const isVertical =
      fillRange[0].r < sourceRange[0].r || fillRange[1].r > sourceRange[1].r;

    // Pre-compute which lines (columns for vertical, rows for horizontal)
    // are fully numeric and eligible for OLS trend extrapolation.
    const trendLines = new Map<number, { xs: number[]; ys: number[] }>();

    if (isVertical) {
      // For each column in source range, check if all cells are numeric
      for (let c = sourceRange[0].c; c <= sourceRange[1].c; c++) {
        const xs: number[] = [];
        const ys: number[] = [];
        let allNumeric = true;
        for (let r = sourceRange[0].r; r <= sourceRange[1].r; r++) {
          const cell = sourceGrid.get(toSref({ r, c }));
          if (!cell || cell.f || !isNumericValue(cell.v)) {
            allNumeric = false;
            break;
          }
          xs.push(r);
          ys.push(Number(cell.v));
        }
        if (allNumeric && xs.length >= 2) {
          trendLines.set(c, { xs, ys });
        }
      }
    } else {
      // For each row in source range, check if all cells are numeric
      for (let r = sourceRange[0].r; r <= sourceRange[1].r; r++) {
        const xs: number[] = [];
        const ys: number[] = [];
        let allNumeric = true;
        for (let c = sourceRange[0].c; c <= sourceRange[1].c; c++) {
          const cell = sourceGrid.get(toSref({ r, c }));
          if (!cell || cell.f || !isNumericValue(cell.v)) {
            allNumeric = false;
            break;
          }
          xs.push(c);
          ys.push(Number(cell.v));
        }
        if (allNumeric && xs.length >= 2) {
          trendLines.set(r, { xs, ys });
        }
      }
    }

    this.store.beginBatch();
    try {
      for (let r = fillRange[0].r; r <= fillRange[1].r; r++) {
        for (let c = fillRange[0].c; c <= fillRange[1].c; c++) {
          const dest = { r, c };
          if (inRange(dest, sourceRange)) {
            continue;
          }

          const normalizedDest = this.normalizeRefToAnchor(dest);
          const normalizedDestSref = toSref(normalizedDest);

          // Ghost cells are read-only — skip autofill into spill positions.
          const existingDest = await this.store.get(normalizedDest);
          if (existingDest?.spillAnchor) continue;

          // Check if this line uses OLS trend
          const lineKey = isVertical ? c : r;
          const trend = trendLines.get(lineKey);
          if (trend) {
            const targetX = isVertical ? r : c;
            const predicted = computeLinearTrend(
              trend.xs,
              trend.ys,
              targetX,
            )!;
            // Format: use integer if result is integer, otherwise
            // use 15 significant digits (IEEE 754 double precision,
            // matching Excel/Google Sheets behavior)
            const formatted = Number.isInteger(predicted)
              ? String(predicted)
              : String(parseFloat(predicted.toPrecision(15)));
            // Preserve style from the corresponding source cell
            const sourceRef = isVertical
              ? {
                  r:
                    sourceRange[0].r +
                    positiveMod(dest.r - sourceRange[0].r, sourceRowCount),
                  c,
                }
              : {
                  r,
                  c:
                    sourceRange[0].c +
                    positiveMod(dest.c - sourceRange[0].c, sourceColCount),
                };
            const sourceCell = sourceGrid.get(toSref(sourceRef));
            const nextCell: Cell = { v: formatted };
            if (sourceCell?.s) {
              nextCell.s = { ...sourceCell.s };
            }
            await this.store.set(normalizedDest, nextCell);
            changedSrefs.add(normalizedDestSref);
            continue;
          }

          // Fallback: pattern tiling with wrap-around
          const sourceRef = {
            r:
              sourceRange[0].r +
              positiveMod(dest.r - sourceRange[0].r, sourceRowCount),
            c:
              sourceRange[0].c +
              positiveMod(dest.c - sourceRange[0].c, sourceColCount),
          };
          const sourceCell = sourceGrid.get(toSref(sourceRef));

          if (!sourceCell) {
            await this.store.delete(normalizedDest);
            changedSrefs.add(normalizedDestSref);
            continue;
          }

          const deltaRow = dest.r - sourceRef.r;
          const deltaCol = dest.c - sourceRef.c;
          const nextCell = cloneCellForAutofill(sourceCell, deltaRow, deltaCol);

          if (isEmptyCell(nextCell)) {
            await this.store.delete(normalizedDest);
          } else {
            await this.store.set(normalizedDest, nextCell);
          }
          changedSrefs.add(normalizedDestSref);
        }
      }

      if (changedSrefs.size > 0) {
        this.invalidateCrossSheetCache();
        const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
        const dependantsMap = await this.store.buildDependantsMap(expanded);
        await calculate(this, dependantsMap, expanded);
      }

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }

    if (changedSrefs.size === 0) {
      return false;
    }

    this.selectionType = 'cell';
    this.ranges = [fillRange];
    this.syncSelectionToPresence();
    return true;
  }

  /**
   * `fill` is Google Sheets' Cmd/Ctrl+D (`down`) and Cmd/Ctrl+R (`right`):
   * the first row (or column) of the selection is copied verbatim over the
   * rest of it, formulas relocated by the offset. A selection one row (or
   * column) deep copies from the row above (column to the left) instead.
   * Unlike `autofill` it never extrapolates a series. One batch, so one undo
   * step; the selection is left as it was.
   */
  public async fill(direction: 'down' | 'right'): Promise<boolean> {
    if (this.selectionType !== 'cell') {
      return false;
    }

    const range = this.getRangeOrActiveCell();
    const down = direction === 'down';
    const first = down ? range[0].r : range[0].c;
    const last = down ? range[1].r : range[1].c;
    const sourceLine = first === last ? first - 1 : first;
    if (sourceLine < 1) {
      return false;
    }
    const targets: Range = down
      ? [{ r: sourceLine + 1, c: range[0].c }, range[1]]
      : [{ r: range[0].r, c: sourceLine + 1 }, range[1]];
    const source: Range = down
      ? [{ r: sourceLine, c: range[0].c }, { r: sourceLine, c: range[1].c }]
      : [{ r: range[0].r, c: sourceLine }, { r: range[1].r, c: sourceLine }];

    if (this.getMergesIntersecting(targets).length > 0) {
      this.refuse('merge-autofill');
      return false;
    }

    const sourceGrid = await this.store.getGrid(source);
    const changedSrefs = new Set<Sref>();
    const unblockedAnchors = new Set<Sref>();

    this.store.beginBatch();
    try {
      for (let r = targets[0].r; r <= targets[1].r; r++) {
        for (let c = targets[0].c; c <= targets[1].c; c++) {
          const dest = { r, c };
          const existing = await this.store.get(dest);
          // Ghost cells are read-only — never write into a spill position.
          if (existing?.spillAnchor) continue;

          const sourceRef = down ? { r: sourceLine, c } : { r, c: sourceLine };
          const sourceCell = sourceGrid.get(toSref(sourceRef));
          const nextCell = sourceCell
            ? cloneCellForAutofill(
                sourceCell,
                dest.r - sourceRef.r,
                dest.c - sourceRef.c,
              )
            : undefined;

          if ((!nextCell || isEmptyCell(nextCell)) && !existing) continue;

          // Overwriting a spill anchor would orphan its ghosts — drop them
          // first, the cleanup contract `setData` and `removeData` follow.
          await this.clearSpillGhosts(dest, existing, changedSrefs);
          if (!nextCell || isEmptyCell(nextCell)) {
            await this.store.delete(dest);
          } else {
            await this.store.set(dest, nextCell);
          }
          const destSref = toSref(dest);
          changedSrefs.add(destSref);

          // If this cell was blocking a spill, let that anchor re-attempt it.
          const blockedAnchor = this.consumeSpillBlocker(destSref);
          if (blockedAnchor) unblockedAnchors.add(blockedAnchor);
        }
      }

      if (changedSrefs.size > 0) {
        this.invalidateCrossSheetCache();
        const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
        const dependantsMap = await this.store.buildDependantsMap(expanded);
        for (const anchor of unblockedAnchors) {
          expanded.add(anchor);
          if (!dependantsMap.has(anchor)) dependantsMap.set(anchor, new Set());
        }
        await calculate(this, dependantsMap, expanded);
      }

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }

    return changedSrefs.size > 0;
  }

  /**
   * `hasContents` checks if the given range has cell contents.
   * Style-only cells are ignored.
   */
  async hasContents(range: Range): Promise<boolean> {
    const grid = await this.store.getGrid(range);
    for (const cell of grid.values()) {
      if (hasCellContent(cell)) {
        return true;
      }
    }
    return false;
  }

  /**
   * `getUsedBounds` returns the bounding range of all populated cells, used to
   * clamp unbounded range references (`A:A`, `1:1`, `A1:B`) during calculation.
   */
  async getUsedBounds(): Promise<Range | undefined> {
    return this.store.getUsedBounds();
  }

  /**
   * `fetchGridByReferences` fetches the grid by the given references.
   */
  async fetchGridByReferences(references: Set<Sref>): Promise<Grid> {
    const grid = new Map<Sref, Cell>();
    const crossSheetRefs = new Map<string, Set<Sref>>();

    for (const sref of toSrefs(references)) {
      if (isCrossSheetRef(sref)) {
        // Group cross-sheet refs by sheet name
        const { sheetName, localRef } = parseCrossSheetRef(sref);
        if (!crossSheetRefs.has(sheetName.toUpperCase())) {
          crossSheetRefs.set(sheetName.toUpperCase(), new Set());
        }
        crossSheetRefs.get(sheetName.toUpperCase())!.add(localRef);
      } else {
        // Local ref
        const anchor = this.normalizeRefToAnchor(parseRef(sref));
        const cell = await this.store.get(anchor);
        if (cell) {
          grid.set(sref, cell);
        }
      }
    }

    // Resolve cross-sheet refs via gridResolver
    if (this.gridResolver && crossSheetRefs.size > 0) {
      for (const [sheetName, refs] of crossSheetRefs) {
        const resolved = this.gridResolver(sheetName, refs);
        if (resolved) {
          for (const [localRef, cell] of resolved) {
            grid.set(formatCrossSheetRef(sheetName, localRef), cell);
          }
        }
      }
    }

    return grid;
  }

  /**
   * `setGridResolver` sets the resolver for cross-sheet formula references.
   */
  public setGridResolver(resolver: GridResolver): void {
    this.gridResolver = resolver;
  }

  /**
   * `setFormulaResolver` sets the resolver for cross-sheet formula lookup.
   * Used to build global dependency graph for cycle detection.
   */
  public setFormulaResolver(resolver: FormulaResolver, sheetName: string): void {
    this.formulaResolver = resolver;
    this.sheetName = sheetName.toUpperCase();
  }

  /**
   * Normalize a cross-sheet sref: if it points back to the current sheet,
   * strip the prefix so it matches local sref keys.
   */
  private normalizeSref(qualifiedRef: Sref): Sref {
    if (!this.sheetName || !isCrossSheetRef(qualifiedRef)) {
      return qualifiedRef;
    }
    const { sheetName, localRef } = parseCrossSheetRef(qualifiedRef);
    if (sheetName.toUpperCase() === this.sheetName) {
      return localRef as Sref;
    }
    return qualifiedRef;
  }

  /**
   * `buildGlobalDependantsMap` builds a dependency map that includes
   * cross-sheet edges for cycle detection. Uses BFS to transitively
   * follow cross-sheet references across all reachable sheets.
   */
  private async buildGlobalDependantsMap(
    localDependantsMap: Map<Sref, Set<Sref>>,
    crossSheetFormulaSrefs: Set<Sref>,
    formulaGrid: Grid,
  ): Promise<Map<Sref, Set<Sref>>> {
    if (!this.formulaResolver) {
      return localDependantsMap;
    }

    const globalMap = new Map<Sref, Set<Sref>>(localDependantsMap);
    const processedSheets = new Set<string>();
    const queue: Array<{ sheetName: string; formulas: Map<Sref, string> }> = [];

    const addEdge = (source: Sref, dependant: Sref) => {
      const normSource = this.normalizeSref(source);
      const normDep = this.normalizeSref(dependant);
      if (!globalMap.has(normSource)) {
        globalMap.set(normSource, new Set());
      }
      globalMap.get(normSource)!.add(normDep);
    };

    // Step 1: Add cross-sheet edges from local formulas
    for (const sref of crossSheetFormulaSrefs) {
      const cell = formulaGrid.get(sref);
      if (!cell?.f) continue;

      const references = extractReferences(cell.f);
      for (const ref of toSrefs(references)) {
        if (!isCrossSheetRef(ref)) continue;

        const qualifiedRef = ref.toUpperCase() as Sref;
        addEdge(qualifiedRef, sref);

        const { sheetName } = parseCrossSheetRef(ref);
        const upperName = sheetName.toUpperCase();
        if (!processedSheets.has(upperName)) {
          processedSheets.add(upperName);
          const remoteFormulas = this.formulaResolver(upperName);
          if (remoteFormulas) {
            queue.push({ sheetName: upperName, formulas: remoteFormulas });
          }
        }
      }
    }

    // Step 2: Process remote sheets for transitive cross-sheet deps
    while (queue.length > 0) {
      const { sheetName, formulas } = queue.shift()!;

      for (const [localRef, formula] of formulas) {
        const qualifiedSref = formatCrossSheetRef(sheetName, localRef);
        const references = extractReferences(formula);

        for (const ref of toSrefs(references)) {
          if (isCrossSheetRef(ref)) {
            const qualifiedRef = ref.toUpperCase() as Sref;
            addEdge(qualifiedRef, qualifiedSref);

            const { sheetName: nextSheet } = parseCrossSheetRef(ref);
            const upperNext = nextSheet.toUpperCase();
            if (!processedSheets.has(upperNext)) {
              processedSheets.add(upperNext);
              const nextFormulas = this.formulaResolver(upperNext);
              if (nextFormulas) {
                queue.push({ sheetName: upperNext, formulas: nextFormulas });
              }
            }
          } else {
            // Intra-sheet reference within a remote sheet. Both sides are
            // qualified (e.g. SHEET2!A1 → SHEET2!B1) so they stay distinct
            // from local refs. normalizeSref only collapses refs that match
            // the *current* sheet name, so remote-to-remote edges are kept
            // fully qualified intentionally.
            const qualifiedRef = formatCrossSheetRef(sheetName, ref);
            addEdge(qualifiedRef, qualifiedSref);
          }
        }
      }
    }

    return globalMap;
  }

  /**
   * `recalculateCrossSheetFormulas` re-evaluates all formula cells that
   * reference other sheets by recalculating all formulas in one dependency pass.
   * Call this when another sheet's data changes so cross-sheet values refresh.
   */
  public async recalculateCrossSheetFormulas(): Promise<void> {
    const formulaGrid = await this.store.getFormulaGrid();

    if (!this.crossSheetFormulaSrefs) {
      const srefs = new Set<Sref>();
      for (const [sref, cell] of formulaGrid) {
        if (!cell.f) continue;
        const hasCrossSheetReference = Array.from(
          extractReferences(cell.f),
        ).some((reference) => isCrossSheetRef(reference));
        if (hasCrossSheetReference) {
          srefs.add(sref);
        }
      }
      this.crossSheetFormulaSrefs = srefs;
    }

    if (this.crossSheetFormulaSrefs.size === 0) {
      return;
    }

    this.store.beginBatch();
    try {
      const localDependantsMap = await this.store.buildDependantsMap(
        this.crossSheetFormulaSrefs,
      );
      const dependantsMap = await this.buildGlobalDependantsMap(
        localDependantsMap,
        this.crossSheetFormulaSrefs,
        formulaGrid,
      );
      await calculate(this, dependantsMap, this.crossSheetFormulaSrefs);
      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `invalidateCrossSheetCache` marks the cross-sheet formula cache as stale.
   * Call this when local formulas are added, removed, or changed.
   */
  private invalidateCrossSheetCache(): void {
    this.crossSheetFormulaSrefs = null;
  }

  /**
   * `publishSelection` announces the current selection to peers without
   * changing it. A tab's engine calls it once on mount: until then presence
   * still carries the previous tab's selection.
   */
  public publishSelection(): void {
    this.syncSelectionToPresence();
  }

  private syncSelectionToPresence(): void {
    // Only ranges drive axis-order extension. activeCell alone never
    // extends the axis: Cmd+Down/Right on an empty sheet would otherwise
    // push ~1M axis IDs into rowOrder in a single CRDT transaction.
    // Ranges that cover the full dimension (e.g. selectAll) are likewise
    // skipped — they semantically mean "all" regardless of selectionType
    // and never need axis-ID materialization.
    // When activeCell sits beyond the axis coverage, the anchor is null and
    // peer rendering falls back to the legacy Sref field via overlay.ts.
    let maxRow = 0;
    let maxCol = 0;
    const isRow = this.selectionType === 'row';
    const isCol = this.selectionType === 'column';
    const isAll = this.selectionType === 'all';
    const dimRows = this.dimension.rows;
    const dimCols = this.dimension.columns;
    for (const [start, end] of this.ranges) {
      const coversFullDimension =
        start.r === 1 &&
        start.c === 1 &&
        end.r === dimRows &&
        end.c === dimCols;
      if (coversFullDimension) continue;
      if (!isCol && !isAll) {
        maxRow = Math.max(maxRow, start.r, end.r);
      }
      if (!isRow && !isAll) {
        maxCol = Math.max(maxCol, start.c, end.c);
      }
    }

    // `MaxAxisCoverage` bounds how far the axis may be *extended*, not how far
    // it may reach: covering visual row N costs N CRDT entries, so extending
    // out to a selection in empty space would freeze the tab. Coverage that
    // already exists — every cell write grows the axis to reach its ref — is
    // free to use, so a selection over real content is anchored however large,
    // and one just past it pays only for the rows it actually adds.
    // A sparse axis is never extended.
    const extendTo = (axis: AxisIndex, max: number) =>
      axis.sparse || max > axis.length + MaxAxisCoverage ? 0 : max;
    this.store.ensureAxisOrder(
      extendTo(this.store.getAxisIndex('row'), maxRow),
      extendTo(this.store.getAxisIndex('column'), maxCol),
    );

    const rows = this.store.getAxisIndex('row');
    const cols = this.store.getAxisIndex('column');

    // Past the coverage the selection cannot be anchored, and a null endpoint
    // id already means "entire row/column" to peers. So publish no anchors at
    // all and let the legacy activeCell Sref carry the cursor, and drop the
    // stored anchors so `resolveAnchorsToRefs` leaves the visual selection
    // alone instead of resolving anchors that no longer describe it.
    const isPast = (axis: AxisIndex, max: number) =>
      !axis.sparse && max > axis.length;
    if (isPast(rows, maxRow) || isPast(cols, maxCol)) {
      this.activeCellAnchor = null;
      this.rangeAnchors = [];
      this.store.updateSelection(null, [], this.activeCell);
      return;
    }

    // Same rule for the active cell: an anchor that no longer describes where
    // the cursor is must not outlive it, or a later remote sync resolves the
    // stale anchor and drags the cursor back.
    this.activeCellAnchor = refToAnchor(this.activeCell, rows, cols);

    const rangeAnchors = this.ranges.map((range) =>
      rangeToRangeAnchor(range, rows, cols, this.selectionType),
    );
    this.rangeAnchors = rangeAnchors;
    this.store.updateSelection(
      this.activeCellAnchor,
      rangeAnchors,
      this.activeCell,
    );
  }

  /**
   * `getActiveCell` returns the currently selected cell.
   */
  public getActiveCell(): Ref {
    return this.activeCell;
  }

  /**
   * `setActiveCell` sets the currently selected cell.
   */
  public setActiveCell(ref: Ref): void {
    const anchor = this.normalizeRefToAnchor(ref);
    this.activeCell = anchor;

    this.syncSelectionToPresence();
  }

  /**
   * `getRange` returns the last range of cells that are currently selected.
   * For backward compatibility, returns undefined when no range is selected.
   */
  getRange(): Range | undefined {
    return this.ranges.length > 0
      ? this.ranges[this.ranges.length - 1]
      : undefined;
  }

  /**
   * `getRanges` returns all selected ranges.
   */
  getRanges(): Ranges {
    return this.ranges;
  }

  /**
   * `getPresences` returns the current user presences.
   */
  getPresences(): Array<{
    clientID: string;
    presence: {
      selection?: import('../workbook/anchor-conversion').SelectionPresence;
      activeCell?: string;
      username?: string;
    };
  }> {
    return this.store.getPresences();
  }

  /**
   * `getRangeOrActiveCell` returns the range of cells that are currently
   * selected. It returns the active cell as a range if the range is not set.
   */
  getRangeOrActiveCell(): Range {
    if (this.ranges.length > 0) {
      return this.expandRangeToMergedBoundaries(
        this.ranges[this.ranges.length - 1],
      );
    }
    const merged = this.getMergeForRef(this.activeCell);
    return merged ? merged.range : [this.activeCell, this.activeCell];
  }

  /**
   * `getSelectionType` returns the current selection type.
   */
  getSelectionType(): SelectionType {
    return this.selectionType;
  }

  /**
   * `selectRow` selects an entire row.
   */
  selectRow(row: number): void {
    this.selectionType = 'row';
    this.activeCell = { r: row, c: 1 };
    this.ranges = [[
      { r: row, c: 1 },
      { r: row, c: this.dimension.columns },
    ]];
    this.syncSelectionToPresence();
  }

  /**
   * `selectColumn` selects an entire column.
   */
  selectColumn(col: number): void {
    this.selectionType = 'column';
    this.activeCell = { r: 1, c: col };
    this.ranges = [[
      { r: 1, c: col },
      { r: this.dimension.rows, c: col },
    ]];
    this.syncSelectionToPresence();
  }

  /**
   * `selectRowRange` extends the row selection to include rows from `from` to `to`.
   */
  selectRowRange(from: number, to: number): void {
    this.selectionType = 'row';
    const minRow = Math.min(from, to);
    const maxRow = Math.max(from, to);
    this.ranges = [[
      { r: minRow, c: 1 },
      { r: maxRow, c: this.dimension.columns },
    ]];
    this.syncSelectionToPresence();
  }

  /**
   * `selectColumnRange` extends the column selection to include columns from `from` to `to`.
   */
  selectColumnRange(from: number, to: number): void {
    this.selectionType = 'column';
    const minCol = Math.min(from, to);
    const maxCol = Math.max(from, to);
    this.ranges = [[
      { r: 1, c: minCol },
      { r: this.dimension.rows, c: maxCol },
    ]];
    this.syncSelectionToPresence();
  }

  /**
   * `selectAllCells` selects the entire sheet.
   */
  selectAllCells(): void {
    this.selectionType = 'all';
    this.activeCell = { r: 1, c: 1 };
    this.ranges = [cloneRange(this.dimensionRange)];
    this.syncSelectionToPresence();
  }

  /**
   * `getSelectedIndices` returns the selected row/column range, or null for cell selections.
   */
  getSelectedIndices(): { axis: Axis; from: number; to: number } | null {
    const lastRange = this.ranges.length > 0
      ? this.ranges[this.ranges.length - 1]
      : undefined;
    if (
      this.selectionType === 'cell' ||
      this.selectionType === 'all' ||
      !lastRange
    ) {
      return null;
    }

    if (this.selectionType === 'row') {
      return { axis: 'row', from: lastRange[0].r, to: lastRange[1].r };
    }

    return { axis: 'column', from: lastRange[0].c, to: lastRange[1].c };
  }

  /**
   * `createFilterFromSelection` enables filtering for the current cell selection.
   * The top row is treated as the filter header row.
   */
  async createFilterFromSelection(): Promise<boolean> {
    if (this.selectionType !== 'cell') {
      return false;
    }

    const range = this.getRangeOrActiveCell();
    const expandedRange = await this.expandFilterRangeForHeaderOnlySelection(range);
    const created = await this.setFilterRange(expandedRange);
    if (!created) {
      return false;
    }

    // Keep the selection in sync with the active filter table range.
    this.selectionType = 'cell';
    this.ranges = [cloneRange(toRange(expandedRange[0], expandedRange[1]))];
    return true;
  }

  /**
   * `expandToCurrentRegion` grows `range` while any of its four edges touches
   * a populated cell — the "current region" Ctrl+A selects first.
   */
  private async expandToCurrentRegion(range: Range): Promise<Range> {
    let curr = cloneRange(range);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const border of toBorderRanges(curr, this.dimensionRange)) {
        if (!(await this.hasContents(border))) {
          continue;
        }

        curr = mergeRanges(curr, border);
        expanded = true;
      }
    }
    return curr;
  }

  /**
   * `expandFilterRangeForHeaderOnlySelection` decides the filter range when
   * the selection alone does not describe a table:
   *
   * - a single cell expands to its contiguous data region in all four
   *   directions, as Google Sheets does (a filter made from A1 of a table
   *   covers the table, not column A);
   * - a single row of headers extends downward through contiguous data rows
   *   in the selected columns.
   *
   * Any other explicit selection is the range the user meant.
   */
  private async expandFilterRangeForHeaderOnlySelection(range: Range): Promise<Range> {
    const normalized = toRange(range[0], range[1]);
    if (isSameRef(normalized[0], normalized[1])) {
      return this.expandToCurrentRegion(normalized);
    }
    if (normalized[0].r !== normalized[1].r) {
      return normalized;
    }

    const headerRow = normalized[0].r;
    if (headerRow >= this.dimension.rows) {
      return normalized;
    }

    const scanRange: Range = [
      { r: headerRow + 1, c: normalized[0].c },
      { r: this.dimension.rows, c: normalized[1].c },
    ];
    const grid = await this.store.getGrid(scanRange);
    if (grid.size === 0) {
      return normalized;
    }

    const rowsWithContent = new Set<number>();
    for (const [sref, cell] of grid) {
      if (!hasCellContent(cell)) {
        continue;
      }
      rowsWithContent.add(parseRef(sref).r);
    }

    let endRow = headerRow;
    while (rowsWithContent.has(endRow + 1)) {
      endRow += 1;
    }

    return toRange(normalized[0], { r: endRow, c: normalized[1].c });
  }

  /**
   * `setFilterRange` sets the filter range (header row included).
   */
  async setFilterRange(range: Range): Promise<boolean> {
    const normalized = toRange(range[0], range[1]);
    // Require at least one data row below the header.
    if (normalized[1].r <= normalized[0].r) {
      return false;
    }

    this.store.beginBatch();
    try {
      this.filterRange = normalized;
      this.normalizeFilterColumnsToRange();
      await this.recomputeFilterHiddenRows();
    } finally {
      this.store.endBatch();
    }
    return true;
  }

  /**
   * `clearFilter` removes all filter criteria and row visibility state.
   */
  async clearFilter(): Promise<void> {
    this.store.beginBatch();
    try {
      this.filterRange = undefined;
      this.filterColumns.clear();
      this.hiddenRows.clear();
      await this.store.setFilterState(undefined);
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `setColumnFilter` sets or updates a filter condition on a column.
   */
  async setColumnFilter(
    col: number,
    condition: FilterCondition,
  ): Promise<boolean> {
    if (!this.filterRange || !this.isColumnInFilter(col)) {
      return false;
    }

    this.store.beginBatch();
    try {
      const normalized = normalizeFilterCondition(condition);
      if (!normalized) {
        this.filterColumns.delete(col);
      } else {
        this.filterColumns.set(col, normalized);
      }
      await this.recomputeFilterHiddenRows();
    } finally {
      this.store.endBatch();
    }
    return true;
  }

  /**
   * `filterColumnByValue` applies an equals filter using `value` on `col`.
   */
  async filterColumnByValue(col: number, value: string): Promise<boolean> {
    return this.setColumnFilter(col, { op: 'equals', value });
  }

  /**
   * `clearColumnFilter` removes filter criteria for a single column.
   */
  async clearColumnFilter(col: number): Promise<boolean> {
    if (!this.filterRange || !this.isColumnInFilter(col)) {
      return false;
    }
    if (!this.filterColumns.has(col)) {
      return false;
    }

    this.store.beginBatch();
    try {
      this.filterColumns.delete(col);
      await this.recomputeFilterHiddenRows();
    } finally {
      this.store.endBatch();
    }
    return true;
  }

  /**
   * `getFilterColumnValues` returns distinct values and selected values for a column.
   * Distinct values are computed from rows that satisfy other column filters.
   */
  async getFilterColumnValues(
    col: number,
  ): Promise<{ values: string[]; selected: Set<string> } | undefined> {
    if (!this.filterRange || !this.isColumnInFilter(col)) {
      return undefined;
    }

    const distinct = new Set<string>();
    const dataStart = this.filterRange[0].r + 1;
    const dataEnd = this.filterRange[1].r;
    for (let row = dataStart; row <= dataEnd; row++) {
      if (!(await this.rowMatchesFilters(row, col))) {
        continue;
      }
      const cell = await this.getCell({ r: row, c: col });
      const value = normalizeFilterText(
        (cell as { v?: unknown } | undefined)?.v,
      );
      distinct.add(value.trim());
    }

    const values = Array.from(distinct).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );

    const condition = this.filterColumns.get(col);
    if (!condition) {
      return { values, selected: new Set(values) };
    }

    if (condition.op === 'in') {
      return {
        values,
        selected: new Set(
          (condition.values || []).map((value) =>
            normalizeFilterText(value).trim(),
          ),
        ),
      };
    }

    return {
      values,
      selected: new Set(
        values.filter((value) => matchesFilterCondition(value, condition)),
      ),
    };
  }

  /**
   * `setColumnIncludedValues` filters a column by an explicit set of values.
   */
  async setColumnIncludedValues(col: number, values: string[]): Promise<boolean> {
    if (!this.filterRange || !this.isColumnInFilter(col)) {
      return false;
    }

    const normalized = Array.from(
      new Set(
        values.map((value) => normalizeFilterText(value).trim()),
      ),
    ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

    const options = await this.getFilterColumnValues(col);
    if (!options) return false;

    const optionSet = new Set(options.values);
    const valid = normalized.filter((value) => optionSet.has(value));

    this.store.beginBatch();
    try {
      if (valid.length === options.values.length) {
        this.filterColumns.delete(col);
      } else {
        this.filterColumns.set(col, { op: 'in', values: valid });
      }
      await this.recomputeFilterHiddenRows();
    } finally {
      this.store.endBatch();
    }
    return true;
  }

  /**
   * `sortFilterByColumn` sorts filter data rows by a column value.
   */
  async sortFilterByColumn(
    col: number,
    direction: 'asc' | 'desc',
  ): Promise<boolean> {
    this.invalidateCrossSheetCache();
    if (!this.filterRange || !this.isColumnInFilter(col)) {
      return false;
    }

    const dataStart = this.filterRange[0].r + 1;
    const dataEnd = this.filterRange[1].r;
    if (dataEnd <= dataStart) {
      return false;
    }

    // Keep first iteration conservative: block sorting ranges with merges.
    const fullRowRange: Range = [
      { r: dataStart, c: 1 },
      { r: dataEnd, c: this.dimension.columns },
    ];
    if (this.getMergesIntersecting(fullRowRange).length > 0) {
      return false;
    }

    const rows: Array<{ row: number; text: string; lower: string; numeric: number | null }> = [];
    for (let row = dataStart; row <= dataEnd; row++) {
      const cell = await this.getCell({ r: row, c: col });
      const text = normalizeFilterText(
        (cell as { v?: unknown } | undefined)?.v,
      ).trim();
      const numeric = text.length > 0 && Number.isFinite(Number(text)) ? Number(text) : null;
      rows.push({ row, text, lower: text.toLowerCase(), numeric });
    }

    rows.sort((a, b) => {
      const aEmpty = a.text.length === 0;
      const bEmpty = b.text.length === 0;
      if (aEmpty && !bEmpty) return 1;
      if (!aEmpty && bEmpty) return -1;

      let compared = 0;
      if (a.numeric !== null && b.numeric !== null) {
        compared = a.numeric - b.numeric;
      } else {
        compared = a.lower.localeCompare(b.lower, undefined, {
          sensitivity: 'base',
        });
      }
      if (compared === 0) {
        compared = a.row - b.row;
      }
      return direction === 'asc' ? compared : -compared;
    });

    const desired = rows.map((entry) => entry.row);

    // Check if already in desired order.
    const alreadySorted = desired.every((row, i) => row === dataStart + i);
    if (alreadySorted) {
      return true;
    }

    // Build row mapping: oldRow → newRow.
    const rowMap = new Map<number, number>();
    for (let i = 0; i < desired.length; i++) {
      rowMap.set(desired[i], dataStart + i);
    }

    const colStart = this.filterRange[0].c;
    const colEnd = this.filterRange[1].c;
    const sortRange: Range = [
      { r: dataStart, c: colStart },
      { r: dataEnd, c: colEnd },
    ];

    // The sort rewrites cells to new row positions, which renumbers the cells
    // the copy buffer snapshotted just as a structural edit does; see
    // `clearCopyBuffer`.
    this.clearCopyBuffer();

    this.store.beginBatch();
    try {
      // Read cells within the filter column range only.
      const grid = await this.store.getGrid(sortRange);

      // Build new grid with remapped row positions.
      const newGrid: Grid = new Map();
      for (const [sref, cell] of grid) {
        const ref = parseRef(sref);
        const newRow = rowMap.get(ref.r);
        if (newRow !== undefined) {
          newGrid.set(toSref({ r: newRow, c: ref.c }), cell);
        }
      }

      // Replace cells: delete the old range, then write the new grid.
      await this.store.deleteRange(sortRange);
      await this.store.setGrid(newGrid);

      await this.recalculateAllFormulaCells();
      await this.recomputeFilterHiddenRows();
    } finally {
      this.store.endBatch();
    }

    return true;
  }

  /**
   * `selectStart` sets the start cell of the selection.
   */
  selectStart(ref: Ref): void {
    if (!inRange(ref, this.dimensionRange)) {
      return;
    }

    this.selectionType = 'cell';
    this.ranges = [];
    this.setActiveCell(this.normalizeRefToAnchor(ref));
  }

  /**
   * `addSelection` starts a new selection range while preserving existing ones.
   * Used for Ctrl+click multi-selection. The active cell moves to the start
   * of the newly added range (Google Sheets behavior).
   */
  addSelection(ref: Ref): void {
    if (!inRange(ref, this.dimensionRange)) {
      return;
    }

    // Freeze the current selection (activeCell as a range if no range exists)
    if (this.ranges.length === 0) {
      this.ranges = [[this.activeCell, this.activeCell]];
    }

    this.selectionType = 'cell';
    const anchor = this.normalizeRefToAnchor(ref);
    this.activeCell = anchor;
    // Append the new collapsed range before syncing so peers see it
    this.ranges.push([anchor, anchor]);
    this.syncSelectionToPresence();
  }

  /**
   * `addSelectionEnd` extends the last range in multi-selection.
   * Used for Ctrl+Shift+drag.
   */
  addSelectionEnd(ref: Ref): void {
    if (!inRange(ref, this.dimensionRange) || this.ranges.length === 0) {
      return;
    }

    const target = this.normalizeRefToAnchor(ref);
    const lastRange = this.ranges[this.ranges.length - 1];
    // The anchor of the last range is its first ref (set by addSelection)
    const anchor = lastRange[0];

    if (isSameRef(anchor, target)) {
      this.ranges[this.ranges.length - 1] = [anchor, anchor];
      this.syncSelectionToPresence();
      return;
    }

    this.ranges[this.ranges.length - 1] =
      this.expandRangeToMergedBoundaries(toRange(anchor, target));
    this.syncSelectionToPresence();
  }

  /**
   * `selectEnd` sets the end cell of the selection.
   */
  selectEnd(ref: Ref): void {
    if (!inRange(ref, this.dimensionRange)) {
      return;
    }

    const target = this.normalizeRefToAnchor(ref);
    if (isSameRef(this.activeCell, target)) {
      this.ranges = [];
      this.syncSelectionToPresence();
      return;
    }

    this.ranges = [this.expandRangeToMergedBoundaries(
      toRange(this.activeCell, target),
    )];
    this.syncSelectionToPresence();
  }

  /**
   * `hasRange` checks if the sheet has a range selected.
   */
  hasRange(): boolean {
    return this.ranges.length > 0;
  }

  /**
   * `selectAll` selects all the cells in the sheet.
   */
  async selectAll(): Promise<void> {
    const prev = this.getRangeOrActiveCell();
    const curr = await this.expandToCurrentRegion(prev);

    if (isSameRange(prev, curr)) {
      this.ranges = [cloneRange(this.dimensionRange)];
      this.syncSelectionToPresence();
      return;
    }

    this.ranges = [curr];
    this.syncSelectionToPresence();
  }

  /**
   * `moveToEdge` moves the selection to the content edge.
   * @param rowDelta Delta to move the activeCell in the row direction.
   * @param colDelta Delta to move the activeCell in the column direction.
   * @return boolean if the selection was moved.
   */
  async moveToEdge(direction: Direction): Promise<boolean> {
    const activeMerge = this.getMergeForRef(this.activeCell);
    const startRef = { ...this.activeCell };
    if (activeMerge) {
      if (direction === 'right') {
        startRef.c = activeMerge.range[1].c;
      } else if (direction === 'down') {
        startRef.r = activeMerge.range[1].r;
      }
    }

    // Move to the edge of the content.
    // If the cell is empty, move to the first non-empty cell.
    // If the cell is non-empty, move to the last non-empty cell.
    const ref = await this.store.findEdge(
      startRef,
      direction,
      this.dimensionRange,
    );
    let target = this.normalizeRefToAnchor(ref);
    if (
      (direction === 'up' || direction === 'down') &&
      this.isRowHidden(target.r)
    ) {
      const nextVisible = this.findNextVisibleRow(target.r, direction);
      if (nextVisible === undefined) {
        return false;
      }
      target = this.normalizeRefToAnchor({ r: nextVisible, c: target.c });
    }
    if (
      (direction === 'left' || direction === 'right') &&
      this.isColumnHidden(target.c)
    ) {
      const nextVisible = this.findNextVisibleColumn(target.c, direction);
      if (nextVisible === undefined) {
        return false;
      }
      target = this.normalizeRefToAnchor({ r: target.r, c: nextVisible });
    }

    if (isSameRef(this.activeCell, target)) {
      return false;
    }

    this.ranges = [];
    this.setActiveCell(target);
    return true;
  }

  /**
   * `resizeRangeToEdge` extends the selection's moving end to the content
   * edge in `direction` (Mod+Shift+Arrow), keeping the active cell as the
   * anchor — `moveToEdge` for the far corner of the range.
   * @return boolean if the range was resized.
   */
  async resizeRangeToEdge(direction: Direction): Promise<boolean> {
    const range = this.getRangeOrActiveCell();
    const moving: Ref = {
      r: this.activeCell.r === range[1].r ? range[0].r : range[1].r,
      c: this.activeCell.c === range[1].c ? range[0].c : range[1].c,
    };

    const edge = await this.store.findEdge(
      moving,
      direction,
      this.dimensionRange,
    );
    const target: Ref =
      direction === 'up' || direction === 'down'
        ? { r: edge.r, c: moving.c }
        : { r: moving.r, c: edge.c };
    if (
      (direction === 'up' || direction === 'down') &&
      this.isRowHidden(target.r)
    ) {
      const nextVisible = this.findNextVisibleRow(target.r, direction);
      if (nextVisible === undefined) return false;
      target.r = nextVisible;
    }
    if (
      (direction === 'left' || direction === 'right') &&
      this.isColumnHidden(target.c)
    ) {
      const nextVisible = this.findNextVisibleColumn(target.c, direction);
      if (nextVisible === undefined) return false;
      target.c = nextVisible;
    }

    if (isSameRef(moving, target)) {
      return false;
    }

    this.selectionType = 'cell';
    this.ranges = isSameRef(this.activeCell, target)
      ? []
      : [this.expandRangeToMergedBoundaries(toRange(this.activeCell, target))];
    this.syncSelectionToPresence();
    return true;
  }

  /**
   * `moveToBoundary` moves the selection to a boundary of the row or sheet:
   * the row's first column (Home), the data's last column on this row (End),
   * A1 (Mod+Home), or the last cell of the data (Mod+End). Hidden rows and
   * columns are stepped over toward the data.
   * @return boolean if the selection was moved.
   */
  async moveToBoundary(
    boundary: 'rowStart' | 'rowEnd' | 'sheetStart' | 'sheetEnd',
  ): Promise<boolean> {
    let { r, c } = this.activeCell;
    if (boundary === 'rowStart' || boundary === 'sheetStart') {
      c = 1;
      if (boundary === 'sheetStart') r = 1;
    } else {
      const used = await this.store.getUsedBounds();
      if (used) {
        c = used[1].c;
        if (boundary === 'sheetEnd') r = used[1].r;
      } else if (boundary === 'sheetEnd') {
        r = 1;
        c = 1;
      }
    }

    const forward = boundary === 'rowStart' || boundary === 'sheetStart';
    if (this.isRowHidden(r)) {
      r = this.findNextVisibleRow(r, forward ? 'down' : 'up') ?? r;
    }
    if (this.isColumnHidden(c)) {
      c = this.findNextVisibleColumn(c, forward ? 'right' : 'left') ?? c;
    }

    const target = this.normalizeRefToAnchor({ r, c });
    if (!inRange(target, this.dimensionRange)) return false;
    if (isSameRef(this.activeCell, target) && this.ranges.length === 0) {
      return false;
    }

    this.selectionType = 'cell';
    this.ranges = [];
    this.setActiveCell(target);
    return true;
  }

  /**
   * `moveActiveCellRows` moves the active cell `delta` rows (PageUp /
   * PageDown), clamped to the sheet and stepping over hidden rows.
   * @return boolean if the selection was moved.
   */
  moveActiveCellRows(delta: number): boolean {
    const direction = delta > 0 ? 'down' : 'up';
    let row = Math.min(
      Math.max(this.activeCell.r + delta, 1),
      this.dimension.rows,
    );
    if (this.isRowHidden(row)) {
      const nextVisible =
        this.findNextVisibleRow(row, direction) ??
        this.findNextVisibleRow(row, direction === 'down' ? 'up' : 'down');
      if (nextVisible === undefined) return false;
      row = nextVisible;
    }

    const target = this.normalizeRefToAnchor({ r: row, c: this.activeCell.c });
    if (isSameRef(this.activeCell, target)) {
      return false;
    }

    this.selectionType = 'cell';
    this.ranges = [];
    this.setActiveCell(target);
    return true;
  }

  /**
   * `move` moves the selection by the given delta.
   * @return boolean if the selection was moved.
   */
  move(direction: Direction): boolean {
    const rowDelta = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
    const colDelta = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;

    let row = this.activeCell.r;
    let col = this.activeCell.c;
    const activeMerge = this.getMergeForRef(this.activeCell);
    if (activeMerge) {
      if (direction === 'right') {
        col = activeMerge.range[1].c + 1;
      } else if (direction === 'down') {
        row = activeMerge.range[1].r + 1;
      } else if (direction === 'left') {
        col -= 1;
      } else {
        row -= 1;
      }
    } else {
      row += rowDelta;
      col += colDelta;
    }

    if ((direction === 'up' || direction === 'down') && this.isRowHidden(row)) {
      const nextVisible = this.findNextVisibleRow(row, direction);
      if (nextVisible === undefined) {
        return false;
      }
      row = nextVisible;
    }

    if ((direction === 'left' || direction === 'right') && this.isColumnHidden(col)) {
      const nextVisible = this.findNextVisibleColumn(col, direction);
      if (nextVisible === undefined) {
        return false;
      }
      col = nextVisible;
    }

    if (!inRange({ r: row, c: col }, this.dimensionRange)) {
      return false;
    }

    const target = this.normalizeRefToAnchor({ r: row, c: col });
    if (isSameRef(this.activeCell, target)) {
      return false;
    }

    this.ranges = [];
    this.setActiveCell(target);
    return true;
  }

  /**
   * `resizeRange` resizes the range by the given delta.
   * @param rowDelta Delta to move the range in the row direction.
   * @param colDelta Delta to move the range in the column direction.
   * @param return boolean if the range was resized.
   */
  resizeRange(direction: Direction): boolean {
    const rowDelta = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
    const colDelta = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;
    let range = cloneRange(this.getRangeOrActiveCell());

    if (rowDelta !== 0) {
      const nextDirection = rowDelta > 0 ? 'down' : 'up';
      const resolveNextRow = (row: number): number | undefined => {
        if (!this.isRowHidden(row)) {
          return row;
        }
        return this.findNextVisibleRow(row, nextDirection);
      };

      if (this.activeCell.r === range[1].r) {
        const nextRow = resolveNextRow(range[0].r + rowDelta);
        if (nextRow === undefined) {
          return false;
        }
        range[0].r = nextRow;
      } else {
        const nextRow = resolveNextRow(range[1].r + rowDelta);
        if (nextRow === undefined) {
          return false;
        }
        range[1].r = nextRow;
      }
    }

    if (colDelta !== 0) {
      const nextColDirection = colDelta > 0 ? 'right' : 'left';
      const resolveNextCol = (col: number): number | undefined => {
        if (!this.isColumnHidden(col)) {
          return col;
        }
        return this.findNextVisibleColumn(col, nextColDirection);
      };

      if (this.activeCell.c === range[1].c) {
        const nextCol = resolveNextCol(range[0].c + colDelta);
        if (nextCol === undefined) {
          return false;
        }
        range[0].c = nextCol;
      } else {
        const nextCol = resolveNextCol(range[1].c + colDelta);
        if (nextCol === undefined) {
          return false;
        }
        range[1].c = nextCol;
      }
    }

    range = toRange(range[0], range[1]);
    if (!isRangeInRange(range, this.dimensionRange)) {
      return false;
    }

    this.ranges = [this.expandRangeToMergedBoundaries(range)];
    this.syncSelectionToPresence();
    return true;
  }

  /**
   * `getStyle` returns the effective style of the cell at the given ref,
   * merging sheet → column → row → cell styles.
   */
  async getStyle(ref: Ref): Promise<CellStyle | undefined> {
    const anchor = this.normalizeRefToAnchor(ref);
    const cell = await this.store.get(anchor);
    return this.resolveEffectiveStyle(anchor.r, anchor.c, cell?.s);
  }

  /**
   * `setStyle` merges the given style into the cell at the given ref.
   * Creates the cell if it doesn't exist.
   * `undefined` keys are ignored; explicit `false`/`0`/`""` are preserved.
   */
  async setStyle(ref: Ref, style: Partial<CellStyle>): Promise<void> {
    const patch = this.normalizeStylePatch(style);
    if (!patch) {
      return;
    }

    const anchor = this.normalizeRefToAnchor(ref);
    const cell = (await this.store.get(anchor)) || {};
    const merged = this.mergeStylePatch(cell.s, patch);

    const newCell = compactCell(cell, merged);
    if (isEmptyCell(newCell)) {
      await this.store.delete(anchor);
      return;
    }
    await this.store.set(anchor, newCell);
  }

  /**
   * `setRangeStyle` applies the given style to all cells in the current selection range.
   * For column/row/all selections, stores styles at the column/row/sheet level
   * instead of iterating every cell.
   *
   * `options.defaultKeys` names keys the caller means only as a default for the
   * cells that have none: anything already rendering through its own value for
   * such a key keeps it. Everything else in the patch still overrides, as always.
   */
  async setRangeStyle(
    style: Partial<CellStyle>,
    options?: { defaultKeys?: Array<keyof CellStyle> },
  ): Promise<void> {
    const defaultKeys = options?.defaultKeys;
    this.store.beginBatch();
    try {
      if (this.selectionType === 'column') {
        const range = this.getRangeOrActiveCell();
        for (let c = range[0].c; c <= range[1].c; c++) {
          const colStyle = this.colStyles.get(c);
          const merged = this.mergeStylePatch(
            colStyle,
            withoutSetDefaults(style, colStyle, defaultKeys),
          );
          if (!merged) {
            continue;
          }
          this.colStyles.set(c, merged);
          await this.store.setColumnStyle(c, merged);
        }
        return;
      }

      if (this.selectionType === 'row') {
        const range = this.getRangeOrActiveCell();
        for (let r = range[0].r; r <= range[1].r; r++) {
          const rowStyle = this.rowStyles.get(r);
          const merged = this.mergeStylePatch(
            rowStyle,
            withoutSetDefaults(style, rowStyle, defaultKeys),
          );
          if (!merged) {
            continue;
          }
          this.rowStyles.set(r, merged);
          await this.store.setRowStyle(r, merged);
        }
        return;
      }

      if (this.selectionType === 'all') {
        const merged = this.mergeStylePatch(
          this.sheetStyle,
          withoutSetDefaults(style, this.sheetStyle, defaultKeys),
        );
        if (!merged) {
          return;
        }
        this.sheetStyle = merged;
        await this.store.setSheetStyle(merged);
        return;
      }

      // Default: append range patch and only touch already-populated cells.
      // Apply to all ranges in multi-selection.
      const targets = this.ranges.length > 0
        ? this.ranges
        : [this.getRangeOrActiveCell()];
      for (const range of targets) {
        // Read before the patch lands: it sits above the sheet/column/row
        // layers, so a value inherited from one of them has to be pinned onto
        // the cell to survive a key the caller only meant as a default.
        const pinned = await this.collectStyleValuesToPin(
          range,
          style,
          defaultKeys,
        );
        await this.addRangeStylePatch(range, style);
        await this.applyStylePatchToExistingCells(range, style);
        for (const [sref, keep] of pinned) {
          await this.setStyle(parseRef(sref), keep);
        }
      }
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `collectStyleValuesToPin` records, for every populated cell in the range,
   * the value it already renders each of `defaultKeys` through when that differs
   * from what the patch carries. Written back after the patch lands, those
   * values keep a cell's own format from being replaced by one the caller only
   * meant as a default for the cells that have none.
   */
  private async collectStyleValuesToPin(
    range: Range,
    patch: Partial<CellStyle>,
    defaultKeys?: Array<keyof CellStyle>,
  ): Promise<Map<Sref, Partial<CellStyle>>> {
    const pinned = new Map<Sref, Partial<CellStyle>>();
    if (!defaultKeys?.length) {
      return pinned;
    }

    const grid = await this.store.getGrid(range);
    for (const [sref, cell] of grid) {
      const ref = parseRef(sref);
      const anchorSref = toSref(this.normalizeRefToAnchor(ref));
      if (pinned.has(anchorSref)) {
        continue;
      }

      const effective = this.resolveEffectiveStyle(ref.r, ref.c, cell.s);
      const keep: Partial<CellStyle> = {};
      for (const key of defaultKeys) {
        const value = effective?.[key];
        if (value === undefined || value === patch[key]) {
          continue;
        }
        // Same rule as `withoutSetDefaults`: pinning the default back onto
        // the cell would undo the patch that was just applied.
        if (isDefaultStyleValue(key, value)) {
          continue;
        }
        (keep as Record<string, unknown>)[key] = value;
      }
      if (Object.keys(keep).length > 0) {
        pinned.set(anchorSref, keep);
      }
    }
    return pinned;
  }

  /**
   * `resetRangeStyleToDefault` clears cell-level styles in current selection,
   * and appends a minimal default patch only when higher-level styles conflict.
   */
  async resetRangeStyleToDefault(): Promise<boolean> {
    if (this.selectionType !== 'cell') {
      return false;
    }

    const targets = this.ranges.length > 0
      ? this.ranges
      : [this.getRangeOrActiveCell()];
    this.store.beginBatch();
    try {
      for (const range of targets) {
        await this.addRangeStylePatch(range, DefaultResetStylePatch);
        await this.clearCellStylesInRange(range);
      }
    } finally {
      this.store.endBatch();
    }

    return true;
  }

  /**
   * `setConditionalFormats` replaces all conditional formatting rules.
   */
  async setConditionalFormats(rules: ConditionalFormatRule[]): Promise<void> {
    const normalized = rules
      .map((rule) => normalizeConditionalFormatRule(rule))
      .filter((rule): rule is ConditionalFormatRule => !!rule)
      .map((rule) => cloneConditionalFormatRule(rule));

    this.conditionalFormats = normalized;
    await this.store.setConditionalFormats(this.conditionalFormats);
  }

  /**
   * `setDataValidations` replaces all data-validation rules.
   */
  async setDataValidations(rules: DataValidationRule[]): Promise<void> {
    const normalized = rules
      .map((rule) => normalizeDataValidationRule(rule))
      .filter((rule): rule is DataValidationRule => !!rule)
      .map((rule) => cloneDataValidationRule(rule));

    this.dataValidations = normalized;
    await this.store.setDataValidations(this.dataValidations);
  }

  /**
   * `insertCheckbox` adds a checkbox rule over the range. Empty cells render
   * unchecked; a value is written only when the box is first toggled.
   */
  async insertCheckbox(range: Range, id: string): Promise<void> {
    const rules = this.dataValidations.map((rule) =>
      cloneDataValidationRule(rule),
    );
    rules.push({ id, kind: 'checkbox', ranges: [cloneRange(range)] });
    await this.setDataValidations(rules);
  }

  /**
   * `removeCheckbox` strips checkbox rules intersecting the range, reverting
   * those cells to plain cells. The underlying `TRUE`/`FALSE` values are left
   * untouched (matching Google Sheets — removing the control reveals the
   * value). A whole intersecting rule is removed, not just the overlap.
   */
  async removeCheckbox(range: Range): Promise<void> {
    const remaining = this.dataValidations.filter(
      (rule) =>
        !(
          rule.kind === 'checkbox' && isIntersectRanges(rule.ranges, [range])
        ),
    );
    if (remaining.length !== this.dataValidations.length) {
      await this.setDataValidations(remaining);
    }
  }

  /**
   * `toggleCheckboxAt` flips the checkbox at ref if it carries a checkbox
   * rule. Returns whether a toggle happened.
   */
  async toggleCheckboxAt(ref: Ref): Promise<boolean> {
    const rule = this.getDataValidationAt(ref);
    if (!rule || rule.kind !== 'checkbox') {
      return false;
    }
    const cell = await this.getCell(ref);
    // A checkbox over a formula cell is read-only — the formula drives the
    // state (Google Sheets / Excel parity). Toggling must not overwrite it.
    if (cell?.f) {
      return false;
    }
    const next = toggleCheckboxValue(rule, cell?.v);
    await this.setData(ref, next);
    return true;
  }

  /**
   * `toggleCheckboxesInRange` applies a uniform toggle to every checkbox-ruled,
   * non-formula cell in `range`: if all such cells are currently checked they
   * are all unchecked, otherwise they are all checked (Google Sheets / Excel
   * range parity). Formula-backed and spill-ghost cells are read-only and
   * skipped; cells without a checkbox rule are left untouched. The whole set is
   * one batch (one undo unit) — writes go through the low-level store like
   * `removeData`, not `setData` (which self-batches and would not nest).
   *
   * The scan is bounded to the intersection of `range` with the checkbox rules'
   * own ranges, so a whole-column / Ctrl+A selection over a small checkbox rule
   * costs only the rule's cells — never a full-grid walk. A pathological
   * whole-column checkbox rule exceeding `MaxCheckboxToggleCells` bails to a
   * no-op rather than freezing the tab (the `setRangeBorders` cap precedent).
   * Returns whether any cell changed. A single-cell range toggles that cell.
   */
  async toggleCheckboxesInRange(range: Range): Promise<boolean> {
    if (this.pivotDefinition) return false;

    const r0 = Math.min(range[0].r, range[1].r);
    const r1 = Math.max(range[0].r, range[1].r);
    const c0 = Math.min(range[0].c, range[1].c);
    const c1 = Math.max(range[0].c, range[1].c);

    // Candidate anchors = checkbox-rule ranges ∩ selection (bounds the scan).
    const candidates = new Set<Sref>();
    for (const rule of this.dataValidations) {
      if (rule.kind !== 'checkbox') continue;
      for (const rr of rule.ranges) {
        const ir0 = Math.max(Math.min(rr[0].r, rr[1].r), r0);
        const ir1 = Math.min(Math.max(rr[0].r, rr[1].r), r1);
        const ic0 = Math.max(Math.min(rr[0].c, rr[1].c), c0);
        const ic1 = Math.min(Math.max(rr[0].c, rr[1].c), c1);
        if (ir0 > ir1 || ic0 > ic1) continue;
        if ((ir1 - ir0 + 1) * (ic1 - ic0 + 1) > MaxCheckboxToggleCells) {
          return false; // too large — bail rather than freeze the tab
        }
        for (let r = ir0; r <= ir1; r++) {
          for (let c = ic0; c <= ic1; c++) {
            candidates.add(toSref(this.normalizeRefToAnchor({ r, c })));
          }
        }
        if (candidates.size > MaxCheckboxToggleCells) return false;
      }
    }
    if (candidates.size === 0) return false;

    // Resolve the effective rule (last-matching wins, matching a click) and the
    // current value per candidate; skip formula and spill-ghost cells.
    const targets: Array<{
      anchor: Ref;
      sref: Sref;
      rule: DataValidationRule;
      cell?: Cell;
    }> = [];
    for (const sref of candidates) {
      const anchor = parseRef(sref);
      const rule = this.getDataValidationAt(anchor);
      if (!rule || rule.kind !== 'checkbox') continue;
      const cell = await this.store.get(anchor);
      if (cell?.f || cell?.spillAnchor) continue; // read-only
      targets.push({ anchor, sref, rule, cell });
    }
    if (targets.length === 0) return false;

    // All checked → uncheck all; otherwise (mixed or none) → check all.
    const nextChecked = !targets.every((t) =>
      isCheckboxChecked(t.rule, t.cell?.v),
    );

    this.invalidateCrossSheetCache();
    this.store.beginBatch();
    try {
      const changed = new Set<Sref>();
      for (const t of targets) {
        const next = checkboxValue(t.rule, nextChecked);
        if (t.cell?.v === next) continue;
        await this.store.set(t.anchor, compactCell({ v: next }, t.cell?.s));
        changed.add(t.sref);
      }
      if (changed.size === 0) return false;

      const changedSrefs = this.expandChangedSrefsWithMergeAliases(changed);
      const dependantsMap = await this.store.buildDependantsMap(changedSrefs);
      await calculate(this, dependantsMap, changedSrefs);

      if (this.filterRange) {
        await this.recomputeFilterHiddenRows();
      }
      return true;
    } finally {
      this.store.endBatch();
    }
  }

  /**
   * `setRangeBorders` applies a border preset to the current cell selection.
   * Border presets are only supported for cell selections.
   */
  async setRangeBorders(preset: BorderPreset): Promise<boolean> {
    if (this.selectionType !== 'cell') {
      return false;
    }

    const selection = this.getRangeOrActiveCell();
    const rows = selection[1].r - selection[0].r + 1;
    const cols = selection[1].c - selection[0].c + 1;
    if (rows * cols > MaxBorderSelectionCells) {
      return false;
    }

    const targets = this.collectBorderTargets(selection);
    this.store.beginBatch();
    try {
      for (const { anchor, range } of targets) {
        const patch = toBorderPatchForPreset(preset, selection, range);
        await this.applyBorderPatch(anchor, range, patch);
      }
    } finally {
      this.store.endBatch();
    }

    return true;
  }

  /**
   * `toggleRangeStyle` toggles a boolean style property based on the active cell's
   * effective style (including inherited column/row/sheet styles).
   */
  async toggleRangeStyle(prop: 'b' | 'i' | 'u' | 'st'): Promise<void> {
    const effectiveStyle = await this.getStyle(this.activeCell);
    const newValue = !effectiveStyle?.[prop];
    await this.setRangeStyle({ [prop]: newValue });
  }

  /**
   * `applyBorderPatch` merges a border preset patch into the cell at the given
   * anchor and then drops the patched keys that sit at their default value.
   *
   * `setStyle` deliberately preserves an explicit `false` — it is the
   * primitive that has to be able to store one — but a border preset uses
   * `false` to mean "no border here", so going through it left `bt/bl/br/bb:
   * false` residue on cells that carried no style before. Pruning here reuses
   * the same defaults table and conflict check as the range-style path
   * (`setRangeStyle` -> `addRangeStylePatch`), so a `false` that is needed to
   * override a sheet/column/row/range-style layer is still written.
   *
   * The rewrite goes through `compactCell`, which carries the cell's spill
   * fields over, so bordering a dynamic-array formula's anchor or ghost does
   * not orphan its spill range.
   */
  private async applyBorderPatch(
    anchor: Ref,
    range: Range,
    patch: Partial<CellStyle>,
  ): Promise<void> {
    const normalized = this.normalizeStylePatch(patch);
    if (!normalized) {
      return;
    }

    const kept = pruneRedundantDefaultStyleKeys(
      range,
      normalized,
      this.getStyleSources(),
    );

    const cell = (await this.store.get(anchor)) || {};
    const merged = this.mergeStylePatch(cell.s, normalized);
    const next: CellStyle = merged ? { ...merged } : {};
    for (const key of Object.keys(normalized) as Array<keyof CellStyle>) {
      if (!kept || kept[key] === undefined) {
        delete next[key];
      }
    }

    // A preset whose keys all pruned away leaves the cell untouched instead of
    // storing (or deleting) an identical payload.
    const style = Object.keys(next).length > 0 ? next : undefined;
    const prev = cell.s;
    if (!prev && !style) {
      return;
    }
    if (prev && style && stylesEqual(prev, style)) {
      return;
    }

    const newCell = compactCell(cell, style);
    if (isEmptyCell(newCell)) {
      await this.store.delete(anchor);
      return;
    }
    await this.store.set(anchor, newCell);
  }

  private collectBorderTargets(
    selection: Range,
  ): Array<{ anchor: Ref; range: Range }> {
    const targets: Array<{ anchor: Ref; range: Range }> = [];
    const visited = new Set<Sref>();

    for (let r = selection[0].r; r <= selection[1].r; r++) {
      for (let c = selection[0].c; c <= selection[1].c; c++) {
        const anchor = this.normalizeRefToAnchor({ r, c });
        const anchorSref = toSref(anchor);
        if (visited.has(anchorSref)) {
          continue;
        }
        visited.add(anchorSref);

        const span = this.merges.get(anchorSref);
        const range = span ? toMergeRange(anchor, span) : toRange(anchor, anchor);
        targets.push({ anchor, range });
      }
    }

    return targets;
  }



  /**
   * `isSelectionMerged` returns true when current cell selection matches one merged block.
   */
  isSelectionMerged(): boolean {
    if (this.selectionType !== 'cell') return false;
    const selection = this.getRangeOrActiveCell();
    const merges = this.getMergesIntersecting(selection);
    return merges.length === 1 && isSameRange(merges[0].range, selection);
  }

  /**
   * `canMergeSelection` returns whether current selection can be merged.
   */
  canMergeSelection(): boolean {
    if (this.pivotDefinition) return false;
    if (this.selectionType !== 'cell') return false;
    const selection = this.getRangeOrActiveCell();
    const isCollapsed =
      selection[0].r === selection[1].r && selection[0].c === selection[1].c;
    if (isCollapsed) return false;
    if (this.crossesFreezePane(selection)) return false;
    // The merge map is bounded in count and in the cells it covers, because
    // `rebuildMergeCoverMap` pays for both on every load. The API validator
    // spends the same budget on a `PUT merges` body; refusing the gesture here
    // is what keeps that cap from locking a client out of a document the
    // editor was allowed to build.
    const span: MergeSpan = {
      rs: selection[1].r - selection[0].r + 1,
      cs: selection[1].c - selection[0].c + 1,
    };
    if (!mergeBudgetAdmits(this.mergeBudget, [span])) return false;
    return this.getMergesIntersecting(selection).length === 0;
  }

  /**
   * `toggleMergeSelection` merges/unmerges current selection.
   */
  async toggleMergeSelection(): Promise<boolean> {
    if (this.isSelectionMerged()) {
      return this.unmergeSelection();
    }
    return this.mergeSelection();
  }

  /**
   * `mergeSelection` merges the current cell selection.
   */
  async mergeSelection(): Promise<boolean> {
    if (this.pivotDefinition) return false;
    if (!this.canMergeSelection()) return false;

    const range = this.getRangeOrActiveCell();
    const anchor = range[0];
    const span: MergeSpan = {
      rs: range[1].r - range[0].r + 1,
      cs: range[1].c - range[0].c + 1,
    };
    const changedSrefs = new Set<Sref>();
    for (const sref of this.mergeCoveredSrefs(anchor, span)) {
      changedSrefs.add(sref);
    }

    this.store.beginBatch();
    try {
      // The store spends its own merge budget and may refuse — a map grown by
      // a collaborator since this sheet last loaded is over it even though
      // `canMergeSelection` said yes. Ask before clearing the covered cells,
      // so a refusal costs their contents nothing.
      if (!(await this.store.setMerge(anchor, span))) return false;

      for (let r = range[0].r; r <= range[1].r; r++) {
        for (let c = range[0].c; c <= range[1].c; c++) {
          if (r === anchor.r && c === anchor.c) continue;
          const ref = { r, c };
          const cell = await this.store.get(ref);
          if (!cell) continue;
          if (cell.s && Object.keys(cell.s).length > 0) {
            await this.store.set(ref, { s: cell.s });
          } else {
            await this.store.delete(ref);
          }
        }
      }

      this.merges.set(toSref(anchor), span);
      this.rebuildMergeCoverMap();

      const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
      const dependantsMap = await this.store.buildDependantsMap(expanded);
      await calculate(this, dependantsMap, expanded);
    } finally {
      this.store.endBatch();
    }

    this.selectionType = 'cell';
    this.activeCell = this.normalizeRefToAnchor(anchor);
    this.ranges = [toMergeRange(anchor, span)];
    this.syncSelectionToPresence();
    return true;
  }

  /**
   * `unmergeSelection` removes merged blocks intersecting current selection.
   */
  async unmergeSelection(): Promise<boolean> {
    if (this.pivotDefinition) return false;
    if (this.selectionType !== 'cell') return false;

    const selection = this.getRangeOrActiveCell();
    const merges = this.getMergesIntersecting(selection);
    if (merges.length === 0) return false;

    const changedSrefs = new Set<Sref>();
    for (const merge of merges) {
      for (const sref of this.mergeCoveredSrefs(merge.anchor, merge.span)) {
        changedSrefs.add(sref);
      }
    }

    this.store.beginBatch();
    try {
      for (const merge of merges) {
        await this.store.deleteMerge(merge.anchor);
        this.merges.delete(merge.anchorSref);
      }
      this.rebuildMergeCoverMap();

      const expanded = this.expandChangedSrefsWithMergeAliases(changedSrefs);
      const dependantsMap = await this.store.buildDependantsMap(expanded);
      await calculate(this, dependantsMap, expanded);
    } finally {
      this.store.endBatch();
    }

    this.selectionType = 'cell';
    this.ranges = [];
    this.syncSelectionToPresence();
    return true;
  }

  /**
   * `getActiveDecimalPlaces` returns the current decimal places of the active cell.
   * Returns 2 as default if no decimal places are set, and never a count outside
   * the range a cell can render at.
   */
  async getActiveDecimalPlaces(): Promise<number> {
    const style = await this.getStyle(this.activeCell);
    return clampDecimals(style?.dp, 2);
  }

  /**
   * `getActiveDecimalState` returns the decimal places and number format
   * of the active cell. When the cell has plain format and no explicit dp,
   * the decimal places are inferred from the stored value string so that
   * the first increase/decrease starts from the visible precision.
   *
   * `valueDp` is the precision the raw value already shows on its own, and
   * `explicitDp` tells whether any style layer stores `dp`. Together they let a
   * caller tell "no explicit dp" apart from "dp equal to the inferred one",
   * which is what makes increase/decrease reversible.
   *
   * A stored `dp` is reported through `clampDecimals`, so the number a caller
   * steps from is the one the cell actually renders at. An import or a peer can
   * store `400` or `NaN`; stepping from the raw value would either waste every
   * press walking back from 400 or produce a `NaN` target that wedges the
   * buttons permanently.
   */
  async getActiveDecimalState(): Promise<{
    dp: number;
    nf?: NumberFormat;
    valueDp: number;
    explicitDp: boolean;
  }> {
    const style = await this.getStyle(this.activeCell);
    const cell = await this.store.get(
      this.normalizeRefToAnchor(this.activeCell),
    );
    const valueDp = decimalsInValue(cell?.v);
    const rendersRaw = !style?.nf || style.nf === 'plain';

    // If dp is explicitly set in the style, use it — clamped to what the cell
    // can actually render at, so a hostile or imported `dp` cannot leak into the
    // arithmetic. Where the clamp has nothing to work with, the fallback is the
    // decimal count the cell shows without a `dp`.
    if (style?.dp !== undefined) {
      return {
        dp: clampDecimals(style.dp, rendersRaw ? valueDp : 2),
        nf: style?.nf,
        valueDp,
        explicitDp: true,
      };
    }
    // For plain format (or no format), infer dp from the stored value.
    if (rendersRaw) {
      return { dp: valueDp, nf: style?.nf, valueDp, explicitDp: false };
    }
    return { dp: 2, nf: style?.nf, valueDp, explicitDp: false };
  }

  /**
   * `changeDecimals` moves the decimal places of the current selection by one
   * step. When the step lands back on the precision the value already shows on
   * its own, inheritance is restored instead of storing an equivalent explicit
   * style — so equal numbers of increases and decreases leave the selection
   * exactly as they found it.
   */
  async changeDecimals(delta: number): Promise<void> {
    const { dp, nf, valueDp, explicitDp } = await this.getActiveDecimalState();
    const stepped = Math.min(dp + delta, MAX_DECIMAL_PLACES);
    if (stepped < 0 && !explicitDp && (await this.selectionRendersAt(0))) {
      // Nothing anywhere in the selection has a decimal left to drop, so it
      // stays untouched rather than acquiring a zero-decimal format it never
      // asked for. The check has to look past the active cell: a neighbour that
      // still shows decimals has something to lose and takes the write below.
      return;
    }
    // A step that ran into the floor reverses nothing — the active cell already
    // sits at zero decimals. The rest of the selection still follows it there,
    // but the stored format stays put instead of being unset along the way.
    const clamped = stepped < 0;
    const target = clamped ? 0 : stepped;

    if (
      explicitDp &&
      !clamped &&
      target === valueDp &&
      (await this.unsetKeepsRendering(nf === 'number', target))
    ) {
      // `nf: 'number'` renders 2 decimals when no `dp` is stored, so the number
      // format has to go with the `dp`. `unsetKeepsRendering` is what makes that
      // safe: it only agrees when every cell reads exactly as the explicit step
      // would have left it, so a grouped format the unset would flatten
      // ('1,234.5' → '1234.5') — or a currency whose absent `dp` means the
      // format's own default rather than the value's precision — refuses and
      // takes the explicit write instead.
      const values: Partial<CellStyle> =
        nf === 'number' ? { dp, nf } : { dp };
      if (await this.unsetRangeStyleValues(values)) {
        return;
      }
    }

    const patch: Partial<CellStyle> = { dp: target };
    if (!nf || nf === 'plain') {
      // The active cell renders its value raw, so it needs a number format for
      // the stepped decimals to show at all. That format is a *default* for the
      // cells that have none: a step is about digits, so a neighbour rendering
      // through its own `percent`/`currency`/`date` format keeps it rather than
      // being silently converted to `number` ('50.0%' → '0.5').
      patch.nf = 'number';
      await this.setRangeStyle(patch, { defaultKeys: ['nf'] });
      return;
    }
    await this.setRangeStyle(patch);
  }

  /**
   * `selectionRendersAt` reports whether every numeric value in the current
   * selection already *shows* `decimals` digits — as rendered, not as stored.
   *
   * A Decrease that finds nothing to drop is only a no-op when the whole
   * selection agrees; a neighbour still showing decimals has something to lose
   * and has to take the write, whether those decimals come from the value
   * itself or from the number format it renders through.
   */
  private async selectionRendersAt(decimals: number): Promise<boolean> {
    for (const range of this.selectionTargets()) {
      const grid = await this.store.getGrid(range);
      for (const [sref, cell] of grid) {
        const value = cell.v;
        if (!value || isNaN(Number(value))) {
          // Text and empty cells render no decimals to disagree about.
          continue;
        }
        const ref = parseRef(sref);
        const effective = this.resolveEffectiveStyle(ref.r, ref.c, cell.s);
        if (
          renderedDecimals(value, effective, { currency: effective?.cu }) !==
          decimals
        ) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * `unsetKeepsRendering` reports whether restoring inheritance would leave the
   * selection reading exactly as the explicit step would have written it.
   *
   * An absent `dp` does not mean "the value's own precision" — it means whatever
   * the remaining format renders by default, and dropping `nf: 'number'` also
   * drops its grouping separators. So the unset is only the reverse of a step
   * when nothing on screen moves: `1234.5` under `{nf: 'number', dp: 1}` reads
   * `1,234.5` and would flatten to `1234.5`, and a currency at `dp: 0` would
   * jump to the format's two decimals. Both keep their format and take the
   * explicit write instead.
   *
   * Every cell is judged through *its own* effective format, not the active
   * cell's: a selection is not uniform, and a neighbour rendering through
   * `percent` loses different digits from the plain cell the step was read from.
   * `removeNf` says whether the request carries `nf: 'number'` away with the
   * `dp`, which only ever applies to a cell whose own format is `'number'`.
   */
  private async unsetKeepsRendering(
    removeNf: boolean,
    target: number,
  ): Promise<boolean> {
    for (const range of this.selectionTargets()) {
      const grid = await this.store.getGrid(range);
      for (const [sref, cell] of grid) {
        const value = cell.v;
        if (!value) {
          // Empty and style-only cells render nothing to disagree about.
          continue;
        }
        const ref = parseRef(sref);
        const effective = this.resolveEffectiveStyle(ref.r, ref.c, cell.s);
        const options = { currency: effective?.cu };
        const nf = effective?.nf;
        // Only `nf: 'number'` travels with the `dp`; every other format stays
        // and falls back to the decimals it renders on its own.
        const nfAfter = removeNf && nf === 'number' ? undefined : nf;
        if (
          formatValue(value, nfAfter, undefined, options) !==
          formatValue(value, nf, target, options)
        ) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * `selectionTargets` returns the ranges the current selection covers, falling
   * back to the active cell when nothing is selected.
   */
  private selectionTargets(): Range[] {
    return this.ranges.length > 0
      ? this.ranges
      : [this.getRangeOrActiveCell()];
  }

  /**
   * `unsetRangeStyleValues` removes the given key/value pairs from the style
   * layers the current selection owns, restoring inheritance for the selected
   * cells. It is the reverse of `setRangeStyle`: where that writes an explicit
   * value, this restores the absence of one.
   *
   * Values are part of the request, not decoration. A layer is only rewritten
   * where it holds every requested key at the requested value, and anything else
   * within the selection — a cell with its own currency format, a patch at a
   * different `dp`, a cell carrying `nf` with no `dp` beside it — refuses the
   * whole operation rather than being flattened into it.
   *
   * Returns false, having written nothing, when the selection does not own a
   * layer that sets one of the keys, when a layer inside it disagrees about the
   * value, or when nothing turned out to be removable. The stored model has no
   * "explicitly none" token, so an inherited value cannot be masked and the
   * caller has to write an explicit value.
   */
  async unsetRangeStyleValues(style: Partial<CellStyle>): Promise<boolean> {
    const entries = (
      Object.entries(style) as Array<
        [keyof CellStyle, CellStyle[keyof CellStyle]]
      >
    ).filter(([, value]) => value !== undefined);
    if (entries.length === 0) {
      return false;
    }
    const keys = entries.map(([key]) => key);

    const targets = this.selectionTargets();

    const ownsSheet = this.selectionType === 'all';
    const ownsCols = ownsSheet || this.selectionType === 'column';
    const ownsRows = ownsSheet || this.selectionType === 'row';
    const owned = (range: Range) =>
      targets.some((target) => containsRange(target, range));

    // A layer holds either all of the requested keys at the requested values or
    // none of them. One that holds only some of them describes something else —
    // a number format nobody paired with a `dp` — and stripping the rest of the
    // request from it would flatten formatting this call does not own.
    const verdictFor = (
      layer: CellStyle | undefined,
    ): 'absent' | 'match' | 'conflict' => {
      if (!layer) {
        return 'absent';
      }
      let held = 0;
      for (const [key, value] of entries) {
        const layerValue = layer[key];
        if (layerValue === undefined) continue;
        if (layerValue !== value) return 'conflict';
        held++;
      }
      if (held === 0) return 'absent';
      return held === entries.length ? 'match' : 'conflict';
    };

    /** A layer refuses when it disagrees, or agrees but is not ours to edit. */
    const refuses = (layer: CellStyle | undefined, isOwned: boolean) => {
      const verdict = verdictFor(layer);
      return verdict === 'conflict' || (verdict === 'match' && !isOwned);
    };

    if (refuses(this.sheetStyle, ownsSheet)) {
      return false;
    }
    for (const [col, colStyle] of this.colStyles) {
      if (!targets.some((t) => col >= t[0].c && col <= t[1].c)) continue;
      if (refuses(colStyle, ownsCols)) {
        return false;
      }
    }
    for (const [row, rowStyle] of this.rowStyles) {
      if (!targets.some((t) => row >= t[0].r && row <= t[1].r)) continue;
      if (refuses(rowStyle, ownsRows)) {
        return false;
      }
    }
    for (const patch of this.rangeStyles) {
      if (!targets.some((t) => rangesIntersect(t, patch.range))) continue;
      if (refuses(patch.style, owned(patch.range))) {
        return false;
      }
    }

    // Cells are scanned before anything is written, so a single disagreeing cell
    // still leaves the whole selection untouched.
    const cellEdits: Array<{ anchor: Ref; cell: Cell; style: CellStyle }> = [];
    const visited = new Set<Sref>();
    for (const range of targets) {
      const grid = await this.store.getGrid(range);
      for (const [sref] of grid) {
        const anchor = this.normalizeRefToAnchor(parseRef(sref));
        const anchorSref = toSref(anchor);
        if (visited.has(anchorSref)) {
          continue;
        }
        visited.add(anchorSref);

        const existing = await this.store.get(anchor);
        if (!existing?.s) {
          continue;
        }
        const verdict = verdictFor(existing.s);
        if (verdict === 'conflict') {
          return false;
        }
        if (verdict === 'absent') {
          continue;
        }
        const next = omitStyleKeys(existing.s, keys);
        if (next) {
          cellEdits.push({ anchor, cell: existing, style: next });
        }
      }
    }

    let changed = cellEdits.length > 0;
    this.store.beginBatch();
    try {
      if (ownsSheet && this.sheetStyle) {
        const next = omitStyleKeys(this.sheetStyle, keys);
        if (next) {
          changed = true;
          this.sheetStyle = next;
          await this.store.setSheetStyle(next);
        }
      }
      if (ownsCols) {
        for (const [col, colStyle] of this.colStyles) {
          if (!targets.some((t) => col >= t[0].c && col <= t[1].c)) {
            continue;
          }
          const next = omitStyleKeys(colStyle, keys);
          if (next) {
            changed = true;
            this.colStyles.set(col, next);
            await this.store.setColumnStyle(col, next);
          }
        }
      }
      if (ownsRows) {
        for (const [row, rowStyle] of this.rowStyles) {
          if (!targets.some((t) => row >= t[0].r && row <= t[1].r)) {
            continue;
          }
          const next = omitStyleKeys(rowStyle, keys);
          if (next) {
            changed = true;
            this.rowStyles.set(row, next);
            await this.store.setRowStyle(row, next);
          }
        }
      }

      let patchesChanged = false;
      const nextPatches: RangeStylePatch[] = [];
      for (const patch of this.rangeStyles) {
        const next = owned(patch.range)
          ? omitStyleKeys(patch.style, keys)
          : undefined;
        if (!next) {
          nextPatches.push(patch);
          continue;
        }
        patchesChanged = true;
        if (Object.keys(next).length > 0) {
          nextPatches.push({ range: patch.range, style: next });
        }
      }
      if (patchesChanged) {
        changed = true;
        this.rangeStyles = nextPatches;
        await this.store.setRangeStyles(this.rangeStyles);
      }

      for (const { anchor, cell, style: nextStyle } of cellEdits) {
        const nextCell = compactCell(cell, nextStyle);
        if (isEmptyCell(nextCell)) {
          await this.store.delete(anchor);
        } else {
          await this.store.set(anchor, nextCell);
        }
      }
    } finally {
      this.store.endBatch();
    }

    // Nothing removed is not success: the caller still has to write an explicit
    // value for the step to be visible.
    return changed;
  }

  /**
   * `undo` undoes the last local change and reloads cached state.
   */
  async undo(): Promise<boolean> {
    return this.replayHistory(() => this.store.undo());
  }

  /**
   * `redo` redoes the last undone change and reloads cached state.
   */
  async redo(): Promise<boolean> {
    return this.replayHistory(() => this.store.redo());
  }

  /**
   * `replayHistory` runs an undo or a redo and re-reads everything the
   * replayed step could have changed. Both directions restore identically,
   * so they share this.
   */
  private async replayHistory(
    run: () => Promise<UndoResult>,
  ): Promise<boolean> {
    const result = await run();
    if (!result.success) return false;

    this.invalidateCrossSheetCache();
    // A replayed step may be a row/column insert, delete or reorder, which
    // renumbers the cells the copy buffer snapshotted — the invariant
    // `clearCopyBuffer` records. The store's history entry does not say which
    // kind of step it replayed, so the buffer goes either way rather than
    // letting a later paste relocate, and re-create merged blocks, from
    // stale coordinates.
    this.clearCopyBuffer();
    await this.loadDimensions();
    await this.loadStyles();
    await this.loadMerges();
    await this.loadFreezePane();
    await this.loadHiddenState();
    await this.loadFilterState();
    await this.loadPivotDefinition();

    this.applyUndoSelection(result.selection);
    this.ensureActiveCellVisibleAfterHiding();
    return true;
  }

  /**
   * `applyUndoSelection` moves the selection onto what a replayed step
   * changed, so undo shows its own effect rather than leaving the user to
   * find it. Matches Google Sheets, including selecting row or column
   * headers for a structural step.
   */
  private applyUndoSelection(selection: UndoSelection | undefined): void {
    if (!selection) return;

    // The step landed in a tab this `Sheet` does not hold. Only the view can
    // get there.
    if (selection.otherTab) {
      this.onUndoTabJump?.(selection);
      return;
    }

    this.applySelection(selection);
  }

  /**
   * `applySelection` restores a selection reported by an undo or redo.
   *
   * Public because the cross-tab path arrives here from the outside: the
   * view switches tabs, mounts a fresh `Sheet`, and hands it the selection
   * the *previous* one reported. Both paths therefore run this one
   * implementation rather than two that can drift.
   *
   * Everything goes through the ordinary `select*` gestures, so a replayed
   * step lands under exactly the rules a click does — inside the grid, the
   * cursor on a merge anchor rather than mid-block, a range grown to contain
   * any merge it would cut.
   */
  applySelection(selection: UndoSelection): void {
    const range = selection.range;
    if (!range) return;
    const [start, end] = range;

    if (selection.selectionType === 'row') {
      this.selectRow(start.r);
      if (end.r > start.r) this.selectRowRange(start.r, end.r);
      return;
    }

    if (selection.selectionType === 'column') {
      this.selectColumn(start.c);
      if (end.c > start.c) this.selectColumnRange(start.c, end.c);
      return;
    }

    this.selectStart(start);
    // A single cell is a cursor, not a range — the shape a click leaves
    // behind, which `selectStart` has already produced.
    if (start.r !== end.r || start.c !== end.c) {
      this.selectEnd(end);
    }
  }

  /**
   * `moveInRange` moves the id within the given range.
   * @param rowDelta Delta to move the activeCell in the row direction.
   * @param colDelta Delta to move the activeCell in the column direction.
   */
  moveInRange(rowDelta: number, colDelta: number): void {
    if (this.ranges.length <= 1) {
      const range = this.ranges.length === 1
        ? this.ranges[0]
        : this.dimensionRange;
      this.moveInSingleRange(range, rowDelta, colDelta);
      return;
    }

    // Multi-range: find which range the active cell is in, then navigate
    // within that range. When we overflow, move to the next/previous range.
    let rangeIdx = this.ranges.findIndex((r) => inRange(this.activeCell, r));
    if (rangeIdx === -1) rangeIdx = this.ranges.length - 1;

    const range = this.ranges[rangeIdx];
    const next = this.computeNextInRange(range, rowDelta, colDelta);

    if (next.wrapped) {
      // Overflowed: advance to next/previous range
      const direction = (rowDelta + colDelta) > 0 ? 1 : -1;
      const nextIdx = (rangeIdx + direction + this.ranges.length) % this.ranges.length;
      const nextRange = this.ranges[nextIdx];
      // Start at beginning (forward) or end (backward) of the next range
      const target = direction > 0
        ? { r: nextRange[0].r, c: nextRange[0].c }
        : { r: nextRange[1].r, c: nextRange[1].c };
      this.setActiveCell(this.normalizeRefToAnchor(target));
    } else {
      this.setActiveCell(this.normalizeRefToAnchor(next.ref));
    }
  }

  /**
   * `moveInSingleRange` moves the active cell within a single range,
   * wrapping at boundaries.
   */
  private moveInSingleRange(
    range: Range,
    rowDelta: number,
    colDelta: number,
  ): void {
    const next = this.computeNextInRange(range, rowDelta, colDelta);
    this.setActiveCell(this.normalizeRefToAnchor(next.ref));
  }

  /**
   * `computeNextInRange` computes the next cell position within a single range.
   * Returns { ref, wrapped } where wrapped=true means we hit a boundary and
   * wrapped around (used by multi-range to advance to the next range).
   */
  private computeNextInRange(
    range: Range,
    rowDelta: number,
    colDelta: number,
  ): { ref: Ref; wrapped: boolean } {
    let row = this.activeCell.r;
    let col = this.activeCell.c;
    const activeMerge = this.getMergeForRef(this.activeCell);
    const rows = range[1].r - range[0].r + 1;
    const cols = range[1].c - range[0].c + 1;
    let wrapped = false;

    if (rowDelta !== 0) {
      const step =
        rowDelta > 0
          ? activeMerge
            ? activeMerge.span.rs
            : rowDelta
          : rowDelta < 0
            ? -1
            : 0;
      if (row + step > range[1].r) {
        const nextCol = ((col + 1 - range[0].c + cols) % cols) + range[0].c;
        if (nextCol <= col) wrapped = true;
        row = range[0].r;
        col = nextCol;
      } else if (row + step < range[0].r) {
        const nextCol = ((col - 1 - range[0].c + cols) % cols) + range[0].c;
        if (nextCol >= col) wrapped = true;
        row = range[1].r;
        col = nextCol;
      } else {
        row += step;
      }
    }

    if (colDelta !== 0) {
      const step =
        colDelta > 0
          ? activeMerge
            ? activeMerge.span.cs
            : colDelta
          : colDelta < 0
            ? -1
            : 0;
      if (col + step > range[1].c) {
        const nextRow = ((row + 1 - range[0].r + rows) % rows) + range[0].r;
        if (nextRow <= row) wrapped = true;
        col = range[0].c;
        row = nextRow;
      } else if (col + step < range[0].c) {
        const nextRow = ((row - 1 - range[0].r + rows) % rows) + range[0].r;
        if (nextRow >= row) wrapped = true;
        col = range[1].c;
        row = nextRow;
      } else {
        col += step;
      }
    }

    return { ref: { r: row, c: col }, wrapped };
  }

  /**
   * `findCells` searches all populated cells for the given query string and
   * returns matching cell references in row-major order (left→right, top→bottom).
   */
  async findCells(
    query: string,
    options?: { caseSensitive?: boolean },
  ): Promise<Ref[]> {
    if (!query) return [];

    const caseSensitive = options?.caseSensitive ?? false;
    const needle = caseSensitive ? query : query.toLowerCase();
    const fullRange: Range = [
      { r: 1, c: 1 },
      { r: this.dimension.rows, c: this.dimension.columns },
    ];

    const grid = await this.store.getGrid(fullRange);
    const results: Ref[] = [];

    for (const [sref, cell] of grid) {
      if (!cell.v) continue;
      const ref = parseRef(sref);
      const anchor = this.normalizeRefToAnchor(ref);
      const effective = this.resolveEffectiveStyle(anchor.r, anchor.c, cell.s);
      const display = formatValue(cell.v, effective?.nf, effective?.dp, {
        currency: effective?.cu,
      });
      const haystack = caseSensitive ? display : display.toLowerCase();
      if (haystack.includes(needle)) {
        results.push(anchor);
      }
    }

    results.sort((a, b) => a.r !== b.r ? a.r - b.r : a.c - b.c);
    return results;
  }

  public resolveAnchorsToRefs(): void {
    // No anchors means the selection is tracked in visual coordinates only
    // (it sits past axis-ID coverage), so there is nothing to re-resolve and
    // the visual selection must be left alone.
    if (!this.activeCellAnchor && this.rangeAnchors.length === 0) return;
    if (!this.activeCellAnchor) {
      this.resolveRangeAnchorsToRanges();
      return;
    }
    const rows = this.store.getAxisIndex('row');
    const cols = this.store.getAxisIndex('column');

    const newRef = anchorToRef(this.activeCellAnchor, rows, cols);
    // Rows inserted above can push a cursor on the last row off the grid.
    const survives = newRef && isSameRef(newRef, this.clampToGrid(newRef));
    if (survives) {
      this.activeCell = this.normalizeRefToAnchor(newRef);
    } else {
      // The row or column under the cursor was deleted. Keep the cursor where
      // it was on that axis, as Google Sheets does, instead of sending it to
      // A1: deleting from a row header selects the row first, so the deleter's
      // own cursor lands here on every delete. The surviving axis still
      // follows its ID. `syncSelectionToPresence` below re-derives the anchor,
      // or publishes none if the position is now past coverage.
      const r = rows.indexOf(this.activeCellAnchor.rowId);
      const c = cols.indexOf(this.activeCellAnchor.colId);
      this.activeCell = this.normalizeRefToAnchor(
        this.clampToGrid({
          r: r ?? this.activeCell.r,
          c: c ?? this.activeCell.c,
        }),
      );
    }

    // Re-resolve ranges before syncing so peers get the repaired state
    this.resolveRangeAnchorsToRanges();

    // Republish repaired selection if activeCell was deleted
    if (!survives) {
      this.syncSelectionToPresence();
    }
  }

  /**
   * `resolveRangeAnchorsToRanges` re-derives `ranges` from `rangeAnchors`,
   * dropping any range whose endpoints were both deleted by a peer.
   */
  private resolveRangeAnchorsToRanges(): void {
    const rows = this.store.getAxisIndex('row');
    const cols = this.store.getAxisIndex('column');

    const newRanges: Range[] = [];
    for (const anchor of this.rangeAnchors) {
      const range = rangeAnchorToRange(anchor, rows, cols, this.dimension);
      if (range) {
        newRanges.push([this.clampToGrid(range[0]), this.clampToGrid(range[1])]);
      }
    }
    this.ranges = newRanges;
  }

  private clampToGrid(ref: Ref): Ref {
    return {
      r: Math.min(ref.r, this.dimension.rows),
      c: Math.min(ref.c, this.dimension.columns),
    };
  }

  public getStore(): Store {
    return this.store;
  }
}
