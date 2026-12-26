// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from '../../src/model/worksheet/sheet';
import { MemStore } from '../../src/store/memory';
import { Spreadsheet } from '../../src/view/spreadsheet';
import { CellInput } from '../../src/view/cellinput';
import { FormulaBar } from '../../src/view/formulabar';
import { FunctionBrowser } from '../../src/view/function-browser';
import { DefaultCellHeight, RowHeaderWidth } from '../../src/view/layout';
import { stubPointer } from '../helpers/coarse-pointer';

/* eslint-disable @typescript-eslint/no-explicit-any */

let container: HTMLDivElement;
let mounted: any[] = [];

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom has neither, and both editors read and write through innerText.
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() {
      return this.textContent;
    },
    set(value: string) {
      this.textContent = value;
    },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  // Opening an editor reads the cell after the call that opened it returns.
  await new Promise((resolve) => setTimeout(resolve, 10));
  for (const ws of mounted) ws.cleanup();
  mounted = [];
  delete (HTMLElement.prototype as any).innerText;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function mount(options: { phone?: boolean; readOnly?: boolean } = {}) {
  const spreadsheet = new Spreadsheet(container, {
    readOnly: options.readOnly,
    hideFormulaBar: options.phone,
    hideAutofillHandle: options.phone,
    showMobileHandles: options.phone,
  });
  const ws = (spreadsheet as any).worksheet as any;
  mounted.push(ws);
  vi.spyOn(ws, 'render').mockImplementation(() => {});
  vi.spyOn(ws, 'renderOverlay').mockImplementation(() => {});
  await spreadsheet.initialize(new MemStore());
  vi.spyOn(ws.gridContainer, 'getViewport').mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  });
  const input = ws.cellInput.getInput() as HTMLDivElement;
  // jsdom does not focus a contenteditable without a tabindex.
  input.tabIndex = -1;
  ws.formulaBar.getFormulaInput().tabIndex = -1;
  return { spreadsheet, ws, input, sheet: ws.sheet as Sheet };
}

const press = (target: EventTarget, key: string) => {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
};
const tap = async (ws: any, x: number, y: number) => {
  const event = new MouseEvent('mousedown', { button: 0, cancelable: true });
  Object.defineProperties(event, {
    offsetX: { value: x },
    offsetY: { value: y },
  });
  await ws.handleMouseDown(event);
  document.dispatchEvent(new MouseEvent('mouseup'));
  return event;
};
/** The middle of a default-sized cell. */
const cellAt = (r: number, c: number): [number, number] => [
  RowHeaderWidth + (c - 0.5) * 100,
  DefaultCellHeight + (r - 0.5) * DefaultCellHeight,
];

describe('fields on a coarse pointer', () => {
  it('floors the cell editor at 16px, whatever the zoom', () => {
    stubPointer(true);
    const cell = new CellInput();
    expect(cell.getInput().style.fontSize).toBe('16px');
    cell.setZoom(0.5);
    expect(cell.getInput().style.fontSize).toBe('16px');
    cell.setZoom(2);
    expect(cell.getInput().style.fontSize).toBe('26px');
  });

  it('gives the formula bar a 44px row and 16px text', () => {
    stubPointer(true);
    const bar = new FormulaBar();
    expect(bar.getContainer().style.height).toBe('44px');
    expect(bar.getFormulaInput().style.fontSize).toBe('16px');
    expect(bar.getNameBox().style.fontSize).toBe('16px');
  });

  it('leaves a mouse the compact bar', () => {
    stubPointer(false);
    const bar = new FormulaBar();
    expect(bar.getContainer().style.height).toBe('23px');
    expect(bar.getFormulaInput().style.fontSize).toBe('12px');
    expect(bar.getNameBox().style.fontSize).toBe('12px');
  });

  it('opens the function browser without raising the keyboard', async () => {
    stubPointer(true);
    const browser = new FunctionBrowser();
    document.body.appendChild(browser.getContainer());
    browser.show();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(document.body);
  });

  it('does not insert a function when a finger lands to scroll the list', () => {
    stubPointer(true);
    const browser = new FunctionBrowser();
    document.body.appendChild(browser.getContainer());
    const onInsert = vi.fn();
    browser.setOnInsert(onInsert);
    browser.show();
    const row = browser.getContainer().querySelector('[data-func-name]')!;
    const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
    Object.defineProperty(down, 'pointerType', { value: 'touch' });
    row.dispatchEvent(down);
    expect(onInsert).not.toHaveBeenCalled();
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(onInsert).toHaveBeenCalledTimes(1);
  });
});

