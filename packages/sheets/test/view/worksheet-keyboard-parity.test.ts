import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMac } from '@wafflebase/core/keymap';
import { Worksheet } from '../../src/view/worksheet';
import { Sheet } from '../../src/model/worksheet/sheet';
import { MemStore } from '../../src/store/memory';
import type { Ref } from '../../src/model/core/types';

/**
 * Google Sheets keyboard parity for the grid: the Tab…Enter return column,
 * fill down / right, F2, and the row / column selection chords. Built on a
 * real `Sheet` (selection is the thing under test) with the DOM-facing
 * collaborators stubbed, the technique `worksheet-keymap.test.ts` uses.
 */
type Proto = {
  handleGridKeydown: (e: KeyboardEvent) => Promise<void>;
  handleEditorKeydown: (
    e: KeyboardEvent,
    source: 'formulaBar' | 'cellInput',
  ) => Promise<void>;
  recordTabMove: (from: Ref) => void;
  takeTabReturn: () => Ref | null;
  fillSelection: (direction: 'down' | 'right') => Promise<void>;
  selectEntireAxis: (axis: 'row' | 'column') => void;
  navigateFromNameBox: (text: string) => boolean;
  preventCommitKeyDefault: (e: KeyboardEvent, source: string) => void;
};
const proto = Worksheet.prototype as unknown as Proto;

/** The platform modifier (⌘ on a Mac, Ctrl elsewhere) of the test host. */
const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

function createContext(sheet = new Sheet(new MemStore())) {
  const nameBox = { blur: vi.fn() };
  const ctx = {
    sheet,
    readOnly: false,
    editMode: false,
    tabRun: null,
    render: vi.fn(),
    renderOverlay: vi.fn(),
    scrollIntoView: vi.fn(),
    getRangeExtentRef: () => sheet.getActiveCell(),
    primeCellInputForSelection: vi.fn(),
    showCellInput: vi.fn(),
    isValidCellInput: (key: string) => key.length === 1,
    finishEditing: vi.fn().mockResolvedValue(true),
    focusGrid: vi.fn(),
    handleAutocompleteKeydown: vi.fn().mockReturnValue(false),
    isArrowKey: (e: KeyboardEvent) => e.key.startsWith('Arrow'),
    isInFormulaRangeMode: vi.fn().mockReturnValue(false),
    activeCellLinks: () => [],
    cellInput: {
      isFocused: vi.fn().mockReturnValue(true),
      isPrimed: vi.fn().mockReturnValue(true),
      isShown: vi.fn().mockReturnValue(true),
      hasFormula: vi.fn().mockReturnValue(false),
      getInput: vi.fn().mockReturnValue({}),
      imeNeedsCommitKey: vi.fn().mockReturnValue(false),
    },
    formulaBar: {
      getFormulaInput: vi.fn().mockReturnValue({}),
      getNameBox: vi.fn().mockReturnValue(nameBox),
    },
    nameBox,
    recordTabMove: proto.recordTabMove,
    editorHasKeyboard: () => false,
    preventCommitKeyDefault: proto.preventCommitKeyDefault,
    takeTabReturn: proto.takeTabReturn,
    fillSelection: proto.fillSelection,
    selectEntireAxis: proto.selectEntireAxis,
    handleGridKeydown: proto.handleGridKeydown,
    handleEditorKeydown: proto.handleEditorKeydown,
  };
  return ctx;
}

type Ctx = ReturnType<typeof createContext>;

const key = (
  k: string,
  mods: Partial<
    Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>
  > = {},
) => {
  const preventDefault = vi.fn();
  const event = {
    key: k,
    shiftKey: mods.shiftKey ?? false,
    ctrlKey: mods.ctrlKey ?? false,
    metaKey: mods.metaKey ?? false,
    altKey: mods.altKey ?? false,
    isComposing: false,
    keyCode: 0,
    preventDefault,
  } as unknown as KeyboardEvent;
  return { event, preventDefault };
};

