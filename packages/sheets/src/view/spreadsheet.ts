import {
  Axis,
  BorderPreset,
  CellStyle,
  ConditionalFormatRule,
  DataValidationRule,
  FilterCondition,
  FormulaResolver,
  GridResolver,
  Range,
  Ranges,
  Ref,
  SelectionType,
} from '../model/core/types';
import { copyText } from '@wafflebase/core/clipboard';
import { Sheet } from '../model/worksheet/sheet';
import { Store, UndoSelection } from '../store/store';
import { MemStore } from '../store/memory';
import { defaultAlign } from '../model/worksheet/input';
import {
  ExternalEditor,
  LinkCardAttribute,
  LinkHoverInfo,
  MobileEditCallback,
  MobileHandle,
  Worksheet,
} from './worksheet';
import { ZoomAnchor } from './zoom';

export type { ExternalEditor, LinkHoverInfo, MobileHandle };
export { LinkCardAttribute };

export type Theme = 'light' | 'dark';

export interface Options {
  theme?: Theme;
  store?: Store;
  readOnly?: boolean;
  hideFormulaBar?: boolean;
  hideAutofillHandle?: boolean;
  showMobileHandles?: boolean;
  /**
   * Opens a hyperlink on a *plain* left click when `readOnly` is also set.
   *
   * Off by default: a read-only result grid (datasource, lakehouse) or a
   * revision preview still spends its click on selecting a cell. A host that
   * turns this on should also wire {@link Spreadsheet.onLinkHover}, so the
   * reader can see the destination before committing to it.
   */
  openLinksOnClick?: boolean;
}

export type LayoutRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * setupSpreadsheet sets up the spreadsheet in the given container.
 * @param container Container element to render the spreadsheet.
 * @param options Optional setup options.
 * @returns A function to clean up the spreadsheet.
 */
export async function initialize(
  container: HTMLDivElement,
  options?: Options,
): Promise<Spreadsheet> {
  const spreadsheet = new Spreadsheet(container, options);
  const store = options?.store || new MemStore();
  await spreadsheet.initialize(store);
  return spreadsheet;
}

export type SelectionChangeCallback = () => void;

/**
 * Spreadsheet is a class that represents a spreadsheet.
 */
export class Spreadsheet {
  private container: HTMLDivElement;
  private worksheet: Worksheet;
  private sheet?: Sheet;
  private theme: Theme;
  private _readOnly: boolean;
  private selectionChangeCallbacks: SelectionChangeCallback[] = [];
  private searchResults: Ref[] = [];
  private searchCurrentIndex: number = -1;
  // Bumped by whatever abandons a search: a new `find`, `clearFind()` (the
  // host calls it when a revision preview opens and withholds the find bar),
  // and `cleanup()`. `find` scans the grid asynchronously, so any of them can
  // land while one is in flight; without this the stale call resumes and
  // re-arms what was just cleared, moving the LIVE selection through
  // `focusCell` — or, after `cleanup()`, throws on a worksheet that has
  // dropped its sheet. It also orders two overlapping queries: a slow earlier
  // scan can no longer overwrite a newer one's results. `findNext` /
  // `findPrevious` only read it: stepping through the current results must
  // not cancel the scan for a query the user just typed.
  private searchEpoch: number = 0;

  /**
   * `constructor` initializes the spreadsheet with the given grid.
   */
  constructor(container: HTMLDivElement, options?: Options) {
    this.container = container;
    this.container.style.position = 'relative';
    this.container.style.overflow = 'hidden';
    this.theme = options?.theme || 'light';
    this._readOnly = options?.readOnly || false;

    this.worksheet = new Worksheet(this.container, this.theme, this._readOnly, options?.hideFormulaBar, options?.hideAutofillHandle, options?.showMobileHandles, options?.openLinksOnClick);
  }

  /**
   * `isReadOnly` returns whether the spreadsheet is in read-only mode.
   */
  public get readOnly(): boolean {
    return this._readOnly;
  }

  /**
   * `initialize` initializes the spreadsheet with the given store.
   */
  public async initialize(store: Store) {
    this.sheet = new Sheet(store);
    this.worksheet.setOnRender(() => this.notifySelectionChange());
    await this.worksheet.initialize(this.sheet);
  }

  /**
   * `publishSelection` announces this engine's selection to peers without
   * changing it. A tab switch mounts the engine afresh and the store moves
   * only presence's `activeTabId`, so the host calls this once on mount:
   * otherwise peers on the new tab keep the previous tab's selection —
   * anchors that name the other tab's axis IDs (the cursor vanishes) or its
   * cell ref (the cursor sits on the wrong cell) — until the user next moves.
   *
   * It is the host's call rather than `initialize`'s because `initialize` is
   * awaited: a mount the host tore down while it was in flight must not
   * publish presence for a tab the user has already left. The host makes it
   * after whatever cancellation check it has.
   */
  public publishSelection(): void {
    this.sheet?.publishSelection();
  }