describe('selecting on a tablet', () => {
  it('takes keys without raising the software keyboard', async () => {
    stubPointer(true);
    const { ws, input } = await mount();
    await tap(ws, ...cellAt(3, 2));
    // `inputmode="none"`: focused for a hardware keyboard and its IME, with
    // no software keyboard.
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('inputmode')).toBe('none');
  });

  it('raises the keyboard on a double tap', async () => {
    stubPointer(true);
    const { ws, input } = await mount();
    await tap(ws, ...cellAt(3, 2));
    const blurred = vi.fn();
    input.addEventListener('blur', blurred);
    ws.handleDblClickAt(...cellAt(3, 2));
    // Synchronously: iOS raises it only inside the gesture, and only for a
    // field that gains focus after `inputmode` changed.
    expect(input.hasAttribute('inputmode')).toBe(false);
    expect(blurred).toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });

  it('keeps the keyboard up from one entry to the next', async () => {
    stubPointer(true);
    const { ws, input, sheet } = await mount();
    ws.handleDblClickAt(...cellAt(1, 1));
    await vi.waitFor(() => expect(ws.cellInput.isPrimed()).toBe(false));
    input.textContent = '7';
    press(input, 'Enter');
    await vi.waitFor(() => expect(sheet.getActiveCell()).toEqual({ r: 2, c: 1 }));
    await vi.waitFor(() => expect(ws.cellInput.isPrimed()).toBe(true));
    expect(input.hasAttribute('inputmode')).toBe(false);
    expect(document.activeElement).toBe(input);
    await tap(ws, ...cellAt(5, 1));
    expect(input.getAttribute('inputmode')).toBe('none');
  });

  it('reaches the grid from a hardware key with nothing focused', async () => {
    stubPointer(true);
    const { ws, input, sheet } = await mount();
    input.blur();
    expect(document.activeElement).toBe(document.body);
    press(document.body, 'ArrowDown');
    await vi.waitFor(() => expect(sheet.getActiveCell()).toEqual({ r: 2, c: 1 }));
    input.blur();
    press(document.body, 'a');
    await vi.waitFor(() => expect(ws.cellInput.isPrimed()).toBe(false));
    expect(document.activeElement).toBe(input);
  });

  it('commits an edit whose keyboard was dismissed', async () => {
    stubPointer(true);
    const { ws, input, sheet } = await mount();
    ws.handleDblClickAt(...cellAt(1, 1));
    await vi.waitFor(() => expect(ws.cellInput.isPrimed()).toBe(false));
    input.textContent = 'kept';
    input.blur();
    await tap(ws, ...cellAt(4, 3));
    expect(await sheet.toInputString({ r: 1, c: 1 })).toBe('kept');
  });

  it('leaves a mouse alone', async () => {
    stubPointer(false);
    const { ws, input } = await mount();
    await tap(ws, ...cellAt(3, 2));
    expect(document.activeElement).toBe(input);
    expect(input.hasAttribute('inputmode')).toBe(false);
  });
});