/** Typing a value and committing it with Tab / Enter from the cell editor. */
const commitWith = (ctx: Ctx, k: string, mods = {}) =>
  proto.handleEditorKeydown.call(ctx, key(k, mods).event, 'cellInput');
const gridKey = (ctx: Ctx, k: string, mods = {}) =>
  proto.handleGridKeydown.call(ctx, key(k, mods).event);

describe('Tab…Enter return column', () => {
  it('returns to the column where the Tab run started', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 1, c: 1 });

    for (let i = 0; i < 4; i++) await commitWith(ctx, 'Tab');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 1, c: 5 });

    await commitWith(ctx, 'Enter');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 1 });
  });

  it('counts plain grid Tabs as part of the run', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 3, c: 2 });

    await commitWith(ctx, 'Tab');
    await gridKey(ctx, 'Tab');
    await commitWith(ctx, 'Enter');

    expect(ctx.sheet.getActiveCell()).toEqual({ r: 4, c: 2 });
  });

  it('starts a new run after the next Enter', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 1, c: 1 });
    await commitWith(ctx, 'Tab');
    await commitWith(ctx, 'Enter');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 1 });

    // A plain Enter now moves straight down.
    ctx.sheet.selectStart({ r: 2, c: 3 });
    await commitWith(ctx, 'Enter');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 3, c: 3 });
  });

  it('forgets the run once the selection is moved some other way', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 1, c: 1 });
    await commitWith(ctx, 'Tab');
    await commitWith(ctx, 'Tab');

    // Arrow navigation resets the anchor.
    await gridKey(ctx, 'ArrowDown');
    await commitWith(ctx, 'Enter');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 3, c: 3 });
  });

  it('forgets the run when the user clicks elsewhere', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 1, c: 1 });
    await commitWith(ctx, 'Tab');
    // A click: the selection lands somewhere the Tab did not put it.
    ctx.sheet.selectStart({ r: 7, c: 4 });
    await commitWith(ctx, 'Enter');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 8, c: 4 });
  });

  it('returns on a grid Enter after plain grid Tabs', async () => {
    // B2, Tab, Tab (no editing) lands on D2; Enter goes to B3 rather than
    // opening the editor on D2.
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 2, c: 2 });

    await gridKey(ctx, 'Tab');
    await gridKey(ctx, 'Tab');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 4 });

    await gridKey(ctx, 'Enter');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 3, c: 2 });
    expect(ctx.showCellInput).not.toHaveBeenCalled();
    expect(ctx.tabRun).toBeNull();
    expect(ctx.primeCellInputForSelection).toHaveBeenCalled();

    // The run is consumed: the next grid Enter opens the editor again.
    await gridKey(ctx, 'Enter');
    expect(ctx.showCellInput).toHaveBeenCalledTimes(1);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 3, c: 2 });
  });

  it('opens the editor on a grid Enter without a Tab run', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 2, c: 2 });
    await gridKey(ctx, 'Enter');
    expect(ctx.showCellInput).toHaveBeenCalledTimes(1);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 2 });
  });

  it('keeps Shift+Enter on the grid opening the editor', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 2, c: 2 });
    await gridKey(ctx, 'Tab');
    await gridKey(ctx, 'Enter', { shiftKey: true });
    expect(ctx.showCellInput).toHaveBeenCalledTimes(1);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 3 });
  });

  it('does not return on Shift+Enter', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 5, c: 1 });
    await commitWith(ctx, 'Tab');
    await commitWith(ctx, 'Enter', { shiftKey: true });
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 4, c: 2 });
  });
});