  /**
   * `reloadDimensions` reloads dimension sizes from the store and re-renders.
   * Call this when a remote change arrives to sync local DimensionIndex state.
   */
  public async reloadDimensions() {
    await this.worksheet.reloadDimensions();
  }

  /**
   * `invalidateStore` marks the store's cell index as stale so it is rebuilt
   * on the next read. Call this after external writes that bypass the store.
   */
  public invalidateStore(): void {
    this.sheet?.invalidateStore();
  }

  /**
   * `getFreezePane` returns how many rows and columns are frozen, so a host
   * menu can offer "Unfreeze" only when there is something to unfreeze.
   */
  public getFreezePane(): { frozenRows: number; frozenCols: number } {
    return this.sheet?.getFreezePane() ?? { frozenRows: 0, frozenCols: 0 };
  }

  /**
   * `setFreezePane` sets the freeze pane position and re-renders.
   */
  public async setFreezePane(frozenRows: number, frozenCols: number) {
    if (this._readOnly) return;
    await this.worksheet.setFreezePane(frozenRows, frozenCols);
  }

  /**
   * `render` renders the spreadsheet.
   */
  public render() {
    this.worksheet.render();
  }

  /**
   * `renderOverlay` renders the overlay on top of the sheet.
   */
  public renderOverlay() {
    this.worksheet.renderOverlay();
  }

  /**
   * `panBy` scrolls the viewport by logical pixel deltas.
   */
  public panBy(deltaX: number, deltaY: number) {
    this.worksheet.panBy(deltaX, deltaY);
  }

  /**
   * `setZoom` sets the zoom level (0.5–2.0) and re-renders. With an
   * `anchor` in client px the cell under it stays in place; without one the
   * top-left cell does.
   */
  public setZoom(level: number, anchor?: ZoomAnchor): void {
    this.worksheet.setZoom(level, anchor);
  }

  /**
   * `onZoomChange` registers a callback for every zoom change, so React
   * layers over the grid (charts, popovers, the zoom control) can follow it.
   * Returns an unsubscribe function.
   */
  public onZoomChange(callback: (zoom: number) => void): () => void {
    return this.worksheet.onZoomChange(callback);
  }

  /**
   * `getZoom` returns the current zoom level.
   */
  public getZoom(): number {
    return this.worksheet.getZoom();
  }

  /**
   * `handleMobileDoubleTap` enters edit mode for the tapped cell.
   */
  public handleMobileDoubleTap(clientX: number, clientY: number) {
    this.worksheet.handleMobileDoubleTap(clientX, clientY);
  }

  /**
   * `detectMobileSelectionHandle` checks if client coordinates hit a
   * mobile selection handle ('start', 'end') or the resize grip of a
   * selected header ('resize'). Returns null elsewhere.
   */
  public detectMobileSelectionHandle(
    clientX: number,
    clientY: number,
  ): MobileHandle | null {
    return this.worksheet.detectMobileSelectionHandle(clientX, clientY);
  }

  /**
   * `startMobileHandleDrag` begins a touch-drag session for a mobile
   * selection handle, from where the finger landed.
   */
  public startMobileHandleDrag(
    handle: MobileHandle,
    clientX?: number,
    clientY?: number,
  ): void {
    this.worksheet.startMobileHandleDrag(handle, clientX, clientY);
  }

  /**
   * `setMobileEditCallback` registers a callback invoked on mobile
   * double-tap instead of inline editing. The callback receives the
   * cell reference string (e.g. "A1"), its current value, and a draft when
   * the edit starts from other text (a picked function).
   */
  public setMobileEditCallback(cb: MobileEditCallback | null): void {
    this.worksheet.setMobileEditCallback(cb);
  }

  /**
   * `setExternalEditor` registers the editor outside the grid that is editing
   * the active cell: a pressed cell is offered to it as a formula reference
   * before the selection moves. Pass `null` when it closes.
   */
  public setExternalEditor(editor: ExternalEditor | null): void {
    this.worksheet.setExternalEditor(editor);
  }

  /**
   * `offerReference` offers the cell or header at a client point to the
   * external editor; true when it went into a formula, so the tap must not
   * select.
   */
  public offerReference(clientX: number, clientY: number): boolean {
    return this.worksheet.offerReference(clientX, clientY);
  }

