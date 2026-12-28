import {
  Grid,
  Range,
  Ref,
  Direction,
  FilterCondition,
  DataValidationRule,
  CellStyle,
  TextAlign,
} from '../model/core/types';
import {
  toColumnLabel,
  toSref,
  inRange,
  isSameRef,
  parseRef,
} from '../model/core/coordinates';
import {
  extractFormulaRanges,
  insertReference,
  isReferenceInsertPosition,
  findReferenceTokenAtCursor,
} from '../formula/formula';
import { anchorToRef } from '../model/workbook/anchor-conversion';
import type { AxisIndex } from '../model/workbook/axis-index';
import { DimensionIndex } from '../model/worksheet/dimensions';
import { RangeOpRefusal, Sheet } from '../model/worksheet/sheet';
import {
  buildNumberFormatPresets,
  type NumberFormatPresetId,
} from '../model/worksheet/format-presets';
import { copyText } from '@wafflebase/core/clipboard';
import { getLocale } from '@wafflebase/core/i18n';
import { Theme, getThemeColor } from './theme';
import { sheetsViewMessages } from './worksheet.messages';
import { FormulaBar, parseNameBoxInput } from './formulabar';
import { CellInput } from './cellinput';
import { Overlay } from './overlay';
import { GridContainer } from './gridcontainer';
import {
  GridCanvas,
  RenderedLink,
  HiddenBtnArrowSize,
  HiddenBtnArrowGap,
  HiddenBtnPadding,
  HiddenBtnMargin,
  computeCheckboxBox,
  computeListArrowBox,
} from './gridcanvas';
import {
  describeDateRule,
  describeNumberRule,
  describeTextRule,
  isValidDateValue,
  isValidValueForRule,
} from '../model/worksheet/data-validation';
import { buildOpenThreadKeySet } from './render-comments';
import {
  Point,
  carryPoint,
  carryRange,
  cellCornerInset,
  exceedsCellDragThreshold,
} from './cell-drag-move';