describe('fill down / right', () => {
  it('binds Mod+D and Mod+R', async () => {
    const ctx = createContext();
    ctx.fillSelection = vi.fn().mockResolvedValue(undefined);

    const d = key('d', MOD);
    await proto.handleGridKeydown.call(ctx, d.event);
    expect(ctx.fillSelection).toHaveBeenCalledWith('down');
    expect(d.preventDefault).toHaveBeenCalled();

    const r = key('r', MOD);
    await proto.handleGridKeydown.call(ctx, r.event);
    expect(ctx.fillSelection).toHaveBeenCalledWith('right');
    expect(r.preventDefault).toHaveBeenCalled();
  });

  it('leaves Mod+Shift+D alone', async () => {
    const ctx = createContext();
    ctx.fillSelection = vi.fn();
    await gridKey(ctx, 'd', { ...MOD, shiftKey: true });
    expect(ctx.fillSelection).not.toHaveBeenCalled();
  });

  it('fills the selection through the sheet and repaints', async () => {
    const ctx = createContext();
    await ctx.sheet.setData({ r: 1, c: 1 }, 'top');
    ctx.sheet.selectStart({ r: 1, c: 1 });
    ctx.sheet.selectEnd({ r: 3, c: 1 });

    await proto.fillSelection.call(ctx, 'down');

    expect(await ctx.sheet.toDisplayString({ r: 3, c: 1 })).toBe('top');
    expect(ctx.render).toHaveBeenCalled();
  });

  it('refuses to fill for a read-only viewer', async () => {
    const ctx = createContext();
    ctx.readOnly = true;
    await ctx.sheet.setData({ r: 1, c: 1 }, 'top');
    ctx.sheet.selectStart({ r: 1, c: 1 });
    ctx.sheet.selectEnd({ r: 2, c: 1 });

    await proto.fillSelection.call(ctx, 'down');

    expect(await ctx.sheet.toDisplayString({ r: 2, c: 1 })).toBe('');
  });
});

describe('F2', () => {
  it('opens the editor on the active cell with its value', async () => {
    const ctx = createContext();
    const { event, preventDefault } = key('F2');
    await proto.handleGridKeydown.call(ctx, event);
    // No arguments: keep the value, focus it, caret at the end.
    expect(ctx.showCellInput).toHaveBeenCalledWith();
    expect(preventDefault).toHaveBeenCalled();
  });

  it('does nothing for a read-only viewer', async () => {
    const ctx = createContext();
    ctx.readOnly = true;
    await gridKey(ctx, 'F2');
    expect(ctx.showCellInput).not.toHaveBeenCalled();
  });
});

describe('type-to-edit', () => {
  const unprimed = () => {
    const ctx = createContext();
    ctx.cellInput.isPrimed.mockReturnValue(false);
    return ctx;
  };

  it('starts editing on a printable key', async () => {
    const ctx = unprimed();
    await gridKey(ctx, 'q');
    expect(ctx.showCellInput).toHaveBeenCalledWith(true, false, true);
  });

  // Ctrl+letter is a Cocoa command on a Mac and Mod elsewhere: never text.
  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'does not start editing with %o held',
    async (mods) => {
      const ctx = unprimed();
      await gridKey(ctx, 'q', mods);
      expect(ctx.showCellInput).not.toHaveBeenCalled();
    },
  );
});

describe('Shift+Space / Ctrl+Space', () => {
  it('selects the rows of the selection with Shift+Space', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 2, c: 3 });
    ctx.sheet.selectEnd({ r: 4, c: 5 });
    const { event, preventDefault } = key(' ', { shiftKey: true });

    await proto.handleGridKeydown.call(ctx, event);

    expect(ctx.sheet.getSelectionType()).toBe('row');
    expect(ctx.sheet.getSelectedIndices()).toEqual({
      axis: 'row',
      from: 2,
      to: 4,
    });
    expect(preventDefault).toHaveBeenCalled();
    // Not read as the first keystroke of an edit.
    expect(ctx.showCellInput).not.toHaveBeenCalled();
  });

  it('selects the columns of the selection with Ctrl+Space', async () => {
    const ctx = createContext();
    ctx.sheet.selectStart({ r: 2, c: 3 });
    ctx.sheet.selectEnd({ r: 4, c: 5 });

    await gridKey(ctx, ' ', { ctrlKey: true });

    expect(ctx.sheet.getSelectedIndices()).toEqual({
      axis: 'column',
      from: 3,
      to: 5,
    });
  });

  it('still starts an edit with a plain space', async () => {
    const ctx = createContext();
    ctx.cellInput.isFocused.mockReturnValue(false);
    await gridKey(ctx, ' ');
    expect(ctx.showCellInput).toHaveBeenCalledWith(true, false, true);
    expect(ctx.sheet.getSelectionType()).toBe('cell');
  });

  it('types a space while editing (the editor keymap leaves it alone)', async () => {
    const ctx = createContext();
    const { event, preventDefault } = key(' ', { shiftKey: true });
    await proto.handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).not.toHaveBeenCalled();
    expect(ctx.sheet.getSelectionType()).toBe('cell');
  });
});

