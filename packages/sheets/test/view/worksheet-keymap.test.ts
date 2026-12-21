// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { isMac } from '@wafflebase/core/keymap';
import { Worksheet } from '../../src/view/worksheet';

/** The platform modifier (⌘ on a Mac, Ctrl elsewhere) of the test host. */
const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

type GridSheetMock = {
  resizeRange: ReturnType<typeof vi.fn>;
  resizeRangeToEdge: ReturnType<typeof vi.fn>;
  moveToEdge: ReturnType<typeof vi.fn>;
  move: ReturnType<typeof vi.fn>;
  getActiveCell: ReturnType<typeof vi.fn>;
  getRange: ReturnType<typeof vi.fn>;
  getSelectionType: ReturnType<typeof vi.fn>;
};

type GridContext = {
  sheet: GridSheetMock;
  readOnly: boolean;
  render: ReturnType<typeof vi.fn>;
  scrollIntoView: ReturnType<typeof vi.fn>;
  getRangeExtentRef: () => { r: number; c: number };
  showCellInput: ReturnType<typeof vi.fn>;
  isValidCellInput: ReturnType<typeof vi.fn>;
  copy: ReturnType<typeof vi.fn>;
  paste: ReturnType<typeof vi.fn>;
  renderOverlay: ReturnType<typeof vi.fn>;
  primeCellInputForSelection: ReturnType<typeof vi.fn>;
  cellInput: {
    isFocused: ReturnType<typeof vi.fn>;
    isPrimed: ReturnType<typeof vi.fn>;
  };
};

const handleGridKeydown = (
  Worksheet.prototype as unknown as {
    handleGridKeydown: (e: KeyboardEvent) => Promise<void>;
  }
).handleGridKeydown;

const getRangeExtentRef = (
  Worksheet.prototype as unknown as {
    getRangeExtentRef: () => { r: number; c: number };
  }
).getRangeExtentRef;

const createContext = (): GridContext => ({
  sheet: {
    resizeRange: vi.fn().mockReturnValue(false),
    resizeRangeToEdge: vi.fn().mockResolvedValue(false),
    moveToEdge: vi.fn().mockResolvedValue(false),
    move: vi.fn().mockReturnValue(false),
    getActiveCell: vi.fn().mockReturnValue({ r: 1, c: 1 }),
    getRange: vi.fn().mockReturnValue(undefined),
    getSelectionType: vi.fn().mockReturnValue('cell'),
  },
  readOnly: false,
  render: vi.fn(),
  scrollIntoView: vi.fn(),
  getRangeExtentRef,
  showCellInput: vi.fn(),
  isValidCellInput: vi.fn().mockReturnValue(false),
  copy: vi.fn(),
  paste: vi.fn(),
  renderOverlay: vi.fn(),
  primeCellInputForSelection: vi.fn(),
  cellInput: {
    isFocused: vi.fn().mockReturnValue(false),
    isPrimed: vi.fn().mockReturnValue(false),
  },
});

const createEvent = (
  key: string,
  modifiers: Partial<
    Pick<
      KeyboardEvent,
      'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing' | 'keyCode'
    >
  >,
) => {
  const preventDefault = vi.fn();
  const event = {
    key,
    ctrlKey: modifiers.ctrlKey ?? false,
    metaKey: modifiers.metaKey ?? false,
    shiftKey: modifiers.shiftKey ?? false,
    isComposing: modifiers.isComposing ?? false,
    keyCode: modifiers.keyCode ?? 0,
    altKey: false,
    preventDefault,
  } as unknown as KeyboardEvent;
  return { event, preventDefault };
};