import { FormulaAutocomplete, getAutocompleteContext } from './autocomplete';
import { FunctionBrowser } from './function-browser';
import { toTextRange, setTextRange } from './utils/textrange';
import {
  fitTouchInputFont,
  fitTouchTarget,
  isCoarsePointer,
} from './utils/touch-input-font';
import {
  runKeyRules,
  hasCommandModifier,
  isModPressed,
  keyEquals,
  matchesAny,
} from './keymap';
import { SHEET_KEYS } from './shortcuts-catalog';
import {
  DefaultCellWidth,
  DefaultCellHeight,
  RowHeaderWidth,
  CellFontSize,
  BoundingRect,
  Position,
  Size,
  FreezeState,
  NoFreeze,
  FreezeHandleThickness,
  FreezeHandleHitArea,
  buildFreezeState,
  toBoundingRect,
  toBoundingRectWithFreeze,
  expandBoundingRect,
  toRef,
  toRefWithFreeze,
} from './layout';
import { cellCanvasFont } from './cell-font';
import { axisTranslator, computeAutoRowHeights } from './auto-row-height';
import {
  ZoomAnchor,
  anchoredScroll,
  clampSheetZoom,
  scrollExtent,
} from './zoom';

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** `formatDateInput` is `date` as typed input the sheet reads as a date. */
function formatDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** `formatTimeInput` is the time of day of `date`, `HH:MM:SS`. */
function formatTimeInput(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/**
 * `formatDateTimeInput` is `date` as typed input the sheet reads as a
 * date-time — the value a time format displays.
 */
function formatDateTimeInput(date: Date): string {
  return `${formatDateInput(date)} ${formatTimeInput(date)}`;
}

/**
 * `validationRuleDetail` returns the reject-message detail (with trailing
 * period) naming why a value fails a rule, dispatched by kind.
 */
function validationRuleDetail(rule: DataValidationRule): string {
  switch (rule.kind) {
    case 'date':
      return `${describeDateRule(rule)}.`;
    case 'number':
      return `${describeNumberRule(rule)}.`;
    case 'text':
      return `${describeTextRule(rule)}.`;
    default:
      return `${sheetsViewMessages().validation.notInList}.`;
  }
}

/**
 * `refusalMessage` returns the text shown when the model declines a range
 * gesture, so the user learns why the drag or fill did nothing.
 */
function refusalMessage(refusal: RangeOpRefusal): string {
  return sheetsViewMessages().refusal[refusal];
}

const ResizeEdgeThreshold = 6;
/** Half a 44px target, in CSS px, around a handle drawn much smaller. */
const TouchHandleRadius = 22;
const MinRowHeight = 10;
const MinColumnWidth = 20;
const AutoScrollDistanceForMaxSpeed = 120;
const AutoScrollMinSpeed = 300;
const AutoScrollMaxSpeed = 1800;
const AutofillHandleSize = 8;
const AutofillHandleHitPadding = 4;
const CellEdgeHitThreshold = 2;
/** The screen less its safe areas, the keyboard and an 8px gap either side. */
const FilterPanelTouchMaxHeight =
  'calc(100dvh - var(--safe-top, 0px) - var(--safe-bottom, 0px) - var(--keyboard-inset, 0px) - 16px)';
const FilterPanelMaxVisibleValues = 200;
/**
 * Layers a host may hold open over the sheet that own the page's outside
 * clicks while open (see `handleNeutralizedMouseDown`).
 */
const OpenLayerSelector = ['dialog', 'alertdialog', 'menu', 'listbox']
  .map((role) => `[role="${role}"][data-state="open"]`)
  .join(', ');
/** Menu items, which can outlive their menu's `data-state="open"`. */
const MenuItemSelector =
  '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
/** Host controls that Enter / Space activate. */
const ActivatableSelector = 'button, [role="button"], a[href]';
const CellInputPinnedMargin = 8;

/**
 * `isClosingLayer` reports a page-covering layer on its way out: a fixed
 * element Radix has already marked `data-state="closed"`.
 */
function isClosingLayer(el: Element): boolean {
  return (
    el.getAttribute('data-state') === 'closed' &&
    getComputedStyle(el).position === 'fixed'
  );
}

/**
 * `isTopmostAt` reports whether, ignoring layers that are closing, the
 * element under a viewport point belongs to `container` — that is, whether
 * the click would have reached it had the page not been neutralized. Both a
 * live sheet and a revision preview over it are mounted at once, and only the
 * one actually on top may take the click.
 */
function isTopmostAt(container: Element, x: number, y: number): boolean {
  if (typeof document.elementsFromPoint !== 'function') return false;
  const body = document.body;
  const neutralized = body.style.pointerEvents;
  // Hit testing skips `pointer-events: none`, which the whole page has right
  // now; lift it for this synchronous read only.
  body.style.pointerEvents = '';
  try {
    const top = document.elementsFromPoint(x, y).find((el) => {
      for (let n: Element | null = el; n; n = n.parentElement) {
        if (isClosingLayer(n)) return false;
      }
      return true;
    });
    return !!top && container.contains(top);
  } finally {
    body.style.pointerEvents = neutralized;
  }
}

/**
 * How long the pointer must rest on a hyperlink before the card appears.
 *
 * Long enough that sweeping the mouse across a column of links does not strobe
 * a popover, short enough to feel like a response to the hover.
 */
const LinkHoverDelayMS = 300;

/**
 * The hyperlinks of the cell the pointer is resting on.
 *
 * Carries the cell reference rather than a rectangle: the host already turns a
 * ref into a positioned overlay for the comment popover (`getGridViewportRect`
 * composed with `getCellRect`), and a second coordinate contract would be a
 * second thing to keep in step with zoom, scroll and freeze.
 */
export type LinkHoverInfo = { sref: string; urls: Array<string> };

/**
 * Opens the phone edit panel on a cell. `draft` is text to start from in
 * place of the stored `value`, not yet written.
 */
export type MobileEditCallback = (
  cellRef: string,
  value: string,
  draft?: string,
) => void;

/** An editor outside the grid that is editing the active cell. */
export interface ExternalEditor {
  /**
   * A cell or header was pressed. Returns true when the editor inserted it
   * into a formula, so the selection stays; false ends the edit there.
   */
  insertReference: (reference: string) => boolean;
  /** A function was picked in the function browser. */
  insertFunction: (name: string) => void;
}

/** What a finger grabbed: a selection corner, or a header's resize grip. */
export type MobileHandle = 'start' | 'end' | 'resize';

/**
 * The attribute a host puts on the element that wraps its hyperlink hover
 * card.
 *
 * The card floats over the grid but is not inside the grid's scroll
 * container, so moving the pointer from a link cell into the card reads to
 * the engine as the pointer leaving the grid. Marking the card lets the engine
 * treat it as part of the hovered cell instead: the hover survives the move,
 * so a scroll or an edit to the cell still reaches the host while the pointer
 * rests in the card, and moving back onto the cell keeps the card.
 */
export const LinkCardAttribute = 'data-wb-link-card';

/**
 * Whether an event target is inside the host's link card. Duck-typed on
 * `closest` so it holds for any DOM node and stays callable without a DOM.
 */
function isInLinkCard(target: EventTarget | null): boolean {
  const node = target as { closest?: (selector: string) => unknown } | null;
  return (
    typeof node?.closest === 'function' &&
    node.closest(`[${LinkCardAttribute}]`) != null
  );
}

function isImeComposingKeyEvent(e: KeyboardEvent): boolean {
  return e.isComposing || e.key === 'Process' || e.keyCode === 229;
}

/**
 * Redo chords the editor handles itself: Mod+Shift+Z is the browser's own
 * contentEditable redo already, Mod+Y is not on a Mac.
 */
const EditorRedoKeys = SHEET_KEYS.redo.filter((c) => c !== 'Mod+Shift+Z');

/**
 * Strikethrough chords that are chords while editing. Alt+Shift+5 types `%`
 * in the editor, so only the Mod chord styles the cell there.
 */
const EditorStrikethroughKeys = SHEET_KEYS.strikethrough.filter((c) =>
  c.startsWith('Mod+'),
);

/** The number-format chords of the grid, by toolbar preset. */
const GridNumberFormatKeys: ReadonlyArray<
  [ReadonlyArray<string>, NumberFormatPresetId]
> = [
  [SHEET_KEYS.formatNumber, 'number'],
  [SHEET_KEYS.formatTime, 'time'],
  [SHEET_KEYS.formatDate, 'date'],
  [SHEET_KEYS.formatCurrency, 'currency'],
  [SHEET_KEYS.formatPercent, 'percent'],
  [SHEET_KEYS.formatScientific, 'scientific'],
];

/** `gridNumberFormat` names the preset a number-format chord applies. */
function gridNumberFormat(e: KeyboardEvent): NumberFormatPresetId | null {
  for (const [keys, id] of GridNumberFormatKeys) {
    if (matchesAny(e, keys)) return id;
  }
  return null;
}

type EditorFormatChord =
  | { kind: 'toggle'; style: 'b' | 'i' | 'u' | 'st' }
  | { kind: 'align'; al: TextAlign }
  | { kind: 'clear' };

/**
 * `editorFormatChord` names the cell-format chord the event is while a cell
 * is being edited, or `null`.
 */
function editorFormatChord(e: KeyboardEvent): EditorFormatChord | null {
  if (matchesAny(e, SHEET_KEYS.bold)) return { kind: 'toggle', style: 'b' };
  if (matchesAny(e, SHEET_KEYS.italic)) return { kind: 'toggle', style: 'i' };
  if (matchesAny(e, SHEET_KEYS.underline)) {
    return { kind: 'toggle', style: 'u' };
  }
  if (matchesAny(e, EditorStrikethroughKeys)) {
    return { kind: 'toggle', style: 'st' };
  }
  if (matchesAny(e, SHEET_KEYS.alignLeft)) return { kind: 'align', al: 'left' };
  if (matchesAny(e, SHEET_KEYS.alignCenter)) {
    return { kind: 'align', al: 'center' };
  }
  if (matchesAny(e, SHEET_KEYS.alignRight)) {
    return { kind: 'align', al: 'right' };
  }
  if (matchesAny(e, SHEET_KEYS.clearFormatting)) return { kind: 'clear' };
  return null;
}

function hiddenBoundaryAbove(row: number, hidden: Set<number>): boolean {
  return !hidden.has(row) && row > 1 && hidden.has(row - 1);
}
function hiddenBoundaryBelow(row: number, hidden: Set<number>): boolean {
  return !hidden.has(row) && hidden.has(row + 1);
}
function hiddenBoundaryLeft(col: number, hidden: Set<number>): boolean {
  return !hidden.has(col) && col > 1 && hidden.has(col - 1);
}
function hiddenBoundaryRight(col: number, hidden: Set<number>): boolean {
  return !hidden.has(col) && hidden.has(col + 1);
}

type FilterPanelMode = 'values' | 'condition';
type FilterPanelState = {
  col: number;
  values: string[];
  selected: Set<string>;
  initialSelected: Set<string>;
  search: string;
  mode: FilterPanelMode;
  condition: FilterCondition;
  initialCondition: FilterCondition;
  hasExistingCondition: boolean;
};
type EditorInputSource = 'formulaBar' | 'cellInput';
type MouseDragSessionConfig = {
  onMove: (e: MouseEvent) => void;
  onComplete?: () => void;
  onCleanup?: () => void;
};

/** How long a paste key waits for the browser's `paste` event. */
const PENDING_PASTE_MS = 1000;

/**
 * Worksheet represents the worksheet of the spreadsheet. It handles the
 * rendering of the grid, formula bar, and the overlay.
 */
export class Worksheet {
  private sheet?: Sheet;
  private theme: Theme;

  private container: HTMLDivElement;

  private formulaBar: FormulaBar;
  private cellInput: CellInput;
  private overlay: Overlay;
  private gridContainer: GridContainer;
  private gridCanvas: GridCanvas;

  private autocomplete: FormulaAutocomplete;
  private functionBrowser: FunctionBrowser;
  private resizeTooltip: HTMLDivElement;
  private filterPanel: HTMLDivElement;
  private filterPanelState: FilterPanelState | null = null;
  private filterPanelOutsideClickUnsub: (() => void) | null = null;
  private filterPanelKeyboardUnsub: (() => void) | null = null;
  private listPopover: HTMLDivElement;
  private listPopoverState: {
    ref: Ref;
    options: string[];
    activeIndex: number;
  } | null = null;
  private listPopoverOutsideClickUnsub: (() => void) | null = null;
  private listPopoverKeyboardUnsub: (() => void) | null = null;
  private datePopover: HTMLDivElement;
  private datePopoverState: {
    ref: Ref;
    year: number;
    month: number; // 0-11, the displayed month
  } | null = null;
  private datePopoverOutsideClickUnsub: (() => void) | null = null;
  private datePopoverKeyboardUnsub: (() => void) | null = null;
  private validationTooltip: HTMLDivElement;
  private hoveredValidationCandidate: string | null = null;
  private onValidationErrorCallback?: (message: string) => void;
  private onNoticeCallback?: (message: string) => void;
  private onSwitchSheetCallback?: (delta: -1 | 1) => void;

  /** Cell whose links the hover card is showing (or is about to show). */
  private hoveredLinkSref: string | null = null;
  /** The destinations that card was built from, so a change to them shows. */
  private hoveredLinkUrls: Array<string> = [];
  private linkHoverTimer: ReturnType<typeof setTimeout> | null = null;
  /** Whether the last mouse move landed on a painted hyperlink span. */
  private pointerOverLink = false;
  /**
   * Set when the pointer comes back into the grid from the link card, so the
   * next move re-sends the card if it lands on the same cell (see
   * `updateLinkHover`).
   */
  private returningFromLinkCard = false;
  /**
   * Set while the hover is kept only because the pointer left the grid into
   * the link card. If the pointer then goes anywhere but back to the grid,
   * the host closes the card and calls `releaseLinkCardHover`.
   */
  private linkHoverKeptForCard = false;
  private onLinkHoverCallback?: (info: LinkHoverInfo | null) => void;

  private rowDim: DimensionIndex;
  private colDim: DimensionIndex;

  private listeners: Array<() => void> = [];
  private interactionCleanups: Set<() => void> = new Set();
  private resizeObserver: ResizeObserver;
  private preventDocumentSelectStart = (e: Event): void => {
    e.preventDefault();
  };

  private resizeHover: { axis: 'row' | 'column'; index: number } | null = null;
  private resizeDragging: boolean = false;
  private dragMove: {
    axis: 'row' | 'column';
    srcIndex: number;
    count: number;
    dropIndex: number;
  } | null = null;
  private editMode: boolean = false;
  /**
   * The Tab run in progress (Google Sheets): Enter after a run of Tabs
   * returns to the column the run started in, one row down. `at` is the cell
   * the last Tab landed on — a selection anywhere else means the user moved
   * on, and the run no longer applies.
   */
  private tabRun: { anchorCol: number; at: Ref } | null = null;
  private formulaRanges: Array<Range> = [];
  private freezeState: FreezeState = NoFreeze;
  private freezeHandleHover: 'row' | 'column' | null = null;
  /**
   * Whether a modal layer was still open when the current press began. That
   * press is the one dismissing it, so the click rescue must leave it alone.
   */
  private pressStartedOverOpenLayer = false;
  private filterButtonHoverCol: number | null = null;
  private hiddenIndicatorHover: {
    axis: 'row' | 'column';
    boundary: number;
  } | null = null;
  private freezeDrag: { axis: 'row' | 'column'; targetIndex: number } | null =
    null;
  private autofillPreview: Range | undefined;
  private cellDragMovePreview: Range | undefined;
  private onRenderCallback?: () => void;
  private readOnly: boolean;
  /**
   * Whether a *plain* left click on a hyperlink opens it (read-only only).
   *
   * Opt-in per mount rather than implied by `readOnly`, because read-only is
   * not one kind of surface: a share-linked document is a page to read, where
   * a click that opens the link is what the reader expects, while a datasource
   * or lakehouse result grid and a revision preview are read-only *grids* —
   * their click is how you select a cell to copy it, and spending it on
   * navigation would take that away. Those hosts keep Ctrl/Cmd+click, which
   * every mount has.
   */
  private openLinksOnClick: boolean;
  private hideFormulaBar: boolean;
  private hideAutofillHandle: boolean;
  private showMobileHandles: boolean;
  private _searchResults: Ref[] = [];
  private _searchCurrentIndex: number = -1;
  private zoom = 1;
  private zoomChangeCallbacks: Array<(zoom: number) => void> = [];
  private mobileEditCallback: MobileEditCallback | null = null;
  private externalEditor: ExternalEditor | null = null;
  /** Where the filter panel hangs from its button, in client px. */
  private filterPanelTop = 0;

  /** A paste key left to the browser; see `handlePendingPaste`. */
  private pendingPaste: { what: 'all' | 'values'; at: number } | null = null;

  // Formula range selection state
  private formulaRangeAnchor: Ref | null = null;
  private activeFormulaInput: 'cellInput' | 'formulaBar' | null = null;
  private formulaRefInsertPos: { start: number; end: number } | null = null;
  private lastFormulaRefTarget: Ref | null = null;
  private nativeSelectionBlockDepth = 0;
  private previousBodyUserSelect = '';
  private previousBodyWebkitUserSelect = '';
  private pendingRenderFrame: number | null = null;
  private renderInFlight = false;
  private renderQueued = false;
  private renderVersion = 0;

  private peerLabelTimers: Map<string, number> = new Map();
  private prevPeerActiveCells: Map<string, string> = new Map();
  private hoveredPeerClientID: string | null = null;

  constructor(
    container: HTMLDivElement,
    theme: Theme = 'light',
    readOnly: boolean = false,
    hideFormulaBar?: boolean,
    hideAutofillHandle?: boolean,
    showMobileHandles?: boolean,
    openLinksOnClick?: boolean,
  ) {
    this.container = container;
    this.theme = theme;
    this.readOnly = readOnly;
    this.openLinksOnClick = openLinksOnClick ?? false;
    this.hideFormulaBar = hideFormulaBar ?? false;
    this.hideAutofillHandle = hideAutofillHandle ?? false;
    this.showMobileHandles = showMobileHandles ?? false;

    this.formulaBar = new FormulaBar(theme, readOnly);
    this.gridContainer = new GridContainer(theme, hideFormulaBar);
    this.overlay = new Overlay(theme);
    this.gridCanvas = new GridCanvas(theme);
    this.cellInput = new CellInput(theme);
    this.cellInput.setOnPrimedActivate(() => {
      void this.syncCellInputStyleForActiveCell();
    });

    this.autocomplete = new FormulaAutocomplete(theme);
    this.functionBrowser = new FunctionBrowser(theme);
    this.resizeTooltip = document.createElement('div');
    this.filterPanel = document.createElement('div');
    this.listPopover = document.createElement('div');
    this.datePopover = document.createElement('div');
    this.validationTooltip = document.createElement('div');

    this.rowDim = new DimensionIndex(DefaultCellHeight);
    this.colDim = new DimensionIndex(DefaultCellWidth);

    this.gridContainer.appendChild(this.overlay.getContainer());
    this.gridContainer.appendChild(this.gridCanvas.getCanvas());
    this.gridContainer.appendChild(this.cellInput.getContainer());
    if (!hideFormulaBar) {
      this.container.appendChild(this.formulaBar.getContainer());
    }
    this.container.appendChild(this.gridContainer.getContainer());

    this.container.appendChild(this.autocomplete.getContainer());
    document.body.appendChild(this.functionBrowser.getContainer());
    this.resizeTooltip.style.position = 'fixed';
    this.resizeTooltip.style.display = 'none';
    this.resizeTooltip.style.pointerEvents = 'none';
    this.resizeTooltip.style.zIndex = '1001';
    this.resizeTooltip.style.padding = '4px 8px';
    this.resizeTooltip.style.borderRadius = '4px';
    this.resizeTooltip.style.border = `1px solid ${getThemeColor(theme, 'cellBorderColor')}`;
    this.resizeTooltip.style.backgroundColor = getThemeColor(
      theme,
      'cellBGColor',
    );
    this.resizeTooltip.style.color = getThemeColor(theme, 'cellTextColor');
    this.resizeTooltip.style.fontSize = '11px';
    this.resizeTooltip.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    this.resizeTooltip.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.15)';
    document.body.appendChild(this.resizeTooltip);

    this.filterPanel.style.position = 'fixed';
    this.filterPanel.style.display = 'none';
    this.filterPanel.style.zIndex = '1002';
    this.filterPanel.style.width = '260px';
    this.filterPanel.style.maxHeight = '360px';
    this.filterPanel.style.overflow = 'hidden';
    this.filterPanel.style.borderRadius = '6px';
    this.filterPanel.style.border = `1px solid ${getThemeColor(theme, 'cellBorderColor')}`;
    this.filterPanel.style.backgroundColor = getThemeColor(
      theme,
      'cellBGColor',
    );
    this.filterPanel.style.color = getThemeColor(theme, 'cellTextColor');
    this.filterPanel.style.fontSize = '12px';
    this.filterPanel.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    this.filterPanel.style.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.2)';
    document.body.appendChild(this.filterPanel);

    this.listPopover.style.position = 'fixed';
    this.listPopover.style.display = 'none';
    this.listPopover.style.zIndex = '1002';
    // Assert pointer-events so the body-appended overlay stays clickable even
    // if an ancestor (e.g. a Radix modal's react-remove-scroll) leaves
    // `document.body { pointer-events: none }` on close.
    this.listPopover.style.pointerEvents = 'auto';
    this.listPopover.style.minWidth = '120px';
    this.listPopover.style.maxWidth = '280px';
    this.listPopover.style.maxHeight = '260px';
    this.listPopover.style.overflowY = 'auto';
    this.listPopover.style.padding = '4px';
    this.listPopover.style.borderRadius = '6px';
    this.listPopover.style.border = `1px solid ${getThemeColor(theme, 'cellBorderColor')}`;
    this.listPopover.style.backgroundColor = getThemeColor(theme, 'cellBGColor');
    this.listPopover.style.color = getThemeColor(theme, 'cellTextColor');
    this.listPopover.style.fontSize = '12px';
    this.listPopover.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    this.listPopover.style.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.2)';
    document.body.appendChild(this.listPopover);

    this.datePopover.style.position = 'fixed';
    this.datePopover.style.display = 'none';
    this.datePopover.style.zIndex = '1002';
    this.datePopover.style.pointerEvents = 'auto';
    this.datePopover.style.padding = '6px';
    this.datePopover.style.borderRadius = '6px';
    this.datePopover.style.border = `1px solid ${getThemeColor(theme, 'cellBorderColor')}`;
    this.datePopover.style.backgroundColor = getThemeColor(theme, 'cellBGColor');
    this.datePopover.style.color = getThemeColor(theme, 'cellTextColor');
    this.datePopover.style.fontSize = '12px';
    this.datePopover.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    this.datePopover.style.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.2)';
    this.datePopover.style.userSelect = 'none';
    document.body.appendChild(this.datePopover);

    // Hover tooltip explaining a data-validation violation on a cell.
    this.validationTooltip.style.position = 'fixed';
    this.validationTooltip.style.display = 'none';
    this.validationTooltip.style.pointerEvents = 'none';
    this.validationTooltip.style.zIndex = '1003';
    this.validationTooltip.style.maxWidth = '260px';
    this.validationTooltip.style.padding = '5px 8px';
    this.validationTooltip.style.borderRadius = '4px';
    this.validationTooltip.style.border = `1px solid ${getThemeColor(theme, 'cellBorderColor')}`;
    this.validationTooltip.style.backgroundColor = getThemeColor(
      theme,
      'cellBGColor',
    );
    this.validationTooltip.style.color = getThemeColor(theme, 'cellTextColor');
    this.validationTooltip.style.fontSize = '11px';
    this.validationTooltip.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    this.validationTooltip.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.15)';
    document.body.appendChild(this.validationTooltip);
    this.functionBrowser.setOnInsert((info) => {
      if (this.readOnly) {
        return;
      }
      void this.insertFunctionFromBrowser(info.name);
    });
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
  }

  public async initialize(sheet: Sheet) {
    this.sheet = sheet;
    // Heights fitted to, and rows hidden on, another sheet mean nothing here.
    this.rowDim.clearFitted();
    this.rowDim.setHidden([]);
    this.colDim.setHidden([]);
    this.sheet.setOnRefusal((refusal) => {
      this.onNoticeCallback?.(refusalMessage(refusal));
    });
    this.sheet.setDimensions(this.rowDim, this.colDim);
    await this.sheet.loadDimensions();
    await this.sheet.loadStyles();
    await this.sheet.loadMerges();
    await this.sheet.loadFreezePane();
    await this.sheet.loadFilterState();
    await this.sheet.loadHiddenState();
    await this.sheet.loadPivotDefinition();
    this.syncHiddenRowsFromSheet();
    this.syncHiddenColumnsFromSheet();
    this.updateFreezeState();
    this.formulaBar.initialize(sheet);
    this.formulaBar.setNameBoxHandlers({
      onSubmit: (text) => this.navigateFromNameBox(text),
      onCancel: () => this.returnFocusToGrid(),
      onFocus: () => void this.commitEditForNameBox(),
    });
    this.addEventListeners();
    this.resizeObserver.observe(this.container);
    this.render();
    this.primeCellInputForSelection();
  }

  /**
   * `handleResize` repaints for the new size. A software keyboard (or the
   * phone edit panel) shrinks the grid under an edit in progress, so the edited cell is scrolled back into
   * what is left.
   */
  private handleResize(): void {
    this.render();
    if (!this.sheet) return;
    if (!this.externalEditor && !(isCoarsePointer() && this.isEditing())) {
      return;
    }
    this.scrollIntoView();
    this.updateCellInputPosition();
  }

  /** Whether the cell editor or the formula bar holds an edit in progress. */
  private isEditing(): boolean {
    return (
      this.formulaBar.isFocused() ||
      this.formulaBar.isEdited() ||
      (this.cellInput.isShown() && !this.cellInput.isPrimed())
    );
  }

  /**
   * `updateFreezeState` rebuilds the cached FreezeState from the Sheet model.
   */
  private updateFreezeState(): void {
    const { frozenRows, frozenCols } = this.sheet!.getFreezePane();
    this.freezeState = buildFreezeState(
      frozenRows,
      frozenCols,
      this.rowDim,
      this.colDim,
    );
  }

  /**
   * `setFreezePane` sets the freeze pane and re-renders.
   */
  public async setFreezePane(
    frozenRows: number,
    frozenCols: number,
  ): Promise<void> {
    await this.sheet!.setFreezePane(frozenRows, frozenCols);
    this.updateFreezeState();
    this.render();
  }

  /**
   * `reloadFreezePane` reloads freeze pane state from the store.
   */
  public async reloadFreezePane(): Promise<void> {
    await this.sheet!.loadFreezePane();
    this.updateFreezeState();
  }

  /**
   * `panBy` scrolls the viewport by logical pixel deltas.
   */
  public panBy(deltaX: number, deltaY: number): void {
    this.gridContainer.scrollBy(deltaX, deltaY);
  }

  /**
   * `setZoom` sets the zoom level (clamped to 0.5–2.0) and re-renders.
   *
   * With an `anchor` (client px — the cursor of a ctrl+wheel, the midpoint of
   * a pinch) the cell under it stays where it is; without one the scroll is
   * kept, so the top-left cell stays put. On a frozen band the anchor's axis
   * is left alone: frozen cells do not scroll, so no scroll can hold them.
   * The in-cell editor and the engine's popovers move with the grid, and
   * `onZoomChange` listeners hear about it once the new zoom is in place.
   */
  public setZoom(level: number, anchor?: ZoomAnchor): void {
    const next = clampSheetZoom(level);
    if (next === null || next === this.zoom) return;
    const prev = this.zoom;

    // Read in the old range, written back in the new one: past the scroll
    // container's size cap the offset is remapped through the scroll range,
    // so even the unanchored case must rewrite it to stay put.
    const scroll = this.scroll;
    let target = { left: scroll.left, top: scroll.top };
    if (anchor) {
      const port = this.viewport;
      const x = anchor.clientX - port.left;
      const y = anchor.clientY - port.top;
      const frozen = this.inFrozenPanes(x, y);
      target = {
        left: frozen.cols
          ? scroll.left
          : anchoredScroll(scroll.left, x, prev, next),
        top: frozen.rows ? scroll.top : anchoredScroll(scroll.top, y, prev, next),
      };
    }

    this.zoom = next;
    this.cellInput.setZoom(next);
    // The scroll range depends on the zoom; resize it before writing the
    // scroll, which the old range would otherwise clamp.
    this.syncScrollExtent();
    this.scroll = target;

    this.hideFilterPanel();
    this.hideValidationTooltip();
    this.resetLinkHover();
    this.repositionCellPopovers();
    this.updateCellInputPosition();
    this.render();

    for (const callback of [...this.zoomChangeCallbacks]) {
      callback(next);
    }
  }

  /**
   * `onZoomChange` registers a callback for every zoom change, whatever made
   * it (a host control, a pinch). Returns an unsubscribe function.
   */
  public onZoomChange(callback: (zoom: number) => void): () => void {
    this.zoomChangeCallbacks.push(callback);
    return () => {
      this.zoomChangeCallbacks = this.zoomChangeCallbacks.filter(
        (cb) => cb !== callback,
      );
    };
  }

  /**
   * `getZoom` returns the current zoom level.
   */
  public getZoom(): number {
    return this.zoom;
  }

  /**
   * `handleMobileDoubleTap` enters edit mode from a mobile double-tap.
   */
  public handleMobileDoubleTap(clientX: number, clientY: number): void {
    if (this.readOnly) return;
    const { x, y } = this.clampClientPointToViewport(clientX, clientY);
    if (this.offerReferenceAt(x, y)) return;

    // If a mobile edit callback is registered, resolve the cell and
    // invoke it instead of opening the inline editor.
    if (this.mobileEditCallback) {
      const ref = this.toRefFromMouse(x, y);
      this.sheet!.selectStart(ref);
      this.render();
      this.scrollIntoView();
      void this.openMobileEdit();
      return;
    }

    this.handleDblClickAt(x, y);
  }

  /**
   * `setMobileEditCallback` registers a callback invoked instead of
   * inline editing when a mobile double-tap occurs. Pass `null` to
   * restore default inline editing.
   */
  public setMobileEditCallback(cb: MobileEditCallback | null): void {
    this.mobileEditCallback = cb;
  }

  /**
   * `setExternalEditor` registers the editor outside the grid that is editing
   * the active cell (the phone edit panel), or clears it with `null`.
   */
  public setExternalEditor(editor: ExternalEditor | null): void {
    this.externalEditor = editor;
    if (!editor) this.previewExternalEdit('');
  }

  /**
   * `previewExternalEdit` outlines the ranges the external editor's text
   * refers to, as typing the formula in the grid does.
   */
  public previewExternalEdit(value: string): void {
    this.formulaRanges = value.startsWith('=')
      ? this.computeFormulaRanges(value)
      : [];
    if (this.sheet) this.renderOverlay();
  }

  /**
   * `commitExternalEdit` writes the external editor's text to `ref`, under
   * the same validation as typing. Returns whether it was written.
   */
  public async commitExternalEdit(ref: Ref, value: string): Promise<boolean> {
    if (this.readOnly) return false;
    const written = await this.commitCellValue(ref, value);
    this.render();
    return written;
  }

  /**
   * `advanceExternalEdit` steps to the row below, as Return does in the grid,
   * and opens the phone edit panel there.
   */
  public async advanceExternalEdit(): Promise<void> {
    this.sheet!.move('down');
    this.render();
    this.scrollIntoView();
    await this.openMobileEdit();
  }

  /** Opens the phone edit panel on the active cell. */
  private async openMobileEdit(draft?: string): Promise<void> {
    const ref = this.sheet!.getActiveCell();
    const value = await this.sheet!.toInputString(ref);
    if (draft === undefined) this.mobileEditCallback?.(toSref(ref), value);
    else this.mobileEditCallback?.(toSref(ref), value, draft);
  }

  /**
   * `setMobileMode` switches the phone-only chrome — no formula bar, no
   * autofill handle, touch selection handles — on a live engine, as the
   * `hideFormulaBar` / `hideAutofillHandle` / `showMobileHandles` options do
   * at construction. A viewport that crosses the phone breakpoint (a
   * foldable folding) keeps its selection, scroll and active cell instead of
   * remounting. An edit in progress is committed first: the formula bar it
   * may live in is about to leave the DOM, and the primed input is re-primed
   * for the new mode (a phone must not focus it and raise the keyboard; a
   * desktop must, so typing starts an edit).
   */
  public setMobileMode(mobile: boolean): Promise<void> {
    // A fold fires two or three resizes, so calls overlap: queue them, and
    // let each apply whichever mode was asked for last once its commit lands.
    this.mobileModeTarget = mobile;
    const run = this.mobileModeQueue.then(() => this.applyMobileMode());
    this.mobileModeQueue = run.catch(() => {});
    return run;
  }

  private mobileModeTarget: boolean | null = null;
  private mobileModeQueue: Promise<void> = Promise.resolve();

  private isMobileMode(mobile: boolean): boolean {
    return (
      this.hideFormulaBar === mobile &&
      this.hideAutofillHandle === mobile &&
      this.showMobileHandles === mobile
    );
  }

  private async applyMobileMode(): Promise<void> {
    if (this.mobileModeTarget === null) return;
    if (this.isMobileMode(this.mobileModeTarget)) return;

    // A viewport change must not pull focus off a control outside the sheet
    // (the FindBar query, say): note who owned it before the edit commits.
    const active = document.activeElement;
    const focusElsewhere =
      !!active && active !== document.body && !this.container.contains(active);

    if (this.sheet) {
      await this.finishEditing();
      this.focusGrid();
    }

    // A later call may have asked for the mode we started in, so the flags
    // can already match; the input `focusGrid` hid still needs re-priming.
    const mobile = this.mobileModeTarget;
    if (!this.isMobileMode(mobile)) {
      this.hideAutofillHandle = mobile;
      this.showMobileHandles = mobile;
      if (this.hideFormulaBar !== mobile) {
        this.hideFormulaBar = mobile;
        const bar = this.formulaBar.getContainer();
        if (mobile) {
          bar.remove();
        } else {
          this.container.insertBefore(bar, this.gridContainer.getContainer());
        }
        this.gridContainer.setFormulaBarHidden(mobile);
      }
    }

    if (!this.sheet) return;
    this.render();
    this.primeCellInputForSelection(focusElsewhere);
  }

  /**
   * `focusCell` commits pending edits, selects a target cell, and scrolls it
   * into view.
   */
  public async focusCell(ref: Ref): Promise<void> {
    await this.finishEditing();
    this.focusGrid();
    this.tabRun = null;
    this.sheet!.selectStart(ref);
    this.render();
    this.scrollIntoView();
    this.primeCellInputForSelection();
  }

  /**
   * `revealActiveCell` scrolls the current selection into view without
   * touching it. Used after an undo or redo, which has already moved the
   * selection onto what it changed.
   */
  public revealActiveCell(): void {
    if (!this.sheet) return;
    this.scrollIntoView();
  }

  public cleanup() {
    if (this.pendingRenderFrame !== null) {
      cancelAnimationFrame(this.pendingRenderFrame);
      this.pendingRenderFrame = null;
    }

    for (const timerId of this.peerLabelTimers.values()) {
      clearTimeout(timerId);
    }
    this.peerLabelTimers.clear();
    this.prevPeerActiveCells.clear();
    this.hoveredPeerClientID = null;
    this.resetLinkHover();

    this.cancelActiveInteractions();
    this.removeAllEventListeners();
    this.forceEndNativeSelectionBlock();
    this.resizeObserver.disconnect();

    this.formulaBar.cleanup();
    this.cellInput.cleanup();
    this.overlay.cleanup();
    this.gridCanvas.cleanup();
    this.gridContainer.cleanup();

    this.autocomplete.cleanup();
    this.functionBrowser.cleanup();
    this.resizeTooltip.remove();
    this.hideFilterPanel();
    this.filterPanel.remove();
    this.hideListPopover();
    this.listPopover.remove();
    this.hideDatePopover();
    this.datePopover.remove();
    this.validationTooltip.remove();

    // The model outlives this view (a Sheet is reused across mounts), so a
    // refusal fired after teardown would toast through a dead host.
    this.sheet?.setOnRefusal(undefined);
    this.sheet = undefined;

    // The container belongs to the host, not to this view: the three nodes
    // this worksheet put in it (formula bar, grid container, autocomplete)
    // are removed by their own `cleanup()` above, so there is nothing left
    // here to clear. Blanking it with `innerHTML = ''` would also take a
    // *successor* engine's DOM with it — a host that re-mounts on a tab
    // switch or a theme toggle reuses the same container, and a mount torn
    // down while its `initialize` was still awaited cleans up after the new
    // engine has already appended itself (the `cancelled` branch in
    // `sheet-view.tsx`), leaving a blank grid.
  }

  private beginNativeSelectionBlock(): void {
    this.nativeSelectionBlockDepth += 1;
    if (this.nativeSelectionBlockDepth !== 1) {
      return;
    }

    const bodyStyle = document.body.style;
    this.previousBodyUserSelect = bodyStyle.userSelect;
    this.previousBodyWebkitUserSelect = bodyStyle.webkitUserSelect;
    bodyStyle.userSelect = 'none';
    bodyStyle.webkitUserSelect = 'none';
    document.addEventListener('selectstart', this.preventDocumentSelectStart);
  }

  private endNativeSelectionBlock(): void {
    if (this.nativeSelectionBlockDepth === 0) {
      return;
    }

    this.nativeSelectionBlockDepth -= 1;
    if (this.nativeSelectionBlockDepth > 0) {
      return;
    }

    const bodyStyle = document.body.style;
    bodyStyle.userSelect = this.previousBodyUserSelect;
    bodyStyle.webkitUserSelect = this.previousBodyWebkitUserSelect;
    document.removeEventListener(
      'selectstart',
      this.preventDocumentSelectStart,
    );
  }

  private forceEndNativeSelectionBlock(): void {
    if (this.nativeSelectionBlockDepth === 0) {
      return;
    }
    this.nativeSelectionBlockDepth = 1;
    this.endNativeSelectionBlock();
  }

  private showResizeTooltip(
    axis: 'row' | 'column',
    size: number,
    clientX: number,
    clientY: number,
    selectedCount: number,
  ): void {
    const t = sheetsViewMessages().resize;
    const px = Math.round(size);
    this.resizeTooltip.textContent =
      axis === 'column'
        ? selectedCount > 1
          ? t.widthOfColumns(px, selectedCount)
          : t.width(px)
        : selectedCount > 1
          ? t.heightOfRows(px, selectedCount)
          : t.height(px);
    this.resizeTooltip.style.left = `${clientX + 12}px`;
    this.resizeTooltip.style.top = `${clientY + 12}px`;
    this.resizeTooltip.style.display = 'block';
  }

  private hideResizeTooltip(): void {
    this.resizeTooltip.style.display = 'none';
  }

  private bindEventListener<K extends keyof HTMLElementEventMap>(
    element: EventTarget,
    type: K,
    handler: (this: typeof element, ev: HTMLElementEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions,
  ): () => void {
    element.addEventListener(type, handler as EventListener, options);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      element.removeEventListener(type, handler as EventListener, options);
    };
  }

  private addEventListener<K extends keyof HTMLElementEventMap>(
    element: EventTarget,
    type: K,
    handler: (this: typeof element, ev: HTMLElementEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions,
  ): () => void {
    const cleanup = this.bindEventListener(element, type, handler, options);
    this.listeners.push(cleanup);
    return cleanup;
  }

  private registerInteractionCleanup(cleanup: () => void): () => void {
    let active = true;
    const wrapped = () => {
      if (!active) return;
      active = false;
      this.interactionCleanups.delete(wrapped);
      cleanup();
    };
    this.interactionCleanups.add(wrapped);
    return wrapped;
  }

  private addInteractionEventListener<K extends keyof HTMLElementEventMap>(
    element: EventTarget,
    type: K,
    handler: (this: typeof element, ev: HTMLElementEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions,
  ): () => void {
    const cleanup = this.bindEventListener(element, type, handler, options);
    return this.registerInteractionCleanup(cleanup);
  }

  private startMouseDragSession({
    onMove,
    onComplete,
    onCleanup,
  }: MouseDragSessionConfig): () => void {
    let stop = () => {};
    const onUp = () => {
      try {
        onComplete?.();
      } finally {
        stop();
      }
    };

    const removeMove = this.addInteractionEventListener(
      document,
      'mousemove',
      onMove,
    );
    const removeUp = this.addInteractionEventListener(
      document,
      'mouseup',
      onUp,
    );

    stop = this.registerInteractionCleanup(() => {
      removeMove();
      removeUp();
      onCleanup?.();
    });

    return stop;
  }

  private cancelActiveInteractions(): void {
    for (const cleanup of Array.from(this.interactionCleanups)) {
      cleanup();
    }
  }

  private removeAllEventListeners(): void {
    for (const cleanup of this.listeners) {
      cleanup();
    }
    this.listeners = [];
  }

  /**
   * `focusGrid` blurs formula bar and cell input, and clears any lingering
   * contentEditable selection so that grid keyboard events work immediately.
   */
  private focusGrid(): void {
    this.formulaBar.blur();
    this.cellInput.hide();
    this.autocomplete.hide();
    this.functionBrowser.hide();
    this.formulaRanges = [];
    this.resetFormulaRangeState();
    window.getSelection()?.removeAllRanges();
  }

  /**
   * `finishEditing` finishes the editing of the cell. Returns `false` when a
   * data-validation `reject` rule blocked the commit (the value was discarded)
   * so navigation handlers can keep the selection on the cell instead of
   * advancing off it; `true` otherwise (committed, read-only, or nothing to
   * commit).
   */
  private async finishEditing(): Promise<boolean> {
    this.autocomplete.hide();
    this.functionBrowser.hide();

    const activeCell = this.sheet!.getActiveCell();
    let didEdit = false;
    let rejected = false;
    if (this.formulaBar.isFocused()) {
      if (!this.readOnly) {
        didEdit = await this.commitCellValue(
          activeCell,
          this.formulaBar.getValue(),
        );
        rejected = !didEdit;
      }
      this.formulaBar.blur();
      this.cellInput.hide();
    } else if (this.cellInput.isFocused()) {
      if (this.cellInput.isPrimed()) {
        // Primed input is selection-idle focus state, not an active edit.
        // Never commit it as a data change.
        this.cellInput.hide();
      } else {
        if (!this.readOnly) {
          didEdit = await this.commitCellValue(
            activeCell,
            this.cellInput.getValue(),
          );
          rejected = !didEdit;
        }
        this.cellInput.hide();
      }
    } else if (isCoarsePointer() && !this.readOnly && this.isEditing()) {
      // Dismissing the software keyboard takes focus from the editor without
      // ending the edit; moving on still saves it.
      didEdit = await this.commitCellValue(
        activeCell,
        this.formulaBar.isEdited()
          ? this.formulaBar.getValue()
          : this.cellInput.getValue(),
      );
      rejected = !didEdit;
      this.cellInput.hide();
    } else {
      return true;
    }

    this.formulaRanges = [];
    this.resetFormulaRangeState();
    return !rejected;
  }

  /**
   * `commitCellValue` writes a typed value to `ref`, enforcing any
   * data-validation rule (list or date). A `reject` rule discards an
   * invalid value (the cell keeps its committed value, which `render()`
   * restores in the editors) and surfaces an error; a `warning` rule stores
   * the value and lets the render pass draw the warning marker. Returns
   * whether the value was written.
   */
  private async commitCellValue(
    ref: Ref,
    value: string,
    style?: Partial<CellStyle>,
  ): Promise<boolean> {
    const rule = this.sheet!.getDataValidationAt(ref);
    // A formula is validated by its computed result at render time (warning
    // marker), not by its literal text — reject only compares literal typed
    // values, so let formulas through here.
    if (
      rule &&
      rule.onInvalid === 'reject' &&
      !value.startsWith('=') &&
      !isValidValueForRule(rule, value)
    ) {
      this.onValidationErrorCallback?.(
        sheetsViewMessages().validation.rejected(
          value,
          validationRuleDetail(rule).replace(/\.$/, ''),
        ),
      );
      return false;
    }
    await this.sheet!.setData(ref, value, style);
    return true;
  }

  /**
   * `setOnValidationError` registers a callback fired when a typed value is
   * rejected by a data-validation rule (used to surface a toast in the host).
   */
  public setOnValidationError(callback: (message: string) => void): void {
    this.onValidationErrorCallback = callback;
  }

  /**
   * `setOnNotice` registers a callback fired when a gesture the user made
   * could not be carried out (used to surface a toast in the host).
   */
  public setOnNotice(callback: (message: string) => void): void {
    this.onNoticeCallback = callback;
  }

  /**
   * `setOnSwitchSheet` registers the host's sheet-tab switcher, which Alt+Up
   * (-1, previous) and Alt+Down (+1, next) call — the engine has no tabs.
   */
  public setOnSwitchSheet(callback: (delta: -1 | 1) => void): void {
    this.onSwitchSheetCallback = callback;
  }

  /**
   * `setOnLinkHover` registers a callback fired when the pointer comes to rest
   * on a cell containing hyperlinks, and again with `null` when it leaves.
   */
  public setOnLinkHover(
    callback: (info: LinkHoverInfo | null) => void,
  ): void {
    this.onLinkHoverCallback = callback;
  }

  /**
   * The destinations painted in the active cell, in reading order.
   *
   * Reads what was painted rather than the cell's value, so it agrees with
   * what the user can see — and the active cell is always on screen, because
   * moving the selection scrolls it into view.
   */
  private activeCellLinks(): Array<string> {
    if (!this.sheet) return [];
    const sref = toSref(this.sheet.getActiveCell());
    return this.gridCanvas.linksInCell(sref).map((each) => each.url);
  }

  /**
   * Is a mouse position inside the scrollable grid, rather than over a header?
   *
   * The headers are `RowHeaderWidth` / `DefaultCellHeight` in *unzoomed* space
   * while the event carries CSS pixels, so the constants are scaled rather
   * than compared raw — at zoom 0.5 an unscaled check writes off the leftmost
   * 25 screen pixels of the grid, which is where a link in column A lives.
   */
  private isInsideGrid(x: number, y: number): boolean {
    const zoom = this.zoom;
    return x > RowHeaderWidth * zoom && y > DefaultCellHeight * zoom;
  }

  /**
   * Which header a mouse position (CSS px) is over: the corner, the column
   * header band, the row header band, or none (the grid). Scaled like
   * `isInsideGrid`, so the whole drawn band answers at any zoom.
   */
  private headerZoneAt(
    x: number,
    y: number,
  ): 'corner' | 'column' | 'row' | null {
    const zoom = this.zoom;
    const inColumnBand = y < DefaultCellHeight * zoom;
    const inRowBand = x < RowHeaderWidth * zoom;
    if (inColumnBand && inRowBand) return 'corner';
    if (inColumnBand) return 'column';
    if (inRowBand) return 'row';
    return null;
  }

  /**
   * `linkAtMouse` returns the hyperlink span painted under the pointer.
   *
   * Mouse coordinates arrive in CSS pixels while the painter draws in unzoomed
   * logical space (`ctx.scale(ratio * zoom)`), so they divide out the zoom the
   * same way `toRefFromMouse` does.
   */
  private linkAtMouse(x: number, y: number): RenderedLink | null {
    const zoom = this.zoom;
    return this.gridCanvas.linkAt(x / zoom, y / zoom);
  }

  /**
   * Tracks which cell's links the hover card should show.
   *
   * Keyed on the **cell** rather than on the span under the pointer. Keying it
   * on the span looks equivalent but is not: the gap between two links in one
   * cell resolves to no span, so crossing the ` and ` in
   * `https://a.com and https://b.com` would close the card and reopen it — a
   * strobe over a cell whose card already lists both links.
   */
  private updateLinkHover(x: number, y: number): void {
    const hit = this.linkAtMouse(x, y);
    this.pointerOverLink = hit !== null;

    // The hit knows which cell painted it. Asking the grid instead would
    // disagree with it twice: a merged cell paints under its anchor's
    // reference while the pointer resolves to a covered sub-cell, and text
    // that overflows into empty neighbours paints outside its own cell
    // entirely. Both are wide cells — exactly the ones that hold several
    // links — and the pointer would turn with no card ever appearing.
    let sref: string | null = hit?.sref ?? null;

    // With no hit, fall back to the cell under the pointer so that crossing
    // the plain text between two links does not close a card that lists both.
    if (!sref && this.isInsideGrid(x, y)) {
      const candidate = toSref(this.toRefFromMouse(x, y));
      if (this.gridCanvas.linksInCell(candidate).length > 0) {
        sref = candidate;
      }
    }

    const urls = sref
      ? this.gridCanvas.linksInCell(sref).map((each) => each.url)
      : [];

    // Compared by destination, not just by cell: a collaborator editing the
    // cell under the pointer changes its URLs without changing its reference,
    // and returning here would leave the card listing links that are gone.
    const same =
      sref === this.hoveredLinkSref &&
      urls.length === this.hoveredLinkUrls.length &&
      urls.every((url, i) => url === this.hoveredLinkUrls[i]);
    const returningFromCard = this.returningFromLinkCard;
    if (returningFromCard) {
      if (sref === null) {
        // On the way back from the card the pointer crosses the gap — and may
        // wander over cells with no links. Leave the hover, and the close the
        // card's `pointerleave` scheduled, alone: if a link cell is not reached
        // the close fires and the host releases the hover
        // (`releaseLinkCardHover`).
        return;
      }
      this.returningFromLinkCard = false;
      this.linkHoverKeptForCard = false;
    }
    if (same) {
      // Back from the card onto the cell it belongs to. Leaving the card has
      // scheduled the host's close, and nothing about the hover changed, so
      // say it again — unless the card is still waiting to open.
      if (returningFromCard && sref && this.linkHoverTimer === null) {
        this.onLinkHoverCallback?.({ sref, urls });
      }
      return;
    }
    this.hoveredLinkUrls = urls;

    // Moving link cell → link cell must close the old card before opening the
    // new one; otherwise the previous cell's URLs sit at the previous cell's
    // position until the new timer fires.
    const had = this.hoveredLinkSref !== null;
    this.hoveredLinkSref = sref;
    this.clearLinkHoverTimer();
    if (had) {
      this.onLinkHoverCallback?.(null);
    }
    if (!sref) {
      return;
    }

    this.linkHoverTimer = setTimeout(() => {
      this.linkHoverTimer = null;
      // Read at fire time, not from the closure: a repaint between the hover
      // and the card appearing can replace the destinations, and the card
      // should open on what the cell says now.
      this.onLinkHoverCallback?.({ sref, urls: this.hoveredLinkUrls });
    }, LinkHoverDelayMS);
  }

  private clearLinkHoverTimer(): void {
    if (this.linkHoverTimer !== null) {
      clearTimeout(this.linkHoverTimer);
      this.linkHoverTimer = null;
    }
  }

  /**
   * Dismisses the hover card and forgets which cell it belonged to.
   */
  private resetLinkHover(): void {
    const had = this.hoveredLinkSref !== null;
    this.forgetLinkHover();
    if (had) {
      this.onLinkHoverCallback?.(null);
    }
  }

  /**
   * Drops every piece of hover state without telling the host — for the
   * paths where the host already knows the card is gone, or is about to be
   * told something newer.
   */
  private forgetLinkHover(): void {
    this.clearLinkHoverTimer();
    this.linkHoverKeptForCard = false;
    this.returningFromLinkCard = false;
    this.pointerOverLink = false;
    this.hoveredLinkSref = null;
    this.hoveredLinkUrls = [];
  }

  /**
   * `isExternalInput` returns true when the event target is an interactive
   * input element (input, textarea, select, or contentEditable) that lives
   * outside the sheet container. This lets us skip handling keyboard events
   * that belong to dialogs or other UI without blocking normal grid usage.
   */
  private isExternalInput(target: EventTarget | null): boolean {
    if (this.functionBrowser.contains(target)) return true;
    if (!(target instanceof Element)) return false;
    if (this.container.contains(target)) return false;

    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if ((target as HTMLElement).isContentEditable) return true;

    return false;
  }

  /**
   * `isHostLayerKey` returns true when a key belongs to host UI outside the
   * sheet rather than to the grid: anything aimed at an open menu, dialog or
   * listbox (Radix lets those keys bubble to the document), and the keys
   * that activate a focused button or link. Other keys on a focused toolbar
   * button still reach the grid, so typing after clicking Bold starts an
   * edit.
   */
  private isHostLayerKey(e: KeyboardEvent): boolean {
    const target = e.target;
    if (!(target instanceof Element)) return false;
    if (this.container.contains(target)) return false;
    if (target.closest(OpenLayerSelector) || target.closest(MenuItemSelector)) {
      return true;
    }
    return (
      (e.key === 'Enter' || e.key === ' ') &&
      target.closest(ActivatableSelector) !== null
    );
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.pendingPaste = null;
    // A key another handler consumed (an object layer, a toolbar's roving
    // focus, a menu) is not the grid's. IME keydowns are not skipped here:
    // a composition starting on the grid must still open the cell editor,
    // and the editor keymap ignores IME keys itself.
    if (e.defaultPrevented) {
      return;
    }
    // The name box owns its keys; typing a reference there must never reach
    // the active cell.
    if (this.formulaBar.isNameBoxTarget(e.target)) {
      return;
    }
    if (this.functionBrowser.isVisible()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.functionBrowser.hide();
      }
      return;
    }

    // Ignore key events originating from interactive elements outside the
    // sheet container (e.g. dialog inputs) so they can type normally.
    if (this.isExternalInput(e.target) || this.isHostLayerKey(e)) {
      return;
    }

    if (this.formulaBar.isFocused()) {
      void this.handleFormulaKeydown(e);
      return;
    } else if (this.cellInput.isFocused()) {
      if (this.cellInput.isPrimed()) {
        void this.handleGridKeydown(e);
        return;
      }
      void this.handleCellInputKeydown(e);
      return;
    }

    void this.handleGridKeydown(e);
  }

  private handleDocumentCompositionStart(e: CompositionEvent): void {
    if (this.readOnly) {
      return;
    }
    if (this.functionBrowser.isVisible()) {
      return;
    }
    if (
      this.isExternalInput(e.target) ||
      this.formulaBar.isNameBoxTarget(e.target)
    ) {
      return;
    }
    if (this.formulaBar.isFocused() || this.cellInput.isFocused()) {
      return;
    }

    // IME can begin composition while the grid itself is focused; open the
    // in-cell editor immediately so composition continues in the editor.
    void this.showCellInput(true, false, true);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (this.formulaBar.isNameBoxTarget(e.target)) {
      return;
    }
    if (this.functionBrowser.isVisible()) {
      return;
    }
    if (isImeComposingKeyEvent(e)) {
      return;
    }
    if (this.formulaBar.isComposing() || this.cellInput.isComposing()) {
      return;
    }

    // Ignore key events originating from interactive elements outside the
    // sheet container (e.g. dialog inputs) so they can type normally.
    if (this.isExternalInput(e.target)) {
      return;
    }

    // Skip autocomplete update for arrow/navigation keys when autocomplete is
    // visible. The keydown handler already adjusted the selection index and
    // re-triggering updateAutocomplete here would reset selectedIndex to 0,
    // causing the flickering/jump-back behaviour.
    const isNavKey =
      e.key === 'ArrowDown' ||
      e.key === 'ArrowUp' ||
      e.key === 'Escape' ||
      e.key === 'Enter' ||
      e.key === 'Tab';
    const skipAutocomplete =
      isNavKey &&
      (this.autocomplete.isListVisible() || this.autocomplete.isHintVisible());

    let value: string | undefined;
    let activeInput: HTMLDivElement | undefined;
    if (this.formulaBar.isFocused()) {
      value = this.formulaBar.getValue();
      activeInput = this.formulaBar.getFormulaInput();
      this.cellInput.setValue(value);
    } else if (this.cellInput.isFocused() && !this.cellInput.isPrimed()) {
      value = this.cellInput.getValue();
      activeInput = this.cellInput.getInput();
      this.formulaBar.setValue(value);
    }

    if (value !== undefined && value.startsWith('=')) {
      this.formulaRanges = this.computeFormulaRanges(value);
      this.renderOverlay();
    } else if (value !== undefined) {
      this.formulaRanges = [];
      this.renderOverlay();
    }

    if (skipAutocomplete) {
      return;
    }

    if (activeInput && value !== undefined) {
      this.updateAutocomplete(value, activeInput);
    } else {
      this.autocomplete.hide();
    }
  }

  /**
   * `updateAutocomplete` reads the formula text and cursor position to
   * show or hide the autocomplete dropdown.
   */
  private updateAutocomplete(value: string, inputEl: HTMLDivElement): void {
    if (!value.startsWith('=')) {
      this.autocomplete.hide();
      return;
    }

    const textRange = toTextRange(inputEl);
    if (!textRange) {
      this.autocomplete.hide();
      return;
    }

    const cursorPos = textRange.end;
    const ctx = getAutocompleteContext(value, cursorPos);

    // Compute anchor position below the input element
    const rect = inputEl.getBoundingClientRect();
    const anchor = { left: rect.left, top: rect.bottom + 2 };

    if (ctx.type === 'function-name') {
      this.autocomplete.showList(ctx.prefix, anchor);
    } else if (ctx.type === 'argument') {
      this.autocomplete.showHint(ctx.funcName, ctx.argIndex, anchor);
    } else {
      this.autocomplete.hide();
    }
  }

  /**
   * `toggleFunctionBrowser` opens or closes the function browser dialog.
   */
  public toggleFunctionBrowser(): void {
    if (this.functionBrowser.isVisible()) {
      this.functionBrowser.hide();
      return;
    }

    this.autocomplete.hide();
    this.functionBrowser.show();
  }

  /**
   * `insertFunctionCompletion` replaces the typed prefix with the completed
   * function name and opening parenthesis, then updates both inputs.
   */
  private insertFunctionCompletion(
    funcName: string,
    inputEl: HTMLDivElement,
  ): void {
    const text = inputEl.innerText;
    const textRange = toTextRange(inputEl);
    if (!textRange) return;

    const cursorPos = textRange.end;
    const before = text.slice(0, cursorPos);

    // Find the prefix being typed (the partial function name)
    const prefixMatch = before.match(/([A-Za-z_]\w*)$/);
    if (!prefixMatch) return;

    const prefixStart = cursorPos - prefixMatch[1].length;
    const after = text.slice(cursorPos);
    const newText = text.slice(0, prefixStart) + funcName + '(' + after;

    // Update both inputs
    this.formulaBar.setValue(newText);
    this.cellInput.setValue(newText);

    // Set cursor position after the opening parenthesis
    const newCursorPos = prefixStart + funcName.length + 1;
    setTextRange(inputEl, { start: newCursorPos, end: newCursorPos });

    this.autocomplete.hide();

    // Trigger autocomplete update for the new context (now inside function args)
    this.updateAutocomplete(newText, inputEl);
  }

  /**
   * `insertFunctionFromBrowser` inserts a function call at the current cursor.
   * If the current value is not a formula, it starts a new formula expression.
   */
  private async insertFunctionFromBrowser(funcName: string): Promise<void> {
    if (this.externalEditor) {
      this.externalEditor.insertFunction(funcName);
      return;
    }
    if (this.mobileEditCallback) {
      await this.openMobileEdit(`=${funcName}(`);
      return;
    }
    const inputEl = await this.getInputForFunctionInsert();
    const text = inputEl.innerText;
    const textRange = toTextRange(inputEl);

    let newText: string;
    let newCursorPos: number;

    if (!text.startsWith('=')) {
      newText = `=${funcName}(`;
      newCursorPos = newText.length;
    } else {
      const start = textRange?.start ?? text.length;
      const end = textRange?.end ?? text.length;
      newText = text.slice(0, start) + funcName + '(' + text.slice(end);
      newCursorPos = start + funcName.length + 1;
    }

    this.formulaBar.setValue(newText);
    this.cellInput.setValue(newText);
    setTextRange(inputEl, { start: newCursorPos, end: newCursorPos });
    inputEl.focus();

    this.formulaRanges = this.computeFormulaRanges(newText);
    this.renderOverlay();
    this.autocomplete.hide();
    this.updateAutocomplete(newText, inputEl);
  }

  /**
   * `getInputForFunctionInsert` returns the target editor for function insert.
   * Function browser insertion always edits/focuses the in-cell editor.
   */
  private async getInputForFunctionInsert(): Promise<HTMLDivElement> {
    if (this.cellInput.isFocused()) {
      return this.cellInput.getInput();
    }

    const cellInput = this.cellInput.getInput();
    const formulaInput = this.formulaBar.getFormulaInput();
    const formulaText = formulaInput.innerText;
    const formulaRange = toTextRange(formulaInput);

    if (!this.cellInput.isShown()) {
      await this.showCellInput(true, true);
    }

    this.cellInput.setValue(formulaText);

    const cursorPos = formulaRange?.end ?? formulaText.length;
    setTextRange(cellInput, { start: cursorPos, end: cursorPos });
    if (!this.cellInput.isFocused()) {
      cellInput.focus();
    }

    return cellInput;
  }

  /**
   * `isInFormulaRangeMode` returns true when an input is focused with a formula
   * and the cursor is at a position where a cell reference can be inserted.
   */
  private isInFormulaRangeMode(): boolean {
    let value: string | undefined;
    let inputEl: HTMLDivElement | undefined;

    if (this.cellInput.isFocused()) {
      value = this.cellInput.getValue();
      inputEl = this.cellInput.getInput();
    } else if (this.formulaBar.isFocused()) {
      value = this.formulaBar.getValue();
      inputEl = this.formulaBar.getFormulaInput();
    }

    if (!value || !inputEl || !value.startsWith('=')) return false;

    const textRange = toTextRange(inputEl);
    if (!textRange) return false;

    return isReferenceInsertPosition(value, textRange.end);
  }

  /**
   * `computeFormulaRanges` returns the formula's ranges to highlight; grid
   * bounds let unbounded refs (`A:A`, `1:1`, `A1:B`) resolve to concrete ranges.
   */
  private computeFormulaRanges(text: string): Array<Range> {
    return extractFormulaRanges(text, this.sheet?.dimensionRange).map(
      (r) => r.range,
    );
  }

  /**
   * `insertReferenceAtCursor` inserts or replaces a cell reference in the
   * active formula input at the current cursor position.
   */
  private insertReferenceAtCursor(startRef: Ref, endRef?: Ref): void {
    // Build the reference string
    const refStr =
      endRef && (startRef.r !== endRef.r || startRef.c !== endRef.c)
        ? toSref(startRef) + ':' + toSref(endRef)
        : toSref(startRef);
    if (!this.insertRefStringAtCursor(refStr)) return;

    // Track last reference target for arrow key navigation
    this.lastFormulaRefTarget = endRef || startRef;
  }

  /**
   * `insertWholeColumnRef` inserts a whole-column ref (`A:A`, or `A:C` across a
   * drag) at the cursor while editing a formula.
   */
  private insertWholeColumnRef(fromCol: number, toCol: number): void {
    const lo = Math.min(fromCol, toCol);
    const hi = Math.max(fromCol, toCol);
    this.insertRefStringAtCursor(`${toColumnLabel(lo)}:${toColumnLabel(hi)}`);
    // Whole refs have no single target cell for arrow-key nav.
    this.lastFormulaRefTarget = null;
  }

  /**
   * `insertWholeRowRef` inserts a whole-row ref (`1:1`, or `1:3` across a drag)
   * at the cursor while editing a formula.
   */
  private insertWholeRowRef(fromRow: number, toRow: number): void {
    const lo = Math.min(fromRow, toRow);
    const hi = Math.max(fromRow, toRow);
    this.insertRefStringAtCursor(`${lo}:${hi}`);
    this.lastFormulaRefTarget = null;
  }

  /**
   * `insertRefStringAtCursor` inserts or replaces a reference string at the
   * cursor (or the drag span). Returns false when no formula input is focused.
   */
  private insertRefStringAtCursor(refStr: string): boolean {
    const isCellInput = this.cellInput.isFocused();
    const isFormulaBarInput = this.formulaBar.isFocused();
    if (!isCellInput && !isFormulaBarInput) return false;

    const inputEl = isCellInput
      ? this.cellInput.getInput()
      : this.formulaBar.getFormulaInput();
    const text = inputEl.innerText;
    const textRange = toTextRange(inputEl);
    if (!textRange) return false;

    const {
      text: newText,
      start,
      end: newCursorPos,
    } = insertReference(text, textRange, refStr, this.formulaRefInsertPos);
    this.formulaRefInsertPos = { start, end: newCursorPos };

    // Update both inputs
    this.formulaBar.setValue(newText);
    this.cellInput.setValue(newText);

    // Restore cursor in the active input
    setTextRange(inputEl, { start: newCursorPos, end: newCursorPos });

    // Update formula ranges overlay
    if (newText.startsWith('=')) {
      this.formulaRanges = this.computeFormulaRanges(newText);
      this.renderOverlay();
    }

    return true;
  }

  /**
   * `toggleAbsoluteReference` cycles the reference at the cursor through
   * absolute reference modes: A1 -> $A$1 -> A$1 -> $A1 -> A1
   */
  private toggleAbsoluteReference(inputEl: HTMLDivElement): void {
    const text = inputEl.innerText;
    if (!text.startsWith('=')) return;

    const textRange = toTextRange(inputEl);
    if (!textRange) return;

    const ref = findReferenceTokenAtCursor(text, textRange.end);
    if (!ref) return;

    // Only the part after the sheet name takes `$` markers.
    const localStart = ref.text.lastIndexOf('!') + 1;
    const sheetPrefix = ref.text.slice(0, localStart);
    const refText = ref.text.slice(localStart);

    // Parse current $ state
    const hasColDollar = refText.startsWith('$');
    const inner = refText.replace(/\$/g, '');
    // Find where the row number starts in the clean reference
    let rowStart = 0;
    for (let i = 0; i < inner.length; i++) {
      if (inner.charCodeAt(i) >= 48 && inner.charCodeAt(i) <= 57) {
        rowStart = i;
        break;
      }
    }
    const colPart = inner.slice(0, rowStart);
    const rowPart = inner.slice(rowStart);

    // Detect if row part had $ by checking the character before the row digits
    const rowDigitIdx = refText.indexOf(
      rowPart,
      refText.lastIndexOf(colPart) + colPart.length,
    );
    const hasRowDollar = rowDigitIdx > 0 && refText[rowDigitIdx - 1] === '$';

    // Cycle: A1 -> $A$1 -> A$1 -> $A1 -> A1
    let newRef: string;
    if (!hasColDollar && !hasRowDollar) {
      // A1 -> $A$1
      newRef = '$' + colPart + '$' + rowPart;
    } else if (hasColDollar && hasRowDollar) {
      // $A$1 -> A$1
      newRef = colPart + '$' + rowPart;
    } else if (!hasColDollar && hasRowDollar) {
      // A$1 -> $A1
      newRef = '$' + colPart + rowPart;
    } else {
      // $A1 -> A1
      newRef = colPart + rowPart;
    }
    newRef = sheetPrefix + newRef;

    const newText = text.slice(0, ref.start) + newRef + text.slice(ref.end);
    const newCursorPos = ref.start + newRef.length;

    this.formulaBar.setValue(newText);
    this.cellInput.setValue(newText);
    setTextRange(inputEl, { start: newCursorPos, end: newCursorPos });

    if (newText.startsWith('=')) {
      this.formulaRanges = this.computeFormulaRanges(newText);
      this.renderOverlay();
    }
  }

  /**
   * `resetFormulaRangeState` clears all formula range selection state.
   */
  private resetFormulaRangeState(): void {
    this.formulaRangeAnchor = null;
    this.activeFormulaInput = null;
    this.formulaRefInsertPos = null;
    this.lastFormulaRefTarget = null;
  }

  private handleDblClick(e: MouseEvent): void {
    // When a mobile edit callback is registered, double-tap is handled
    // via handleMobileDoubleTap instead of the inline cell editor.
    if (this.mobileEditCallback) return;
    e.preventDefault();
    this.handleDblClickAt(e.offsetX, e.offsetY);
  }

  private handleDblClickAt(x: number, y: number): void {
    if (this.readOnly) return;

    // Double-click on freeze handle → quick freeze top row / first column
    const freezeHandle = this.detectFreezeHandle(x, y);
    if (freezeHandle) {
      const currentFreeze = this.sheet!.getFreezePane();
      if (freezeHandle === 'row') {
        this.setFreezePane(
          currentFreeze.frozenRows > 0 ? 0 : 1,
          currentFreeze.frozenCols,
        );
      } else {
        this.setFreezePane(
          currentFreeze.frozenRows,
          currentFreeze.frozenCols > 0 ? 0 : 1,
        );
      }
      return;
    }

    // Double-click on hidden indicator → unhide (same as single click)
    const hiddenHit = this.detectHiddenIndicator(x, y);
    if (hiddenHit) {
      if (hiddenHit.axis === 'row') {
        this.sheet!.showRows(hiddenHit.indices).then(() => this.render());
      } else {
        this.sheet!.showColumns(hiddenHit.indices).then(() => this.render());
      }
      return;
    }

    const resizeEdge = this.detectResizeEdge(x, y);
    if (resizeEdge) {
      this.autoFitSize(resizeEdge.axis, resizeEdge.index);
      return;
    }

    // Double-click a date-validated cell → open the calendar picker instead
    // of the inline editor (GS parity). Read-only is already returned above.
    const dblRef = this.toRefFromMouse(x, y);
    const dblRule = this.sheet?.getDataValidationAt(dblRef);
    if (dblRule && dblRule.kind === 'date') {
      void this.showDatePopover(dblRef);
      return;
    }

    this.showCellInput();
  }

  private getFilterButtonRect(
    col: number,
  ): { left: number; top: number; width: number; height: number } | null {
    const filterRange = this.sheet?.getFilterRange();
    if (!filterRange) {
      return null;
    }

    const headerRow = filterRange[0].r;
    const cellRect = this.getCellRect({ r: headerRow, c: col });
    if (cellRect.width <= 6 || cellRect.height <= 6) {
      return null;
    }

    const width = Math.min(16, Math.max(12, cellRect.width - 4));
    const height = Math.min(16, Math.max(12, cellRect.height - 6));
    return {
      left: cellRect.left + cellRect.width - width - 2,
      top: cellRect.top + Math.max(3, (cellRect.height - height) / 2),
      width,
      height,
    };
  }

  /**
   * `getCheckboxHitRect` returns the on-screen checkbox glyph rect for a cell
   * (mouse-offset coordinates), or null if the cell has no room for it. Uses
   * the same `computeCheckboxBox` geometry as the renderer so the clickable
   * target matches the drawn glyph exactly.
   */
  private getCheckboxHitRect(
    ref: Ref,
  ): { left: number; top: number; size: number } | null {
    // `getCellRect` returns screen (zoom-multiplied) coordinates, but the
    // renderer clamps the glyph to an absolute size in unzoomed space before
    // `ctx.scale(zoom)` is applied. Compute the box in unzoomed space so it
    // matches the drawn glyph, then scale back to screen space — otherwise the
    // clickable target and the visible checkbox diverge at zoom != 1.
    const zoom = this.zoom;
    // For a checkbox inside a merged cell the renderer centers the glyph in the
    // full merged rect, so the hit-test must use the same rect (resolve a
    // covered ref to its merge anchor first) or the clickable target drifts.
    const mergeRange = this.sheet?.getMergeRangeForRef(ref);
    const cellRect = mergeRange
      ? this.getCellInputRect(mergeRange[0])
      : this.getCellRect(ref);
    const box = computeCheckboxBox({
      left: cellRect.left / zoom,
      top: cellRect.top / zoom,
      width: cellRect.width / zoom,
      height: cellRect.height / zoom,
    });
    if (!box) {
      return null;
    }
    return {
      left: box.left * zoom,
      top: box.top * zoom,
      size: box.size * zoom,
    };
  }

  /**
   * `getListArrowHitRect` returns the on-screen dropdown-arrow rect for a cell
   * (mouse-offset coordinates), or null if there is no room. Uses the same
   * `computeListArrowBox` geometry as the renderer so the clickable target
   * matches the drawn arrow exactly (see `getCheckboxHitRect` for the zoom
   * round-trip rationale).
   */
  private getListArrowHitRect(
    ref: Ref,
  ): { left: number; top: number; size: number } | null {
    const zoom = this.zoom;
    const cellRect = this.getCellRect(ref);
    const box = computeListArrowBox({
      left: cellRect.left / zoom,
      top: cellRect.top / zoom,
      width: cellRect.width / zoom,
      height: cellRect.height / zoom,
    });
    if (!box) {
      return null;
    }
    return {
      left: box.left * zoom,
      top: box.top * zoom,
      size: box.size * zoom,
    };
  }

  /**
   * `detectFilterButton` returns a column when the header filter indicator is clicked.
   */
  private detectFilterButton(x: number, y: number): number | null {
    if (!this.sheet || !this.sheet.hasFilter()) return null;
    if (!this.isInsideGrid(x, y)) return null;

    const filterRange = this.sheet.getFilterRange();
    if (!filterRange) return null;
    const ref = this.toRefFromMouse(x, y);
    if (ref.r !== filterRange[0].r) return null;
    if (!this.sheet.isColumnInFilter(ref.c)) return null;

    const rect = this.getFilterButtonRect(ref.c);
    if (!rect) return null;
    if (
      x < rect.left - 2 ||
      x > rect.left + rect.width + 2 ||
      y < rect.top - 2 ||
      y > rect.top + rect.height + 2
    ) {
      return null;
    }
    return ref.c;
  }

  /**
   * `showFilterPanel` opens a value-checklist dropdown for `col`.
   */
  private async showFilterPanel(
    col: number,
    preferredMode?: FilterPanelMode,
  ): Promise<void> {
    if (!this.sheet || !this.sheet.isColumnInFilter(col)) {
      return;
    }

    const payload = await this.sheet.getFilterColumnValues(col);
    if (!payload) {
      return;
    }

    const existing = this.sheet.getColumnFilterCondition(col);
    const isConditionMode =
      existing &&
      existing.op !== 'in' &&
      existing.op !== 'isEmpty' &&
      existing.op !== 'isNotEmpty';
    const mode: FilterPanelMode =
      preferredMode === 'condition' || isConditionMode ? 'condition' : 'values';

    const initialCondition: FilterCondition = existing
      ? {
          ...existing,
          values: existing.values ? [...existing.values] : undefined,
        }
      : { op: 'contains', value: '' };

    this.filterPanelState = {
      col,
      values: payload.values,
      selected: new Set(payload.selected),
      initialSelected: new Set(payload.selected),
      search: '',
      mode,
      condition: {
        ...initialCondition,
        values: initialCondition.values
          ? [...initialCondition.values]
          : undefined,
      },
      initialCondition,
      hasExistingCondition: !!existing,
    };
    this.renderFilterPanel();

    const buttonRect = this.getFilterButtonRect(col);
    if (!buttonRect) {
      return;
    }
    const viewport = this.viewport;
    const panelWidth = 260;
    const left = Math.min(
      viewport.left + Math.max(RowHeaderWidth, buttonRect.left - 6),
      viewport.left + Math.max(0, viewport.width - panelWidth - 4),
    );
    const top = viewport.top + buttonRect.top + buttonRect.height + 4;
    this.filterPanel.style.left = `${left}px`;
    this.filterPanel.style.top = `${top}px`;
    this.filterPanel.style.display = 'block';
    this.filterPanelTop = top;
    this.fitFilterPanelToScreen();

    this.filterPanelKeyboardUnsub?.();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!this.filterPanelState) {
        return;
      }
      const target = event.target as Node | null;
      const isInPanel = target ? this.filterPanel.contains(target) : false;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.hideFilterPanel();
        return;
      }
      if (event.key === 'Enter' && isInPanel) {
        event.preventDefault();
        event.stopPropagation();
        void this.applyFilterPanel();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    this.filterPanelKeyboardUnsub = () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };

    this.filterPanelOutsideClickUnsub?.();
    requestAnimationFrame(() => {
      if (!this.filterPanelState) {
        return;
      }
      const onMouseDown = (event: MouseEvent) => {
        if (!this.filterPanel.contains(event.target as Node)) {
          this.hideFilterPanel();
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      this.filterPanelOutsideClickUnsub = () => {
        document.removeEventListener('mousedown', onMouseDown);
      };
    });
  }

  /**
   * On a touch screen the panel is tall enough to run past the bottom edge or
   * under the keyboard, so it slides up from its button by as much as it
   * must. In CSS, so it follows the keyboard with nothing to recompute.
   */
  private fitFilterPanelToScreen(): void {
    if (!isCoarsePointer()) return;
    const height = this.filterPanel.offsetHeight;
    this.filterPanel.style.top =
      `max(calc(var(--safe-top, 0px) + 8px), min(${this.filterPanelTop}px, ` +
      `calc(100dvh - var(--safe-bottom, 0px) - var(--keyboard-inset, 0px) - ${height + 8}px)))`;
  }

  /**
   * `hideFilterPanel` closes the filter dropdown.
   */
  private hideFilterPanel(): void {
    this.filterPanel.style.display = 'none';
    this.filterPanel.innerHTML = '';
    this.filterPanelState = null;
    this.filterPanelOutsideClickUnsub?.();
    this.filterPanelOutsideClickUnsub = null;
    this.filterPanelKeyboardUnsub?.();
    this.filterPanelKeyboardUnsub = null;
  }

  /**
   * `showListPopover` opens the dropdown option picker anchored to the cell,
   * for the list (data-validation) rule at `ref`. Read-only worksheets and
   * non-list cells are ignored.
   */
  private async showListPopover(ref: Ref): Promise<void> {
    if (this.readOnly || !this.sheet) {
      return;
    }
    const rule = this.sheet.getDataValidationAt(ref);
    if (!rule || rule.kind !== 'list' || !rule.list || rule.list.length === 0) {
      return;
    }

    this.hideValidationTooltip();
    const cell = await this.sheet.getCell(ref);
    const current = cell?.v;
    const options = [...rule.list];
    const activeIndex = Math.max(0, options.indexOf(current ?? ''));
    this.listPopoverState = { ref, options, activeIndex };
    this.renderListPopover();
    this.placeListPopover(ref);

    this.listPopoverKeyboardUnsub?.();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!this.listPopoverState) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.hideListPopover();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const len = this.listPopoverState.options.length;
        this.listPopoverState.activeIndex =
          (this.listPopoverState.activeIndex + delta + len) % len;
        this.highlightListPopoverRow();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        const { options, activeIndex } = this.listPopoverState;
        void this.chooseListValue(options[activeIndex]);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    this.listPopoverKeyboardUnsub = () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };

    this.listPopoverOutsideClickUnsub?.();
    requestAnimationFrame(() => {
      if (!this.listPopoverState) {
        return;
      }
      const onMouseDown = (event: MouseEvent) => {
        if (!this.listPopover.contains(event.target as Node)) {
          this.hideListPopover();
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      this.listPopoverOutsideClickUnsub = () => {
        document.removeEventListener('mousedown', onMouseDown);
      };
    });
  }

  /**
   * `placeListPopover` anchors the open dropdown picker under `ref`'s cell.
   */
  private placeListPopover(ref: Ref): void {
    const cellRect = this.getCellRect(ref);
    const viewport = this.viewport;
    const popoverWidth = Math.min(
      280,
      Math.max(120, cellRect.width, this.listPopover.offsetWidth),
    );
    const left = Math.min(
      viewport.left + cellRect.left,
      viewport.left + Math.max(0, viewport.width - popoverWidth - 4),
    );
    this.listPopover.style.left = `${left}px`;
    // Show it first so offsetHeight is measurable, then choose below/above the
    // cell: a bottom-row dropdown would otherwise spill past the viewport with
    // its lower options clipped and unclickable.
    this.listPopover.style.display = 'block';
    const popoverHeight = this.listPopover.offsetHeight;
    const belowTop = viewport.top + cellRect.top + cellRect.height + 2;
    const viewportBottom = viewport.top + viewport.height;
    let top = belowTop;
    if (belowTop + popoverHeight > viewportBottom) {
      const aboveTop = viewport.top + cellRect.top - popoverHeight - 2;
      top =
        aboveTop >= viewport.top
          ? aboveTop
          : Math.max(viewport.top + 2, viewportBottom - popoverHeight - 4);
    }
    this.listPopover.style.top = `${top}px`;
  }

  /**
   * `repositionCellPopovers` re-anchors an open dropdown or date picker to
   * its cell after the grid moved under it without a scroll (a zoom).
   */
  private repositionCellPopovers(): void {
    if (this.listPopoverState) {
      this.placeListPopover(this.listPopoverState.ref);
    }
    if (this.datePopoverState) {
      this.placeDatePopover(this.datePopoverState.ref);
    }
  }

  /**
   * `renderListPopover` builds the option rows once from `listPopoverState`.
   * The active-row highlight is updated in place by `highlightListPopoverRow`
   * — rebuilding the DOM on every hover would destroy the row under the cursor
   * mid-click, so the option would never commit.
   */
  private renderListPopover(): void {
    const state = this.listPopoverState;
    if (!state) {
      return;
    }
    this.listPopover.innerHTML = '';
    state.options.forEach((option, index) => {
      const row = document.createElement('div');
      row.textContent = option;
      row.style.padding = '5px 10px';
      row.style.borderRadius = '4px';
      row.style.cursor = 'pointer';
      row.style.whiteSpace = 'nowrap';
      row.style.overflow = 'hidden';
      row.style.textOverflow = 'ellipsis';
      row.onmouseenter = () => {
        if (!this.listPopoverState) return;
        this.listPopoverState.activeIndex = index;
        this.highlightListPopoverRow();
      };
      row.onmousedown = (event) => {
        // Prevent the outside-click handler / blur from firing first.
        event.preventDefault();
        event.stopPropagation();
        void this.chooseListValue(option);
      };
      this.listPopover.appendChild(row);
    });
    this.highlightListPopoverRow();
  }

  /**
   * `highlightListPopoverRow` updates the active-row background in place,
   * without recreating any row element (so hover/keyboard navigation never
   * disturbs an in-progress click).
   */
  private highlightListPopoverRow(): void {
    const state = this.listPopoverState;
    if (!state) {
      return;
    }
    const activeBg = getThemeColor(this.theme, 'headerSelectedBGColor');
    Array.from(this.listPopover.children).forEach((child, index) => {
      (child as HTMLElement).style.backgroundColor =
        index === state.activeIndex ? activeBg : '';
    });
  }

  /**
   * `chooseListValue` commits a picked option to the popover's target cell and
   * closes the popover.
   */
  private async chooseListValue(value: string): Promise<void> {
    const state = this.listPopoverState;
    if (!state || this.readOnly || !this.sheet) {
      this.hideListPopover();
      return;
    }
    const { ref } = state;
    this.hideListPopover();
    await this.sheet.setData(ref, value);
    this.render();
  }

  /**
   * `hideListPopover` closes the dropdown option picker.
   */
  private hideListPopover(): void {
    this.listPopover.style.display = 'none';
    this.listPopover.innerHTML = '';
    this.listPopoverState = null;
    this.listPopoverOutsideClickUnsub?.();
    this.listPopoverOutsideClickUnsub = null;
    this.listPopoverKeyboardUnsub?.();
    this.listPopoverKeyboardUnsub = null;
  }

  /**
   * `dateWithinRuleBounds` reports whether an ISO day is selectable under the
   * rule's operator, so out-of-range days render disabled in the picker. It
   * defers to `isValidDateValue` so the picker offers exactly the days the rule
   * accepts — including disabling the excluded window of a `not between` rule,
   * which keeps the picker consistent with reject-mode typed entry. A
   * `dateValid` rule or one with unfilled operands accepts every day.
   */
  private dateWithinRuleBounds(rule: DataValidationRule, iso: string): boolean {
    return isValidDateValue(rule, iso);
  }

  /**
   * `showDatePopover` opens a calendar picker anchored to the date-ruled cell.
   * The displayed month starts on the cell's current date if valid, else today.
   */
  private async showDatePopover(ref: Ref): Promise<void> {
    if (this.readOnly || !this.sheet) return;
    const rule = this.sheet.getDataValidationAt(ref);
    if (!rule || rule.kind !== 'date') return;

    this.hideListPopover();
    this.hideValidationTooltip();
    const cell = await this.sheet.getCell(ref);
    const current = cell?.v && /^\d{4}-\d{2}-\d{2}$/.test(cell.v) ? cell.v : null;
    const base = current ? new Date(`${current}T00:00:00`) : new Date();
    this.datePopoverState = {
      ref,
      year: base.getFullYear(),
      month: base.getMonth(),
    };
    this.renderDatePopover();
    this.placeDatePopover(ref);

    this.datePopoverKeyboardUnsub?.();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!this.datePopoverState) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.hideDatePopover();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    this.datePopoverKeyboardUnsub = () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };

    this.datePopoverOutsideClickUnsub?.();
    requestAnimationFrame(() => {
      if (!this.datePopoverState) return;
      const onMouseDown = (event: MouseEvent) => {
        if (!this.datePopover.contains(event.target as Node)) {
          this.hideDatePopover();
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      this.datePopoverOutsideClickUnsub = () => {
        document.removeEventListener('mousedown', onMouseDown);
      };
    });
  }

  /**
   * `renderDatePopover` builds the month grid: a header with prev/next month
   * navigation, weekday labels, and day cells. Out-of-bounds days (per the
   * rule's operator) render disabled.
   */
  private renderDatePopover(): void {
    const state = this.datePopoverState;
    if (!state || !this.sheet) return;
    const rule = this.sheet.getDataValidationAt(state.ref);
    if (!rule || rule.kind !== 'date') return;

    const { year, month } = state;
    this.datePopover.innerHTML = '';
    this.datePopover.style.width = '224px';

    const text = getThemeColor(this.theme, 'cellTextColor');
    const activeBg = getThemeColor(this.theme, 'headerSelectedBGColor');

    // Header: ‹  Month YYYY  ›
    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.padding = '2px 4px 6px';
    const mkNav = (label: string, ariaLabel: string, delta: number) => {
      const btn = document.createElement('div');
      btn.textContent = label;
      btn.title = ariaLabel;
      btn.setAttribute('aria-label', ariaLabel);
      btn.style.cursor = 'pointer';
      btn.style.padding = '2px 8px';
      btn.style.borderRadius = '4px';
      btn.onmousedown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const m = state.month + delta;
        state.year += Math.floor(m / 12);
        state.month = ((m % 12) + 12) % 12;
        this.renderDatePopover();
      };
      return btn;
    };
    const title = document.createElement('div');
    title.style.fontWeight = '600';
    const locale = getLocale();
    title.textContent = new Date(year, month, 1).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'long',
    });
    const navLabels = sheetsViewMessages().datePicker;
    header.appendChild(mkNav('‹', navLabels.previousMonth, -1));
    header.appendChild(title);
    header.appendChild(mkNav('›', navLabels.nextMonth, 1));
    this.datePopover.appendChild(header);

    // Weekday labels + day grid (7 columns).
    const grid = document.createElement('div');
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = 'repeat(7, 1fr)';
    grid.style.gap = '1px';
    // 2023-01-01 was a Sunday: name the week from it in the UI language.
    const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    const weekdays = Array.from({ length: 7 }, (_, i) =>
      weekdayFormat.format(new Date(2023, 0, 1 + i)),
    );
    for (const wd of weekdays) {
      const label = document.createElement('div');
      label.textContent = wd;
      label.style.textAlign = 'center';
      label.style.opacity = '0.6';
      label.style.padding = '2px 0';
      grid.appendChild(label);
    }
    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    for (let i = 0; i < firstDow; i++) {
      grid.appendChild(document.createElement('div'));
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const cell = document.createElement('div');
      cell.textContent = String(day);
      cell.style.textAlign = 'center';
      cell.style.padding = '4px 0';
      cell.style.borderRadius = '4px';
      cell.style.color = text;
      const enabled = this.dateWithinRuleBounds(rule, iso);
      if (enabled) {
        cell.style.cursor = 'pointer';
        cell.onmouseenter = () => {
          cell.style.backgroundColor = activeBg;
        };
        cell.onmouseleave = () => {
          cell.style.backgroundColor = '';
        };
        cell.onmousedown = (e) => {
          e.preventDefault();
          e.stopPropagation();
          void this.chooseDateValue(iso);
        };
      } else {
        cell.style.opacity = '0.3';
        cell.style.cursor = 'default';
      }
      grid.appendChild(cell);
    }
    this.datePopover.appendChild(grid);
  }

  /**
   * `chooseDateValue` writes the picked ISO day to the popover's cell and
   * closes it. The value goes through `setData`, which stamps `nf: 'date'`.
   */
  private async chooseDateValue(iso: string): Promise<void> {
    const state = this.datePopoverState;
    if (!state || this.readOnly || !this.sheet) {
      this.hideDatePopover();
      return;
    }
    const { ref } = state;
    this.hideDatePopover();
    await this.sheet.setData(ref, iso);
    this.render();
  }

  /**
   * `placeDatePopover` anchors the open calendar picker under `ref`'s cell,
   * flipping above it when the bottom would overflow.
   */
  private placeDatePopover(ref: Ref): void {
    const cellRect = this.getCellRect(ref);
    const viewport = this.viewport;
    this.datePopover.style.display = 'block';
    const width = this.datePopover.offsetWidth;
    const height = this.datePopover.offsetHeight;
    const left = Math.min(
      viewport.left + cellRect.left,
      viewport.left + Math.max(0, viewport.width - width - 4),
    );
    const belowTop = viewport.top + cellRect.top + cellRect.height + 2;
    const viewportBottom = viewport.top + viewport.height;
    let top = belowTop;
    if (belowTop + height > viewportBottom) {
      const aboveTop = viewport.top + cellRect.top - height - 2;
      top =
        aboveTop >= viewport.top
          ? aboveTop
          : Math.max(viewport.top + 2, viewportBottom - height - 4);
    }
    this.datePopover.style.left = `${left}px`;
    this.datePopover.style.top = `${top}px`;
  }

  /**
   * `hideDatePopover` closes the calendar picker.
   */
  private hideDatePopover(): void {
    this.datePopover.style.display = 'none';
    this.datePopover.innerHTML = '';
    this.datePopoverState = null;
    this.datePopoverOutsideClickUnsub?.();
    this.datePopoverOutsideClickUnsub = null;
    this.datePopoverKeyboardUnsub?.();
    this.datePopoverKeyboardUnsub = null;
  }

  /**
   * `updateValidationTooltip` shows a hover tooltip explaining a data-validation
   * violation when the cursor is over a cell whose value is not allowed by its
   * rule (e.g. a value outside a dropdown list), and hides it otherwise. Cell
   * reads are async, so the show is guarded against a stale hover.
   */
  private async updateValidationTooltip(
    x: number,
    y: number,
    clientX: number,
    clientY: number,
  ): Promise<void> {
    if (!this.sheet || !this.isInsideGrid(x, y)) {
      this.hoveredValidationCandidate = null;
      this.hideValidationTooltip();
      return;
    }
    const ref = this.toRefFromMouse(x, y);
    const sref = toSref(ref);
    // Still over the same cell — skip the async re-read (this runs on every
    // mousemove); just keep any shown tooltip following the cursor.
    if (sref === this.hoveredValidationCandidate) {
      if (this.validationTooltip.style.display === 'block') {
        this.validationTooltip.style.left = `${clientX + 12}px`;
        this.validationTooltip.style.top = `${clientY + 16}px`;
      }
      return;
    }
    this.hoveredValidationCandidate = sref;
    const rule = this.sheet.getDataValidationAt(ref);
    if (
      !rule ||
      (rule.kind !== 'list' &&
        rule.kind !== 'date' &&
        rule.kind !== 'number' &&
        rule.kind !== 'text')
    ) {
      this.hideValidationTooltip();
      return;
    }
    const cell = await this.sheet.getCell(ref);
    // The hover may have moved on during the async read; bail if so.
    if (this.hoveredValidationCandidate !== sref) {
      return;
    }
    if (isValidValueForRule(rule, cell?.v)) {
      this.hideValidationTooltip();
      return;
    }
    let message: string;
    if (rule.kind === 'list') {
      const options = rule.list ?? [];
      const shown =
        options.length > 8
          ? `${options.slice(0, 8).join(', ')}, …`
          : options.join(', ');
      message = sheetsViewMessages().validation.invalidListEntry(shown);
    } else {
      message = sheetsViewMessages().validation.invalidEntry(
        validationRuleDetail(rule).replace(/\.$/, ''),
      );
    }
    this.validationTooltip.textContent = message;
    this.validationTooltip.style.left = `${clientX + 12}px`;
    this.validationTooltip.style.top = `${clientY + 16}px`;
    this.validationTooltip.style.display = 'block';
  }

  private hideValidationTooltip(): void {
    if (this.validationTooltip.style.display !== 'none') {
      this.validationTooltip.style.display = 'none';
    }
  }

  private areStringSetsEqual(a: Set<string>, b: Set<string>): boolean {
    if (a.size !== b.size) {
      return false;
    }
    for (const value of a) {
      if (!b.has(value)) {
        return false;
      }
    }
    return true;
  }

  private areFilterConditionsEqual(
    left: FilterCondition,
    right: FilterCondition,
  ): boolean {
    if (left.op !== right.op) {
      return false;
    }

    if (left.op === 'in') {
      const leftValues = Array.from(new Set(left.values || [])).sort();
      const rightValues = Array.from(new Set(right.values || [])).sort();
      if (leftValues.length !== rightValues.length) {
        return false;
      }
      for (let i = 0; i < leftValues.length; i++) {
        if (leftValues[i] !== rightValues[i]) {
          return false;
        }
      }
      return true;
    }

    if (left.op === 'isEmpty' || left.op === 'isNotEmpty') {
      return true;
    }

    return (left.value || '').trim() === (right.value || '').trim();
  }

  private isFilterPanelDirty(state: FilterPanelState): boolean {
    if (state.mode === 'values') {
      return !this.areStringSetsEqual(state.selected, state.initialSelected);
    }
    return !this.areFilterConditionsEqual(
      state.condition,
      state.initialCondition,
    );
  }

  private async applyFilterPanel(): Promise<void> {
    const state = this.filterPanelState;
    if (!state || !this.sheet) {
      return;
    }

    if (!this.isFilterPanelDirty(state)) {
      return;
    }

    if (state.mode === 'values') {
      await this.sheet.setColumnIncludedValues(
        state.col,
        Array.from(state.selected),
      );
      this.hideFilterPanel();
      this.render();
      return;
    }

    await this.sheet.setColumnFilter(state.col, state.condition);
    this.hideFilterPanel();
    this.render();
  }

  private syncFilterPanelApplyButtonState(): void {
    const state = this.filterPanelState;
    if (!state) {
      return;
    }

    const apply = this.filterPanel.querySelector(
      'button[data-wb-filter-apply="true"]',
    ) as HTMLButtonElement | null;
    if (!apply) {
      return;
    }

    const enabled = this.isFilterPanelDirty(state);
    apply.disabled = !enabled;
    apply.style.opacity = enabled ? '1' : '0.5';
    apply.style.cursor = enabled ? 'pointer' : 'not-allowed';
  }

  private syncFilterPanelValuesSelectionState(filteredValues: string[]): void {
    const state = this.filterPanelState;
    if (!state) {
      return;
    }

    const summary = this.filterPanel.querySelector(
      '[data-wb-filter-summary="true"]',
    ) as HTMLDivElement | null;
    if (summary) {
      const selectedCount = state.values.filter((value) =>
        state.selected.has(value),
      ).length;
      summary.textContent = sheetsViewMessages().filter.selected(
        selectedCount,
        state.values.length,
      );
    }

    const selectAll = this.filterPanel.querySelector(
      'input[data-wb-filter-select-all="true"]',
    ) as HTMLInputElement | null;
    if (selectAll) {
      const selectedVisible = filteredValues.filter((value) =>
        state.selected.has(value),
      ).length;
      selectAll.checked =
        filteredValues.length > 0 && selectedVisible === filteredValues.length;
      selectAll.indeterminate =
        selectedVisible > 0 && selectedVisible < filteredValues.length;
    }

    this.syncFilterPanelApplyButtonState();
  }

  /**
   * `renderFilterPanel` renders the current dropdown state.
   */
  private renderFilterPanel(): void {
    const state = this.filterPanelState;
    if (!state) {
      return;
    }

    const activeElement = document.activeElement;
    const wasSearchFocused =
      activeElement instanceof HTMLInputElement &&
      activeElement.dataset.wbFilterSearch === 'true';
    const searchSelectionStart = wasSearchFocused
      ? activeElement.selectionStart
      : null;
    const searchSelectionEnd = wasSearchFocused
      ? activeElement.selectionEnd
      : null;

    const borderColor = getThemeColor(this.theme, 'cellBorderColor');
    const activeBG = getThemeColor(this.theme, 'selectionBGColor');

    const makeButton = (label: string): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.height = '26px';
      button.style.padding = '0 8px';
      button.style.border = `1px solid ${borderColor}`;
      button.style.borderRadius = '4px';
      button.style.background = 'transparent';
      button.style.color = 'inherit';
      button.style.cursor = 'pointer';
      fitTouchTarget(button);
      return button;
    };

    const t = sheetsViewMessages().filter;
    this.filterPanel.innerHTML = '';
    const root = document.createElement('div');
    root.style.display = 'flex';
    root.style.flexDirection = 'column';
    root.style.maxHeight = '360px';
    root.style.height = state.mode === 'values' ? '360px' : 'auto';
    root.style.overflow = 'hidden';
    const coarse = isCoarsePointer();
    if (coarse) {
      // 44px rows need more height than 360px; give what the screen has over
      // the keyboard, and scroll the whole panel where even that is short.
      this.filterPanel.style.maxHeight = 'none';
      root.style.maxHeight = FilterPanelTouchMaxHeight;
      if (state.mode === 'values') root.style.height = '560px';
      root.style.overflow = 'auto';
    }

    const header = document.createElement('div');
    header.style.padding = '8px 10px';
    header.style.borderBottom = `1px solid ${borderColor}`;
    header.style.fontWeight = '600';
    header.textContent = t.title(toColumnLabel(state.col));
    root.appendChild(header);

    const sortLabel = document.createElement('div');
    sortLabel.textContent = t.sort;
    sortLabel.style.padding = '8px 10px 4px';
    sortLabel.style.fontSize = '11px';
    sortLabel.style.opacity = '0.7';
    root.appendChild(sortLabel);

    const sortRow = document.createElement('div');
    sortRow.style.display = 'flex';
    sortRow.style.flexWrap = 'wrap';
    sortRow.style.gap = '6px';
    sortRow.style.padding = '8px 10px 6px';

    const sortAsc = makeButton(t.sortAsc);
    sortAsc.onclick = () => {
      this.sheet!.sortFilterByColumn(state.col, 'asc').then((sorted) => {
        if (sorted) {
          this.hideFilterPanel();
          this.render();
        }
      });
    };
    const sortDesc = makeButton(t.sortDesc);
    sortDesc.onclick = () => {
      this.sheet!.sortFilterByColumn(state.col, 'desc').then((sorted) => {
        if (sorted) {
          this.hideFilterPanel();
          this.render();
        }
      });
    };
    sortRow.append(sortAsc, sortDesc);
    root.appendChild(sortRow);

    const modeLabel = document.createElement('div');
    modeLabel.textContent = t.filter;
    modeLabel.style.padding = '0 10px 4px';
    modeLabel.style.fontSize = '11px';
    modeLabel.style.opacity = '0.7';
    root.appendChild(modeLabel);

    const modeRow = document.createElement('div');
    modeRow.style.display = 'flex';
    modeRow.style.flexWrap = 'wrap';
    modeRow.style.gap = '6px';
    modeRow.style.padding = '0 10px 8px';

    const makeModeButton = (label: string, mode: FilterPanelMode) => {
      const button = makeButton(label);
      if (state.mode === mode) {
        button.style.background = activeBG;
      }
      button.onclick = () => {
        if (!this.filterPanelState) return;
        this.filterPanelState.mode = mode;
        this.renderFilterPanel();
        this.fitFilterPanelToScreen();
      };
      return button;
    };
    modeRow.append(
      makeModeButton(t.byValues, 'values'),
      makeModeButton(t.byCondition, 'condition'),
    );
    root.appendChild(modeRow);

    const body = document.createElement('div');
    body.style.flex = '1';
    body.style.minHeight = coarse && state.mode === 'values' ? '240px' : '0';
    body.style.padding = '0 10px';
    body.style.display = 'flex';
    body.style.flexDirection = 'column';
    root.appendChild(body);

    if (state.mode === 'values') {
      const search = document.createElement('input');
      search.type = 'text';
      search.dataset.wbFilterSearch = 'true';
      search.value = state.search;
      search.placeholder = t.searchValues;
      search.style.width = '100%';
      search.style.margin = '0 0 8px';
      search.style.height = '28px';
      search.style.padding = '0 8px';
      search.style.border = `1px solid ${borderColor}`;
      search.style.borderRadius = '4px';
      search.style.background = 'transparent';
      search.style.color = 'inherit';
      fitTouchInputFont(search);
      fitTouchTarget(search);
      search.style.boxSizing = 'border-box';
      search.oninput = () => {
        if (!this.filterPanelState) return;
        this.filterPanelState.search = search.value;
        this.renderFilterPanel();
      };
      body.appendChild(search);

      const allValues = state.values;
      const selectedCount = allValues.filter((value) =>
        state.selected.has(value),
      ).length;
      const summary = document.createElement('div');
      summary.dataset.wbFilterSummary = 'true';
      summary.textContent = t.selected(selectedCount, allValues.length);
      summary.style.margin = '0 0 8px';
      summary.style.fontSize = '11px';
      summary.style.opacity = '0.7';
      body.appendChild(summary);

      const keyword = state.search.trim().toLowerCase();
      const filteredValues = allValues
        .filter((value) => {
          if (!keyword) return true;
          const label = value === '' ? t.blanks : value;
          return label.toLowerCase().includes(keyword);
        })
        .slice(0, FilterPanelMaxVisibleValues);

      const valuesWrap = document.createElement('div');
      valuesWrap.style.flex = '1';
      valuesWrap.style.minHeight = '0';
      valuesWrap.style.border = `1px solid ${borderColor}`;
      valuesWrap.style.borderRadius = '4px';
      valuesWrap.style.overflow = 'auto';

      const selectedVisible = filteredValues.filter((value) =>
        state.selected.has(value),
      ).length;
      const selectAllRow = document.createElement('label');
      selectAllRow.style.display = 'flex';
      selectAllRow.style.alignItems = 'center';
      selectAllRow.style.gap = '8px';
      selectAllRow.style.padding = '6px 8px';
      selectAllRow.style.borderBottom = `1px solid ${borderColor}`;
      selectAllRow.style.cursor = 'pointer';
      fitTouchTarget(selectAllRow);
      selectAllRow.style.boxSizing = 'border-box';
      const selectAll = document.createElement('input');
      selectAll.type = 'checkbox';
      selectAll.dataset.wbFilterSelectAll = 'true';
      selectAll.checked =
        filteredValues.length > 0 && selectedVisible === filteredValues.length;
      selectAll.indeterminate =
        selectedVisible > 0 && selectedVisible < filteredValues.length;
      selectAll.onchange = () => {
        if (!this.filterPanelState) return;
        if (selectAll.checked) {
          for (const value of filteredValues) {
            this.filterPanelState.selected.add(value);
          }
        } else {
          for (const value of filteredValues) {
            this.filterPanelState.selected.delete(value);
          }
        }
        this.renderFilterPanel();
      };
      const selectAllText = document.createElement('span');
      selectAllText.textContent = t.selectAll;
      selectAllRow.append(selectAll, selectAllText);
      valuesWrap.appendChild(selectAllRow);

      if (filteredValues.length === 0) {
        const empty = document.createElement('div');
        empty.style.padding = '10px';
        empty.style.opacity = '0.7';
        empty.textContent = t.noValues;
        valuesWrap.appendChild(empty);
      } else {
        for (const value of filteredValues) {
          const row = document.createElement('label');
          row.style.display = 'flex';
          row.style.alignItems = 'center';
          row.style.gap = '8px';
          row.style.padding = '6px 8px';
          row.style.cursor = 'pointer';
          fitTouchTarget(row);
          row.style.boxSizing = 'border-box';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = state.selected.has(value);
          checkbox.onchange = () => {
            if (!this.filterPanelState) return;
            if (checkbox.checked) {
              this.filterPanelState.selected.add(value);
            } else {
              this.filterPanelState.selected.delete(value);
            }
            this.syncFilterPanelValuesSelectionState(filteredValues);
          };
          const text = document.createElement('span');
          text.textContent = value === '' ? t.blanks : value;
          text.style.overflow = 'hidden';
          text.style.textOverflow = 'ellipsis';
          text.style.whiteSpace = 'nowrap';
          row.append(checkbox, text);
          valuesWrap.appendChild(row);
        }
      }
      body.appendChild(valuesWrap);
    } else {
      const wrapper = document.createElement('div');
      wrapper.style.display = 'grid';
      wrapper.style.gap = '8px';

      const operator = document.createElement('select');
      operator.style.height = '30px';
      operator.style.border = `1px solid ${borderColor}`;
      operator.style.borderRadius = '4px';
      operator.style.background = 'transparent';
      operator.style.color = 'inherit';
      fitTouchInputFont(operator);
      fitTouchTarget(operator);

      const conditionOptions: Array<{
        value: FilterCondition['op'];
        label: string;
      }> = (
        [
          'contains',
          'notContains',
          'equals',
          'notEquals',
          'isEmpty',
          'isNotEmpty',
        ] as const
      ).map((value) => ({ value, label: t.conditions[value] }));

      const currentOp =
        state.condition.op === 'in' ? 'contains' : state.condition.op;
      for (const item of conditionOptions) {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        option.selected = currentOp === item.value;
        operator.appendChild(option);
      }
      operator.onchange = () => {
        if (!this.filterPanelState) return;
        const nextOp = operator.value as FilterCondition['op'];
        this.filterPanelState.condition = {
          op: nextOp,
          value: this.filterPanelState.condition.value || '',
        };
        this.renderFilterPanel();
      };
      wrapper.appendChild(operator);

      const needsValue = currentOp !== 'isEmpty' && currentOp !== 'isNotEmpty';
      if (needsValue) {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = this.filterPanelState?.condition.value || '';
        input.placeholder = t.enterValue;
        input.style.height = '30px';
        input.style.padding = '0 8px';
        input.style.border = `1px solid ${borderColor}`;
        input.style.borderRadius = '4px';
        input.style.background = 'transparent';
        input.style.color = 'inherit';
        fitTouchInputFont(input);
        fitTouchTarget(input);
        input.oninput = () => {
          if (!this.filterPanelState) return;
          this.filterPanelState.condition = {
            ...this.filterPanelState.condition,
            value: input.value,
          };
          this.syncFilterPanelApplyButtonState();
        };
        wrapper.appendChild(input);
      }

      body.appendChild(wrapper);
    }

    const footer = document.createElement('div');
    footer.style.display = 'flex';
    footer.style.justifyContent = 'flex-end';
    footer.style.gap = '6px';
    footer.style.padding = '8px 10px';

    const disableButton = (button: HTMLButtonElement): void => {
      button.disabled = true;
      button.style.opacity = '0.5';
      button.style.cursor = 'not-allowed';
    };

    const clear = makeButton(t.clear);
    clear.onclick = () => {
      this.sheet!.clearColumnFilter(state.col).then(() => {
        this.hideFilterPanel();
        this.render();
      });
    };
    if (!state.hasExistingCondition) {
      disableButton(clear);
    }

    const cancel = makeButton(t.cancel);
    cancel.onclick = () => this.hideFilterPanel();

    const apply = makeButton(t.apply);
    apply.dataset.wbFilterApply = 'true';
    apply.onclick = () => {
      void this.applyFilterPanel();
    };
    if (!this.isFilterPanelDirty(state)) {
      disableButton(apply);
    }

    footer.append(clear, cancel, apply);
    root.appendChild(footer);

    this.filterPanel.appendChild(root);

    if (wasSearchFocused && state.mode === 'values') {
      const restoredSearch = this.filterPanel.querySelector(
        'input[data-wb-filter-search="true"]',
      ) as HTMLInputElement | null;
      if (restoredSearch) {
        restoredSearch.focus();
        const valueLength = restoredSearch.value.length;
        const start = Math.max(
          0,
          Math.min(valueLength, searchSelectionStart ?? valueLength),
        );
        const end = Math.max(
          start,
          Math.min(valueLength, searchSelectionEnd ?? start),
        );
        restoredSearch.setSelectionRange(start, end);
      }
    }
  }

  /**
   * `addEventLisnters` adds event listeners to the spreadsheet.
   */
  private addEventListeners() {
    const scrollContainer = this.gridContainer.getScrollContainer();
    this.addEventListener(window, 'resize', () => {
      this.updateCellInputPosition();
      this.render();
    });
    this.addEventListener(scrollContainer, 'scroll', () => {
      this.hideFilterPanel();
      // A wheel scroll fires no mousemove, so the hovered cell would keep its
      // card and the host would re-anchor it to wherever that cell has now
      // moved — including off screen.
      this.resetLinkHover();
      this.updateCellInputPosition();
      this.render();
    });
    // A canvas draws a fallback until the face it asked for is in.
    const fonts = document.fonts;
    if (fonts?.addEventListener) {
      const repaint = () => {
        this.render();
        void this.syncCellInputStyleForActiveCell();
      };
      fonts.addEventListener('loadingdone', repaint);
      this.listeners.push(() =>
        fonts.removeEventListener('loadingdone', repaint),
      );
    }
    this.addEventListener(scrollContainer, 'mousedown', (e) => {
      void this.handleMouseDown(e);
    });
    this.addEventListener(scrollContainer, 'mousemove', (e) => {
      this.handleMouseMove(e);
    });
    this.addEventListener(scrollContainer, 'mouseleave', (e) => {
      this.handleScrollContainerMouseLeave(e);
    });
    this.addEventListener(scrollContainer, 'mouseenter', (e) => {
      this.handleScrollContainerMouseEnter(e);
    });
    this.addEventListener(scrollContainer, 'dblclick', (e) => {
      this.handleDblClick(e);
    });
    this.addEventListener(
      document,
      'pointerdown',
      () => {
        this.handleLayerPointerDown();
      },
      true,
    );
    this.addEventListener(
      document,
      'mousedown',
      (e) => {
        this.handleNeutralizedMouseDown(e);
      },
      true,
    );

    this.addEventListener(document, 'keydown', (e) => {
      this.handleKeyDown(e);
    });
    this.addEventListener(document, 'keyup', (e) => {
      this.handleKeyUp(e);
    });
    // Capture phase: ahead of the cell editor, which the grid keeps focused.
    this.addEventListener(
      document,
      'paste',
      (e) => {
        void this.handlePendingPaste(e);
      },
      true,
    );
    this.addEventListener(document, 'compositionstart', (e) => {
      this.handleDocumentCompositionStart(e);
    });
  }

  private handleLayerPointerDown(): void {
    // Capture phase on the document, so this runs before a layer's own
    // outside-pointerdown handler flips it to `closed`.
    this.pressStartedOverOpenLayer =
      !!document.querySelector(OpenLayerSelector);
  }

  /**
   * `handleNeutralizedMouseDown` rescues a grid click that a closing modal
   * layer would otherwise swallow.
   *
   * A modal Radix layer (dialog, alert dialog, context or dropdown menu)
   * sets `body { pointer-events: none }` while it is mounted — and it stays
   * mounted through its exit animation, a Dialog's overlay still on top. So
   * Esc followed straight by a click on a cell hit the fading overlay (or
   * `<html>`, where a neutralized page sends its clicks) instead of the grid,
   * the selection never moved, and the next keystrokes were typed into the
   * cell selected before the dialog opened.
   *
   * Only that window is rescued: the page must still be neutralized, no
   * layer may still be open (an open modal owns its outside clicks), the
   * target must be `<html>` or a page-covering fixed layer on its way out,
   * the press must not be the one dismissing a layer (it began while one was
   * open), the point must lie on the grid itself rather than its scrollbars, and
   * nothing but closing layers may cover the grid there (a revision preview
   * over a still-mounted live sheet keeps its clicks).
   */
  private handleNeutralizedMouseDown(e: MouseEvent): void {
    if (document.body.style.pointerEvents !== 'none') return;
    if (this.pressStartedOverOpenLayer) return;
    const target = e.target;
    if (!(target instanceof Element) || this.container.contains(target)) {
      return;
    }
    if (target !== document.documentElement && !isClosingLayer(target)) {
      return;
    }
    if (document.querySelector(OpenLayerSelector)) return;

    const scrollContainer = this.gridContainer.getScrollContainer();
    const rect = scrollContainer.getBoundingClientRect();
    const offsetX = e.clientX - rect.left - scrollContainer.clientLeft;
    const offsetY = e.clientY - rect.top - scrollContainer.clientTop;
    if (
      offsetX < 0 ||
      offsetY < 0 ||
      offsetX >= scrollContainer.clientWidth ||
      offsetY >= scrollContainer.clientHeight
    ) {
      return;
    }
    if (!isTopmostAt(this.container, e.clientX, e.clientY)) return;

    // Keep the browser from treating the press as a text-selection start on
    // the layer; the grid takes it from here exactly as a direct hit.
    e.preventDefault();
    const forwarded = new Proxy(e, {
      get(event, prop) {
        if (prop === 'offsetX') return offsetX;
        if (prop === 'offsetY') return offsetY;
        const value = Reflect.get(event, prop, event);
        return typeof value === 'function' ? value.bind(event) : value;
      },
    });
    void this.handleMouseDown(forwarded);
  }

  /**
   * `detectResizeEdge` checks if the mouse is near a header edge for resizing.
   * Returns the axis and index if near an edge, null otherwise.
   */
  private detectResizeEdge(
    mouseX: number,
    mouseY: number,
  ): { axis: 'row' | 'column'; index: number } | null {
    // The pointer is in CSS px; the headers, the dimension indexes and the
    // tolerances below are unzoomed sheet px (see `isInsideGrid`).
    const x = mouseX / this.zoom;
    const y = mouseY / this.zoom;
    const edge = ResizeEdgeThreshold / this.zoom;
    const scroll = this.scroll;
    const freeze = this.freezeState;

    // Check column header right edges
    if (y < DefaultCellHeight && x > RowHeaderWidth) {
      const inFrozenCols =
        freeze.frozenCols > 0 &&
        x < RowHeaderWidth + freeze.frozenWidth + freeze.gapX;
      const absX = inFrozenCols
        ? x - RowHeaderWidth
        : x -
          RowHeaderWidth -
          freeze.frozenWidth -
          freeze.gapX +
          this.colDim.getOffset(freeze.frozenCols + 1) +
          scroll.left;
      // Find which column edge we're near
      const col = this.colDim.findIndex(absX);
      const colRight = this.colDim.getOffset(col) + this.colDim.getSize(col);
      if (Math.abs(absX - colRight) < edge) {
        return { axis: 'column', index: col };
      }
      // Also check previous column's right edge
      if (col > 1) {
        const prevRight =
          this.colDim.getOffset(col - 1) + this.colDim.getSize(col - 1);
        if (Math.abs(absX - prevRight) < edge) {
          return { axis: 'column', index: col - 1 };
        }
      }
    }

    // Check row header bottom edges
    if (x < RowHeaderWidth && y > DefaultCellHeight) {
      const inFrozenRows =
        freeze.frozenRows > 0 &&
        y < DefaultCellHeight + freeze.frozenHeight + freeze.gapY;
      const absY = inFrozenRows
        ? y - DefaultCellHeight
        : y -
          DefaultCellHeight -
          freeze.frozenHeight -
          freeze.gapY +
          this.rowDim.getOffset(freeze.frozenRows + 1) +
          scroll.top;
      const row = this.rowDim.findIndex(absY);
      const rowBottom = this.rowDim.getOffset(row) + this.rowDim.getSize(row);
      if (Math.abs(absY - rowBottom) < edge) {
        return { axis: 'row', index: row };
      }
      if (row > 1) {
        const prevBottom =
          this.rowDim.getOffset(row - 1) + this.rowDim.getSize(row - 1);
        if (Math.abs(absY - prevBottom) < edge) {
          return { axis: 'row', index: row - 1 };
        }
      }
    }

    return null;
  }

  /**
   * `detectHiddenIndicator` checks if the mouse is inside a hidden-indicator
   * button rect. The button position must match the rendering in gridcanvas:
   *   Row buttons: left-aligned in row header, centered on boundary Y.
   *   Column buttons: top-aligned in column header, centered on boundary X.
   */
  private detectHiddenIndicator(
    mouseX: number,
    mouseY: number,
  ): { axis: 'row' | 'column'; boundary: number; indices: number[] } | null {
    // The pointer is in CSS px; the headers, the dimension indexes and the
    // tolerances below are unzoomed sheet px (see `isInsideGrid`).
    const x = mouseX / this.zoom;
    const y = mouseY / this.zoom;
    const sheet = this.sheet;
    if (!sheet) return null;

    const scroll = this.scroll;
    const freeze = this.freezeState;

    // Row button dimensions (vertical pill, left-aligned)
    const rowBtnW = HiddenBtnArrowSize * 2 + HiddenBtnPadding * 2;
    const rowBtnH =
      HiddenBtnArrowSize * 2 + HiddenBtnArrowGap + HiddenBtnPadding * 2;
    const rowBtnCx = rowBtnW / 2 + HiddenBtnMargin;

    // Check row header area
    if (x < RowHeaderWidth && y > DefaultCellHeight) {
      const userHidden = sheet.getUserHiddenRows();
      if (userHidden.size === 0) return null;

      // Is x within the button's horizontal extent?
      const btnLeft = rowBtnCx - rowBtnW / 2;
      const btnRight = rowBtnCx + rowBtnW / 2;
      if (x < btnLeft || x > btnRight) return null;

      const inFrozenRows =
        freeze.frozenRows > 0 &&
        y < DefaultCellHeight + freeze.frozenHeight + freeze.gapY;
      const scrollTop = inFrozenRows
        ? 0
        : scroll.top +
          this.rowDim.getOffset(freeze.frozenRows + 1) -
          freeze.frozenHeight -
          freeze.gapY;

      // Scan visible rows to find boundaries with hidden neighbours
      const viewRange = this.viewRange;
      for (let row = viewRange[0].r; row <= viewRange[1].r + 1; row++) {
        if (hiddenBoundaryAbove(row, userHidden)) {
          const boundaryY =
            this.rowDim.getOffset(row) + DefaultCellHeight - scrollTop;
          if (this.hitTestButtonY(y, boundaryY, rowBtnH)) {
            const indices = this.findAdjacentHiddenRows(row, row);
            if (indices.length > 0) {
              return { axis: 'row', boundary: row, indices };
            }
          }
        }
        if (hiddenBoundaryBelow(row, userHidden)) {
          const boundaryY =
            this.rowDim.getOffset(row) +
            this.rowDim.getSize(row) +
            DefaultCellHeight -
            scrollTop;
          if (this.hitTestButtonY(y, boundaryY, rowBtnH)) {
            const indices = this.findAdjacentHiddenRows(row, row);
            if (indices.length > 0) {
              return { axis: 'row', boundary: row, indices };
            }
          }
        }
      }
    }

    // Column button dimensions (horizontal pill, top-aligned)
    const colBtnW =
      HiddenBtnArrowSize * 2 + HiddenBtnArrowGap + HiddenBtnPadding * 2;
    const colBtnH = HiddenBtnArrowSize * 2 + HiddenBtnPadding * 2;
    const colBtnCy = colBtnH / 2 + HiddenBtnMargin;

    // Check column header area
    if (y < DefaultCellHeight && x > RowHeaderWidth) {
      const userHidden = sheet.getHiddenColumns();
      if (userHidden.size === 0) return null;

      // Is y within the button's vertical extent?
      const btnTop = colBtnCy - colBtnH / 2;
      const btnBottom = colBtnCy + colBtnH / 2;
      if (y < btnTop || y > btnBottom) return null;

      const inFrozenCols =
        freeze.frozenCols > 0 &&
        x < RowHeaderWidth + freeze.frozenWidth + freeze.gapX;
      const scrollLeft = inFrozenCols
        ? 0
        : scroll.left +
          this.colDim.getOffset(freeze.frozenCols + 1) -
          freeze.frozenWidth -
          freeze.gapX;

      const viewRange = this.viewRange;
      for (let col = viewRange[0].c; col <= viewRange[1].c + 1; col++) {
        if (hiddenBoundaryLeft(col, userHidden)) {
          const boundaryX =
            RowHeaderWidth + this.colDim.getOffset(col) - scrollLeft;
          if (this.hitTestButtonX(x, boundaryX, colBtnW)) {
            const indices = this.findAdjacentHiddenColumns(col, col);
            if (indices.length > 0) {
              return { axis: 'column', boundary: col, indices };
            }
          }
        }
        if (hiddenBoundaryRight(col, userHidden)) {
          const boundaryX =
            RowHeaderWidth +
            this.colDim.getOffset(col) +
            this.colDim.getSize(col) -
            scrollLeft;
          if (this.hitTestButtonX(x, boundaryX, colBtnW)) {
            const indices = this.findAdjacentHiddenColumns(col, col);
            if (indices.length > 0) {
              return { axis: 'column', boundary: col, indices };
            }
          }
        }
      }
    }

    return null;
  }

  private hitTestButtonY(mouseY: number, centerY: number, h: number): boolean {
    return mouseY >= centerY - h / 2 && mouseY <= centerY + h / 2;
  }

  private hitTestButtonX(mouseX: number, centerX: number, w: number): boolean {
    return mouseX >= centerX - w / 2 && mouseX <= centerX + w / 2;
  }

  /**
   * `detectFreezeHandle` checks if the mouse is over a freeze drag handle.
   * Returns 'row' or 'column' if hovering a handle, null otherwise.
   */
  private detectFreezeHandle(
    mouseX: number,
    mouseY: number,
  ): 'row' | 'column' | null {
    // The pointer is in CSS px; the headers, the dimension indexes and the
    // tolerances below are unzoomed sheet px (see `isInsideGrid`).
    const x = mouseX / this.zoom;
    const y = mouseY / this.zoom;
    const freeze = this.freezeState;
    const hasFrozen = freeze.frozenRows > 0 || freeze.frozenCols > 0;
    const t = FreezeHandleThickness;
    const pad = FreezeHandleHitArea / this.zoom;

    // Row handle — horizontal bar spanning row-header width
    const rowBarY =
      hasFrozen && freeze.frozenRows > 0
        ? DefaultCellHeight + freeze.frozenHeight + freeze.gapY / 2 - t / 2
        : DefaultCellHeight - t;

    if (
      x >= 0 &&
      x <= RowHeaderWidth &&
      y >= rowBarY - pad &&
      y <= rowBarY + t + pad
    ) {
      return 'row';
    }

    // Column handle — vertical bar spanning column-header height
    const colBarX =
      hasFrozen && freeze.frozenCols > 0
        ? RowHeaderWidth + freeze.frozenWidth + freeze.gapX / 2 - t / 2
        : RowHeaderWidth - t;

    if (
      x >= colBarX - pad &&
      x <= colBarX + t + pad &&
      y >= 0 &&
      y <= DefaultCellHeight
    ) {
      return 'column';
    }

    return null;
  }

  /**
   * `startFreezeDrag` begins a freeze handle drag operation.
   */
  private startFreezeDrag(
    axis: 'row' | 'column',
    startEvent: MouseEvent,
  ): void {
    const scrollContainer = this.gridContainer.getScrollContainer();
    scrollContainer.style.cursor = 'grabbing';

    const computeTarget = (e: MouseEvent): number => {
      const port = this.viewport;
      if (axis === 'row') {
        const moveY =
          e.target !== scrollContainer
            ? Math.max(0, Math.min(port.height, e.clientY - port.top))
            : e.offsetY;
        const zy = moveY / this.zoom;
        if (zy <= DefaultCellHeight) return 0;
        const absY = zy - DefaultCellHeight;
        const row = this.rowDim.findIndex(absY);
        // Snap to nearest row boundary
        const rowOffset = this.rowDim.getOffset(row);
        const rowMid = rowOffset + this.rowDim.getSize(row) / 2;
        return absY < rowMid ? Math.max(0, row - 1) : row;
      } else {
        const moveX =
          e.target !== scrollContainer
            ? Math.max(0, Math.min(port.width, e.clientX - port.left))
            : e.offsetX;
        const zx = moveX / this.zoom;
        if (zx <= RowHeaderWidth) return 0;
        const absX = zx - RowHeaderWidth;
        const col = this.colDim.findIndex(absX);
        // Snap to nearest column boundary
        const colOffset = this.colDim.getOffset(col);
        const colMid = colOffset + this.colDim.getSize(col) / 2;
        return absX < colMid ? Math.max(0, col - 1) : col;
      }
    };

    this.freezeDrag = { axis, targetIndex: computeTarget(startEvent) };
    this.renderOverlay();

    const onMove = (e: MouseEvent) => {
      const targetIndex = computeTarget(e);
      if (this.freezeDrag && this.freezeDrag.targetIndex !== targetIndex) {
        this.freezeDrag = { axis, targetIndex };
        this.renderOverlay();
      }
    };

    this.startMouseDragSession({
      onMove,
      onComplete: () => {
        const targetIndex = this.freezeDrag?.targetIndex ?? 0;
        const currentFreeze = this.sheet!.getFreezePane();
        if (axis === 'row') {
          this.setFreezePane(targetIndex, currentFreeze.frozenCols);
        } else {
          this.setFreezePane(currentFreeze.frozenRows, targetIndex);
        }
      },
      onCleanup: () => {
        scrollContainer.style.cursor = '';
        this.freezeDrag = null;
        this.freezeHandleHover = null;
        this.renderOverlay();
      },
    });
  }

  /**
   * `toRefFromMouse` converts mouse event coordinates to a cell Ref, accounting for freeze panes.
   */
  private toRefFromMouse(x: number, y: number): Ref {
    const zoom = this.zoom;
    const zx = x / zoom;
    const zy = y / zoom;
    const freeze = this.freezeState;
    if (freeze.frozenRows > 0 || freeze.frozenCols > 0) {
      return toRefWithFreeze(
        zx,
        zy,
        this.scroll,
        this.rowDim,
        this.colDim,
        freeze,
      );
    }
    return toRef(
      zx + this.scroll.left,
      zy + this.scroll.top,
      this.rowDim,
      this.colDim,
    );
  }

  /**
   * `toRowFromMouse` converts mouse Y coordinate to a row index, accounting for freeze panes.
   */
  private toRowFromMouse(mouseY: number): number {
    const y = mouseY / this.zoom;
    const freeze = this.freezeState;
    const inFrozenRows =
      freeze.frozenRows > 0 &&
      y < DefaultCellHeight + freeze.frozenHeight + freeze.gapY;
    const absY = inFrozenRows
      ? y - DefaultCellHeight
      : y -
        DefaultCellHeight -
        freeze.frozenHeight -
        freeze.gapY +
        this.rowDim.getOffset(freeze.frozenRows + 1) +
        this.scroll.top;
    return this.rowDim.findIndex(absY);
  }

  /**
   * `toColFromMouse` converts mouse X coordinate to a column index, accounting for freeze panes.
   */
  private toColFromMouse(mouseX: number): number {
    const x = mouseX / this.zoom;
    const freeze = this.freezeState;
    const inFrozenCols =
      freeze.frozenCols > 0 &&
      x < RowHeaderWidth + freeze.frozenWidth + freeze.gapX;
    const absX = inFrozenCols
      ? x - RowHeaderWidth
      : x -
        RowHeaderWidth -
        freeze.frozenWidth -
        freeze.gapX +
        this.colDim.getOffset(freeze.frozenCols + 1) +
        this.scroll.left;
    return this.colDim.findIndex(absX);
  }

  /**
   * `getAutofillSelectionRect` returns the on-screen rect for the current
   * cell selection (or active cell when no explicit range exists).
   */
  private getAutofillSelectionRect(range?: Range): BoundingRect | undefined {
    if (!this.sheet || this.sheet.getSelectionType() !== 'cell') {
      return undefined;
    }

    const currentRange = range || this.sheet.getRangeOrActiveCell();
    const start = toBoundingRectWithFreeze(
      currentRange[0],
      this.scroll,
      this.rowDim,
      this.colDim,
      this.freezeState,
    );
    const end = toBoundingRectWithFreeze(
      currentRange[1],
      this.scroll,
      this.rowDim,
      this.colDim,
      this.freezeState,
    );
    const left = Math.min(start.left, end.left);
    const top = Math.min(start.top, end.top);
    const right = Math.max(start.left + start.width, end.left + end.width);
    const bottom = Math.max(start.top + start.height, end.top + end.height);
    return {
      left,
      top,
      width: right - left,
      height: bottom - top,
    };
  }

  /**
   * `detectAutofillHandle` returns true when the pointer is over the fill handle.
   */
  private detectAutofillHandle(mouseX: number, mouseY: number): boolean {
    // A handle that is not drawn (`shouldShowAutofillHandle`) is not there to
    // press, and must not claim right-clicks for the selection either.
    if (this.readOnly || this.hideAutofillHandle) {
      return false;
    }
    if (!this.sheet || this.sheet.getSelectionType() !== 'cell') {
      return false;
    }

    const range = this.sheet.getRangeOrActiveCell();

    const rect = this.getAutofillSelectionRect(range);
    if (!rect) {
      return false;
    }
    if (this.isAutofillHandleHiddenByFreeze(range, rect)) {
      return false;
    }

    // The pointer is in CSS px; the headers, the dimension indexes and the
    // tolerances below are unzoomed sheet px (see `isInsideGrid`).
    const x = mouseX / this.zoom;
    const y = mouseY / this.zoom;
    const pad = AutofillHandleHitPadding / this.zoom;
    const handleLeft = rect.left + rect.width - AutofillHandleSize / 2;
    const handleTop = rect.top + rect.height - AutofillHandleSize / 2;
    return (
      x >= handleLeft - pad &&
      x <= handleLeft + AutofillHandleSize + pad &&
      y >= handleTop - pad &&
      y <= handleTop + AutofillHandleSize + pad
    );
  }

  /**
   * `detectCellEdge` returns true when the pointer is over the border of the
   * selected cell/range, excluding the bottom-right corner (autofill handle).
   */
  private detectCellEdge(mouseX: number, mouseY: number): boolean {
    if (this.readOnly) return false;
    if (!this.sheet || this.sheet.getSelectionType() !== 'cell') return false;

    const range = this.sheet.getRangeOrActiveCell();
    const rect = this.getAutofillSelectionRect(range);
    if (!rect) return false;

    // The pointer is in CSS px; the headers, the dimension indexes and the
    // tolerances below are unzoomed sheet px (see `isInsideGrid`).
    const x = mouseX / this.zoom;
    const y = mouseY / this.zoom;
    const t = CellEdgeHitThreshold / this.zoom;
    const left = rect.left;
    const top = rect.top;
    const right = rect.left + rect.width;
    const bottom = rect.top + rect.height;

    // Check if mouse is within the edge band of the selection rectangle
    const nearLeft = x >= left - t && x <= left + t;
    const nearRight = x >= right - t && x <= right + t;
    const nearTop = y >= top - t && y <= top + t;
    const nearBottom = y >= bottom - t && y <= bottom + t;

    const withinHorizontalBand = x >= left - t && x <= right + t;
    const withinVerticalBand = y >= top - t && y <= bottom + t;

    const onEdge =
      (nearTop && withinHorizontalBand) ||
      (nearBottom && withinHorizontalBand) ||
      (nearLeft && withinVerticalBand) ||
      (nearRight && withinVerticalBand);

    if (!onEdge) return false;

    // Exclude the bottom-right corner (autofill handle area)
    const handleSize = AutofillHandleSize + AutofillHandleHitPadding / this.zoom;
    if (x >= right - handleSize && y >= bottom - handleSize) {
      return false;
    }

    return true;
  }

  private shouldShowAutofillHandle(): boolean {
    if (this.hideAutofillHandle) return false;
    if (this.readOnly) return false;
    if (!this.sheet || this.sheet.getSelectionType() !== 'cell') return false;

    const range = this.sheet.getRangeOrActiveCell();
    const rect = this.getAutofillSelectionRect(range);
    if (!rect) return false;

    return !this.isAutofillHandleHiddenByFreeze(range, rect);
  }

  private isAutofillHandleHiddenByFreeze(
    range: Range,
    selectionRect: BoundingRect,
  ): boolean {
    const freeze = this.freezeState;
    if (freeze.frozenRows === 0 && freeze.frozenCols === 0) {
      return false;
    }

    const handleRow = Math.max(range[0].r, range[1].r);
    const handleCol = Math.max(range[0].c, range[1].c);
    const isScrollableQuadrantHandle =
      handleRow > freeze.frozenRows && handleCol > freeze.frozenCols;
    if (!isScrollableQuadrantHandle) {
      return false;
    }

    const handleLeft =
      selectionRect.left + selectionRect.width - AutofillHandleSize / 2;
    const handleTop =
      selectionRect.top + selectionRect.height - AutofillHandleSize / 2;
    const frozenBoundaryLeft =
      RowHeaderWidth + freeze.frozenWidth + freeze.gapX;
    const frozenBoundaryTop =
      DefaultCellHeight + freeze.frozenHeight + freeze.gapY;
    return handleLeft < frozenBoundaryLeft || handleTop < frozenBoundaryTop;
  }

  private clampClientPointToViewport(
    clientX: number,
    clientY: number,
  ): { x: number; y: number } {
    const port = this.viewport;
    return {
      x: Math.max(0, Math.min(port.width, clientX - port.left)),
      y: Math.max(0, Math.min(port.height, clientY - port.top)),
    };
  }

  private getAutoScrollSpeed(distanceOutside: number): number {
    const clamped = Math.min(
      AutoScrollDistanceForMaxSpeed,
      Math.max(0, distanceOutside),
    );
    const ratio = clamped / AutoScrollDistanceForMaxSpeed;
    return (
      AutoScrollMinSpeed + (AutoScrollMaxSpeed - AutoScrollMinSpeed) * ratio
    );
  }

  private getAutoScrollVelocity(
    clientPosition: number,
    minPosition: number,
    maxPosition: number,
  ): number {
    if (clientPosition < minPosition) {
      return -this.getAutoScrollSpeed(minPosition - clientPosition);
    }
    if (clientPosition > maxPosition) {
      return this.getAutoScrollSpeed(clientPosition - maxPosition);
    }
    return 0;
  }

  private handleMouseMove(e: MouseEvent): void {
    const scrollContainer = this.gridContainer.getScrollContainer();

    // While dragging with the primary mouse button, suppress resize hover guides
    // (unless we are actively resize-dragging, in which case keep the indicator).
    if ((e.buttons & 1) === 1) {
      if (!this.resizeDragging && this.resizeHover) {
        this.resizeHover = null;
        this.renderOverlay();
      }
      this.hoveredValidationCandidate = null;
      this.hideValidationTooltip();
      // A drag returns before the hover pass below, so the card has to be
      // dismissed here or it floats over the selection for the whole gesture.
      this.resetLinkHover();
      return;
    }

    // Data-validation violation tooltip (async cell read; self-guarded).
    void this.updateValidationTooltip(
      e.offsetX,
      e.offsetY,
      e.clientX,
      e.clientY,
    );

    // Hyperlink hover. Runs before the cursor cascade below because several of
    // those branches return early, and a card left open over the autofill
    // handle would outlive the pointer that opened it. Unlike the validation
    // tooltip this needs no cell read — the painter already recorded the spans.
    this.updateLinkHover(e.offsetX, e.offsetY);

    // Check freeze handle hover first (highest priority)
    const freezeHandle = this.detectFreezeHandle(e.offsetX, e.offsetY);
    if (freezeHandle !== this.freezeHandleHover) {
      this.freezeHandleHover = freezeHandle;
      this.render();
    }
    if (freezeHandle) {
      scrollContainer.style.cursor = 'grab';
      this.setFilterButtonHoverCol(null);
      this.setHiddenIndicatorHover(null);
      if (this.resizeHover) {
        this.resizeHover = null;
        this.renderOverlay();
      }
      return;
    }

    // Check hidden indicator hover (before resize — resize is meaningless
    // at a hidden boundary)
    const hiddenHit = this.detectHiddenIndicator(e.offsetX, e.offsetY);
    if (hiddenHit) {
      scrollContainer.style.cursor = 'pointer';
      this.setFilterButtonHoverCol(null);
      this.setHiddenIndicatorHover({
        axis: hiddenHit.axis,
        boundary: hiddenHit.boundary,
      });
      if (this.resizeHover) {
        this.resizeHover = null;
        this.renderOverlay();
      }
      return;
    }
    this.setHiddenIndicatorHover(null);

    const result = this.detectResizeEdge(e.offsetX, e.offsetY);
    const changed =
      result?.axis !== this.resizeHover?.axis ||
      result?.index !== this.resizeHover?.index;

    if (changed) {
      this.resizeHover = result;
    }

    if (result) {
      scrollContainer.style.cursor =
        result.axis === 'column' ? 'col-resize' : 'row-resize';
      this.setFilterButtonHoverCol(null);
    } else {
      if (this.detectAutofillHandle(e.offsetX, e.offsetY)) {
        scrollContainer.style.cursor = 'crosshair';
        this.setFilterButtonHoverCol(null);
        if (changed) {
          this.renderOverlay();
        }
        return;
      }

      // Check if hovering over cell selection edge → show move cursor
      if (this.detectCellEdge(e.offsetX, e.offsetY)) {
        scrollContainer.style.cursor = 'move';
        this.setFilterButtonHoverCol(null);
        if (changed) {
          this.renderOverlay();
        }
        return;
      }

      // Check if hovering over a selected header → show grab cursor
      const x = e.offsetX;
      const y = e.offsetY;
      const filterButtonCol = this.detectFilterButton(x, y);
      if (filterButtonCol !== null) {
        scrollContainer.style.cursor = 'pointer';
        this.setFilterButtonHoverCol(filterButtonCol);
        if (changed) {
          this.renderOverlay();
        }
        return;
      }
      this.setFilterButtonHoverCol(null);
      const selected = this.sheet?.getSelectedIndices();

      if (selected) {
        const isOverSelectedHeader =
          selected.axis === 'column'
            ? this.headerZoneAt(x, y) === 'column' &&
              (() => {
                const col = this.toColFromMouse(x);
                return col >= selected.from && col <= selected.to;
              })()
            : this.headerZoneAt(x, y) === 'row' &&
              (() => {
                const row = this.toRowFromMouse(y);
                return row >= selected.from && row <= selected.to;
              })();

        scrollContainer.style.cursor = isOverSelectedHeader ? 'grab' : '';
      } else {
        scrollContainer.style.cursor = '';
      }
    }

    // A hyperlink turns the pointer, but only where nothing else claimed the
    // cursor: a resize edge or a selection border is still the gesture the
    // user is closer to making.
    if (this.pointerOverLink && scrollContainer.style.cursor === '') {
      scrollContainer.style.cursor = 'pointer';
    }

    // Peer cursor hover detection
    const hoverY = e.offsetY;
    const hoverX = e.offsetX;
    let newHoveredPeer: string | null = null;

    if (this.isInsideGrid(hoverX, hoverY)) {
      const mouseRow = this.toRowFromMouse(hoverY);
      const mouseCol = this.toColFromMouse(hoverX);
      const presences = this.sheet!.getPresences();
      const rows = this.sheet!.getStore().getAxisIndex('row');
      const cols = this.sheet!.getStore().getAxisIndex('column');
      for (const { clientID, presence } of presences) {
        let ref: { r: number; c: number } | null = null;
        if (presence.selection) {
          ref = anchorToRef(presence.selection.activeCell, rows, cols);
        } else if (presence.activeCell) {
          try {
            ref = parseRef(presence.activeCell);
          } catch {
            /* skip */
          }
        }
        if (ref && ref.r === mouseRow && ref.c === mouseCol) {
          newHoveredPeer = clientID;
          break;
        }
      }
    }

    const peerHoverChanged = newHoveredPeer !== this.hoveredPeerClientID;
    if (peerHoverChanged) {
      this.hoveredPeerClientID = newHoveredPeer;
    }

    if (changed || peerHoverChanged) {
      this.renderOverlay();
    }
  }

  /**
   * `releaseLinkCardHover` forgets a hover the engine kept for the link card,
   * once the host has closed that card. The pointer left the grid into the
   * card and then went somewhere other than the grid, so no `mouseenter` will
   * clear it, and a repaint of the cell must not reopen a card nobody is
   * pointing at (`refreshLinkHoverAfterRender`). A no-op unless the hover is
   * being kept for the card, so a card closing while the pointer is already
   * over another cell leaves that cell's pending card alone.
   */
  public releaseLinkCardHover(): void {
    if (this.linkHoverKeptForCard) {
      this.forgetLinkHover();
    }
  }

  /**
   * `holdLinkCardHover` is called by the host when the pointer enters its link
   * card, with the cell the card belongs to. The pointer can reach the card
   * after the engine has already let the hover go — a mouse move in the gap
   * between the cell and the card lands on a cell with no links — or while a
   * different cell's card is pending; either way the hover becomes the card's
   * cell again, so a scroll or an edit to that cell still closes or refreshes
   * the card while the pointer rests in it.
   */
  public holdLinkCardHover(info: LinkHoverInfo): void {
    this.forgetLinkHover();
    this.hoveredLinkSref = info.sref;
    this.hoveredLinkUrls = [...info.urls];
    this.linkHoverKeptForCard = true;
  }

  private handleScrollContainerMouseEnter(e: MouseEvent): void {
    if (isInLinkCard(e.relatedTarget)) {
      // The hover stays kept for the card until the pointer reaches a link
      // cell (`updateLinkHover`), so a close that fires first can release it.
      this.returningFromLinkCard = true;
      return;
    }
    // Coming in from anywhere else. If the pointer last left through the card
    // and then out of it, the hover it kept is stale: the host has closed that
    // card on the card's own `pointerleave`. Forget it quietly, so the cell
    // opens a fresh card instead of comparing equal to the old one.
    this.forgetLinkHover();
  }

  private handleScrollContainerMouseLeave(e: MouseEvent): void {
    this.hoveredValidationCandidate = null;
    this.hideValidationTooltip();
    // Into the link card is not away from the cell: keep the hover, so a
    // scroll or an edit to the cell can still close or refresh the card while
    // the pointer rests in it (#1124).
    this.returningFromLinkCard = false;
    if (isInLinkCard(e.relatedTarget)) {
      this.linkHoverKeptForCard = this.hoveredLinkSref !== null;
    } else {
      this.resetLinkHover();
    }
    const hadPeerHover = this.hoveredPeerClientID !== null;
    if (hadPeerHover) {
      this.hoveredPeerClientID = null;
    }
    const scrollContainer = this.gridContainer.getScrollContainer();
    scrollContainer.style.cursor = '';

    const changed =
      hadPeerHover ||
      this.filterButtonHoverCol !== null ||
      this.resizeHover !== null ||
      this.freezeHandleHover !== null ||
      this.hiddenIndicatorHover !== null;

    this.filterButtonHoverCol = null;
    this.resizeHover = null;
    this.freezeHandleHover = null;
    this.hiddenIndicatorHover = null;

    if (changed) {
      this.render();
    }
  }

  private setFilterButtonHoverCol(col: number | null): void {
    if (this.filterButtonHoverCol === col) {
      return;
    }
    this.filterButtonHoverCol = col;
    this.render();
  }

  private setHiddenIndicatorHover(
    hover: { axis: 'row' | 'column'; boundary: number } | null,
  ): void {
    if (
      this.hiddenIndicatorHover?.axis === hover?.axis &&
      this.hiddenIndicatorHover?.boundary === hover?.boundary
    ) {
      return;
    }
    this.hiddenIndicatorHover = hover;
    this.render();
  }

  /**
   * `offerReference` offers the cell or header at a client point to the
   * external editor, and returns whether it took it into a formula. The
   * selection must then stay where it is.
   */
  public offerReference(clientX: number, clientY: number): boolean {
    const { x, y } = this.clampClientPointToViewport(clientX, clientY);
    return this.offerReferenceAt(x, y);
  }

  private offerReferenceAt(x: number, y: number): boolean {
    if (!this.externalEditor) return false;
    const zone = this.headerZoneAt(x, y);
    if (zone === 'corner') return false;
    const ref = this.toRefFromMouse(x, y);
    let reference = toSref(ref);
    if (zone === 'column') {
      reference = `${toColumnLabel(ref.c)}:${toColumnLabel(ref.c)}`;
    } else if (zone === 'row') {
      reference = `${ref.r}:${ref.r}`;
    }
    return this.externalEditor.insertReference(reference);
  }

  private async handleMouseDown(e: MouseEvent) {
    // A click ends any Tab run, wherever it lands.
    this.tabRun = null;

    // Check for freeze handle first (highest priority)
    const freezeHandle = this.detectFreezeHandle(e.offsetX, e.offsetY);
    if (freezeHandle && !this.readOnly) {
      e.preventDefault();
      this.startFreezeDrag(freezeHandle, e);
      return;
    }

    // Check for hidden indicator click (before resize — resize is meaningless
    // at a hidden boundary)
    const hiddenHit = this.detectHiddenIndicator(e.offsetX, e.offsetY);
    if (hiddenHit && !this.readOnly) {
      e.preventDefault();
      if (hiddenHit.axis === 'row') {
        this.sheet!.showRows(hiddenHit.indices).then(() => this.render());
      } else {
        this.sheet!.showColumns(hiddenHit.indices).then(() => this.render());
      }
      return;
    }

    // Check for resize edge
    const resizeEdge = this.detectResizeEdge(e.offsetX, e.offsetY);
    if (resizeEdge && !this.readOnly) {
      e.preventDefault();
      this.startResize(resizeEdge.axis, resizeEdge.index, e);
      return;
    }

    const x = e.offsetX;
    const y = e.offsetY;

    const filterButtonCol = this.detectFilterButton(x, y);
    if (filterButtonCol !== null) {
      e.preventDefault();
      await this.finishEditing();
      await this.showFilterPanel(filterButtonCol);
      return;
    }

    if (this.externalEditor && e.button === 0 && this.offerReferenceAt(x, y)) {
      // Leaves focus, and with it the keyboard, in the external editor.
      e.preventDefault();
      return;
    }

    // Opening a hyperlink.
    //
    // An editor clicks cells to select them all day, so they need the modifier
    // Docs uses. A read-only *viewer* has no such conflict — and no reason to
    // guess a modifier either, which is how a share-linked document ends up
    // with links nobody can open — so a plain click opens it for them, on the
    // hosts that asked for it with `openLinksOnClick`. A read-only result grid
    // did not, and keeps its click for selecting cells.
    //
    // The span under the pointer decides which URL, so a cell holding a
    // release note and a PR link opens the one that was clicked. No cell read
    // is needed: the painter recorded the URL along with the box.
    //
    // `e.detail === 1` keeps a double-click from opening the same URL twice:
    // this runs on mousedown, and the second press of a double-click would
    // otherwise take the branch again.
    if (
      e.button === 0 &&
      e.detail === 1 &&
      ((this.readOnly && this.openLinksOnClick) || e.ctrlKey || e.metaKey) &&
      this.isInsideGrid(x, y)
    ) {
      const link = this.linkAtMouse(x, y);
      if (link) {
        e.preventDefault();
        this.resetLinkHover();
        window.open(link.url, '_blank', 'noopener,noreferrer');
        return;
      }
    }

    // Checkbox toggle: left-click on the checkbox glyph selects the cell and
    // flips its value. A click elsewhere in the cell falls through to normal
    // selection (so a checkbox cell can be selected without toggling).
    // Right-click and read-only viewers also fall through.
    if (
      e.button === 0 &&
      !this.readOnly &&
      this.isInsideGrid(x, y)
    ) {
      const ref = this.toRefFromMouse(x, y);
      const dvRule = this.sheet?.getDataValidationAt(ref);
      if (dvRule && dvRule.kind === 'checkbox') {
        const box = this.getCheckboxHitRect(ref);
        if (
          box &&
          x >= box.left &&
          x <= box.left + box.size &&
          y >= box.top &&
          y <= box.top + box.size
        ) {
          e.preventDefault();
          await this.finishEditing();
          this.sheet!.selectStart(ref);
          await this.sheet!.toggleCheckboxAt(ref);
          this.render();
          return;
        }
        // Inside a checkbox cell but outside the glyph → normal selection.
      } else if (dvRule && dvRule.kind === 'list') {
        // Dropdown arrow: click the arrow to open the option picker. A click
        // elsewhere in the cell falls through to normal selection.
        const box = this.getListArrowHitRect(ref);
        if (
          box &&
          x >= box.left &&
          x <= box.left + box.size &&
          y >= box.top &&
          y <= box.top + box.size
        ) {
          e.preventDefault();
          await this.finishEditing();
          this.sheet!.selectStart(ref);
          this.render();
          await this.showListPopover(ref);
          return;
        }
      }
    }

    // Handle corner button click (select all)
    const zone = this.headerZoneAt(x, y);
    const isCorner = zone === 'corner';
    if (isCorner) {
      e.preventDefault();
      await this.finishEditing();
      this.sheet!.selectAllCells();
      this.render();
      return;
    }

    const isColumnHeader = zone === 'column';
    const isRowHeader = zone === 'row';

    // Handle column header click
    if (isColumnHeader) {
      e.preventDefault();

      // Formula range mode: a column header inserts a whole-column ref (A:A; drag A:C)
      if (this.isInFormulaRangeMode()) {
        const anchorCol = this.toColFromMouse(x);
        if (anchorCol < 1) return;
        this.activeFormulaInput = this.cellInput.isFocused()
          ? 'cellInput'
          : 'formulaBar';
        this.formulaRefInsertPos = null;
        this.insertWholeColumnRef(anchorCol, anchorCol);

        this.beginNativeSelectionBlock();
        this.startMouseDragSession({
          onMove: (ev: MouseEvent) => {
            const { x: mx } = this.clampClientPointToViewport(ev.clientX, 0);
            const c2 = this.toColFromMouse(mx);
            if (c2 >= 1) this.insertWholeColumnRef(anchorCol, c2);
          },
          onComplete: () => {
            if (this.activeFormulaInput === 'cellInput') {
              this.cellInput.getInput().focus();
            } else if (this.activeFormulaInput === 'formulaBar') {
              this.formulaBar.getFormulaInput().focus();
            }
          },
          onCleanup: () => {
            this.endNativeSelectionBlock();
            this.formulaRefInsertPos = null;
          },
        });
        return;
      }

      await this.finishEditing();
      const col = this.toColFromMouse(x);
      if (col < 1) return;

      // Shift+click extends column selection from active cell's column
      if (e.shiftKey) {
        this.sheet!.selectColumnRange(this.sheet!.getActiveCell().c, col);
        this.render();
        return;
      }

      // Check if clicking on already-selected column header
      const selected = this.sheet!.getSelectedIndices();
      const withinColumnSelection =
        selected &&
        selected.axis === 'column' &&
        col >= selected.from &&
        col <= selected.to;

      // Right-click inside selected columns → preserve selection, let
      // contextmenu event handle the rest
      if (e.button === 2 && withinColumnSelection) {
        return;
      }

      // Left-click on already-selected column header → start drag-move
      if (!this.readOnly && withinColumnSelection) {
        this.startDragMove(
          'column',
          selected!.from,
          selected!.to - selected!.from + 1,
          e,
        );
        return;
      }

      this.sheet!.selectColumn(col);
      this.render();

      const startCol = col;
      let endCol = col;
      let lastClientX = e.clientX;
      let frameId: number | null = null;
      let lastFrameTime: number | null = null;

      const updateSelection = () => {
        const { x } = this.clampClientPointToViewport(lastClientX, 0);
        const nextEndCol = this.toColFromMouse(x);
        if (nextEndCol >= 1 && nextEndCol !== endCol) {
          endCol = nextEndCol;
          this.sheet!.selectColumnRange(startCol, endCol);
        }
      };

      const stopAutoScroll = () => {
        if (frameId !== null) {
          cancelAnimationFrame(frameId);
          frameId = null;
        }
        lastFrameTime = null;
      };

      const stepAutoScroll = (now: number) => {
        const port = this.viewport;
        const velocityX = this.getAutoScrollVelocity(
          lastClientX,
          port.left,
          port.left + port.width,
        );
        if (velocityX === 0) {
          frameId = null;
          lastFrameTime = null;
          return;
        }

        const dt = Math.min(
          50,
          lastFrameTime === null ? 16 : now - lastFrameTime,
        );
        lastFrameTime = now;
        this.gridContainer.scrollBy((velocityX * dt) / 1000, 0);
        updateSelection();
        this.render();
        frameId = requestAnimationFrame(stepAutoScroll);
      };

      const startAutoScroll = () => {
        if (frameId === null) {
          frameId = requestAnimationFrame(stepAutoScroll);
        }
      };

      const onMove = (e: MouseEvent) => {
        lastClientX = e.clientX;
        updateSelection();
        this.render();

        const port = this.viewport;
        const velocityX = this.getAutoScrollVelocity(
          lastClientX,
          port.left,
          port.left + port.width,
        );
        if (velocityX === 0) {
          stopAutoScroll();
        } else {
          startAutoScroll();
        }
      };
      this.beginNativeSelectionBlock();
      this.startMouseDragSession({
        onMove,
        onCleanup: () => {
          stopAutoScroll();
          this.endNativeSelectionBlock();
        },
      });
      return;
    }

    // Handle row header click
    if (isRowHeader) {
      e.preventDefault();

      // Formula range mode: a row header inserts a whole-row ref (1:1; drag 1:3)
      if (this.isInFormulaRangeMode()) {
        const anchorRow = this.toRowFromMouse(y);
        if (anchorRow < 1) return;
        this.activeFormulaInput = this.cellInput.isFocused()
          ? 'cellInput'
          : 'formulaBar';
        this.formulaRefInsertPos = null;
        this.insertWholeRowRef(anchorRow, anchorRow);

        this.beginNativeSelectionBlock();
        this.startMouseDragSession({
          onMove: (ev: MouseEvent) => {
            const { y: my } = this.clampClientPointToViewport(0, ev.clientY);
            const r2 = this.toRowFromMouse(my);
            if (r2 >= 1) this.insertWholeRowRef(anchorRow, r2);
          },
          onComplete: () => {
            if (this.activeFormulaInput === 'cellInput') {
              this.cellInput.getInput().focus();
            } else if (this.activeFormulaInput === 'formulaBar') {
              this.formulaBar.getFormulaInput().focus();
            }
          },
          onCleanup: () => {
            this.endNativeSelectionBlock();
            this.formulaRefInsertPos = null;
          },
        });
        return;
      }

      await this.finishEditing();
      const row = this.toRowFromMouse(y);
      if (row < 1) return;

      // Shift+click extends row selection from active cell's row
      if (e.shiftKey) {
        this.sheet!.selectRowRange(this.sheet!.getActiveCell().r, row);
        this.render();
        return;
      }

      // Check if clicking on already-selected row header
      const selectedRow = this.sheet!.getSelectedIndices();
      const withinRowSelection =
        selectedRow &&
        selectedRow.axis === 'row' &&
        row >= selectedRow.from &&
        row <= selectedRow.to;

      // Right-click inside selected rows → preserve selection, let
      // contextmenu event handle the rest
      if (e.button === 2 && withinRowSelection) {
        return;
      }

      // Left-click on already-selected row header → start drag-move
      if (!this.readOnly && withinRowSelection) {
        this.startDragMove(
          'row',
          selectedRow!.from,
          selectedRow!.to - selectedRow!.from + 1,
          e,
        );
        return;
      }

      this.sheet!.selectRow(row);
      this.render();

      const startRow = row;
      let endRow = row;
      let lastClientY = e.clientY;
      let frameId: number | null = null;
      let lastFrameTime: number | null = null;

      const updateSelection = () => {
        const { y } = this.clampClientPointToViewport(0, lastClientY);
        const nextEndRow = this.toRowFromMouse(y);
        if (nextEndRow >= 1 && nextEndRow !== endRow) {
          endRow = nextEndRow;
          this.sheet!.selectRowRange(startRow, endRow);
        }
      };

      const stopAutoScroll = () => {
        if (frameId !== null) {
          cancelAnimationFrame(frameId);
          frameId = null;
        }
        lastFrameTime = null;
      };

      const stepAutoScroll = (now: number) => {
        const port = this.viewport;
        const velocityY = this.getAutoScrollVelocity(
          lastClientY,
          port.top,
          port.top + port.height,
        );
        if (velocityY === 0) {
          frameId = null;
          lastFrameTime = null;
          return;
        }

        const dt = Math.min(
          50,
          lastFrameTime === null ? 16 : now - lastFrameTime,
        );
        lastFrameTime = now;
        this.gridContainer.scrollBy(0, (velocityY * dt) / 1000);
        updateSelection();
        this.render();
        frameId = requestAnimationFrame(stepAutoScroll);
      };

      const startAutoScroll = () => {
        if (frameId === null) {
          frameId = requestAnimationFrame(stepAutoScroll);
        }
      };

      const onMove = (e: MouseEvent) => {
        lastClientY = e.clientY;
        updateSelection();
        this.render();

        const port = this.viewport;
        const velocityY = this.getAutoScrollVelocity(
          lastClientY,
          port.top,
          port.top + port.height,
        );
        if (velocityY === 0) {
          stopAutoScroll();
        } else {
          startAutoScroll();
        }
      };
      this.beginNativeSelectionBlock();
      this.startMouseDragSession({
        onMove,
        onCleanup: () => {
          stopAutoScroll();
          this.endNativeSelectionBlock();
        },
      });
      return;
    }

    // Formula range mode: clicking on grid inserts a cell reference
    if (this.isInFormulaRangeMode()) {
      e.preventDefault();
      const clickedRef = this.toRefFromMouse(e.offsetX, e.offsetY);
      this.activeFormulaInput = this.cellInput.isFocused()
        ? 'cellInput'
        : 'formulaBar';

      if (e.shiftKey && this.formulaRangeAnchor) {
        // Shift+click: extend the last reference to a range
        const startRef: Ref = {
          r: Math.min(this.formulaRangeAnchor.r, clickedRef.r),
          c: Math.min(this.formulaRangeAnchor.c, clickedRef.c),
        };
        const endRef: Ref = {
          r: Math.max(this.formulaRangeAnchor.r, clickedRef.r),
          c: Math.max(this.formulaRangeAnchor.c, clickedRef.c),
        };
        this.insertReferenceAtCursor(startRef, endRef);
      } else {
        // Normal click: insert a new single-cell reference
        this.formulaRangeAnchor = clickedRef;
        this.formulaRefInsertPos = null;
        this.insertReferenceAtCursor(clickedRef);
      }

      const scrollContainer = this.gridContainer.getScrollContainer();
      const onMove = (e: MouseEvent) => {
        const port = this.viewport;
        const moveX =
          e.target !== scrollContainer
            ? Math.max(0, Math.min(port.width, e.clientX - port.left))
            : e.offsetX;
        const moveY =
          e.target !== scrollContainer
            ? Math.max(0, Math.min(port.height, e.clientY - port.top))
            : e.offsetY;
        const endRef = this.toRefFromMouse(moveX, moveY);
        // Normalize range so start <= end
        const startRef: Ref = {
          r: Math.min(this.formulaRangeAnchor!.r, endRef.r),
          c: Math.min(this.formulaRangeAnchor!.c, endRef.c),
        };
        const rangeEnd: Ref = {
          r: Math.max(this.formulaRangeAnchor!.r, endRef.r),
          c: Math.max(this.formulaRangeAnchor!.c, endRef.c),
        };
        this.insertReferenceAtCursor(startRef, rangeEnd);
      };

      this.beginNativeSelectionBlock();
      this.startMouseDragSession({
        onMove,
        onComplete: () => {
          this.scrollIntoView();
          this.updateCellInputPosition();
          // Refocus the active input
          if (this.activeFormulaInput === 'cellInput') {
            this.cellInput.getInput().focus();
          } else if (this.activeFormulaInput === 'formulaBar') {
            this.formulaBar.getFormulaInput().focus();
          }
        },
        onCleanup: () => {
          this.endNativeSelectionBlock();
          this.formulaRefInsertPos = null;
        },
      });
      return;
    }

    if (e.button === 0 && this.detectCellEdge(e.offsetX, e.offsetY)) {
      e.preventDefault();
      await this.finishEditing();
      this.startCellDragMove(e);
      return;
    }

    if (e.button === 0 && this.detectAutofillHandle(e.offsetX, e.offsetY)) {
      e.preventDefault();
      await this.finishEditing();
      this.startAutofillDrag(e);
      return;
    }

    await this.finishEditing();

    // Shift+click extends selection from active cell to clicked cell
    if (e.shiftKey) {
      const ref = this.toRefFromMouse(e.offsetX, e.offsetY);
      this.sheet!.selectEnd(ref);
      this.render();
      return;
    }

    // Right-click inside existing selection → preserve selection, let
    // contextmenu event handle the rest
    if (e.button === 2) {
      const clickedRef = this.toRefFromMouse(e.offsetX, e.offsetY);
      const currentRange = this.sheet!.getRangeOrActiveCell();
      if (
        inRange(clickedRef, currentRange) ||
        this.isOverSelectionEdge(e.offsetX, e.offsetY)
      ) {
        return;
      }
    }

    // Ctrl/Cmd+click adds a new selection range (multi-select)
    const isMultiSelect = e.ctrlKey || e.metaKey;
    if (isMultiSelect) {
      this.sheet!.addSelection(this.toRefFromMouse(e.offsetX, e.offsetY));
    } else {
      this.sheet!.selectStart(this.toRefFromMouse(e.offsetX, e.offsetY));
    }
    this.render();

    let lastClientX = e.clientX;
    let lastClientY = e.clientY;
    let frameId: number | null = null;
    let lastFrameTime: number | null = null;

    const updateSelection = () => {
      const { x, y } = this.clampClientPointToViewport(
        lastClientX,
        lastClientY,
      );
      if (isMultiSelect) {
        this.sheet!.addSelectionEnd(this.toRefFromMouse(x, y));
      } else {
        this.sheet!.selectEnd(this.toRefFromMouse(x, y));
      }
    };

    const stopAutoScroll = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      lastFrameTime = null;
    };

    const stepAutoScroll = (now: number) => {
      const port = this.viewport;
      const velocityX = this.getAutoScrollVelocity(
        lastClientX,
        port.left,
        port.left + port.width,
      );
      const velocityY = this.getAutoScrollVelocity(
        lastClientY,
        port.top,
        port.top + port.height,
      );

      if (velocityX === 0 && velocityY === 0) {
        frameId = null;
        lastFrameTime = null;
        return;
      }

      const dt = Math.min(
        50,
        lastFrameTime === null ? 16 : now - lastFrameTime,
      );
      lastFrameTime = now;
      this.gridContainer.scrollBy(
        (velocityX * dt) / 1000,
        (velocityY * dt) / 1000,
      );
      updateSelection();
      this.render();
      frameId = requestAnimationFrame(stepAutoScroll);
    };

    const startAutoScroll = () => {
      if (frameId === null) {
        frameId = requestAnimationFrame(stepAutoScroll);
      }
    };

    const onMove = (e: MouseEvent) => {
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      updateSelection();
      this.renderOverlay();

      const port = this.viewport;
      const velocityX = this.getAutoScrollVelocity(
        lastClientX,
        port.left,
        port.left + port.width,
      );
      const velocityY = this.getAutoScrollVelocity(
        lastClientY,
        port.top,
        port.top + port.height,
      );
      if (velocityX === 0 && velocityY === 0) {
        stopAutoScroll();
      } else {
        startAutoScroll();
      }
    };

    this.beginNativeSelectionBlock();
    this.startMouseDragSession({
      onMove,
      onComplete: () => {
        // Finalize drag selection with a full render so toolbar listeners
        // subscribed via onSelectionChange receive the updated range state.
        this.render();
        this.primeCellInputForSelection();
      },
      onCleanup: () => {
        stopAutoScroll();
        this.endNativeSelectionBlock();
      },
    });
  }

  /**
   * `startAutofillDrag` begins drag-fill from the current selection handle.
   *
   * The handle's hit area reaches into the neighbouring cells, so the fill
   * only engages once the pointer passes `CellDragThreshold`; a click on
   * the handle fills nothing.
   */
  private startAutofillDrag(startEvent: MouseEvent): void {
    const startClientX = startEvent.clientX;
    const startClientY = startEvent.clientY;
    const { travel: travelFrom } = this.beginSheetTravel(
      startClientX,
      startClientY,
    );
    const sourceRange = this.sheet!.getRangeOrActiveCell();
    const anchor: Ref = {
      r: Math.max(sourceRange[0].r, sourceRange[1].r),
      c: Math.max(sourceRange[0].c, sourceRange[1].c),
    };
    const carried = cellCornerInset(
      anchor,
      AutofillHandleSize / 2 + AutofillHandleHitPadding,
      this.rowDim,
      this.colDim,
    );
    let dragging = false;

    let lastClientX = startClientX;
    let lastClientY = startClientY;
    let frameId: number | null = null;
    let lastFrameTime: number | null = null;

    // Where the handle's corner has been carried (see `carryPoint`).
    const fillTarget = (): Ref =>
      carryPoint(
        anchor,
        carried,
        travelFrom(lastClientX, lastClientY),
        this.rowDim,
        this.colDim,
      );

    const updatePreview = () => {
      const target = fillTarget();
      this.autofillPreview = this.sheet!.getAutofillPreviewRange(target);
      this.renderOverlay();
    };

    const stopAutoScroll = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      lastFrameTime = null;
    };

    const stepAutoScroll = (now: number) => {
      const velocity = this.dragAutoScrollVelocity(lastClientX, lastClientY);

      if (velocity.x === 0 && velocity.y === 0) {
        frameId = null;
        lastFrameTime = null;
        return;
      }

      const dt = Math.min(
        50,
        lastFrameTime === null ? 16 : now - lastFrameTime,
      );
      lastFrameTime = now;
      this.gridContainer.scrollBy(
        (velocity.x * dt) / 1000,
        (velocity.y * dt) / 1000,
      );
      updatePreview();
      frameId = requestAnimationFrame(stepAutoScroll);
    };

    const startAutoScroll = () => {
      if (frameId === null) {
        frameId = requestAnimationFrame(stepAutoScroll);
      }
    };

    const onMove = (e: MouseEvent) => {
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (!dragging) {
        if (
          !exceedsCellDragThreshold(
            startClientX,
            startClientY,
            lastClientX,
            lastClientY,
          )
        ) {
          return;
        }
        dragging = true;
      }
      updatePreview();

      const velocity = this.dragAutoScrollVelocity(lastClientX, lastClientY);
      if (velocity.x === 0 && velocity.y === 0) {
        stopAutoScroll();
      } else {
        startAutoScroll();
      }
    };

    this.beginNativeSelectionBlock();
    this.startMouseDragSession({
      onMove,
      onComplete: () => {
        if (!dragging) return;
        const target = fillTarget();
        const sheet = this.sheet!;
        void (async () => {
          const changed = await sheet.autofill(target);
          this.autofillPreview = undefined;
          if (!this.sheet) return;
          if (changed) {
            this.render();
          } else {
            this.renderOverlay();
          }
        })();
      },
      onCleanup: () => {
        stopAutoScroll();
        this.endNativeSelectionBlock();
        this.autofillPreview = undefined;
        if (this.sheet) {
          this.renderOverlay();
        }
      },
    });
  }

  /**
   * `beginSheetTravel` returns the sheet point under a press at (`clientX`,
   * `clientY`) and a function measuring how far the pointer has moved since,
   * in sheet pixels: the difference between the sheet point under the
   * pointer now and the one under the press. Both go through `toSheetPointFromMouse`, so the travel
   * carries the scroll since the press (an auto-scrolling drag takes its
   * point along with the grid) and is measured per pane — a pointer held
   * still inside a frozen quadrant has travelled nothing however far the
   * scrollable one has scrolled under it.
   */
  private beginSheetTravel(
    clientX: number,
    clientY: number,
  ): { origin: Point; travel: (clientX: number, clientY: number) => Point } {
    const start = this.clampClientPointToViewport(clientX, clientY);
    const origin = this.toSheetPointFromMouse(start.x, start.y);
    return {
      origin,
      travel: (x, y) => {
        const now = this.clampClientPointToViewport(x, y);
        const point = this.toSheetPointFromMouse(now.x, now.y);
        return { x: point.x - origin.x, y: point.y - origin.y };
      },
    };
  }

  /**
   * `toSheetPointFromMouse` converts viewport coordinates to the absolute
   * sheet-space point under them, with the mapping `toRefFromMouse` resolves
   * a cell through: a frozen quadrant takes no scroll term, the scrollable
   * one takes both the scroll and the frozen pane's own extent and gap. With
   * no freeze every one of those terms is zero and it is the plain
   * `x / zoom - header + scroll` of `toRef`.
   */
  private toSheetPointFromMouse(x: number, y: number): Point {
    const zoom = this.zoom;
    const zx = x / zoom;
    const zy = y / zoom;
    const freeze = this.freezeState;
    const { cols: inFrozenCols, rows: inFrozenRows } = this.inFrozenPanes(x, y);
    return {
      x: inFrozenCols
        ? zx - RowHeaderWidth
        : zx -
          RowHeaderWidth -
          freeze.frozenWidth -
          freeze.gapX +
          this.colDim.getOffset(freeze.frozenCols + 1) +
          this.scroll.left,
      y: inFrozenRows
        ? zy - DefaultCellHeight
        : zy -
          DefaultCellHeight -
          freeze.frozenHeight -
          freeze.gapY +
          this.rowDim.getOffset(freeze.frozenRows + 1) +
          this.scroll.top,
    };
  }

  /**
   * `inFrozenPanes` reports, for a viewport-space point, whether it lies in
   * the frozen column band and whether in the frozen row band. It is the one
   * quadrant test `toSheetPointFromMouse` and `dragAutoScrollVelocity` share,
   * so the point a drag is carried to and the scrolling that carries it
   * cannot disagree about which pane the pointer is in.
   */
  private inFrozenPanes(x: number, y: number): { cols: boolean; rows: boolean } {
    const freeze = this.freezeState;
    const zoom = this.zoom;
    return {
      cols:
        freeze.frozenCols > 0 &&
        x / zoom < RowHeaderWidth + freeze.frozenWidth + freeze.gapX,
      rows:
        freeze.frozenRows > 0 &&
        y / zoom < DefaultCellHeight + freeze.frozenHeight + freeze.gapY,
    };
  }

  /**
   * `dragAutoScrollVelocity` returns the auto-scroll velocity for a drag
   * whose target is carried by `beginSheetTravel`.
   *
   * An axis whose clamped pointer sits in a frozen band is held at zero.
   * Travel there is measured against the frozen pane, which no scroll moves,
   * so scrolling would never advance the target: the grid would fly past
   * underneath a preview standing still, for as long as the button was held.
   */
  private dragAutoScrollVelocity(clientX: number, clientY: number): Point {
    const port = this.viewport;
    const point = this.clampClientPointToViewport(clientX, clientY);
    const frozen = this.inFrozenPanes(point.x, point.y);
    return {
      x: frozen.cols
        ? 0
        : this.getAutoScrollVelocity(
            clientX,
            port.left,
            port.left + port.width,
          ),
      y: frozen.rows
        ? 0
        : this.getAutoScrollVelocity(clientY, port.top, port.top + port.height),
    };
  }

  /**
   * `startCellDragMove` begins a drag-to-move operation for the selected cell range.
   * Dragging from the edge of a cell selection moves the cell data to the drop location.
   *
   * The move only engages once the pointer passes `CellDragThreshold`;
   * a press released before that changes nothing.
   */
  private startCellDragMove(startEvent: MouseEvent): void {
    const scrollContainer = this.gridContainer.getScrollContainer();
    scrollContainer.style.cursor = 'move';

    const sourceRange = this.sheet!.getRangeOrActiveCell();
    const srcRows = Math.abs(sourceRange[1].r - sourceRange[0].r) + 1;
    const srcCols = Math.abs(sourceRange[1].c - sourceRange[0].c) + 1;

    const startClientX = startEvent.clientX;
    const startClientY = startEvent.clientY;
    const { origin: grab, travel: travelFrom } = this.beginSheetTravel(
      startClientX,
      startClientY,
    );
    let dragging = false;

    let lastClientX = startClientX;
    let lastClientY = startClientY;
    let frameId: number | null = null;
    let lastFrameTime: number | null = null;

    // Where the grabbed point has carried the range (see `carryRange`).
    const destination = (): Ref =>
      carryRange(
        sourceRange,
        grab,
        // The hit band is in CSS pixels; the clamp is in sheet pixels.
        CellEdgeHitThreshold / this.zoom,
        travelFrom(lastClientX, lastClientY),
        this.rowDim,
        this.colDim,
      );

    const updatePreview = () => {
      const target = destination();
      // The preview range is the destination rectangle with the same dimensions
      const endRef: Ref = {
        r: target.r + srcRows - 1,
        c: target.c + srcCols - 1,
      };
      this.cellDragMovePreview = [target, endRef];
      this.renderOverlay();
    };

    const stopAutoScroll = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      lastFrameTime = null;
    };

    const stepAutoScroll = (now: number) => {
      const velocity = this.dragAutoScrollVelocity(lastClientX, lastClientY);

      if (velocity.x === 0 && velocity.y === 0) {
        frameId = null;
        lastFrameTime = null;
        return;
      }

      const dt = Math.min(
        50,
        lastFrameTime === null ? 16 : now - lastFrameTime,
      );
      lastFrameTime = now;
      this.gridContainer.scrollBy(
        (velocity.x * dt) / 1000,
        (velocity.y * dt) / 1000,
      );
      updatePreview();
      frameId = requestAnimationFrame(stepAutoScroll);
    };

    const startAutoScroll = () => {
      if (frameId === null) {
        frameId = requestAnimationFrame(stepAutoScroll);
      }
    };

    const onMove = (e: MouseEvent) => {
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (!dragging) {
        if (
          !exceedsCellDragThreshold(
            startClientX,
            startClientY,
            lastClientX,
            lastClientY,
          )
        ) {
          return;
        }
        dragging = true;
      }
      updatePreview();

      const velocity = this.dragAutoScrollVelocity(lastClientX, lastClientY);
      if (velocity.x === 0 && velocity.y === 0) {
        stopAutoScroll();
      } else {
        startAutoScroll();
      }
    };

    this.beginNativeSelectionBlock();
    this.startMouseDragSession({
      onMove,
      onComplete: () => {
        // A press released before the threshold moves nothing and leaves
        // the selection alone, as in Excel: the border is a grab handle (the
        // `move` cursor says so), and the cell under its outer half is not
        // the one the user was aiming at.
        if (!dragging) return;

        const target = destination();
        const sheet = this.sheet!;

        // No-op if dropped back on itself
        const sr = sourceRange;
        const minR = Math.min(sr[0].r, sr[1].r);
        const minC = Math.min(sr[0].c, sr[1].c);
        if (target.r === minR && target.c === minC) {
          this.cellDragMovePreview = undefined;
          this.renderOverlay();
          return;
        }

        void (async () => {
          await sheet.moveRangeTo(sourceRange, target);
          this.cellDragMovePreview = undefined;
          if (!this.sheet) return;
          this.render();
        })();
      },
      onCleanup: () => {
        scrollContainer.style.cursor = '';
        stopAutoScroll();
        this.endNativeSelectionBlock();
        this.cellDragMovePreview = undefined;
        if (this.sheet) {
          this.renderOverlay();
        }
      },
    });
  }

  /**
   * `startResize` begins a header drag-to-resize operation.
   */
  private startResize(
    axis: 'row' | 'column',
    index: number,
    startEvent: MouseEvent,
  ): void {
    this.startMouseDragSession(
      this.createResize(axis, index, startEvent.clientX, startEvent.clientY),
    );
  }

  /**
   * `startTouchResize` is `startResize` for a finger on the resize grip. A
   * tap on it writes nothing: a stored height stops a row fitting its data.
   */
  private startTouchResize(
    axis: 'row' | 'column',
    index: number,
    clientX: number,
    clientY: number,
  ): void {
    const resize = this.createResize(axis, index, clientX, clientY);
    let moved = false;
    let stop = () => {};
    const onEnd = () => {
      if (moved) resize.onComplete();
      stop();
    };
    const removers = [
      this.addInteractionEventListener(
        document,
        'touchmove',
        (e) => {
          e.preventDefault();
          moved = true;
          resize.onMove(e.touches[0]);
        },
        { passive: false },
      ),
      this.addInteractionEventListener(document, 'touchend', onEnd),
      this.addInteractionEventListener(document, 'touchcancel', onEnd),
    ];
    stop = this.registerInteractionCleanup(() => {
      for (const remove of removers) remove();
      resize.onCleanup();
    });
  }

  /** The drag shared by `startResize` and `startTouchResize`. */
  private createResize(
    axis: 'row' | 'column',
    index: number,
    startClientX: number,
    startClientY: number,
  ): {
    onMove: (point: { clientX: number; clientY: number }) => void;
    onComplete: () => void;
    onCleanup: () => void;
  } {
    const startPos = axis === 'column' ? startClientX : startClientY;
    const startSize =
      axis === 'column'
        ? this.colDim.getSize(index)
        : this.rowDim.getSize(index);

    const scrollContainer = this.gridContainer.getScrollContainer();
    scrollContainer.style.cursor =
      axis === 'column' ? 'col-resize' : 'row-resize';

    const dim = axis === 'column' ? this.colDim : this.rowDim;

    // Determine if the resized index is part of a multi-selection
    const selected = this.sheet!.getSelectedIndices();
    const isMulti =
      selected &&
      selected.axis === axis &&
      index >= selected.from &&
      index <= selected.to;
    const indices = isMulti
      ? Array.from(
          { length: selected!.to - selected!.from + 1 },
          (_, i) => selected!.from + i,
        )
      : [index];
    const selectedCount = indices.length;
    let pendingSize = startSize;
    let frameId: number | null = null;

    this.resizeDragging = true;
    this.renderOverlay();
    this.beginNativeSelectionBlock();
    this.showResizeTooltip(
      axis,
      startSize,
      startClientX,
      startClientY,
      selectedCount,
    );

    const onMove = (e: { clientX: number; clientY: number }) => {
      const currentPos = axis === 'column' ? e.clientX : e.clientY;
      const delta = currentPos - startPos;
      const minSize = axis === 'column' ? MinColumnWidth : MinRowHeight;
      pendingSize = Math.max(minSize, startSize + delta);

      if (frameId === null) {
        frameId = requestAnimationFrame(() => {
          frameId = null;
          // During drag, only resize the handle being dragged (single index)
          dim.setSize(index, pendingSize);
          this.render();
        });
      }
      this.showResizeTooltip(
        axis,
        pendingSize,
        e.clientX,
        e.clientY,
        selectedCount,
      );
    };

    return {
      onMove,
      onComplete: () => {
        // On release, apply the final size to all selected indices
        const finalSize = pendingSize;
        dim.setSize(index, finalSize);
        for (const idx of indices) {
          dim.setSize(idx, finalSize);
          if (axis === 'column') {
            this.sheet!.setColumnWidth(idx, finalSize);
          } else {
            this.sheet!.setRowHeight(idx, finalSize);
          }
        }
        this.render();
      },
      onCleanup: () => {
        this.resizeDragging = false;
        if (this.sheet) {
          this.renderOverlay();
        }
        scrollContainer.style.cursor = '';
        this.hideResizeTooltip();
        this.endNativeSelectionBlock();
        if (frameId !== null) {
          cancelAnimationFrame(frameId);
          frameId = null;
        }
      },
    };
  }

  /**
   * `autoFitSize` auto-fits a column width or row height to its content.
   */
  private async autoFitSize(
    axis: 'row' | 'column',
    index: number,
  ): Promise<void> {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const padding = 6;

    if (axis === 'column') {
      ctx.font = `${CellFontSize}px Arial`;

      // Measure header label
      const headerLabel = toColumnLabel(index);
      let maxWidth = ctx.measureText(headerLabel).width + padding;

      // Measure cell content in the visible range
      const [start, end] = this.viewRange;
      const range: Range = [
        { r: start.r, c: index },
        { r: end.r, c: index },
      ];
      const grid = await this.sheet!.fetchGrid(range);
      for (const [sref, cell] of grid) {
        if (cell.v) {
          ctx.font = cellCanvasFont(
            this.sheet!.resolveEffectiveStyle(
              parseRef(sref).r,
              index,
              cell.s,
            ),
          );
          const lines = cell.v.split('\n');
          for (const line of lines) {
            const w = ctx.measureText(line).width + padding;
            if (w > maxWidth) maxWidth = w;
          }
        }
      }

      const newWidth = Math.max(MinColumnWidth, Math.ceil(maxWidth));
      this.sheet!.setColumnWidth(index, newWidth);
    } else {
      // Rows are already sized to their content whenever they carry no
      // explicit height, so fitting one means dropping the height somebody
      // pinned on it rather than measuring and pinning another.
      this.sheet!.clearRowHeight(index);
    }

    this.render();
  }

  /**
   * `startDragMove` begins a drag-to-move operation for selected rows/columns.
   */
  private startDragMove(
    axis: 'row' | 'column',
    srcIndex: number,
    count: number,
    startEvent: MouseEvent,
  ): void {
    const scrollContainer = this.gridContainer.getScrollContainer();
    scrollContainer.style.cursor = 'grabbing';

    const dim = axis === 'column' ? this.colDim : this.rowDim;

    const computeDropIndex = (e: MouseEvent): number => {
      const port = this.viewport;
      if (axis === 'column') {
        const moveX =
          e.target !== scrollContainer
            ? Math.max(0, Math.min(port.width, e.clientX - port.left))
            : e.offsetX;
        const col = this.toColFromMouse(moveX);
        // Snap to nearest edge, in unzoomed sheet px like the indexes.
        const zx = moveX / this.zoom;
        const freeze = this.freezeState;
        const inFrozenCols =
          freeze.frozenCols > 0 &&
          zx < RowHeaderWidth + freeze.frozenWidth + freeze.gapX;
        const absX = inFrozenCols
          ? zx - RowHeaderWidth
          : zx -
            RowHeaderWidth -
            freeze.frozenWidth -
            freeze.gapX +
            this.colDim.getOffset(freeze.frozenCols + 1) +
            this.scroll.left;
        const colOffset = dim.getOffset(col);
        const colMid = colOffset + dim.getSize(col) / 2;
        return absX < colMid ? col : col + 1;
      } else {
        const moveY =
          e.target !== scrollContainer
            ? Math.max(0, Math.min(port.height, e.clientY - port.top))
            : e.offsetY;
        const row = this.toRowFromMouse(moveY);
        const zy = moveY / this.zoom;
        const freeze = this.freezeState;
        const inFrozenRows =
          freeze.frozenRows > 0 &&
          zy < DefaultCellHeight + freeze.frozenHeight + freeze.gapY;
        const absY = inFrozenRows
          ? zy - DefaultCellHeight
          : zy -
            DefaultCellHeight -
            freeze.frozenHeight -
            freeze.gapY +
            this.rowDim.getOffset(freeze.frozenRows + 1) +
            this.scroll.top;
        const rowOffset = dim.getOffset(row);
        const rowMid = rowOffset + dim.getSize(row) / 2;
        return absY < rowMid ? row : row + 1;
      }
    };

    this.dragMove = {
      axis,
      srcIndex,
      count,
      dropIndex: computeDropIndex(startEvent),
    };
    this.renderOverlay();

    const onMove = (e: MouseEvent) => {
      const dropIndex = computeDropIndex(e);
      if (this.dragMove && this.dragMove.dropIndex !== dropIndex) {
        this.dragMove = { axis, srcIndex, count, dropIndex };
        this.renderOverlay();
      }
    };

    this.startMouseDragSession({
      onMove,
      onComplete: () => {
        const dropIndex = this.dragMove?.dropIndex;
        if (
          dropIndex === undefined ||
          (dropIndex >= srcIndex && dropIndex <= srcIndex + count)
        ) {
          return;
        }

        const movePromise =
          axis === 'row'
            ? this.sheet!.moveRows(srcIndex, count, dropIndex)
            : this.sheet!.moveColumns(srcIndex, count, dropIndex);

        movePromise.then((moved) => {
          // A reorder that would split a merged block, or land one across a
          // frozen boundary, is refused and writes nothing. Re-selecting the
          // drop position then would show the selection at a destination the
          // rows never reached.
          if (!moved) return;

          // Update selection to new position
          const newStart = dropIndex < srcIndex ? dropIndex : dropIndex - count;
          if (axis === 'row') {
            this.sheet!.selectRow(newStart);
            if (count > 1) {
              this.sheet!.selectRowRange(newStart, newStart + count - 1);
            }
          } else {
            this.sheet!.selectColumn(newStart);
            if (count > 1) {
              this.sheet!.selectColumnRange(newStart, newStart + count - 1);
            }
          }
          this.render();
        });
      },
      onCleanup: () => {
        scrollContainer.style.cursor = '';
        this.dragMove = null;
        this.renderOverlay();
      },
    });
  }

  /**
   * `handleFormulaInputKeydown` handles the keydown event for the formula input.
   */
  private async handleFormulaKeydown(e: KeyboardEvent) {
    await this.handleEditorKeydown(e, 'formulaBar');
  }

  /**
   * `handleCellInputKeydown` handles the keydown event for the cell input.
   */
  private async handleCellInputKeydown(e: KeyboardEvent) {
    await this.handleEditorKeydown(e, 'cellInput');
  }

  private async handleEditorKeydown(
    e: KeyboardEvent,
    source: EditorInputSource,
  ): Promise<void> {
    // Ignore key events during IME composition to prevent composition
    // cancellation or duplicate commit handling.
    if (isImeComposingKeyEvent(e)) return;

    const inputEl =
      source === 'formulaBar'
        ? this.formulaBar.getFormulaInput()
        : this.cellInput.getInput();

    if (this.handleAutocompleteKeydown(e, inputEl)) {
      return;
    }

    const moveByArrow = (event: KeyboardEvent): void => {
      if (keyEquals(event, 'ArrowDown')) {
        this.sheet!.move('down');
      } else if (keyEquals(event, 'ArrowUp')) {
        this.sheet!.move('up');
      } else if (keyEquals(event, 'ArrowLeft')) {
        this.sheet!.move('left');
      } else if (keyEquals(event, 'ArrowRight')) {
        this.sheet!.move('right');
      }
    };

    const handled = await runKeyRules(e, [
      {
        // Alt+Enter, or Mod+Enter — macOS's Korean IME reserves Option for
        // Hanja — breaks the line, in the cell and the formula bar alike, as
        // Google Sheets does.
        match: (event) => matchesAny(event, SHEET_KEYS.insertLineBreak),
        run: (event) => {
          event.preventDefault();
          document.execCommand('insertLineBreak');
        },
      },
      {
        // The input is contentEditable, so the browser would otherwise turn
        // Mod+B/I/U into inline markup inside the value, and Mod+Shift+R
        // would hard-reload the page and lose the edit. A cell has one
        // style, so the format chords style the cell, as they do on the
        // grid. The repaint waits for the commit when the formula bar holds
        // the edit: `render` rewrites the bar from the stored value.
        match: (event) => editorFormatChord(event) !== null,
        run: async (event) => {
          event.preventDefault();
          if (this.readOnly) return;
          const chord = editorFormatChord(event)!;
          if (chord.kind === 'toggle') {
            await this.sheet!.toggleRangeStyle(chord.style);
          } else if (chord.kind === 'align') {
            await this.sheet!.setRangeStyle({ al: chord.al });
          } else {
            await this.sheet!.resetRangeStyleToDefault();
          }
          if (source === 'cellInput') this.render();
        },
      },
      {
        // Mod+R / Mod+D fill on the grid and Mod+Shift+M merges; mid-edit
        // they mean nothing, and must not reload the page, open the
        // bookmark dialog or the browser's profile menu.
        match: (event) =>
          matchesAny(event, SHEET_KEYS.fillDown) ||
          matchesAny(event, SHEET_KEYS.fillRight) ||
          matchesAny(event, SHEET_KEYS.toggleMerge),
        run: (event) => {
          event.preventDefault();
        },
      },
      {
        // Mod+Y is redo on the grid, and ⌘Y opens History in Chrome on a
        // Mac. In the editor it redoes the text edit, as Ctrl+Y does
        // natively on Windows.
        match: (event) => matchesAny(event, EditorRedoKeys),
        run: (event) => {
          event.preventDefault();
          document.execCommand('redo');
        },
      },
      {
        // Mod+; / Mod+Shift+; type the current date / time at the caret.
        match: (event) =>
          matchesAny(event, SHEET_KEYS.insertDate) ||
          matchesAny(event, SHEET_KEYS.insertTime),
        run: (event) => {
          event.preventDefault();
          const now = new Date();
          document.execCommand(
            'insertText',
            false,
            matchesAny(event, SHEET_KEYS.insertTime)
              ? formatTimeInput(now)
              : formatDateInput(now),
          );
        },
      },
      {
        match: (event) => keyEquals(event, 'Enter'),
        run: async (event) => {
          this.preventCommitKeyDefault(event, source);
          const keepKeyboard = this.editorHasKeyboard(source);
          const committed = await this.finishEditing();

          if (source === 'formulaBar') {
            this.focusGrid();
          }
          // A validation reject keeps the caret on the cell so the user can
          // correct it, rather than advancing off a discarded entry.
          if (committed) {
            const tabReturn = event.shiftKey ? null : this.takeTabReturn();
            if (tabReturn) {
              this.sheet!.selectStart(tabReturn);
              this.sheet!.move('down');
            } else if (source === 'formulaBar') {
              this.sheet!.move('down');
            } else {
              this.sheet!.moveInRange(event.shiftKey ? -1 : 1, 0);
            }
          }
          this.tabRun = null;
          this.render();
          this.scrollIntoView();
          this.primeCellInputForSelection(false, keepKeyboard);
        },
      },
      {
        match: (event) => keyEquals(event, 'Tab'),
        run: async (event) => {
          event.preventDefault();
          const keepKeyboard = this.editorHasKeyboard(source);
          const committed = await this.finishEditing();

          if (source === 'formulaBar') {
            this.focusGrid();
          }
          if (committed) {
            const from = this.sheet!.getActiveCell();
            this.sheet!.moveInRange(0, event.shiftKey ? -1 : 1);
            this.recordTabMove(from);
          }
          this.render();
          this.scrollIntoView();
          this.primeCellInputForSelection(false, keepKeyboard);
        },
      },
      {
        match: (event) =>
          this.isArrowKey(event) &&
          !this.editMode &&
          (source === 'formulaBar' || this.cellInput.hasFormula()) &&
          this.isInFormulaRangeMode(),
        run: (event) => {
          event.preventDefault();
          const target = this.applyFormulaRangeArrowKey(event);
          this.scrollIntoView(target);
        },
      },
      {
        match: (event) =>
          source === 'cellInput' &&
          this.isArrowKey(event) &&
          !this.cellInput.hasFormula() &&
          !this.editMode,
        run: async (event) => {
          this.preventCommitKeyDefault(event, source);
          const committed = await this.finishEditing();
          if (committed) {
            moveByArrow(event);
            this.tabRun = null;
          }
          this.render();
          this.scrollIntoView();
          this.primeCellInputForSelection();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.toggleReference),
        run: (event) => {
          event.preventDefault();
          this.toggleAbsoluteReference(inputEl);
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.cancelEdit),
        run: (event) => {
          event.preventDefault();
          this.focusGrid();
          this.render();
        },
      },
    ]);
    if (!handled && source === 'formulaBar' && !this.cellInput.isShown()) {
      this.showCellInput(true, true);
    }
  }

  /**
   * Whether the software keyboard may be up for this editor, so that Return
   * and Tab hand it to the next cell instead of lowering it.
   */
  private editorHasKeyboard(source: EditorInputSource): boolean {
    return source === 'formulaBar' || this.cellInput.allowsKeyboard();
  }

  /**
   * `preventCommitKeyDefault` swallows a key that commits the editor, unless
   * the cell input's IME must see that key itself to close its open syllable
   * (see `CellInput.imeNeedsCommitKey`). There the key goes through, and what
   * the IME inserts for an Enter is cancelled instead.
   */
  private preventCommitKeyDefault(
    event: KeyboardEvent,
    source: EditorInputSource,
  ): void {
    if (source === 'cellInput' && this.cellInput.imeNeedsCommitKey()) {
      if (keyEquals(event, 'Enter')) {
        this.cellInput.suppressEnterInput();
      }
      return;
    }
    event.preventDefault();
  }

  private handleAutocompleteKeydown(
    e: KeyboardEvent,
    inputEl: HTMLDivElement,
  ): boolean {
    if (this.autocomplete.isListVisible()) {
      if (keyEquals(e, 'ArrowDown')) {
        e.preventDefault();
        this.autocomplete.moveDown();
        return true;
      } else if (keyEquals(e, 'ArrowUp')) {
        e.preventDefault();
        this.autocomplete.moveUp();
        return true;
      } else if (keyEquals(e, 'Tab') || keyEquals(e, 'Enter')) {
        const selected = this.autocomplete.getSelectedFunction();
        if (selected) {
          e.preventDefault();
          this.insertFunctionCompletion(selected.name, inputEl);
          return true;
        }
      } else if (keyEquals(e, 'Escape')) {
        this.autocomplete.hide();
      }
    } else if (this.autocomplete.isHintVisible() && keyEquals(e, 'Escape')) {
      this.autocomplete.hide();
    }

    return false;
  }

  private isArrowKey(e: KeyboardEvent): boolean {
    return (
      keyEquals(e, 'ArrowDown') ||
      keyEquals(e, 'ArrowUp') ||
      keyEquals(e, 'ArrowLeft') ||
      keyEquals(e, 'ArrowRight')
    );
  }

  private applyFormulaRangeArrowKey(e: KeyboardEvent): Ref {
    // Arrow keys in formula range mode insert or expand references.
    const base = this.lastFormulaRefTarget || this.sheet!.getActiveCell();
    const targetRef = { ...base };
    if (keyEquals(e, 'ArrowDown')) targetRef.r = Math.max(1, targetRef.r + 1);
    else if (keyEquals(e, 'ArrowUp'))
      targetRef.r = Math.max(1, targetRef.r - 1);
    else if (keyEquals(e, 'ArrowLeft'))
      targetRef.c = Math.max(1, targetRef.c - 1);
    else if (keyEquals(e, 'ArrowRight')) targetRef.c = targetRef.c + 1;

    if (e.shiftKey && this.formulaRangeAnchor) {
      // Shift+Arrow: extend range from anchor to target
      const startRef: Ref = {
        r: Math.min(this.formulaRangeAnchor.r, targetRef.r),
        c: Math.min(this.formulaRangeAnchor.c, targetRef.c),
      };
      const endRef: Ref = {
        r: Math.max(this.formulaRangeAnchor.r, targetRef.r),
        c: Math.max(this.formulaRangeAnchor.c, targetRef.c),
      };
      this.insertReferenceAtCursor(startRef, endRef);
      // Track the moving end, not the normalized max corner.
      this.lastFormulaRefTarget = targetRef;
    } else {
      this.formulaRangeAnchor = targetRef;
      this.formulaRefInsertPos = null;
      this.insertReferenceAtCursor(targetRef);
    }
    return targetRef;
  }

  private async copy(): Promise<void> {
    const { text } = await this.sheet!.copy();
    await copyText(text);
  }

  private async cut(): Promise<void> {
    if (this.readOnly) return;
    const { text } = await this.sheet!.cut();
    await copyText(text);
    this.renderOverlay();
  }

  private async paste(): Promise<void> {
    try {
      let text: string | undefined;
      let html: string | undefined;

      // Try reading both text/html and text/plain from clipboard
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
          // Fall back to readText if read() is not permitted
          text = await navigator.clipboard.readText();
        }
      } else {
        text = await navigator.clipboard.readText();
      }

      // The copy buffer is not cleared here. `paste` discards it itself once a
      // cut has been consumed, and clearing it unconditionally made every
      // paste after the first an external one — no formula relocation, no
      // merge propagation — and threw away the user's clipboard whenever a
      // paste was refused, exactly when they need it to retry. Escape clears
      // the marching ants, as it does in Google Sheets.
      await this.sheet!.paste({ text, html });
      this.render();
    } catch (err) {
      console.error('Failed to paste cell content: ', err);
    }
  }

  /**
   * `pasteValues` pastes the clipboard's values only (Mod+Shift+V): no
   * formulas, formatting or merges travel (see `Sheet.pasteValues`).
   */
  private async pasteValues(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      await this.sheet!.pasteValues({ text });
      this.render();
    } catch (err) {
      console.error('Failed to paste cell values: ', err);
    }
  }

  /**
   * Finish a grid paste from the browser's own `paste` event. Over plain http
   * (outside localhost) there is no `navigator.clipboard` to read, so the
   * paste keys leave the event to come and only note what it is for. A paste
   * no key announced belongs to the focused editor, and one without text (an
   * image) to the host. A key the browser answered with no event at all must
   * not claim a later paste from a menu, so it expires.
   */
  private async handlePendingPaste(e: ClipboardEvent): Promise<void> {
    const pending = this.pendingPaste;
    this.pendingPaste = null;
    if (!pending || e.timeStamp - pending.at > PENDING_PASTE_MS) return;
    const text = e.clipboardData?.getData('text/plain') || undefined;
    const html = e.clipboardData?.getData('text/html') || undefined;
    // An image copied from a page brings an `<img>` as HTML: still an image.
    const image = !text && !!e.clipboardData?.files?.length;
    if (image || (!text && (!html || pending.what === 'values'))) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      if (pending.what === 'all') await this.sheet!.paste({ text, html });
      else if (text) await this.sheet!.pasteValues({ text });
      this.render();
    } catch (err) {
      console.error('Failed to paste cell content: ', err);
    }
  }

  /**
   * `handleGridKeydown` handles the keydown event for the grid.
   */
  private async handleGridKeydown(e: KeyboardEvent) {
    const move = async (event: KeyboardEvent, direction: Direction) => {
      event.preventDefault();
      this.tabRun = null;

      const changed = event.shiftKey
        ? isModPressed(event)
          ? await this.sheet!.resizeRangeToEdge(direction)
          : this.sheet!.resizeRange(direction)
        : isModPressed(event)
          ? await this.sheet!.moveToEdge(direction)
          : this.sheet!.move(direction);
      if (changed) {
        this.render();
        const scrollTarget =
          event.shiftKey && this.sheet!.getSelectionType() === 'cell'
            ? this.getRangeExtentRef()
            : undefined;
        this.scrollIntoView(scrollTarget);
        this.primeCellInputForSelection();
      }
    };

    await runKeyRules(e, [
      {
        // The keyboard route to a link, and the only one a viewer has: the
        // card is reachable by pointer alone. Alt+Enter is what Google Sheets
        // binds, and it is free *here* — the Alt+Enter that inserts a line
        // break lives in the cell-input keymap, which this is not. It must
        // precede the bare `Enter` rule below, which does not read modifiers.
        //
        // Every link in the cell opens, as Google's does: a cell holding a
        // release note and a PR link has no one link the keyboard could mean.
        match: (event) => matchesAny(event, SHEET_KEYS.openLinksInCell),
        run: (event) => {
          const links = this.activeCellLinks();
          if (links.length === 0) return;
          event.preventDefault();
          for (const url of links) {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
        },
      },
      {
        // Alt+Down opens a dropdown cell's list. It must precede the arrow
        // rules below, which do not read modifiers, and the next-sheet rule.
        match: (event) =>
          matchesAny(event, SHEET_KEYS.openDropdown) &&
          !this.readOnly &&
          this.sheet?.getDataValidationAt(this.sheet.getActiveCell())?.kind ===
            'list',
        run: async (event) => {
          event.preventDefault();
          await this.showListPopover(this.sheet!.getActiveCell());
        },
      },
      {
        // Alt+Up / Alt+Down switch sheet tabs, as in Google Sheets. The tabs
        // belong to the host, so it is a callback; without one the chord is
        // swallowed rather than moving the cell.
        match: (event) =>
          matchesAny(event, SHEET_KEYS.prevSheet) ||
          matchesAny(event, SHEET_KEYS.nextSheet),
        run: (event) => {
          event.preventDefault();
          this.onSwitchSheetCallback?.(
            matchesAny(event, SHEET_KEYS.prevSheet) ? -1 : 1,
          );
        },
      },
      {
        match: (event) =>
          matchesAny(event, SHEET_KEYS.rowStart) ||
          matchesAny(event, SHEET_KEYS.rowEnd) ||
          matchesAny(event, SHEET_KEYS.sheetStart) ||
          matchesAny(event, SHEET_KEYS.sheetEnd),
        run: async (event) => {
          event.preventDefault();
          this.tabRun = null;
          const boundary = matchesAny(event, SHEET_KEYS.rowStart)
            ? 'rowStart'
            : matchesAny(event, SHEET_KEYS.rowEnd)
              ? 'rowEnd'
              : matchesAny(event, SHEET_KEYS.sheetStart)
                ? 'sheetStart'
                : 'sheetEnd';
          if (await this.sheet!.moveToBoundary(boundary)) {
            this.render();
            this.scrollIntoView();
            this.primeCellInputForSelection();
          }
        },
      },
      {
        match: (event) =>
          matchesAny(event, SHEET_KEYS.pageUp) ||
          matchesAny(event, SHEET_KEYS.pageDown),
        run: (event) => {
          event.preventDefault();
          this.tabRun = null;
          const [from, to] = this.viewRange;
          const page = Math.max(1, to.r - from.r);
          const delta = matchesAny(event, SHEET_KEYS.pageUp) ? -page : page;
          if (this.sheet!.moveActiveCellRows(delta)) {
            this.render();
            this.scrollIntoView();
            this.primeCellInputForSelection();
          }
        },
      },
      {
        // Brings the active cell back on screen after a scroll wandered off.
        match: (event) => matchesAny(event, SHEET_KEYS.scrollToActiveCell),
        run: (event) => {
          event.preventDefault();
          this.scrollIntoView();
        },
      },
      {
        match: (event) => keyEquals(event, 'ArrowDown'),
        run: (event) => move(event, 'down'),
      },
      {
        match: (event) => keyEquals(event, 'ArrowUp'),
        run: (event) => move(event, 'up'),
      },
      {
        match: (event) => keyEquals(event, 'ArrowLeft'),
        run: (event) => move(event, 'left'),
      },
      {
        match: (event) => keyEquals(event, 'ArrowRight'),
        run: (event) => move(event, 'right'),
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.selectAll),
        run: async (event) => {
          event.preventDefault();
          await this.sheet!.selectAll();
          this.render();
        },
      },
      {
        match: (event) => keyEquals(event, 'Tab'),
        run: (event) => {
          event.preventDefault();
          const from = this.sheet!.getActiveCell();
          this.sheet!.moveInRange(0, event.shiftKey ? -1 : 1);
          this.recordTabMove(from);
          this.render();
          this.scrollIntoView();
          this.primeCellInputForSelection();
        },
      },
      {
        match: (event) => keyEquals(event, 'Enter'),
        run: (event) => {
          event.preventDefault();

          if (this.sheet!.hasRange()) {
            this.tabRun = null;
            this.sheet!.moveInRange(event.shiftKey ? -1 : 1, 0);
            this.render();
            this.scrollIntoView();
            this.primeCellInputForSelection();
          } else {
            // Tab, Tab, Enter on the grid returns to the run's starting
            // column one row down, as Enter from the editor does — rather
            // than opening the editor on the cell the Tabs reached.
            const tabReturn = event.shiftKey ? null : this.takeTabReturn();
            if (tabReturn) {
              this.sheet!.selectStart(tabReturn);
              this.sheet!.move('down');
              this.render();
              this.scrollIntoView();
              this.primeCellInputForSelection();
            } else if (!this.readOnly) {
              this.showCellInput();
            }
          }
        },
      },
      {
        // Strict: Option+Backspace (delete word) or Shift+Delete must not
        // clear the range.
        match: (event) => matchesAny(event, SHEET_KEYS.clearContents),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();

          if (await this.sheet!.removeData()) {
            this.render();
          }
        },
      },
      {
        // Fill down (Google Sheets Cmd/Ctrl+D). Also keeps the browser's
        // bookmark dialog from opening over the sheet.
        match: (event) => matchesAny(event, SHEET_KEYS.fillDown),
        run: async (event) => {
          event.preventDefault();
          await this.fillSelection('down');
        },
      },
      {
        // Fill right (Cmd/Ctrl+R) — and not a page reload mid-edit.
        match: (event) => matchesAny(event, SHEET_KEYS.fillRight),
        run: async (event) => {
          event.preventDefault();
          await this.fillSelection('right');
        },
      },
      {
        // F2 edits the active cell in place, keeping its value, caret at the
        // end — unlike Enter, which walks a multi-cell selection.
        match: (event) => matchesAny(event, SHEET_KEYS.editCellKeep),
        run: (event) => {
          event.preventDefault();
          if (this.readOnly) return;
          void this.showCellInput();
        },
      },
      {
        // Shift+Space selects the selection's rows. Must precede the
        // printable-key rule, which would read the space as the start of an
        // edit. (While editing, this keymap is not consulted at all, so
        // Shift+Space still types a space.)
        match: (event) =>
          matchesAny(event, SHEET_KEYS.selectRow) &&
          !isImeComposingKeyEvent(event),
        run: (event) => {
          event.preventDefault();
          this.selectEntireAxis('row');
        },
      },
      {
        // Ctrl+Space selects the selection's columns — Ctrl on every
        // platform, as Google binds it (Cmd+Space belongs to the OS).
        match: (event) => matchesAny(event, SHEET_KEYS.selectColumn),
        run: (event) => {
          event.preventDefault();
          this.selectEntireAxis('column');
        },
      },
      {
        match: (event) => !hasCommandModifier(event) && isImeComposingKeyEvent(event),
        run: () => {
          if (this.readOnly) return;
          if (this.cellInput.isFocused() && this.cellInput.isPrimed()) return;
          this.showCellInput(true, false, true);
        },
      },
      {
        match: (event) =>
          matchesAny(event, SHEET_KEYS.toggleCheckbox) &&
          !this.readOnly &&
          this.sheet?.getDataValidationAt(this.sheet.getActiveCell())
            ?.kind === 'checkbox',
        run: async (event) => {
          event.preventDefault();
          // Range-uniform toggle (GS/Excel): all checked → uncheck all, else
          // check all. A single-cell selection toggles just that cell.
          const range = this.sheet!.getRangeOrActiveCell();
          if (await this.sheet!.toggleCheckboxesInRange(range)) {
            this.render();
          }
        },
      },
      {
        // Alt+Shift+5 types `%`, so this precedes the printable-key rule.
        match: (event) => matchesAny(event, SHEET_KEYS.strikethrough),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          await this.sheet!.toggleRangeStyle('st');
          this.render();
        },
      },
      {
        match: (event) =>
          !hasCommandModifier(event) &&
          !isImeComposingKeyEvent(event) &&
          this.isValidCellInput(event.key),
        run: () => {
          if (this.readOnly) return;
          if (this.cellInput.isFocused() && this.cellInput.isPrimed()) return;
          this.showCellInput(true, false, true);
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.undo),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          if (await this.sheet!.undo()) {
            this.updateFreezeState();
            this.render();
            this.scrollIntoView();
          }
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.redo),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          if (await this.sheet!.redo()) {
            this.updateFreezeState();
            this.render();
            this.scrollIntoView();
          }
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.cancelEdit),
        run: (event) => {
          event.preventDefault();
          if (this.sheet!.getCopyRange()) {
            this.sheet!.clearCopyBuffer();
            this.renderOverlay();
          }
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.copy),
        run: async (event) => {
          event.preventDefault();
          await this.copy();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.cut),
        run: async (event) => {
          if (this.readOnly || this.sheet?.isPivotSheet()) return;
          event.preventDefault();
          await this.cut();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.paste),
        run: async (event) => {
          if (this.readOnly) return;
          if (!navigator.clipboard) {
            this.pendingPaste = { what: 'all', at: event.timeStamp };
            return;
          }
          event.preventDefault();
          await this.paste();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.pasteValues),
        run: async (event) => {
          if (this.readOnly) return;
          if (!navigator.clipboard) {
            this.pendingPaste = { what: 'values', at: event.timeStamp };
            return;
          }
          event.preventDefault();
          await this.pasteValues();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.bold),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          await this.sheet!.toggleRangeStyle('b');
          this.render();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.italic),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          await this.sheet!.toggleRangeStyle('i');
          this.render();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.underline),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          await this.sheet!.toggleRangeStyle('u');
          this.render();
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.toggleMerge),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          if (await this.sheet!.toggleMergeSelection()) {
            this.render();
          }
        },
      },
      {
        match: (event) => matchesAny(event, SHEET_KEYS.clearFormatting),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          if (await this.sheet!.resetRangeStyleToDefault()) {
            this.render();
          }
        },
      },
      {
        // Ctrl+Shift+1…6 apply the toolbar's number-format presets, so the
        // chord writes exactly what the menu entry would (decimals and the
        // locale currency included).
        match: (event) => gridNumberFormat(event) !== null,
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          const id = gridNumberFormat(event)!;
          const preset = buildNumberFormatPresets().find((p) => p.id === id);
          if (!preset) return;
          await this.sheet!.setRangeStyle({ ...preset.style });
          this.render();
        },
      },
      {
        // Mod+Alt+9 / Mod+Alt+0 hide the selection's rows / columns. A whole
        // column selection spans every row, so it hides no rows (and a row
        // selection no columns).
        match: (event) =>
          matchesAny(event, SHEET_KEYS.hideRows) ||
          matchesAny(event, SHEET_KEYS.hideColumns),
        run: async (event) => {
          event.preventDefault();
          if (this.readOnly) return;
          const rows = matchesAny(event, SHEET_KEYS.hideRows);
          const type = this.sheet!.getSelectionType();
          if (type === 'all' || type === (rows ? 'column' : 'row')) return;
          const [start, end] = this.sheet!.getRangeOrActiveCell();
          const lo = rows ? Math.min(start.r, end.r) : Math.min(start.c, end.c);
          const hi = rows ? Math.max(start.r, end.r) : Math.max(start.c, end.c);
          const indices = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
          await (rows
            ? this.sheet!.hideRows(indices)
            : this.sheet!.hideColumns(indices));
          this.render();
        },
      },
      {
        match: (event) =>
          matchesAny(event, SHEET_KEYS.alignLeft) ||
          matchesAny(event, SHEET_KEYS.alignCenter) ||
          matchesAny(event, SHEET_KEYS.alignRight),
        run: async (event) => {
          if (this.readOnly) return;
          event.preventDefault();
          const al = matchesAny(event, SHEET_KEYS.alignLeft)
            ? 'left'
            : matchesAny(event, SHEET_KEYS.alignCenter)
              ? 'center'
              : 'right';
          await this.sheet!.setRangeStyle({ al });
          this.render();
        },
      },
      {
        // Mod+; / Mod+Shift+; write the current date / time into the active
        // cell, as typing it would (validation included).
        match: (event) =>
          matchesAny(event, SHEET_KEYS.insertDate) ||
          matchesAny(event, SHEET_KEYS.insertTime),
        run: async (event) => {
          if (this.readOnly || this.sheet!.isPivotSheet()) return;
          event.preventDefault();
          const now = new Date();
          const ref = this.sheet!.getActiveCell();
          const written = matchesAny(event, SHEET_KEYS.insertTime)
            ? await this.commitCellValue(ref, formatDateTimeInput(now), {
                nf: 'time',
              })
            : await this.commitCellValue(ref, formatDateInput(now));
          if (written) this.render();
        },
      },
    ]);
  }

  /**
   * `recordTabMove` extends (or starts) the Tab run after a Tab moved the
   * selection off `from`. A Tab inside a multi-cell selection walks the
   * selection instead and is not a run.
   */
  private recordTabMove(from: Ref): void {
    if (this.sheet!.hasRange()) {
      this.tabRun = null;
      return;
    }
    const continues = this.tabRun !== null && isSameRef(this.tabRun.at, from);
    this.tabRun = {
      anchorCol: continues ? this.tabRun!.anchorCol : from.c,
      at: this.sheet!.getActiveCell(),
    };
  }

  /**
   * `takeTabReturn` consumes the Tab run: the cell in the run's starting
   * column on the active row, from which Enter steps down — or `null` when
   * there is no run, or the selection has since moved somewhere a Tab did
   * not put it.
   */
  private takeTabReturn(): Ref | null {
    const run = this.tabRun;
    this.tabRun = null;
    if (!run || this.sheet!.hasRange()) return null;
    const active = this.sheet!.getActiveCell();
    if (!isSameRef(active, run.at)) return null;
    return { r: active.r, c: run.anchorCol };
  }

  /**
   * `fillSelection` runs fill down / fill right over the selection as one
   * undoable change.
   */
  public async fillSelection(direction: 'down' | 'right'): Promise<void> {
    if (this.readOnly || this.sheet!.isPivotSheet()) return;
    if (await this.sheet!.fill(direction)) {
      this.render();
    }
  }

  /**
   * `selectEntireAxis` widens the selection to whole rows (Shift+Space) or
   * whole columns (Ctrl+Space), keeping the active cell.
   */
  private selectEntireAxis(axis: 'row' | 'column'): void {
    const range = this.sheet!.getRangeOrActiveCell();
    this.tabRun = null;
    if (axis === 'row') {
      this.sheet!.selectRowRange(range[0].r, range[1].r);
    } else {
      this.sheet!.selectColumnRange(range[0].c, range[1].c);
    }
    this.render();
  }

  /**
   * `navigateFromNameBox` moves the selection to what was typed into the
   * name box and hands the keyboard back to the grid. Returns `false`, having
   * touched nothing, when the text is not a reference on this sheet.
   */
  private navigateFromNameBox(text: string): boolean {
    const target = parseNameBoxInput(text, this.sheet!.getDimension());
    if (!target) return false;

    this.tabRun = null;
    this.focusGrid();
    // Priming below takes focus only for a single cell, and a read-only
    // viewer is never primed; a range or whole columns / rows would
    // otherwise leave the keyboard in the name box.
    this.formulaBar.getNameBox().blur();
    switch (target.kind) {
      case 'cell':
        this.sheet!.selectStart(target.ref);
        break;
      case 'range':
        this.sheet!.selectStart(target.range[0]);
        this.sheet!.selectEnd(target.range[1]);
        break;
      case 'columns':
        this.sheet!.selectColumn(target.from);
        this.sheet!.selectColumnRange(target.from, target.to);
        break;
      case 'rows':
        this.sheet!.selectRow(target.from);
        this.sheet!.selectRowRange(target.from, target.to);
        break;
    }
    this.render();
    this.scrollIntoView();
    this.primeCellInputForSelection();
    return true;
  }

  /**
   * `commitEditForNameBox` saves an in-progress cell edit when the name box
   * takes focus, as clicking anywhere else outside the cell does in Google
   * Sheets — the navigation would otherwise drop it.
   *
   * The edit may live in either editor. Focus has already left both, so
   * `finishEditing`'s "whichever is focused" cannot tell; the formula bar
   * says itself whether it holds an edit. It wins over the cell editor:
   * keyup mirrors every cell-editor change into it, while a context-menu
   * paste into the formula bar reaches nothing else.
   */
  private async commitEditForNameBox(): Promise<void> {
    if (!this.sheet || this.readOnly) return;
    const formulaBarEdited = this.formulaBar.isEdited();
    const cellInputEditing =
      this.cellInput.isShown() && !this.cellInput.isPrimed();
    if (!formulaBarEdited && !cellInputEditing) return;
    const value = formulaBarEdited
      ? this.formulaBar.getValue()
      : this.cellInput.getValue();
    this.cellInput.hide();
    this.autocomplete.hide();
    this.formulaRanges = [];
    this.resetFormulaRangeState();
    await this.commitCellValue(this.sheet.getActiveCell(), value);
    this.render();
  }

  /**
   * `returnFocusToGrid` gives the keyboard back to the grid on the current
   * selection, e.g. after the name box or a dialog over the sheet closes.
   * An edit in progress is left alone.
   */
  public returnFocusToGrid(): void {
    if (!this.sheet) return;
    if (this.cellInput.isShown() && !this.cellInput.isPrimed()) return;
    if (this.formulaBar.isFocused()) return;
    this.formulaBar.getNameBox().blur();
    this.primeCellInputForSelection();
  }

  /**
   * `getRangeExtentRef` returns the selection extent (the corner farthest from
   * the active cell). Used to keep Shift+Arrow range expansion in view.
   */
  private getRangeExtentRef(): Ref {
    const activeCell = this.sheet!.getActiveCell();
    const range = this.sheet!.getRange();
    if (!range) {
      return activeCell;
    }

    const extentRow =
      Math.abs(activeCell.r - range[0].r) > Math.abs(range[1].r - activeCell.r)
        ? range[0].r
        : range[1].r;
    const extentCol =
      Math.abs(activeCell.c - range[0].c) > Math.abs(range[1].c - activeCell.c)
        ? range[0].c
        : range[1].c;

    return { r: extentRow, c: extentCol };
  }

  /**
   * `reloadDimensions` reloads dimension sizes from the store into the local
   * DimensionIndex objects. Call this when a remote change arrives.
   */
  public async reloadDimensions() {
    await this.sheet!.loadDimensions();
    await this.sheet!.loadStyles();
    await this.sheet!.loadMerges();
    await this.sheet!.loadFreezePane();
    await this.sheet!.loadFilterState();
    await this.sheet!.loadHiddenState();
    await this.sheet!.loadPivotDefinition();

    // Re-resolve axis-ID-based selection after structural changes
    this.sheet!.resolveAnchorsToRefs();

    // The copy buffer is index-keyed, and a remote insert, delete or reorder
    // renumbers the cells it snapshotted without ever calling `shiftCells` /
    // `moveCells`, which are what drop it for local edits. Drop it here too
    // when its axis IDs no longer sit where it recorded them — a pasted grid
    // would otherwise relocate, and re-create merged blocks, from stale
    // coordinates. A remote edit that renumbers nothing leaves it alone.
    this.sheet!.revalidateCopyBuffer();

    this.syncHiddenRowsFromSheet();
    this.syncHiddenColumnsFromSheet();
    this.updateFreezeState();

    // Reposition the input cell after structural changes so it follows
    // the active cell to its new visual location.
    this.updateCellInputPosition();
  }

  /**
   * `getGridViewportRect` returns the grid viewport rectangle relative to the
   * worksheet container.
   */
  public getGridViewportRect(): BoundingRect {
    const viewport = this.viewport;
    const container = this.container.getBoundingClientRect();
    return {
      left: viewport.left - container.left,
      top: viewport.top - container.top,
      width: viewport.width,
      height: viewport.height,
    };
  }

  /**
   * `getScrollableGridViewportRect` returns the unfrozen scrollable viewport
   * rectangle (Quadrant D), relative to the worksheet container.
   */
  public getScrollableGridViewportRect(): BoundingRect {
    const viewport = this.getGridViewportRect();
    const freeze = this.freezeState;
    const zoom = this.zoom;
    // Insets are in logical pixels; scale to screen pixels to match viewport.
    const leftInset =
      (RowHeaderWidth + freeze.frozenWidth + freeze.gapX) * zoom;
    const topInset =
      (DefaultCellHeight + freeze.frozenHeight + freeze.gapY) * zoom;

    return {
      left: viewport.left + leftInset,
      top: viewport.top + topInset,
      width: Math.max(0, viewport.width - leftInset),
      height: Math.max(0, viewport.height - topInset),
    };
  }

  /**
   * `getCellRect` returns the on-screen rectangle for a cell in the current
   * viewport coordinate system.
   */
  public getCellRect(ref: Ref): BoundingRect {
    const zoom = this.zoom;
    const freeze = this.freezeState;
    let rect: BoundingRect;
    if (freeze.frozenRows > 0 || freeze.frozenCols > 0) {
      rect = toBoundingRectWithFreeze(
        ref,
        this.scroll,
        this.rowDim,
        this.colDim,
        freeze,
      );
    } else {
      rect = toBoundingRect(ref, this.scroll, this.rowDim, this.colDim);
    }
    return {
      left: rect.left * zoom,
      top: rect.top * zoom,
      width: rect.width * zoom,
      height: rect.height * zoom,
    };
  }

  /**
   * `isOnSelectionEdge` reports whether client (screen) coordinates fall on
   * the cell selection's border or fill handle. Both reach into the
   * neighbouring cells, so a right-click there is aimed at the selection even
   * when `cellRefFromPoint` names a cell outside it.
   */
  public isOnSelectionEdge(clientX: number, clientY: number): boolean {
    return this.isOverSelectionEdge(
      clientX - this.viewport.left,
      clientY - this.viewport.top,
    );
  }

  private isOverSelectionEdge(x: number, y: number): boolean {
    return this.detectCellEdge(x, y) || this.detectAutofillHandle(x, y);
  }

  /**
   * `cellRefFromPoint` converts client (screen) coordinates to a cell
   * reference, accounting for scroll and freeze panes.
   */
  public cellRefFromPoint(clientX: number, clientY: number): Ref {
    const x = clientX - this.viewport.left;
    const y = clientY - this.viewport.top;
    return this.toRefFromMouse(x, y);
  }

  /**
   * Whether the grid draws and answers handles for a finger: on every touch
   * screen, and in the phone layout whatever the pointer.
   */
  private hasTouchHandles(): boolean {
    return this.showMobileHandles || isCoarsePointer();
  }

  /**
   * `getResizeGrip` returns where the selected columns' (or rows') resize
   * grip sits, in sheet px of the viewport: on the last header's far edge.
   * Null without such a selection, for a viewer, and while that edge is
   * scrolled out from under the header band.
   */
  private getResizeGrip(): {
    axis: 'row' | 'column';
    index: number;
    x: number;
    y: number;
  } | null {
    if (this.readOnly || !this.hasTouchHandles()) return null;
    const selected = this.sheet?.getSelectedIndices();
    if (!selected) return null;
    const { axis, to: index } = selected;
    const freeze = this.freezeState;
    const rect = toBoundingRectWithFreeze(
      axis === 'column' ? { r: 1, c: index } : { r: index, c: 1 },
      this.scroll,
      this.rowDim,
      this.colDim,
      freeze,
    );
    if (axis === 'column') {
      const x = rect.left + rect.width;
      const min =
        index > freeze.frozenCols
          ? RowHeaderWidth + freeze.frozenWidth
          : RowHeaderWidth;
      return x > min ? { axis, index, x, y: DefaultCellHeight / 2 } : null;
    }
    const y = rect.top + rect.height;
    const min =
      index > freeze.frozenRows
        ? DefaultCellHeight + freeze.frozenHeight
        : DefaultCellHeight;
    return y > min ? { axis, index, x: RowHeaderWidth / 2, y } : null;
  }

  /**
   * `detectMobileSelectionHandle` checks if client coordinates fall on a
   * mobile selection handle circle ('start' or 'end') or on the grip of a
   * selected header ('resize'). Returns null elsewhere.
   */
  public detectMobileSelectionHandle(
    clientX: number,
    clientY: number,
  ): MobileHandle | null {
    if (!this.hasTouchHandles() || !this.sheet) return null;

    const grip = this.getResizeGrip();
    if (grip) {
      const dx = clientX - this.viewport.left - grip.x * this.zoom;
      const dy = clientY - this.viewport.top - grip.y * this.zoom;
      return Math.hypot(dx, dy) <= TouchHandleRadius ? 'resize' : null;
    }

    const range = this.sheet.getRangeOrActiveCell();
    const rect = this.getAutofillSelectionRect(range);
    if (!rect) return null;

    const x = (clientX - this.viewport.left) / this.zoom;
    const y = (clientY - this.viewport.top) / this.zoom;
    const hitRadius = TouchHandleRadius;

    // Top-left handle
    const tlX = rect.left;
    const tlY = rect.top;
    if (Math.hypot(x - tlX, y - tlY) <= hitRadius) {
      return 'start';
    }

    // Bottom-right handle
    const brX = rect.left + rect.width;
    const brY = rect.top + rect.height;
    if (Math.hypot(x - brX, y - brY) <= hitRadius) {
      return 'end';
    }

    return null;
  }

  /**
   * `startMobileHandleDrag` begins a touch-drag session for a mobile
   * selection handle. Attaches document-level touchmove/touchend listeners.
   * A resize measures from where the finger landed (`clientX`, `clientY`).
   */
  public startMobileHandleDrag(
    handle: MobileHandle,
    clientX = 0,
    clientY = 0,
  ): void {
    if (!this.sheet) return;
    if (handle === 'resize') {
      const grip = this.getResizeGrip();
      if (grip) this.startTouchResize(grip.axis, grip.index, clientX, clientY);
      return;
    }

    const onTouchMove = (ev: TouchEvent) => {
      ev.preventDefault();
      const touch = ev.touches[0];
      const { x, y } = this.clampClientPointToViewport(
        touch.clientX,
        touch.clientY,
      );
      const ref = this.toRefFromMouse(x, y);

      if (handle === 'end') {
        this.sheet!.selectEnd(ref);
      } else {
        // For start handle: swap anchor to the current end, then extend to touch
        const currentRange = this.sheet!.getRangeOrActiveCell();
        this.sheet!.selectStart(currentRange[1]);
        this.sheet!.selectEnd(ref);
      }
      this.render();
    };

    const onTouchEnd = () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
    };

    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', onTouchEnd);
    document.addEventListener('touchcancel', onTouchEnd);
  }

  /**
   * `headerHitTest` checks if client coordinates fall on a row or column
   * header and returns the axis and 1-based index, or null if on the grid.
   */
  public headerHitTest(
    clientX: number,
    clientY: number,
  ): { axis: 'row' | 'column'; index: number } | null {
    const x = clientX - this.viewport.left;
    const y = clientY - this.viewport.top;
    const zone = this.headerZoneAt(x, y);

    if (zone === 'column') {
      const ref = this.toRefFromMouse(x, y);
      return { axis: 'column', index: ref.c };
    }

    if (zone === 'row') {
      const ref = this.toRefFromMouse(x, y);
      return { axis: 'row', index: ref.r };
    }

    return null;
  }

  /**
   * `getCellRectInScrollableViewport` returns the cell rectangle using
   * scrollable-quadrant coordinates (Quadrant D), even for refs in frozen
   * rows/columns. Useful for floating objects that should move with scroll.
   */
  public getCellRectInScrollableViewport(ref: Ref): BoundingRect {
    const zoom = this.zoom;
    const freeze = this.freezeState;
    const scroll = this.scroll;
    const scrollableLeft =
      scroll.left +
      this.colDim.getOffset(freeze.frozenCols + 1) -
      freeze.frozenWidth -
      freeze.gapX;
    const scrollableTop =
      scroll.top +
      this.rowDim.getOffset(freeze.frozenRows + 1) -
      freeze.frozenHeight -
      freeze.gapY;
    const rect = toBoundingRect(
      ref,
      { left: scrollableLeft, top: scrollableTop },
      this.rowDim,
      this.colDim,
    );
    return {
      left: rect.left * zoom,
      top: rect.top * zoom,
      width: rect.width * zoom,
      height: rect.height * zoom,
    };
  }

  /**
   * `getRangeRect` returns the on-screen rectangle for the given range.
   */
  public getRangeRect(range: Range): BoundingRect {
    return expandBoundingRect(
      this.getCellRect(range[0]),
      this.getCellRect(range[1]),
    );
  }

  /**
   * `setOnRender` registers a callback that fires after every render.
   */
  public setOnRender(callback: () => void) {
    this.onRenderCallback = callback;
  }

  /**
   * `render` renders the spreadsheet in the container.
   */
  public render() {
    this.renderVersion += 1;
    this.requestRenderFrame();
  }

  private requestRenderFrame(): void {
    if (this.pendingRenderFrame !== null) {
      return;
    }

    this.pendingRenderFrame = requestAnimationFrame(() => {
      this.pendingRenderFrame = null;
      this.handleRenderFrame();
    });
  }

  private handleRenderFrame(): void {
    if (this.renderInFlight) {
      this.renderQueued = true;
      return;
    }

    this.renderInFlight = true;
    const targetVersion = this.renderVersion;
    void this.performRender(targetVersion).finally(() => {
      this.renderInFlight = false;
      if (this.renderQueued || this.renderVersion !== targetVersion) {
        this.renderQueued = false;
        this.requestRenderFrame();
      }
    });
  }

  private async performRender(targetVersion: number): Promise<void> {
    if (!this.sheet) {
      return;
    }

    this.formulaBar.render();

    await this.renderSheet(targetVersion);
    if (!this.sheet || targetVersion !== this.renderVersion) {
      return;
    }

    this.renderOverlay();
    this.onRenderCallback?.();
  }

  private updatePeerLabelVisibility(): void {
    const presences = this.sheet!.getPresences();
    const currentPeerIDs = new Set<string>();

    for (const { clientID, presence } of presences) {
      // Derive a stable key from either the new selection or legacy activeCell
      const cellKey = presence.selection
        ? `${presence.selection.activeCell.rowId}|${presence.selection.activeCell.colId}`
        : presence.activeCell;
      if (!cellKey) continue;
      currentPeerIDs.add(clientID);

      const prev = this.prevPeerActiveCells.get(clientID);
      if (prev !== cellKey) {
        this.prevPeerActiveCells.set(clientID, cellKey);

        const existingTimer = this.peerLabelTimers.get(clientID);
        if (existingTimer != null) {
          clearTimeout(existingTimer);
        }

        const timerId = window.setTimeout(() => {
          this.peerLabelTimers.delete(clientID);
          this.renderOverlay();
        }, 4000);
        this.peerLabelTimers.set(clientID, timerId);
      }
    }

    // Clean up disconnected peers
    for (const id of this.prevPeerActiveCells.keys()) {
      if (!currentPeerIDs.has(id)) {
        this.prevPeerActiveCells.delete(id);
        const timer = this.peerLabelTimers.get(id);
        if (timer != null) {
          clearTimeout(timer);
          this.peerLabelTimers.delete(id);
        }
      }
    }
  }

  private getVisiblePeerLabels(): Set<string> {
    const visible = new Set<string>();

    for (const clientID of this.peerLabelTimers.keys()) {
      visible.add(clientID);
    }

    if (this.hoveredPeerClientID) {
      visible.add(this.hoveredPeerClientID);
    }

    return visible;
  }

  /**
   * `renderOverlay` renders the overlay on top of the sheet.
   */
  public renderOverlay() {
    this.updatePeerLabelVisibility();
    this.overlay.render(
      this.viewport,
      this.scroll,
      this.sheet!.getActiveCell(),
      this.sheet!.getPresences(),
      this.sheet!.getRanges(),
      this.rowDim,
      this.colDim,
      this.resizeHover,
      this.resizeDragging,
      this.sheet!.getSelectionType(),
      this.dragMove
        ? { axis: this.dragMove.axis, dropIndex: this.dragMove.dropIndex }
        : null,
      this.formulaRanges,
      this.freezeState,
      this.freezeDrag,
      this.sheet!.getCopyRange(),
      this.sheet!.isCutMode(),
      this.autofillPreview,
      this.shouldShowAutofillHandle(),
      this.sheet!.getMerges(),
      this.sheet!.getFilterRange(),
      this.zoom,
      this.hasTouchHandles(),
      this._searchResults.length > 0 ? this._searchResults : undefined,
      this._searchCurrentIndex >= 0 ? this._searchCurrentIndex : undefined,
      this.getVisiblePeerLabels(),
      this.cellDragMovePreview,
      this.sheet!.getStore().getAxisIndex('row'),
      this.sheet!.getStore().getAxisIndex('column'),
      this.sheet!.getDimension(),
      this.getResizeGrip(),
    );
  }

  /**
   * `setSearchHighlights` updates the search highlight state for overlay rendering.
   */
  public setSearchHighlights(results: Ref[], currentIndex: number): void {
    this._searchResults = results;
    this._searchCurrentIndex = currentIndex;
  }

  /**
   * `viewRange` returns the visible range of the grid (unfrozen area / Quadrant D).
   * When freeze panes are active, scroll offsets are relative to the first unfrozen row/col.
   */
  private get viewRange(): Range {
    const scroll = this.scroll;
    const port = this.viewport;
    const freeze = this.freezeState;
    const zoom = this.zoom;

    const unfrozenRowStart = this.rowDim.getOffset(freeze.frozenRows + 1);
    const unfrozenColStart = this.colDim.getOffset(freeze.frozenCols + 1);

    // Keep the scrolled viewport strictly in the unfrozen region.
    const startRow = Math.max(
      freeze.frozenRows + 1,
      this.rowDim.findIndex(unfrozenRowStart + scroll.top),
    );
    const endRow = Math.max(
      startRow,
      this.rowDim.findIndex(
        unfrozenRowStart + scroll.top + port.height / zoom,
      ) + 1,
    );
    const startCol = Math.max(
      freeze.frozenCols + 1,
      this.colDim.findIndex(unfrozenColStart + scroll.left),
    );
    const endCol = Math.max(
      startCol,
      this.colDim.findIndex(
        unfrozenColStart + scroll.left + port.width / zoom,
      ) + 1,
    );

    return [
      { r: startRow, c: startCol },
      { r: endRow, c: endCol },
    ];
  }

  /**
   * `scrollIntoView` scrolls the active cell into view, accounting for freeze panes.
   */
  private scrollIntoView(ref: Ref = this.sheet!.getActiveCell()) {
    const scroll = this.scroll;
    const freeze = this.freezeState;

    // If the cell is in the frozen region on an axis, no scroll needed on that axis
    const inFrozenRows = freeze.frozenRows > 0 && ref.r <= freeze.frozenRows;
    const inFrozenCols = freeze.frozenCols > 0 && ref.c <= freeze.frozenCols;

    // Cell absolute position (no scroll applied)
    const cell = toBoundingRect(
      ref,
      { left: 0, top: 0 },
      this.rowDim,
      this.colDim,
    );
    const mergeSpan = this.sheet!.getMerges().get(toSref(ref));
    if (mergeSpan) {
      const end = toBoundingRect(
        { r: ref.r + mergeSpan.rs - 1, c: ref.c + mergeSpan.cs - 1 },
        { left: 0, top: 0 },
        this.rowDim,
        this.colDim,
      );
      cell.width = end.left + end.width - cell.left;
      cell.height = end.top + end.height - cell.top;
    }

    // The unfrozen viewport area (in logical coordinates)
    const zoom = this.zoom;
    const unfrozenColStart = this.colDim.getOffset(freeze.frozenCols + 1);
    const unfrozenRowStart = this.rowDim.getOffset(freeze.frozenRows + 1);
    const availW =
      this.viewport.width / zoom -
      RowHeaderWidth -
      freeze.frozenWidth -
      freeze.gapX;
    const availH =
      this.viewport.height / zoom -
      DefaultCellHeight -
      freeze.frozenHeight -
      freeze.gapY;

    let changed = false;

    if (!inFrozenCols) {
      const visibleLeft = unfrozenColStart + scroll.left;
      const visibleRight = visibleLeft + availW;
      const cellLeft = cell.left - RowHeaderWidth; // absolute col offset
      const cellRight = cellLeft + cell.width;

      if (cellLeft < visibleLeft) {
        this.scroll = { left: cellLeft - unfrozenColStart };
        changed = true;
      } else if (cellRight > visibleRight) {
        this.scroll = { left: cellRight - availW - unfrozenColStart };
        changed = true;
      }
    }

    if (!inFrozenRows) {
      const visibleTop = unfrozenRowStart + scroll.top;
      const visibleBottom = visibleTop + availH;
      const cellTop = cell.top - DefaultCellHeight; // absolute row offset
      const cellBottom = cellTop + cell.height;

      if (cellTop < visibleTop) {
        this.scroll = { top: cellTop - unfrozenRowStart };
        changed = true;
      } else if (cellBottom > visibleBottom) {
        this.scroll = { top: cellBottom - availH - unfrozenRowStart };
        changed = true;
      }
    }

    if (changed) {
      this.render();
    }
  }

  /**
   * `getCellInputRect` returns the editor rectangle for a cell, expanding merged
   * anchors to the full merged block.
   */
  private getCellInputRect(ref: Ref): BoundingRect {
    const rect = this.getCellRect(ref);
    const mergeSpan = this.sheet!.getMerges().get(toSref(ref));
    if (!mergeSpan) {
      return rect;
    }

    const end = this.getCellRect({
      r: ref.r + mergeSpan.rs - 1,
      c: ref.c + mergeSpan.cs - 1,
    });
    rect.width = end.left + end.width - rect.left;
    rect.height = end.top + end.height - rect.top;
    return rect;
  }

  /**
   * `resolveCellInputLayout` computes where to place the in-cell editor for the
   * current viewport. When the active cell is offscreen, it pins the editor
   * inside the viewport edge nearest to that cell.
   */
  private resolveCellInputLayout(ref: Ref): {
    left: number;
    top: number;
    width: number;
    height: number;
    maxWidth: number;
    maxHeight: number;
    pinned: boolean;
  } {
    const rect = this.getCellInputRect(ref);
    const viewport = this.viewport;
    // The headers are sheet px; `rect` and the viewport are screen px.
    const gridLeft = RowHeaderWidth * this.zoom;
    const gridTop = DefaultCellHeight * this.zoom;
    const gridRight = viewport.width;
    const gridBottom = viewport.height;

    const isVisible =
      rect.left < gridRight &&
      rect.left + rect.width > gridLeft &&
      rect.top < gridBottom &&
      rect.top + rect.height > gridTop;

    if (isVisible) {
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        maxWidth: Math.max(rect.width, viewport.width - rect.left),
        maxHeight: Math.max(rect.height, viewport.height - rect.top),
        pinned: false,
      };
    }

    const minLeft = gridLeft + CellInputPinnedMargin;
    const minTop = gridTop + CellInputPinnedMargin;
    const maxLeft = Math.max(
      minLeft,
      viewport.width - rect.width - CellInputPinnedMargin,
    );
    const maxTop = Math.max(
      minTop,
      viewport.height - rect.height - CellInputPinnedMargin,
    );
    const left = Math.min(maxLeft, Math.max(minLeft, rect.left));
    const top = Math.min(maxTop, Math.max(minTop, rect.top));

    return {
      left,
      top,
      width: rect.width,
      height: rect.height,
      maxWidth: Math.max(
        rect.width,
        viewport.width - left - CellInputPinnedMargin,
      ),
      maxHeight: Math.max(
        rect.height,
        viewport.height - top - CellInputPinnedMargin,
      ),
      pinned: true,
    };
  }

  /**
   * `updateAutocompletePositionForActiveInput` repositions an already-visible
   * autocomplete popup so it stays anchored to the currently focused input.
   */
  private updateAutocompletePositionForActiveInput(): void {
    if (
      !this.autocomplete.isListVisible() &&
      !this.autocomplete.isHintVisible()
    ) {
      return;
    }

    let inputEl: HTMLDivElement | undefined;
    if (this.cellInput.isFocused()) {
      inputEl = this.cellInput.getInput();
    } else if (this.formulaBar.isFocused()) {
      inputEl = this.formulaBar.getFormulaInput();
    }

    if (!inputEl) {
      return;
    }

    const rect = inputEl.getBoundingClientRect();
    this.autocomplete.reposition({ left: rect.left, top: rect.bottom + 2 });
  }

  /**
   * `updateCellInputPosition` keeps the in-cell editor aligned with the active
   * cell while scrolling. When the active cell is out of view, the editor is
   * pinned inside the viewport and shows the active cell address.
   */
  private updateCellInputPosition(): void {
    if (!this.sheet || !this.cellInput.isShown()) {
      return;
    }

    const activeCell = this.sheet.getActiveCell();
    const layout = this.resolveCellInputLayout(activeCell);

    this.cellInput.updatePlacement(
      layout.left,
      layout.top,
      layout.width,
      layout.height,
      layout.maxWidth,
      layout.maxHeight,
    );
    this.cellInput.setCellPositionHint(
      layout.pinned && this.editMode ? toSref(activeCell) : undefined,
    );
    this.updateAutocompletePositionForActiveInput();
  }

  /**
   * `primeCellInputForSelection` parks the hidden cell input on the active
   * cell so typing starts an edit. It takes focus unless `preventFocus` is
   * set, on a tablet without raising the software keyboard unless
   * `keepKeyboard` is (see `CellInput.prime`). A phone never focuses it.
   */
  private primeCellInputForSelection(
    preventFocus = false,
    keepKeyboard = false,
  ): void {
    if (this.readOnly || !this.sheet || this.sheet.isPivotSheet()) {
      return;
    }
    if (this.formulaBar.isFocused()) {
      return;
    }
    if (this.sheet.getSelectionType() !== 'cell' || this.sheet.hasRange()) {
      return;
    }

    this.editMode = false;
    const cell = this.sheet.getActiveCell();
    const layout = this.resolveCellInputLayout(cell);
    this.cellInput.prime(
      layout.left,
      layout.top,
      layout.width,
      layout.height,
      layout.maxWidth,
      layout.maxHeight,
      preventFocus || !!this.mobileEditCallback || this.showMobileHandles,
      keepKeyboard,
    );
    this.cellInput.setCellPositionHint(undefined);
  }

  private async syncCellInputStyleForActiveCell(): Promise<void> {
    if (!this.sheet || !this.cellInput.isFocused()) {
      return;
    }
    if (this.cellInput.isPrimed()) {
      return;
    }
    const cell = this.sheet.getActiveCell();
    const style = await this.sheet.getStyle(cell);
    if (
      !this.sheet ||
      !this.cellInput.isFocused() ||
      this.cellInput.isPrimed()
    ) {
      return;
    }
    const current = this.sheet.getActiveCell();
    if (current.r !== cell.r || current.c !== cell.c) {
      return;
    }
    this.cellInput.applyStyle(style);
  }

  /**
   * `showCellInput` shows the cell input.
   */
  private async showCellInput(
    withoutValue: boolean = false,
    withoutFocus: boolean = false,
    keyboardEntry: boolean = false,
  ) {
    if (this.sheet?.isPivotSheet()) return;

    if (!withoutFocus) {
      this.editMode = !withoutValue;
      // Before anything is awaited, while still inside the tap. A printable
      // key came from a hardware keyboard, which needs no software one.
      if (!keyboardEntry) this.cellInput.raiseKeyboard();
    }

    const cell = this.sheet!.getActiveCell();
    const layout = this.resolveCellInputLayout(cell);
    const value = withoutValue ? '' : await this.sheet!.toInputString(cell);
    this.cellInput.show(
      layout.left,
      layout.top,
      value,
      !withoutFocus,
      layout.width,
      layout.height,
      layout.maxWidth,
      layout.maxHeight,
      !keyboardEntry,
    );
    this.cellInput.setCellPositionHint(
      layout.pinned ? toSref(cell) : undefined,
    );

    const style = await this.sheet!.getStyle(cell);
    this.cellInput.applyStyle(style);

    if (value.startsWith('=')) {
      this.formulaRanges = this.computeFormulaRanges(value);
      this.renderOverlay();
    }
  }

  /**
   * `isValidCellInput` checks if the key is a valid cell input.
   */
  private isValidCellInput(key: string): boolean {
    return key.length === 1;
  }

  /**
   * `renderSheet` renders the spreadsheet.
   */
  private async renderSheet(targetVersion: number = this.renderVersion) {
    const sheet = this.sheet;
    if (!sheet) {
      return;
    }

    // The row order this pass reads the grid against, and paints it with. The
    // fitted heights are lined up with it first: a peer's insert, delete or
    // move not yet reloaded may have left them behind.
    const axis = sheet.getStore().getAxisIndex('row');
    const realigned = this.rowDim.realignFitted(axis);

    // An undo or a remote change may have hidden or shown rows since the last
    // frame, and `freezeState` caches the frozen pane's size off `rowDim`.
    const rowsChanged = this.syncHiddenRowsFromSheet();
    const colsChanged = this.syncHiddenColumnsFromSheet();
    if (realigned || rowsChanged || colsChanged) {
      this.updateFreezeState();
    }

    const freeze = this.freezeState;

    this.syncScrollExtent();

    const viewport = this.viewport;
    const scroll = this.scroll;

    // Fetch grid for all visible quadrants
    const viewRange = this.viewRange;
    const fullRange: Range = [
      // Frozen panes always need top-left data available.
      { r: 1, c: 1 },
      { r: viewRange[1].r, c: viewRange[1].c },
    ];
    const grid = await sheet.fetchGrid(fullRange);
    if (sheet !== this.sheet || targetVersion !== this.renderVersion) {
      return;
    }

    // Rows are "fit to data" until somebody pins a height on them, so the
    // heights have to follow the content rather than the gesture that wrote
    // it — a value from the API, an import or a peer gets the same row growth
    // a locally typed one does. Sizing changes the layout the rest of this
    // pass was computed from, so hand the frame back and paint the next one.
    if (
      await this.applyAutoRowHeights(
        grid,
        fullRange[1].r,
        fullRange[1].c,
        axis,
      )
    ) {
      this.render();
      return;
    }
    if (sheet !== this.sheet || targetVersion !== this.renderVersion) {
      return;
    }

    // Build comment marker key set from all open threads
    // Note: In a multi-tab context, the frontend should filter threads by tabId before passing to renderSheet
    const allThreads = await sheet.getStore().listThreads();
    const commentCellKeys = buildOpenThreadKeySet(allThreads);

    this.gridCanvas.render(
      viewport,
      scroll,
      viewRange,
      sheet.getActiveCell(),
      grid,
      this.rowDim,
      this.colDim,
      sheet.getSelectionType(),
      sheet.getRange(),
      freeze,
      this.freezeHandleHover,
      sheet.getColStyles(),
      sheet.getRowStyles(),
      sheet.getSheetStyle(),
      sheet.getRangeStyles(),
      sheet.getConditionalFormats(),
      sheet.getMerges(),
      sheet.getFilterRange(),
      sheet.getFilteredColumns(),
      this.filterButtonHoverCol,
      sheet.getHiddenRows().size > 0 ? sheet.getHiddenRows() : undefined,
      sheet.getHiddenColumns().size > 0 ? sheet.getHiddenColumns() : undefined,
      this.hiddenIndicatorHover,
      this.zoom,
      // The order `grid` was read against, which is what it is painted with.
      axis,
      sheet.getStore().getAxisIndex('column'),
      commentCellKeys,
      sheet.getDataValidations(),
      // Every range of a multi-range selection lights its headers.
      sheet.getRanges(),
    );

    this.refreshLinkHoverAfterRender();
  }

  /**
   * `applyAutoRowHeights` sizes every fetched row to its content and returns
   * whether any height changed.
   *
   * A row is sized here only while it carries no entry in `rowHeights`: an
   * entry means somebody chose that height — by dragging the row border or
   * through the dimensions API — and a chosen height is never overruled. The
   * computed heights stay in this view's `DimensionIndex` and are never
   * written back, so an edited row keeps fitting its data instead of looking
   * manually sized to the next writer.
   *
   * `maxRow` bounds the pass to the rows actually fetched. A row that grew
   * out of the fetched range keeps its height rather than being shrunk back
   * on evidence that was not read, which would otherwise let the range and
   * the height chase each other from frame to frame.
   *
   * `maxCol` is the right edge of that same fetch, and the row's remaining
   * columns are read here before anything is measured. A row is as tall as
   * its tallest cell wherever that cell sits, so measuring only the columns
   * the painter needed would make a height depend on the horizontal scroll
   * position: scrolling a tall cell off to the right would shrink its row.
   * Both stores reach their cells through an index, so the extra read costs
   * what those columns actually hold rather than the width of the grid.
   *
   * `axis` is the row order `grid` was read against. The pass awaits, and an
   * insert, delete or move — a peer's reload or a local edit — may land
   * meanwhile; every write goes through the row's axis ID to where that row
   * sits now, so a height does not land on another row's index.
   */
  private async applyAutoRowHeights(
    grid: Grid,
    maxRow: number,
    maxCol: number,
    axis: AxisIndex,
  ): Promise<boolean> {
    const sheet = this.sheet;
    if (!sheet) {
      return false;
    }

    // A row being dragged by its border has no stored height until mouseup,
    // so sizing it mid-drag would pull it back to its content on every frame
    // and the drag would appear to do nothing.
    if (this.resizeDragging) {
      return false;
    }

    // The merges and the remaining columns are read now, an await after
    // `grid` was: rows renumbered in between would put them on other rows'
    // indices. Both are taken in the order of now and brought into `grid`'s.
    const toGrid = axisTranslator(sheet.getStore().getAxisIndex('row'), axis);

    // A merged block lays its text out against the block, not its top row,
    // so growing that row would count the block's height twice. Hidden rows
    // are measured like any other: `rowDim` draws them at zero whatever their
    // fitted height, which is then ready for when they are shown again.
    const skip = new Set<number>();
    for (const [sref, span] of sheet.getMerges()) {
      const row = span.rs > 1 ? toGrid(parseRef(sref).r) : undefined;
      if (row !== undefined) {
        skip.add(row);
      }
    }

    const measured = await this.fetchRowRemainder(
      sheet,
      grid,
      maxRow,
      maxCol,
      toGrid,
    );
    if (sheet !== this.sheet) {
      return false;
    }

    const heights = computeAutoRowHeights(
      measured,
      skip,
      sheet.getFontSizeLookup(),
    );

    // Nothing to size and nothing to shrink back: skip reading the stored
    // heights, which is the whole cost of this pass on an ordinary sheet.
    if (heights.size === 0 && !this.rowDim.hasFittedSizes()) {
      return false;
    }

    const pinned = await sheet.getStore().getDimensionSizes('row');
    if (sheet !== this.sheet) {
      return false;
    }

    // From here on nothing awaits, so the row order read now holds for every
    // write below. A reload that ran while this pass awaited has already
    // realigned the fitted heights; one that is still to run realigns these.
    const now = sheet.getStore().getAxisIndex('row');
    let changed = now !== axis && this.rowDim.realignFitted(now);
    let frozenChanged = changed;
    const toCurrent = axisTranslator(axis, now);
    const toMeasured = axisTranslator(now, axis);
    const frozenRows = this.freezeState.frozenRows;

    const fit = (row: number, height: number) => {
      if (pinned.has(row)) {
        // A chosen height is never overruled; a fitted one under it would
        // only show again if the pin were cleared, and then it is measured.
        if (this.rowDim.clearFittedSize(row)) {
          changed = true;
          frozenChanged ||= row <= frozenRows;
        }
        return;
      }
      if (
        (this.rowDim.getFittedSize(row) ?? DefaultCellHeight) === height
      ) {
        return;
      }
      this.rowDim.setFittedSize(row, height, now.idAt(row));
      changed = true;
      frozenChanged ||= row <= frozenRows;
    };

    // Rows still fitted from before but measured at the default now shrink
    // back. A merge anchor stays as it is: it was excluded from measurement,
    // so shrinking it would collapse it on evidence this pass did not read.
    // So does a row past the measured range, which the next pass that reaches
    // it measures instead — shrinking it here would let the range and the
    // height chase each other from frame to frame.
    for (const row of this.rowDim.getFittedIndices()) {
      const at = toMeasured(row);
      if (at === undefined || heights.has(at) || skip.has(at) || at > maxRow) {
        continue;
      }
      fit(row, DefaultCellHeight);
    }
    for (const [at, height] of heights) {
      const row = toCurrent(at);
      if (row !== undefined) {
        fit(row, height);
      }
    }

    // `freezeState` caches the frozen pane's pixel height off `rowDim`, so a
    // resized row inside the pane leaves every later frame painting the grid
    // against an offset the row no longer has.
    if (frozenChanged) {
      this.updateFreezeState();
    }

    return changed;
  }

  /**
   * `fetchRowRemainder` returns `grid` widened to every column of the rows it
   * covers, reading only the columns past `maxCol` that it does not already
   * hold. `toGrid` maps a row read now to its index in `grid`, or to nothing
   * if `grid` did not have that row.
   */
  private async fetchRowRemainder(
    sheet: Sheet,
    grid: Grid,
    maxRow: number,
    maxCol: number,
    toGrid: (row: number) => number | undefined,
  ): Promise<Grid> {
    const columns = sheet.getDimension().columns;
    if (maxCol >= columns) {
      return grid;
    }

    const rest = await sheet.fetchGrid([
      { r: 1, c: maxCol + 1 },
      { r: maxRow, c: columns },
    ]);
    if (rest.size === 0) {
      return grid;
    }

    const merged: Grid = new Map(grid);
    for (const [sref, cell] of rest) {
      const { r, c } = parseRef(sref);
      const row = toGrid(r);
      if (row !== undefined) {
        merged.set(toSref({ r: row, c }), cell);
      }
    }
    return merged;
  }

  /**
   * Re-reads the hovered cell's links once the painter has rebuilt them.
   *
   * `updateLinkHover` only runs from a mouse move, so a remote edit to the
   * cell the pointer is resting on would repaint new destinations while the
   * card kept showing the old ones — for as long as the pointer stayed still.
   */
  private refreshLinkHoverAfterRender(): void {
    const sref = this.hoveredLinkSref;
    if (sref === null) return;

    const urls = this.gridCanvas.linksInCell(sref).map((each) => each.url);
    const same =
      urls.length === this.hoveredLinkUrls.length &&
      urls.every((url, i) => url === this.hoveredLinkUrls[i]);
    if (same) return;

    this.hoveredLinkUrls = urls;
    // The cell lost its links entirely — close rather than show an empty card.
    if (urls.length === 0) {
      this.forgetLinkHover();
      this.onLinkHoverCallback?.(null);
      return;
    }
    // Already-shown card: replace its contents now. Still pending: the timer
    // will fire with the list this method just stored.
    if (this.linkHoverTimer === null) {
      this.onLinkHoverCallback?.({ sref, urls });
    }
  }

  /**
   * `syncHiddenRowsFromSheet` draws the sheet's hidden rows (filtered out, or
   * hidden by hand) at zero height. `rowDim` keeps hiding apart from the
   * sizes, so a shown row gets back whatever height it has without anything
   * having been saved for it. Returns whether that changed which rows are.
   */
  private syncHiddenRowsFromSheet(): boolean {
    const sheet = this.sheet;
    if (!sheet) return false;

    return this.rowDim.setHidden(sheet.getHiddenRows());
  }

  /**
   * `findAdjacentHiddenRows` finds user-hidden rows adjacent to the given range.
   */
  public findAdjacentHiddenRows(from: number, to: number): number[] {
    const sheet = this.sheet;
    if (!sheet) return [];
    const userHidden = sheet.getUserHiddenRows();
    if (userHidden.size === 0) return [];

    const result: number[] = [];
    // Scan upward from `from - 1`
    for (let r = from - 1; r >= 1; r--) {
      if (userHidden.has(r)) result.push(r);
      else break;
    }
    // Include hidden rows within the selection itself
    for (let r = from; r <= to; r++) {
      if (userHidden.has(r)) result.push(r);
    }
    // Scan downward from `to + 1`
    for (let r = to + 1; r <= (sheet.getDimension().rows || 1000000); r++) {
      if (userHidden.has(r)) result.push(r);
      else break;
    }
    return result;
  }

  /**
   * `findAdjacentHiddenColumns` finds user-hidden columns adjacent to the given range.
   */
  public findAdjacentHiddenColumns(from: number, to: number): number[] {
    const sheet = this.sheet;
    if (!sheet) return [];
    const userHidden = sheet.getHiddenColumns();
    if (userHidden.size === 0) return [];

    const result: number[] = [];
    // Scan left from `from - 1`
    for (let c = from - 1; c >= 1; c--) {
      if (userHidden.has(c)) result.push(c);
      else break;
    }
    // Include hidden columns within the selection itself
    for (let c = from; c <= to; c++) {
      if (userHidden.has(c)) result.push(c);
    }
    // Scan right from `to + 1`
    for (let c = to + 1; c <= (sheet.getDimension().columns || 18278); c++) {
      if (userHidden.has(c)) result.push(c);
      else break;
    }
    return result;
  }

  /**
   * `syncHiddenColumnsFromSheet` does for columns what
   * `syncHiddenRowsFromSheet` does for rows.
   */
  private syncHiddenColumnsFromSheet(): boolean {
    const sheet = this.sheet;
    if (!sheet) return false;

    return this.colDim.setHidden(sheet.getHiddenColumns());
  }

  /**
   * `syncScrollExtent` sizes the scroll area for the current grid, viewport
   * and zoom. The scroll container represents only unfrozen content, but the
   * frozen pixel size is added back so the user can scroll far enough to
   * reveal the last rows/columns that would otherwise be hidden behind the
   * frozen area.
   */
  private syncScrollExtent(): void {
    if (!this.sheet) return;
    const gridSize = this.gridSize;
    const port = this.viewport;
    this.gridContainer.updateDummySize(
      scrollExtent(gridSize.width + RowHeaderWidth, port.width, this.zoom),
      scrollExtent(gridSize.height + DefaultCellHeight, port.height, this.zoom),
    );
  }

  private get gridSize(): Size {
    const dimension = this.sheet!.getDimension();
    return {
      width: this.colDim.getOffset(dimension.columns + 1),
      height: this.rowDim.getOffset(dimension.rows + 1),
    };
  }

  /**
   * `viewport` returns the viewport of the scroll container.
   * It returns the position and size of the scroll container.
   */
  private get viewport(): BoundingRect {
    return this.gridContainer.getViewport();
  }

  /**
   * `scroll` returns the scroll position of the scroll container.
   */
  private get scroll(): Position {
    return this.gridContainer.getScrollPosition();
  }

  /**
   * `scroll` sets the scroll position of the scroll container.
   */
  private set scroll(position: { left?: number; top?: number }) {
    this.gridContainer.setScrollPosition(position);
  }
}