describe('name box navigation', () => {
  const navCtx = () => {
    const ctx = createContext() as Ctx & { navigateFromNameBox: Proto['navigateFromNameBox'] };
    return ctx;
  };

  it('moves to a cell', () => {
    const ctx = navCtx();
    expect(proto.navigateFromNameBox.call(ctx, 'C3')).toBe(true);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 3, c: 3 });
    expect(ctx.focusGrid).toHaveBeenCalled();
    expect(ctx.primeCellInputForSelection).toHaveBeenCalled();
  });

  it('selects a range with the active cell at its top-left', () => {
    const ctx = navCtx();
    expect(proto.navigateFromNameBox.call(ctx, 'B2:D4')).toBe(true);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 2 });
    expect(ctx.sheet.getRange()).toEqual([
      { r: 2, c: 2 },
      { r: 4, c: 4 },
    ]);
  });

  it('gives up the name box focus for every kind of reference', () => {
    // Priming only takes focus for a single cell; a range or whole
    // columns / rows must still leave the name box, or the next keys
    // edit the reference.
    for (const text of ['C3', 'B2:D4', 'A:C', '2:5']) {
      const ctx = navCtx();
      expect(proto.navigateFromNameBox.call(ctx, text)).toBe(true);
      expect(ctx.nameBox.blur).toHaveBeenCalled();
    }
  });

  it('keeps the name box focused for an invalid entry', () => {
    const ctx = navCtx();
    expect(proto.navigateFromNameBox.call(ctx, 'hello')).toBe(false);
    expect(ctx.nameBox.blur).not.toHaveBeenCalled();
  });

  it('selects whole columns and rows', () => {
    const ctx = navCtx();
    proto.navigateFromNameBox.call(ctx, 'B:C');
    expect(ctx.sheet.getSelectedIndices()).toEqual({
      axis: 'column',
      from: 2,
      to: 3,
    });
    proto.navigateFromNameBox.call(ctx, '3:4');
    expect(ctx.sheet.getSelectedIndices()).toEqual({
      axis: 'row',
      from: 3,
      to: 4,
    });
  });

  it('leaves the selection and the data alone for an invalid entry', async () => {
    const ctx = navCtx();
    ctx.sheet.selectStart({ r: 8, c: 6 });
    expect(proto.navigateFromNameBox.call(ctx, 'hello')).toBe(false);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 8, c: 6 });
    expect(await ctx.sheet.toDisplayString({ r: 8, c: 6 })).toBe('');
    expect(ctx.focusGrid).not.toHaveBeenCalled();
  });
});

describe('returnFocusToGrid', () => {
  const returnFocusToGrid = (
    Worksheet.prototype as unknown as { returnFocusToGrid: () => void }
  ).returnFocusToGrid;

  const focusCtx = (editing: boolean) => ({
    sheet: new Sheet(new MemStore()),
    primeCellInputForSelection: vi.fn(),
    cellInput: {
      isShown: () => editing,
      isPrimed: () => !editing,
    },
    formulaBar: {
      isFocused: () => false,
      getNameBox: () => ({ blur: vi.fn() }),
    },
  });

  it('re-primes the grid on the current selection', () => {
    const ctx = focusCtx(false);
    returnFocusToGrid.call(ctx);
    expect(ctx.primeCellInputForSelection).toHaveBeenCalled();
  });

  it('leaves an edit in progress alone', () => {
    const ctx = focusCtx(true);
    returnFocusToGrid.call(ctx);
    expect(ctx.primeCellInputForSelection).not.toHaveBeenCalled();
  });
});