describe('touch handles', () => {
  it('has selection handles on a tablet, and none for a mouse', async () => {
    stubPointer(true);
    const tablet = await mount();
    tablet.sheet.selectStart({ r: 2, c: 2 });
    const corner: [number, number] = [
      RowHeaderWidth + 200,
      DefaultCellHeight * 3,
    ];
    expect(tablet.spreadsheet.detectMobileSelectionHandle(...corner)).toBe('end');

    stubPointer(false);
    const mouse = await mount();
    mouse.sheet.selectStart({ r: 2, c: 2 });
    expect(mouse.spreadsheet.detectMobileSelectionHandle(...corner)).toBeNull();
  });

  it('resizes the selected columns from the grip on their header', async () => {
    stubPointer(true);
    const { spreadsheet, sheet } = await mount({ phone: true });
    const setWidth = vi.spyOn(sheet, 'setColumnWidth');
    sheet.selectColumn(2);
    sheet.selectColumnRange(2, 3);
    const x = RowHeaderWidth + 300;
    const y = DefaultCellHeight / 2;
    expect(spreadsheet.detectMobileSelectionHandle(x, y)).toBe('resize');

    spreadsheet.startMobileHandleDrag('resize', x, y);
    const move = new Event('touchmove', { cancelable: true });
    Object.defineProperty(move, 'touches', {
      value: [{ clientX: x + 40, clientY: y }],
    });
    document.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(true);
    document.dispatchEvent(new Event('touchend'));

    expect(setWidth.mock.calls).toEqual([
      [2, 140],
      [3, 140],
    ]);
  });

  it('takes no touch for a corner handle a whole column does not draw', async () => {
    stubPointer(true);
    const { spreadsheet, sheet } = await mount({ phone: true });
    sheet.selectColumn(2);
    const corner: [number, number] = [RowHeaderWidth + 100, DefaultCellHeight];
    // With no grip on screen, as when the column's far edge is scrolled away.
    const { worksheet } = spreadsheet as unknown as {
      worksheet: { getResizeGrip(): unknown };
    };
    vi.spyOn(worksheet, 'getResizeGrip').mockReturnValue(null);
    expect(spreadsheet.detectMobileSelectionHandle(...corner)).toBeNull();
  });

  it('leaves the size alone when the grip is only tapped', async () => {
    stubPointer(true);
    const { spreadsheet, sheet } = await mount({ phone: true });
    const setHeight = vi.spyOn(sheet, 'setRowHeight');
    sheet.selectRow(2);
    const x = RowHeaderWidth / 2;
    const y = DefaultCellHeight * 3;
    expect(spreadsheet.detectMobileSelectionHandle(x, y)).toBe('resize');
    spreadsheet.startMobileHandleDrag('resize', x, y);
    document.dispatchEvent(new Event('touchend'));
    // A stored height would stop the row fitting its content.
    expect(setHeight).not.toHaveBeenCalled();
  });

  it('has no resize grip for a viewer', async () => {
    stubPointer(true);
    const { spreadsheet, sheet } = await mount({
      phone: true,
      readOnly: true,
    });
    sheet.selectColumn(2);
    expect(
      spreadsheet.detectMobileSelectionHandle(
        RowHeaderWidth + 200,
        DefaultCellHeight / 2,
      ),
    ).toBeNull();
  });

  it('fills the selection down through the public API', async () => {
    const { spreadsheet, sheet } = await mount();
    await sheet.setData({ r: 1, c: 1 }, '5');
    sheet.selectStart({ r: 1, c: 1 });
    sheet.selectEnd({ r: 3, c: 1 });
    await spreadsheet.fillSelection('down');
    expect(await sheet.toInputString({ r: 3, c: 1 })).toBe('5');
  });
});