  /**
   * `previewExternalEdit` outlines the ranges an external editor's formula
   * refers to.
   */
  public previewExternalEdit(value: string): void {
    this.worksheet.previewExternalEdit(value);
  }

  /**
   * `setMobileMode` toggles the phone-only chrome (hidden formula bar and
   * autofill handle, touch selection handles) on a live engine, so a host
   * whose viewport crosses the phone breakpoint need not remount. The mobile
   * edit callback is separate: set or clear it with `setMobileEditCallback`.
   */
  public async setMobileMode(mobile: boolean): Promise<void> {
    await this.worksheet.setMobileMode(mobile);
  }

  /**
   * `commitExternalEdit` writes a value from an external editor (e.g. the
   * mobile edit panel) to `ref`, by default the active cell. Pass `ref` once
   * the selection may have moved off the edited cell. Returns false when the
   * cell's validation rejected the value.
   */
  public async commitExternalEdit(value: string, ref?: Ref): Promise<boolean> {
    if (!this.sheet || this._readOnly) return false;
    const written = await this.worksheet.commitExternalEdit(
      ref ?? this.sheet.getActiveCell(),
      value,
    );
    this.notifySelectionChange();
    return written;
  }

  /**
   * `commitExternalEditAndAdvance` commits like `commitExternalEdit` and
   * reopens the mobile editor on the row below. A rejected value stays where it
   * is, and returns false.
   */
  public async commitExternalEditAndAdvance(
    value: string,
    ref?: Ref,
  ): Promise<boolean> {
    if (!(await this.commitExternalEdit(value, ref))) return false;
    const active = this.sheet!.getActiveCell();
    if (ref && (ref.r !== active.r || ref.c !== active.c)) {
      this.sheet!.selectStart(ref);
    }
    await this.worksheet.advanceExternalEdit();
    return true;
  }

  /**
   * `revealActiveCell` scrolls the active cell into view without touching the
   * selection, e.g. after the host covered part of the grid.
   */
  public revealActiveCell(): void {
    this.worksheet.revealActiveCell();
  }