/**
 * The Google Sheets chords the grid and editor gained with the keyboard
 * shortcut overhaul (docs/design/keyboard-shortcuts.md). Events are built as
 * a browser reports them: Shift+5 is `%` on `Digit5`, Shift+; is `:`.
 */
describe('Google Sheets parity chords', () => {
  const rich = (
    k: string,
    code: string,
    mods: Partial<
      Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>
    > = {},
  ) => {
    const made = key(k, mods);
    (made.event as unknown as { code: string }).code = code;
    return made;
  };
  const chordCtx = () =>
    Object.assign(createContext(), {
      viewRange: [
        { r: 1, c: 1 },
        { r: 21, c: 8 },
      ],
      onSwitchSheetCallback: vi.fn(),
      pasteValues: vi.fn().mockResolvedValue(undefined),
      showListPopover: vi.fn().mockResolvedValue(undefined),
      commitCellValue: (proto as unknown as Record<string, unknown>)
        .commitCellValue,
    });

  it('switches sheet tabs with Alt+Up / Alt+Down instead of moving', async () => {
    const ctx = chordCtx();
    ctx.sheet.selectStart({ r: 3, c: 1 });

    await gridKey(ctx, 'ArrowDown', { altKey: true });
    await gridKey(ctx, 'ArrowUp', { altKey: true });

    expect(ctx.onSwitchSheetCallback.mock.calls).toEqual([[1], [-1]]);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 3, c: 1 });
  });

  it('opens a dropdown cell with Alt+Down rather than switching sheets', async () => {
    const ctx = chordCtx();
    await ctx.sheet.setDataValidations([
      {
        id: 'list',
        ranges: [[{ r: 1, c: 1 }, { r: 1, c: 1 }]],
        kind: 'list',
        list: ['a', 'b'],
      },
    ]);
    ctx.sheet.selectStart({ r: 1, c: 1 });

    await gridKey(ctx, 'ArrowDown', { altKey: true });

    expect(ctx.showListPopover).toHaveBeenCalledWith({ r: 1, c: 1 });
    expect(ctx.onSwitchSheetCallback).not.toHaveBeenCalled();
  });

  it('moves with Home / End / Mod+Home / Mod+End', async () => {
    const ctx = chordCtx();
    await ctx.sheet.setData({ r: 4, c: 3 }, 'x');
    ctx.sheet.selectStart({ r: 2, c: 2 });

    await gridKey(ctx, 'End');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 3 });
    await gridKey(ctx, 'Home');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 2, c: 1 });
    await gridKey(ctx, 'End', MOD);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 4, c: 3 });
    await gridKey(ctx, 'Home', MOD);
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 1, c: 1 });
  });

  it('pages down and up by the visible rows', async () => {
    const ctx = chordCtx();
    ctx.sheet.selectStart({ r: 5, c: 2 });

    await gridKey(ctx, 'PageDown');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 25, c: 2 });
    await gridKey(ctx, 'PageUp');
    expect(ctx.sheet.getActiveCell()).toEqual({ r: 5, c: 2 });
  });

  it('scrolls to the active cell on Mod+Backspace without clearing it', async () => {
    const ctx = chordCtx();
    await ctx.sheet.setData({ r: 1, c: 1 }, 'keep');

    await gridKey(ctx, 'Backspace', MOD);

    expect(ctx.scrollIntoView).toHaveBeenCalled();
    expect((await ctx.sheet.getCell({ r: 1, c: 1 }))?.v).toBe('keep');
  });

  it('pastes values only on Mod+Shift+V, a plain paste on Mod+V', async () => {
    // Without one (plain http) the keys wait for the `paste` event instead;
    // see insecure-context-clipboard.test.ts.
    vi.stubGlobal('navigator', { clipboard: {} });
    const ctx = Object.assign(chordCtx(), {
      paste: vi.fn().mockResolvedValue(undefined),
    });

    await gridKey(ctx, 'v', { ...MOD, shiftKey: true });
    expect(ctx.pasteValues).toHaveBeenCalledTimes(1);
    expect(ctx.paste).not.toHaveBeenCalled();

    await gridKey(ctx, 'v', MOD);
    expect(ctx.paste).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('toggles strikethrough on Mod+Shift+X and Alt+Shift+5', async () => {
    const ctx = chordCtx();
    const cut = vi.fn();
    Object.assign(ctx, { cut });

    await gridKey(ctx, 'x', { ...MOD, shiftKey: true });
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.st).toBe(true);
    expect(cut).not.toHaveBeenCalled();

    const alt = rich('%', 'Digit5', { altKey: true, shiftKey: true });
    await proto.handleGridKeydown.call(ctx, alt.event);
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.st).toBeFalsy();
    expect(alt.preventDefault).toHaveBeenCalled();
  });

  it('aligns with Mod+Shift+L / E / R and clears formatting with Mod+\\', async () => {
    const ctx = chordCtx();
    ctx.fillSelection = vi.fn();

    await gridKey(ctx, 'E', { ...MOD, shiftKey: true });
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.al).toBe('center');
    await gridKey(ctx, 'R', { ...MOD, shiftKey: true });
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.al).toBe('right');
    // Mod+Shift+R aligns; it is not Mod+R's fill right.
    expect(ctx.fillSelection).not.toHaveBeenCalled();

    await gridKey(ctx, 'b', MOD);
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.b).toBe(true);
    await gridKey(ctx, '\\', MOD);
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.b).toBeFalsy();
  });

  it('writes the current date on Mod+; and time on Mod+Shift+;', async () => {
    const ctx = chordCtx();
    await proto.handleGridKeydown.call(ctx, rich(';', 'Semicolon', MOD).event);
    const date = await ctx.sheet.getCell({ r: 1, c: 1 });
    expect(date?.v).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(date?.s?.nf).toBe('date');

    ctx.sheet.selectStart({ r: 2, c: 1 });
    await proto.handleGridKeydown.call(
      ctx,
      rich(':', 'Semicolon', { ...MOD, shiftKey: true }).event,
    );
    const time = await ctx.sheet.getCell({ r: 2, c: 1 });
    expect(time?.v).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(time?.s?.nf).toBe('time');
  });

  it('applies number formats on Ctrl+Shift+1…6, as Google binds them', async () => {
    const ctx = chordCtx();
    const formats: Array<[string, string, string]> = [
      ['!', 'Digit1', 'number'],
      ['@', 'Digit2', 'time'],
      ['#', 'Digit3', 'date'],
      ['$', 'Digit4', 'currency'],
      ['%', 'Digit5', 'percent'],
      ['^', 'Digit6', 'scientific'],
    ];
    for (const [k, code, nf] of formats) {
      const made = rich(k, code, { ctrlKey: true, shiftKey: true });
      await proto.handleGridKeydown.call(ctx, made.event);
      expect(made.preventDefault, nf).toHaveBeenCalled();
      expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.nf, nf).toBe(nf);
    }
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.dp).toBe(2);
  });

  it('leaves number formats alone for a read-only viewer', async () => {
    const ctx = Object.assign(chordCtx(), { readOnly: true });
    await proto.handleGridKeydown.call(
      ctx,
      rich('$', 'Digit4', { ctrlKey: true, shiftKey: true }).event,
    );
    expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.nf).toBeUndefined();
  });

  it('leaves Mod+Alt+= / Mod+Alt+- to the browser and desktop zoom', async () => {
    const ctx = chordCtx();
    ctx.sheet.selectStart({ r: 2, c: 1 });
    proto.selectEntireAxis.call(ctx, 'row');
    const inserted = vi.spyOn(ctx.sheet, 'insertRows');
    const deleted = vi.spyOn(ctx.sheet, 'deleteRows');
    for (const made of [
      rich('=', 'Equal', { ...MOD, altKey: true }),
      rich('-', 'Minus', { ...MOD, altKey: true }),
    ]) {
      await proto.handleGridKeydown.call(ctx, made.event);
      expect(made.preventDefault, made.event.key).not.toHaveBeenCalled();
    }
    expect(inserted).not.toHaveBeenCalled();
    expect(deleted).not.toHaveBeenCalled();
  });

  it('hides the selection rows on Mod+Alt+9 and columns on Mod+Alt+0', async () => {
    const ctx = chordCtx();
    ctx.sheet.selectStart({ r: 2, c: 3 });
    ctx.sheet.selectEnd({ r: 3, c: 4 });

    await proto.handleGridKeydown.call(
      ctx,
      rich('9', 'Digit9', { ...MOD, altKey: true }).event,
    );
    expect([...ctx.sheet.getHiddenRows()].sort()).toEqual([2, 3]);

    // Hiding moved the active cell off the hidden rows; select again.
    ctx.sheet.selectStart({ r: 5, c: 3 });
    ctx.sheet.selectEnd({ r: 5, c: 4 });
    await proto.handleGridKeydown.call(
      ctx,
      rich('0', 'Digit0', { ...MOD, altKey: true }).event,
    );
    expect([...ctx.sheet.getHiddenColumns()].sort()).toEqual([3, 4]);
  });

  it('hides nothing across the axis a whole-row or whole-column selection spans', async () => {
    // A whole column spans every row, so Mod+Alt+9 must not hide all rows
    // (and a whole row must not hide every column with Mod+Alt+0). The
    // same-axis chord still hides.
    const cases = [
      { axis: 'column', refused: ['9', 'Digit9'], allowed: ['0', 'Digit0'] },
      { axis: 'row', refused: ['0', 'Digit0'], allowed: ['9', 'Digit9'] },
    ] as const;
    for (const { axis, refused, allowed } of cases) {
      const ctx = chordCtx();
      const hideRows = vi.spyOn(ctx.sheet, 'hideRows');
      const hideColumns = vi.spyOn(ctx.sheet, 'hideColumns');
      ctx.sheet.selectStart({ r: 2, c: 2 });
      proto.selectEntireAxis.call(ctx, axis);

      const no = rich(refused[0], refused[1], { ...MOD, altKey: true });
      await proto.handleGridKeydown.call(ctx, no.event);
      expect(no.preventDefault, axis).toHaveBeenCalled();
      expect(hideRows, axis).not.toHaveBeenCalled();
      expect(hideColumns, axis).not.toHaveBeenCalled();

      await proto.handleGridKeydown.call(
        ctx,
        rich(allowed[0], allowed[1], { ...MOD, altKey: true }).event,
      );
      expect(axis === 'row' ? hideRows : hideColumns, axis).toHaveBeenCalledWith([2]);
    }
  });

  it('refuses hide chords on a read-only sheet', async () => {
    for (const axis of ['row', 'column'] as const) {
      const ctx = Object.assign(chordCtx(), { readOnly: true });
      const hideRows = vi.spyOn(ctx.sheet, 'hideRows');
      const hideColumns = vi.spyOn(ctx.sheet, 'hideColumns');
      const chords = () => [
        rich('9', 'Digit9', { ...MOD, altKey: true }),
        rich('0', 'Digit0', { ...MOD, altKey: true }),
      ];
      ctx.sheet.selectStart({ r: 2, c: 2 });
      proto.selectEntireAxis.call(ctx, axis);
      for (const made of chords()) {
        await proto.handleGridKeydown.call(ctx, made.event);
        expect(made.preventDefault, `${axis} ${made.event.key}`).toHaveBeenCalled();
      }
      // A cell selection reaches the hide paths for both axes.
      ctx.sheet.selectStart({ r: 2, c: 2 });
      for (const made of chords()) {
        await proto.handleGridKeydown.call(ctx, made.event);
        expect(made.preventDefault).toHaveBeenCalled();
      }
      expect(hideRows, axis).not.toHaveBeenCalled();
      expect(hideColumns, axis).not.toHaveBeenCalled();
    }
  });

  it('still hides rows on a pivot sheet, as the context menu allows', async () => {
    const ctx = chordCtx();
    vi.spyOn(ctx.sheet, 'isPivotSheet').mockReturnValue(true);
    ctx.sheet.selectStart({ r: 2, c: 3 });
    await proto.handleGridKeydown.call(
      ctx,
      rich('9', 'Digit9', { ...MOD, altKey: true }).event,
    );
    expect([...ctx.sheet.getHiddenRows()]).toEqual([2]);
  });

  it('clears contents on a bare Delete / Backspace only', async () => {
    const ctx = chordCtx();
    await ctx.sheet.setData({ r: 1, c: 1 }, 'keep');

    await gridKey(ctx, 'Backspace', { altKey: true });
    await gridKey(ctx, 'Delete', { shiftKey: true });
    expect((await ctx.sheet.getCell({ r: 1, c: 1 }))?.v).toBe('keep');

    await gridKey(ctx, 'Backspace');
    expect(await ctx.sheet.getCell({ r: 1, c: 1 })).toBeUndefined();
  });

  it('clears the copy buffer on a bare Esc only', async () => {
    const ctx = chordCtx();
    const clearCopyBuffer = vi.spyOn(ctx.sheet, 'clearCopyBuffer');
    vi.spyOn(ctx.sheet, 'getCopyRange').mockReturnValue([
      { r: 1, c: 1 },
      { r: 1, c: 1 },
    ]);

    await gridKey(ctx, 'Escape', { shiftKey: true });
    expect(clearCopyBuffer).not.toHaveBeenCalled();
    await gridKey(ctx, 'Escape');
    expect(clearCopyBuffer).toHaveBeenCalledTimes(1);
  });

  describe('while editing', () => {
    const execCommand = vi.fn();
    beforeEach(() => {
      execCommand.mockClear();
      vi.stubGlobal('document', { execCommand });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('styles the cell on Mod+B instead of inserting markup', async () => {
      const ctx = chordCtx();
      const { event, preventDefault } = key('b', MOD);
      await proto.handleEditorKeydown.call(ctx, event, 'cellInput');
      expect(preventDefault).toHaveBeenCalled();
      expect(execCommand).not.toHaveBeenCalled();
      expect((await ctx.sheet.getStyle({ r: 1, c: 1 }))?.b).toBe(true);
    });

    it('swallows Mod+R and Mod+D so the browser cannot reload or bookmark', async () => {
      const ctx = chordCtx();
      for (const k of ['r', 'd']) {
        const { event, preventDefault } = key(k, MOD);
        await proto.handleEditorKeydown.call(ctx, event, 'cellInput');
        expect(preventDefault).toHaveBeenCalled();
      }
      expect(ctx.finishEditing).not.toHaveBeenCalled();
    });

    it('breaks the line on Mod+Enter in the formula bar too', async () => {
      const ctx = chordCtx();
      const { event } = key('Enter', MOD);
      await proto.handleEditorKeydown.call(ctx, event, 'formulaBar');
      expect(execCommand).toHaveBeenCalledWith('insertLineBreak');
      expect(ctx.finishEditing).not.toHaveBeenCalled();
    });

    it('types the date at the caret on Mod+;', async () => {
      const ctx = chordCtx();
      await proto.handleEditorKeydown.call(
        ctx,
        rich(';', 'Semicolon', MOD).event,
        'cellInput',
      );
      expect(execCommand).toHaveBeenCalledWith(
        'insertText',
        false,
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      );
    });
  });
});