describe('external editor (the phone edit panel)', () => {
  it('offers a tapped cell as a reference before moving off the edit', async () => {
    stubPointer(true);
    const { spreadsheet, ws, sheet } = await mount({ phone: true });
    const insertReference = vi.fn(() => true);
    spreadsheet.setExternalEditor({ insertReference, insertFunction: vi.fn() });

    const event = await tap(ws, ...cellAt(4, 3));
    expect(insertReference).toHaveBeenLastCalledWith('C4');
    // Keeps focus, and with it the keyboard, in the panel.
    expect(event.defaultPrevented).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 1, c: 1 });

    await tap(ws, RowHeaderWidth + 150, DefaultCellHeight / 2);
    expect(insertReference).toHaveBeenLastCalledWith('B:B');
    expect(sheet.getSelectionType()).toBe('cell');

    insertReference.mockReturnValue(false);
    await tap(ws, ...cellAt(4, 3));
    expect(sheet.getActiveCell()).toEqual({ r: 4, c: 3 });
  });

  it('commits to the named cell after the selection moved', async () => {
    const { spreadsheet, sheet } = await mount();
    sheet.selectStart({ r: 5, c: 5 });
    await spreadsheet.commitExternalEdit('v', { r: 2, c: 1 });
    expect(await sheet.toInputString({ r: 2, c: 1 })).toBe('v');
    expect(await sheet.toInputString({ r: 5, c: 5 })).toBe('');
  });

  it('commits and reopens the panel on the next row', async () => {
    const { spreadsheet, sheet } = await mount();
    await sheet.setData({ r: 2, c: 1 }, 'next');
    const opened = vi.fn();
    spreadsheet.setMobileEditCallback(opened);
    await spreadsheet.commitExternalEditAndAdvance('one');
    expect(await sheet.toInputString({ r: 1, c: 1 })).toBe('one');
    expect(opened).toHaveBeenCalledWith('A2', 'next');
  });

  it('stays on the cell when its validation rejects the value', async () => {
    const { spreadsheet, sheet } = await mount();
    await sheet.setDataValidations([
      {
        id: 'r',
        kind: 'list',
        ranges: [[{ r: 1, c: 1 }, { r: 1, c: 1 }]],
        list: ['yes'],
        onInvalid: 'reject',
      } as any,
    ]);
    const opened = vi.fn();
    const rejected = vi.fn();
    spreadsheet.setMobileEditCallback(opened);
    spreadsheet.onValidationError(rejected);
    await spreadsheet.commitExternalEditAndAdvance('no');
    expect(rejected).toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(sheet.getActiveCell()).toEqual({ r: 1, c: 1 });
  });

  it('sends a browsed function to the panel', async () => {
    const { spreadsheet, ws } = await mount({ phone: true });
    const opened = vi.fn();
    spreadsheet.setMobileEditCallback(opened);
    await ws.insertFunctionFromBrowser('SUM');
    expect(opened).toHaveBeenCalledWith('A1', '', '=SUM(');

    const insertFunction = vi.fn();
    spreadsheet.setExternalEditor({ insertReference: () => false, insertFunction });
    await ws.insertFunctionFromBrowser('MAX');
    expect(insertFunction).toHaveBeenCalledWith('MAX');
  });
});

describe('editing over the software keyboard', () => {
  it('keeps the edited cell in view when the grid shrinks', async () => {
    stubPointer(true);
    const { ws } = await mount();
    const reveal = vi.spyOn(ws, 'scrollIntoView').mockImplementation(() => {});
    ws.handleResize();
    expect(reveal).not.toHaveBeenCalled();
    ws.handleDblClickAt(...cellAt(1, 1));
    await vi.waitFor(() => expect(ws.cellInput.isPrimed()).toBe(false));
    ws.handleResize();
    expect(reveal).toHaveBeenCalledTimes(1);
    ws.cellInput.hide();
    ws.setExternalEditor({ insertReference: () => false, insertFunction() {} });
    ws.handleResize();
    expect(reveal).toHaveBeenCalledTimes(2);
  });
});

describe('filter popup on a coarse pointer', () => {
  it('has 44px buttons and rows', async () => {
    stubPointer(true);
    const { ws } = await mount();
    ws.filterPanelState = {
      col: 1,
      values: ['a'],
      selected: new Set(['a']),
      initialSelected: new Set(['a']),
      search: '',
      mode: 'values',
      condition: { op: 'contains', value: '' },
      initialCondition: { op: 'contains', value: '' },
      hasExistingCondition: false,
    };
    ws.renderFilterPanel();
    const panel = ws.filterPanel as HTMLElement;
    for (const button of panel.querySelectorAll('button')) {
      expect(button.style.minHeight).toBe('44px');
    }
    for (const row of panel.querySelectorAll('label')) {
      expect(row.style.minHeight).toBe('44px');
    }
  });
});