  /**
   * `fillSelection` copies the selection's first row down (or first column
   * right) over the rest of it, as Mod+D / Mod+R do.
   */
  public async fillSelection(direction: 'down' | 'right'): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.worksheet.fillSelection(direction);
    this.notifySelectionChange();
  }

  /**
   * `focusCell` selects the target cell and scrolls it into view.
   */
  public async focusCell(ref: Ref): Promise<void> {
    if (!this.sheet) return;
    await this.worksheet.focusCell(ref);
    this.notifySelectionChange();
  }

  /**
   * `returnFocusToGrid` hands the keyboard back to the grid on the current
   * selection without moving it — for hosts closing a dialog or panel over
   * the sheet, which would otherwise leave focus on `<body>` (a dialog with
   * no trigger has nowhere to restore focus to). An edit in progress is left
   * alone.
   */
  public returnFocusToGrid(): void {
    if (!this.sheet) return;
    this.worksheet.returnFocusToGrid();
  }

  /**
   * `applyStyle` applies the given style to the current selection and re-renders.
   */
  public async applyStyle(style: Partial<CellStyle>) {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.setRangeStyle(style);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `applyDefaultStyle` resets the current cell selection to default style.
   */
  public async applyDefaultStyle() {
    if (!this.sheet || this._readOnly) return;
    if (await this.sheet.resetRangeStyleToDefault()) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
  }

  /**
   * `applyBorders` applies a border preset to the current selection and re-renders.
   */
  public async applyBorders(preset: BorderPreset) {
    if (!this.sheet || this._readOnly) return;
    if (await this.sheet.setRangeBorders(preset)) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
  }

  /**
   * `toggleStyle` toggles a boolean style property on the current selection and re-renders.
   */
  public async toggleStyle(prop: 'b' | 'i' | 'u' | 'st') {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.toggleRangeStyle(prop);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `getActiveStyle` returns the style of the active cell.
   */
  public async getActiveStyle(): Promise<CellStyle | undefined> {
    if (!this.sheet) return undefined;
    return this.sheet.getStyle(this.sheet.getActiveCell());
  }

  /**
   * `getActiveEffectiveAlign` returns the effective horizontal alignment of
   * the active cell, incorporating content-based defaults (numbers/dates →
   * right, booleans → center, errors/text → left) when no explicit al is set.
   */
  public async getActiveEffectiveAlign(): Promise<'left' | 'center' | 'right'> {
    if (!this.sheet) return 'left';
    const ref = this.sheet.getActiveCell();
    const [cell, style] = await Promise.all([
      this.sheet.getCell(ref),
      this.sheet.getStyle(ref),
    ]);
    if (style?.al) return style.al;
    return defaultAlign(cell?.v ?? '', style?.nf);
  }

  /**
   * `getActiveCell` returns the active cell reference.
   */
  public getActiveCell(): Ref | undefined {
    return this.sheet?.getActiveCell();
  }

  /**
   * `getConditionalFormats` returns conditional formatting rules.
   */
  public getConditionalFormats(): ConditionalFormatRule[] {
    return this.sheet?.getConditionalFormats() || [];
  }

  /**
   * `setConditionalFormats` replaces conditional formatting rules and re-renders.
   */
  public async setConditionalFormats(
    rules: ConditionalFormatRule[],
  ): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.setConditionalFormats(rules);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `getDataValidations` returns data-validation rules.
   */
  public getDataValidations(): DataValidationRule[] {
    return this.sheet?.getDataValidations() || [];
  }

  /**
   * `setDataValidations` replaces all data-validation rules and re-renders.
   */
  public async setDataValidations(
    rules: DataValidationRule[],
  ): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.setDataValidations(rules);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `insertCheckbox` adds a checkbox rule over the range and re-renders.
   */
  public async insertCheckbox(range: Range, id: string): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.insertCheckbox(range, id);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `removeCheckbox` strips checkbox rules intersecting the range (leaving the
   * underlying TRUE/FALSE values) and re-renders.
   */
  public async removeCheckbox(range: Range): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.removeCheckbox(range);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `isCheckboxActive` reports whether the active cell carries a checkbox rule
   * — used to render the toolbar's checkbox button in its "remove" state.
   */
  public isCheckboxActive(): boolean {
    const active = this.sheet?.getActiveCell();
    if (!active) return false;
    return this.sheet?.getDataValidationAt(active)?.kind === 'checkbox';
  }

  /**
   * `toggleCheckboxAt` flips the checkbox at ref and re-renders if it changed.
   */
  public async toggleCheckboxAt(ref: Ref): Promise<boolean> {
    if (!this.sheet || this._readOnly) return false;
    const toggled = await this.sheet.toggleCheckboxAt(ref);
    if (toggled) this.worksheet.render();
    return toggled;
  }

  /**
   * `getListRuleAt` returns the list rule applying to the active cell (or the
   * given ref), or undefined — used by the toolbar to prefill the options
   * dialog and by the popover to read options.
   */
  public getListRuleAt(ref?: Ref): DataValidationRule | undefined {
    const target = ref ?? this.sheet?.getActiveCell();
    if (!target) return undefined;
    const rule = this.sheet?.getDataValidationAt(target);
    return rule?.kind === 'list' ? rule : undefined;
  }

  /**
   * `getDataValidationAt` returns the validation rule of any kind applying to
   * the active cell (or the given ref), or undefined.
   */
  public getDataValidationAt(ref?: Ref): DataValidationRule | undefined {
    const target = ref ?? this.sheet?.getActiveCell();
    if (!target) return undefined;
    return this.sheet?.getDataValidationAt(target);
  }

  /**
   * `isListActive` reports whether the active cell carries a list rule — used
   * to render the toolbar's dropdown button in its "active" state.
   */
  public isListActive(): boolean {
    return !!this.getListRuleAt();
  }

  /**
   * `onValidationError` registers a callback fired when a typed value is
   * rejected by a data-validation rule (e.g. an out-of-list value under a
   * `reject` dropdown). Hosts use it to surface a toast.
   */
  public onValidationError(callback: (message: string) => void): void {
    this.worksheet.setOnValidationError(callback);
  }

  /**
   * `onNotice` registers a callback fired when a gesture could not be carried
   * out (e.g. a drag-move the merge layout refuses). Hosts use it to surface a
   * toast, so the gesture explains itself instead of appearing to do nothing.
   */
  public onNotice(callback: (message: string) => void): void {
    this.worksheet.setOnNotice(callback);
  }

  /**
   * `onSwitchSheet` registers the host's sheet-tab switcher for Alt+Up
   * (`-1`, the previous tab) and Alt+Down (`+1`, the next tab).
   */
  public onSwitchSheet(callback: (delta: -1 | 1) => void): void {
    this.worksheet.setOnSwitchSheet(callback);
  }

  /**
   * `releaseLinkCardHover` tells the engine the host has closed its link card,
   * so a hover kept for the card is forgotten (see `LinkCardAttribute`).
   */
  public releaseLinkCardHover(): void {
    this.worksheet.releaseLinkCardHover();
  }

  /**
   * `holdLinkCardHover` tells the engine the pointer entered the host's link
   * card for `info`'s cell, so it keeps that cell hovered while the pointer
   * rests in the card (see `LinkCardAttribute`).
   */
  public holdLinkCardHover(info: LinkHoverInfo): void {
    this.worksheet.holdLinkCardHover(info);
  }

  /**
   * `onLinkHover` registers a callback fired when the pointer rests on a cell
   * containing hyperlinks, and again with `null` when it leaves. Hosts use it
   * to place the link card.
   */
  public onLinkHover(callback: (info: LinkHoverInfo | null) => void): void {
    this.worksheet.setOnLinkHover(callback);
  }

  /**
   * `onSelectionChange` registers a callback that fires when the selection changes.
   * Returns an unsubscribe function.
   */
  public onSelectionChange(callback: SelectionChangeCallback): () => void {
    this.selectionChangeCallbacks.push(callback);
    return () => {
      this.selectionChangeCallbacks = this.selectionChangeCallbacks.filter(
        (cb) => cb !== callback,
      );
    };
  }

  /**
   * `notifySelectionChange` notifies all selection change callbacks.
   */
  public notifySelectionChange() {
    for (const cb of this.selectionChangeCallbacks) {
      cb();
    }
  }

  /**
   * `getSelectionType` returns the current selection type.
   */
  public getSelectionType(): SelectionType | undefined {
    return this.sheet?.getSelectionType();
  }

  /**
   * `getSelectionRangeOrActiveCell` returns the current selection range, or
   * active cell as a single-cell range.
   */
  public getSelectionRangeOrActiveCell(): Range | undefined {
    return this.sheet?.getRangeOrActiveCell();
  }

  /**
   * `getSelectionRanges` returns all currently selected ranges.
   */
  public getSelectionRanges(): Ranges {
    return this.sheet?.getRanges() ?? [];
  }

  /**
   * `getGridViewportRect` returns the grid viewport rectangle relative to the
   * worksheet container.
   */
  public getGridViewportRect(): LayoutRect {
    return this.worksheet.getGridViewportRect();
  }

  /**
   * `getScrollableGridViewportRect` returns the unfrozen scrollable viewport
   * rectangle (Quadrant D), relative to the worksheet container.
   */
  public getScrollableGridViewportRect(): LayoutRect {
    return this.worksheet.getScrollableGridViewportRect();
  }

  /**
   * `getCellRect` returns the on-screen rectangle for a given cell.
   */
  public getCellRect(ref: Ref): LayoutRect {
    return this.worksheet.getCellRect(ref);
  }

  /**
   * `getCellRectInScrollableViewport` returns the cell rectangle in unfrozen
   * scrollable-quadrant coordinates (Quadrant D).
   */
  public getCellRectInScrollableViewport(ref: Ref): LayoutRect {
    return this.worksheet.getCellRectInScrollableViewport(ref);
  }

  /**
   * `isOnSelectionEdge` reports whether client (screen) coordinates fall on
   * the cell selection's border or fill handle — a press there is aimed at
   * the selection even when `cellRefFromPoint` names a neighbouring cell.
   */
  public isOnSelectionEdge(clientX: number, clientY: number): boolean {
    return this.worksheet.isOnSelectionEdge(clientX, clientY);
  }

  /**
   * `cellRefFromPoint` converts client (screen) coordinates to a cell reference.
   */
  public cellRefFromPoint(clientX: number, clientY: number): Ref {
    return this.worksheet.cellRefFromPoint(clientX, clientY);
  }

  /**
   * `selectEnd` extends the current selection to the given cell.
   */
  public selectEnd(ref: Ref): void {
    if (!this.sheet) return;
    this.sheet.selectEnd(ref);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `selectStart` starts a new selection at the given cell.
   */
  public selectStart(ref: Ref): void {
    if (!this.sheet) return;
    this.sheet.selectStart(ref);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `addSelection` starts a new selection while preserving existing ones (Ctrl+click).
   */
  public addSelection(ref: Ref): void {
    if (!this.sheet) return;
    this.sheet.addSelection(ref);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `addSelectionEnd` extends the last range in multi-selection (Ctrl+Shift+drag).
   */
  public addSelectionEnd(ref: Ref): void {
    if (!this.sheet) return;
    this.sheet.addSelectionEnd(ref);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `increaseDecimals` increases the decimal places for the current selection.
   */
  public async increaseDecimals() {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.changeDecimals(1);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `decreaseDecimals` decreases the decimal places for the current selection.
   */
  public async decreaseDecimals() {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.changeDecimals(-1);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `toggleMergeCells` merges/unmerges the current cell selection and re-renders.
   */
  public async toggleMergeCells() {
    if (!this.sheet || this._readOnly) return;
    if (await this.sheet.toggleMergeSelection()) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
  }

  /**
   * `isSelectionMerged` returns whether current selection is a merged block.
   */
  public isSelectionMerged(): boolean {
    if (!this.sheet) return false;
    return this.sheet.isSelectionMerged();
  }

  /**
   * `canMergeSelection` returns whether current selection can be merged.
   */
  public canMergeSelection(): boolean {
    if (!this.sheet) return false;
    return this.sheet.canMergeSelection();
  }

  /**
   * `hasFilter` returns whether an active filter exists on the sheet.
   */
  public hasFilter(): boolean {
    return this.sheet?.hasFilter() || false;
  }

  /**
   * `createFilterFromSelection` creates a filter for the current cell selection.
   */
  public async createFilterFromSelection(): Promise<boolean> {
    if (!this.sheet || this._readOnly) return false;
    const created = await this.sheet.createFilterFromSelection();
    if (created) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
    return created;
  }

  /**
   * `clearFilter` removes all active filters.
   */
  public async clearFilter(): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.clearFilter();
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `setColumnFilter` sets a condition on a filter column.
   */
  public async setColumnFilter(
    col: number,
    condition: FilterCondition,
  ): Promise<boolean> {
    if (!this.sheet || this._readOnly) return false;
    const changed = await this.sheet.setColumnFilter(col, condition);
    if (changed) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
    return changed;
  }

  /**
   * `clearColumnFilter` removes a condition from a filter column.
   */
  public async clearColumnFilter(col: number): Promise<boolean> {
    if (!this.sheet || this._readOnly) return false;
    const changed = await this.sheet.clearColumnFilter(col);
    if (changed) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
    return changed;
  }

  /**
   * `undo` undoes the last local change and re-renders.
   */
  public async undo() {
    if (!this.sheet || this._readOnly) return;
    if (await this.sheet.undo()) {
      this.worksheet.render();
      // The selection has moved onto what was undone, which is no use if it
      // is off screen. The keyboard path does the same.
      this.worksheet.revealActiveCell();
      this.notifySelectionChange();
    }
  }

  /**
   * `redo` redoes the last undone change and re-renders.
   */
  public async redo() {
    if (!this.sheet || this._readOnly) return;
    if (await this.sheet.redo()) {
      this.worksheet.render();
      this.worksheet.revealActiveCell();
      this.notifySelectionChange();
    }
  }

  /**
   * `onUndoTabJump` registers a callback fired when an undo or redo replayed
   * a step belonging to a different tab. Switching tabs is the host app's
   * business — this engine is mounted on one tab — so it is reported rather
   * than done here.
   */
  public onUndoTabJump(
    callback: ((selection: UndoSelection) => void) | undefined,
  ): void {
    this.sheet?.setOnUndoTabJump(callback);
  }

  /**
   * `focusUndoSelection` restores a selection reported by an undo or redo in
   * another tab, once the host app has switched to that tab and mounted this
   * engine on it.
   *
   * Not `_readOnly`-gated, for the same reason `selectStart` / `selectEnd`
   * are not: it moves a selection, which a viewer may do. Nothing here
   * writes, and the undo that produced the selection is gated already.
   */
  public focusUndoSelection(selection: UndoSelection): void {
    if (!this.sheet) return;
    this.sheet.applySelection(selection);
    this.worksheet.render();
    this.worksheet.revealActiveCell();
    this.notifySelectionChange();
  }

  /**
   * `copy` copies the current selection to the system clipboard.
   */
  public async copy(): Promise<void> {
    if (!this.sheet) return;
    try {
      const { text } = await this.sheet.copy();
      await copyText(text);
    } catch (err) {
      console.error('Failed to copy cell content: ', err);
    }
  }

  /**
   * `cut` cuts the current selection to the system clipboard.
   */
  public async cut(): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    try {
      const { text } = await this.sheet.cut();
      await copyText(text);
      this.worksheet.renderOverlay();
    } catch (err) {
      console.error('Failed to cut cell content: ', err);
    }
  }

  /**
   * `paste` pastes from the system clipboard into the current selection.
   */
  public async paste(): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    try {
      let text: string | undefined;
      let html: string | undefined;

      if (navigator.clipboard.read) {
        try {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            if (item.types.includes('text/html')) {
              const blob = await item.getType('text/html');
              html = await blob.text();
            }
            if (item.types.includes('text/plain')) {
              const blob = await item.getType('text/plain');
              text = await blob.text();
            }
          }
        } catch {
          text = await navigator.clipboard.readText();
        }
      } else {
        text = await navigator.clipboard.readText();
      }

      // Not cleared here, for the reason `Worksheet.paste` records: `paste`
      // drops a consumed cut itself, and clearing unconditionally demoted
      // every repeat paste to an external one and discarded the buffer a
      // refused paste still needs.
      await this.sheet.paste({ text, html });
      this.worksheet.render();
      this.notifySelectionChange();
    } catch (err) {
      console.error('Failed to paste cell content: ', err);
    }
  }

  /**
   * `pasteValues` pastes the system clipboard's values only — no formulas,
   * formatting or merges — into the current selection ("Paste values only").
   */
  public async pasteValues(): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    try {
      const text = await navigator.clipboard.readText();
      await this.sheet.pasteValues({ text });
      this.worksheet.render();
      this.notifySelectionChange();
    } catch (err) {
      console.error('Failed to paste cell values: ', err);
    }
  }

  /**
   * `removeData` deletes the contents of the current selection.
   */
  public async removeData(): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    if (await this.sheet.removeData()) {
      this.worksheet.render();
      this.notifySelectionChange();
    }
  }

  /**
   * `selectRow` selects an entire row.
   */
  public selectRow(row: number): void {
    if (!this.sheet) return;
    this.sheet.selectRow(row);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `selectColumn` selects an entire column.
   */
  public selectColumn(col: number): void {
    if (!this.sheet) return;
    this.sheet.selectColumn(col);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `getSelectedIndices` returns the selected row/column range, or null for
   * cell/all selections.
   */
  public getSelectedIndices(): { axis: Axis; from: number; to: number } | null {
    return this.sheet?.getSelectedIndices() ?? null;
  }

  /**
   * `insertRows` inserts rows at the given index.
   */
  public async insertRows(index: number, count: number = 1): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.insertRows(index, count);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `deleteRows` deletes rows at the given index.
   */
  public async deleteRows(index: number, count: number = 1): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.deleteRows(index, count);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `insertColumns` inserts columns at the given index.
   */
  public async insertColumns(index: number, count: number = 1): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.insertColumns(index, count);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `deleteColumns` deletes columns at the given index.
   */
  public async deleteColumns(index: number, count: number = 1): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.deleteColumns(index, count);
    this.worksheet.render();
    this.notifySelectionChange();
  }

  /**
   * `headerHitTest` checks if client coordinates fall on a row or column
   * header and returns the axis and 1-based index, or null if on the grid.
   */
  public headerHitTest(
    clientX: number,
    clientY: number,
  ): { axis: 'row' | 'column'; index: number } | null {
    return this.worksheet.headerHitTest(clientX, clientY);
  }

  /**
   * `toggleFunctionBrowser` toggles the function browser dialog.
   */
  public toggleFunctionBrowser() {
    this.worksheet.toggleFunctionBrowser();
  }

  public async hideRows(indices: number[]): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.hideRows(indices);
    this.worksheet.render();
  }

  public async showRows(indices: number[]): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.showRows(indices);
    this.worksheet.render();
  }

  public async hideColumns(indices: number[]): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.hideColumns(indices);
    this.worksheet.render();
  }

  public async showColumns(indices: number[]): Promise<void> {
    if (!this.sheet || this._readOnly) return;
    await this.sheet.showColumns(indices);
    this.worksheet.render();
  }

  public findAdjacentHiddenRows(from: number, to: number): number[] {
    return this.worksheet.findAdjacentHiddenRows(from, to);
  }

  public findAdjacentHiddenColumns(from: number, to: number): number[] {
    return this.worksheet.findAdjacentHiddenColumns(from, to);
  }

  /**
   * `find` searches for the given query in all cells and highlights matches.
   * Returns the number of matches found.
   */
  public async find(query: string, options?: { caseSensitive?: boolean }): Promise<number> {
    if (!this.sheet) return 0;
    if (!query) {
      this.clearFind();
      return 0;
    }
    const epoch = ++this.searchEpoch;
    const results = await this.sheet.findCells(query, options);
    // Abandoned while the scan ran — a `clearFind()` or a newer query. Publish
    // nothing: no highlights, and above all no `focusCell`, which would move
    // the live selection on behalf of a bar that is already gone.
    if (epoch !== this.searchEpoch) return 0;
    this.searchResults = results;
    if (this.searchResults.length > 0) {
      // Find the first match after the current active cell
      const active = this.sheet.getActiveCell();
      let idx = this.searchResults.findIndex(
        (ref) => ref.r > active.r || (ref.r === active.r && ref.c >= active.c),
      );
      if (idx === -1) idx = 0;
      this.searchCurrentIndex = idx;
      await this.focusCell(this.searchResults[idx]);
      if (epoch !== this.searchEpoch) return 0;
    } else {
      this.searchCurrentIndex = -1;
    }
    this.worksheet.setSearchHighlights(this.searchResults, this.searchCurrentIndex);
    this.worksheet.renderOverlay();
    return this.searchResults.length;
  }

  /**
   * `findNext` moves to the next search result. Wraps around.
   */
  public async findNext(): Promise<void> {
    if (this.searchResults.length === 0) return;
    const epoch = this.searchEpoch;
    this.searchCurrentIndex = (this.searchCurrentIndex + 1) % this.searchResults.length;
    await this.focusCell(this.searchResults[this.searchCurrentIndex]);
    if (epoch !== this.searchEpoch) return;
    this.worksheet.setSearchHighlights(this.searchResults, this.searchCurrentIndex);
    this.worksheet.renderOverlay();
  }

  /**
   * `findPrevious` moves to the previous search result. Wraps around.
   */
  public async findPrevious(): Promise<void> {
    if (this.searchResults.length === 0) return;
    const epoch = this.searchEpoch;
    this.searchCurrentIndex = (this.searchCurrentIndex - 1 + this.searchResults.length) % this.searchResults.length;
    await this.focusCell(this.searchResults[this.searchCurrentIndex]);
    if (epoch !== this.searchEpoch) return;
    this.worksheet.setSearchHighlights(this.searchResults, this.searchCurrentIndex);
    this.worksheet.renderOverlay();
  }

  /**
   * `clearFind` clears search state and highlights.
   */
  public clearFind(): void {
    this.searchEpoch++;
    this.searchResults = [];
    this.searchCurrentIndex = -1;
    this.worksheet.setSearchHighlights([], -1);
    this.worksheet.renderOverlay();
  }

  /**
   * `getSearchState` returns current search state for the UI.
   */
  public getSearchState(): { total: number; currentIndex: number } {
    return {
      total: this.searchResults.length,
      currentIndex: this.searchCurrentIndex,
    };
  }

  public cleanup() {
    // Abandon any in-flight `find` before the worksheet drops its sheet.
    this.searchEpoch++;
    this.worksheet.cleanup();
    this.selectionChangeCallbacks = [];
  }

  /**
   * `setGridResolver` sets the resolver for cross-sheet formula references.
   */
  public setGridResolver(resolver: GridResolver): void {
    if (this.sheet) {
      this.sheet.setGridResolver(resolver);
    }
  }

  /**
   * `setFormulaResolver` sets the resolver for cross-sheet formula lookup.
   * Used to build global dependency graph for cycle detection.
   */
  public setFormulaResolver(
    resolver: FormulaResolver,
    sheetName: string,
  ): void {
    if (this.sheet) {
      this.sheet.setFormulaResolver(resolver, sheetName);
    }
  }

  /**
   * `recalculateCrossSheetFormulas` re-evaluates all formulas that reference
   * other sheets and re-renders. Call when another sheet's data may have changed.
   *
   * Recalculation *writes*: `Sheet.recalculateCrossSheetFormulas` opens a store
   * batch and `calculate()` persists every formula's new cached value through
   * it. On a read-only mount those are `doc.update()`s the Yorkie auth webhook
   * — enforcing by default — refuses for a share-link `viewer`, wedging the
   * viewer's own sync. So a read-only sheet repaints with whatever cached
   * values the document already carries and skips the pass entirely, the same
   * way every other mutator on this class is gated.
   *
   * **The trade-off, stated plainly:** a viewer displays the *persisted* cached
   * value, so a cross-sheet formula whose inputs changed without anybody
   * recalculating reads stale until an editor session does. That window is
   * narrow — an editor's own edit propagates to cross-sheet dependants through
   * `buildGlobalDependantsMap`, and the viewer repaints on the resulting
   * remote change — but it is real for writers that do not recalculate at all,
   * which today is the `/api/v1` cell endpoints (they clear the cache rather
   * than recompute it, see `docs/design/rest-api.md`).
   *
   * Recalculating in memory and rendering *without* persisting was considered
   * and rejected as out of proportion. The only place to hold the result is
   * `YorkieStore`'s batch overlay, which reads take precedence over the CRDT —
   * so retaining it past `endBatch()` needs remote-change invalidation, an
   * unbounded lifetime, and, decisively, a way to tell a recalc write apart
   * from a user write. Without that last distinction every ungated write on a
   * read-only mount would land in the same overlay and *appear to succeed*
   * locally while never saving, which is a worse failure than a stale cached
   * value and the exact one the read-only boundary exists to remove.
   */
  public async recalculateCrossSheetFormulas(): Promise<void> {
    if (!this.sheet) return;
    if (this._readOnly) {
      this.worksheet.render();
      return;
    }
    await this.sheet.recalculateCrossSheetFormulas();
    this.worksheet.render();
  }
}