describe('Worksheet grid keymap', () => {
  it('uses Mod+Arrow to move to content edge', async () => {
    const ctx = createContext();
    ctx.sheet.moveToEdge.mockResolvedValue(true);
    const { event, preventDefault } = createEvent('ArrowRight', MOD);

    await handleGridKeydown.call(ctx, event);

    expect(ctx.sheet.moveToEdge).toHaveBeenCalledWith('right');
    expect(ctx.sheet.move).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
    expect(ctx.render).toHaveBeenCalledTimes(1);
    expect(ctx.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('extends the selection to the content edge on Mod+Shift+Arrow', async () => {
    const ctx = createContext();
    ctx.sheet.resizeRangeToEdge.mockResolvedValue(true);
    const { event } = createEvent('ArrowDown', { ...MOD, shiftKey: true });

    await handleGridKeydown.call(ctx, event);

    expect(ctx.sheet.resizeRangeToEdge).toHaveBeenCalledWith('down');
    expect(ctx.sheet.resizeRange).not.toHaveBeenCalled();
    expect(ctx.sheet.moveToEdge).not.toHaveBeenCalled();
    expect(ctx.sheet.move).not.toHaveBeenCalled();
  });

  it('scrolls to the moving selection extent for Shift+Arrow', async () => {
    const ctx = createContext();
    ctx.sheet.resizeRange.mockReturnValue(true);
    ctx.sheet.getActiveCell.mockReturnValue({ r: 5, c: 5 });
    ctx.sheet.getRange.mockReturnValue([
      { r: 3, c: 4 },
      { r: 5, c: 5 },
    ]);
    const { event } = createEvent('ArrowDown', { shiftKey: true });

    await handleGridKeydown.call(ctx, event);

    expect(ctx.scrollIntoView).toHaveBeenCalledWith({ r: 3, c: 4 });
  });

  it('keeps active-cell scrolling for non-cell Shift selections', async () => {
    const ctx = createContext();
    ctx.sheet.resizeRange.mockReturnValue(true);
    ctx.sheet.getSelectionType.mockReturnValue('row');
    const { event } = createEvent('ArrowDown', { shiftKey: true });

    await handleGridKeydown.call(ctx, event);

    expect(ctx.sheet.getRange).not.toHaveBeenCalled();
    expect(ctx.sheet.getActiveCell).not.toHaveBeenCalled();
    expect(ctx.scrollIntoView).toHaveBeenCalledWith(undefined);
  });

  it('starts in-cell editing for printable grid input', async () => {
    const ctx = createContext();
    ctx.isValidCellInput.mockReturnValue(true);
    const { event } = createEvent('a', {});

    await handleGridKeydown.call(ctx, event);

    expect(ctx.showCellInput).toHaveBeenCalledWith(true, false, true);
  });

  it('starts in-cell editing for IME composition key events', async () => {
    const ctx = createContext();
    const { event } = createEvent('ㄱ', { keyCode: 229 });

    await handleGridKeydown.call(ctx, event);

    expect(ctx.showCellInput).toHaveBeenCalledWith(true, false, true);
    expect(ctx.isValidCellInput).not.toHaveBeenCalled();
  });

  it('keeps primed input open instead of reopening editor on typing', async () => {
    const ctx = createContext();
    ctx.cellInput.isFocused.mockReturnValue(true);
    ctx.cellInput.isPrimed.mockReturnValue(true);
    ctx.isValidCellInput.mockReturnValue(true);
    const { event } = createEvent('a', {});

    await handleGridKeydown.call(ctx, event);

    expect(ctx.showCellInput).not.toHaveBeenCalled();
  });
});

describe('Worksheet document keydown routing', () => {
  const handleKeyDown = (
    Worksheet.prototype as unknown as {
      handleKeyDown: (e: KeyboardEvent) => void;
    }
  ).handleKeyDown;

  const setup = () => {
    document.body.innerHTML = '';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handleGridKeydown = vi.fn();
    const ctx = {
      container,
      formulaBar: {
        isNameBoxTarget: () => false,
        isFocused: () => false,
      },
      functionBrowser: {
        isVisible: () => false,
        contains: () => false,
      },
      cellInput: { isFocused: () => false, isPrimed: () => false },
      isExternalInput: (
        Worksheet.prototype as unknown as { isExternalInput: unknown }
      ).isExternalInput,
      isHostLayerKey: (
        Worksheet.prototype as unknown as { isHostLayerKey: unknown }
      ).isHostLayerKey,
      handleGridKeydown,
    };
    return { ctx, container, handleGridKeydown };
  };

  const dispatch = (
    ctx: unknown,
    target: EventTarget,
    key: string,
    init: KeyboardEventInit = {},
    prevented = false,
  ) => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    Object.defineProperty(event, 'target', { value: target });
    if (prevented) event.preventDefault();
    handleKeyDown.call(ctx, event);
  };

  it('routes a plain key from the page body to the grid', () => {
    const { ctx, handleGridKeydown } = setup();
    dispatch(ctx, document.body, 'ArrowDown');
    expect(handleGridKeydown).toHaveBeenCalledTimes(1);
  });

  it('skips a key another handler already consumed', () => {
    const { ctx, handleGridKeydown } = setup();
    dispatch(ctx, document.body, 'ArrowDown', {}, true);
    expect(handleGridKeydown).not.toHaveBeenCalled();
  });

  it('skips keys aimed at an open host menu or dialog', () => {
    const { ctx, handleGridKeydown } = setup();
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-state', 'open');
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    menu.appendChild(item);
    document.body.appendChild(menu);

    dispatch(ctx, item, 'ArrowDown');
    dispatch(ctx, menu, 'a');
    dispatch(ctx, item, 'Enter');

    expect(handleGridKeydown).not.toHaveBeenCalled();
  });

  it('leaves Enter and Space on a focused toolbar button to the button', () => {
    const { ctx, handleGridKeydown } = setup();
    const button = document.createElement('button');
    document.body.appendChild(button);

    dispatch(ctx, button, 'Enter');
    dispatch(ctx, button, ' ');
    expect(handleGridKeydown).not.toHaveBeenCalled();

    // Typing after clicking a toolbar button still starts an edit.
    dispatch(ctx, button, 'a');
    expect(handleGridKeydown).toHaveBeenCalledTimes(1);
  });

  it('keeps handling keys whose target is inside the sheet', () => {
    const { ctx, container, handleGridKeydown } = setup();
    const inner = document.createElement('button');
    container.appendChild(inner);
    dispatch(ctx, inner, 'Enter');
    expect(handleGridKeydown).toHaveBeenCalledTimes(1);
  });
});
