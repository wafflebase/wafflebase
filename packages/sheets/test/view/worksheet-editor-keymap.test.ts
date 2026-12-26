import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMac } from '@wafflebase/core/keymap';
import { Worksheet } from '../../src/view/worksheet';

type EditorSource = 'formulaBar' | 'cellInput';

type EditorContext = {
  handleAutocompleteKeydown: ReturnType<typeof vi.fn>;
  isArrowKey: ReturnType<typeof vi.fn>;
  finishEditing: ReturnType<typeof vi.fn>;
  focusGrid: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
  scrollIntoView: ReturnType<typeof vi.fn>;
  primeCellInputForSelection: ReturnType<typeof vi.fn>;
  isInFormulaRangeMode: ReturnType<typeof vi.fn>;
  applyFormulaRangeArrowKey: ReturnType<typeof vi.fn>;
  toggleAbsoluteReference: ReturnType<typeof vi.fn>;
  showCellInput: ReturnType<typeof vi.fn>;
  editMode: boolean;
  takeTabReturn: ReturnType<typeof vi.fn>;
  recordTabMove: ReturnType<typeof vi.fn>;
  editorHasKeyboard: () => boolean;
  preventCommitKeyDefault: unknown;
  sheet: {
    move: ReturnType<typeof vi.fn>;
    moveInRange: ReturnType<typeof vi.fn>;
  };
  formulaBar: {
    getFormulaInput: ReturnType<typeof vi.fn>;
  };
  cellInput: {
    getInput: ReturnType<typeof vi.fn>;
    hasFormula: ReturnType<typeof vi.fn>;
    isShown: ReturnType<typeof vi.fn>;
    imeNeedsCommitKey: ReturnType<typeof vi.fn>;
    suppressEnterInput: ReturnType<typeof vi.fn>;
  };
};

const handleEditorKeydown = (
  Worksheet.prototype as unknown as {
    handleEditorKeydown: (
      e: KeyboardEvent,
      source: EditorSource,
    ) => Promise<void>;
  }
).handleEditorKeydown;

const createContext = (): EditorContext => {
  const formulaInput = {} as HTMLDivElement;
  const cellInput = {} as HTMLDivElement;
  return {
    handleAutocompleteKeydown: vi.fn().mockReturnValue(false),
    isArrowKey: vi.fn((e: KeyboardEvent) => e.key.startsWith('Arrow')),
    // finishEditing resolves true when the commit succeeded (or there was
    // nothing to commit); false only when a validation reject blocked it.
    finishEditing: vi.fn().mockResolvedValue(true),
    focusGrid: vi.fn(),
    render: vi.fn(),
    scrollIntoView: vi.fn(),
    primeCellInputForSelection: vi.fn(),
    isInFormulaRangeMode: vi.fn().mockReturnValue(false),
    applyFormulaRangeArrowKey: vi.fn().mockReturnValue({ r: 1, c: 1 }),
    toggleAbsoluteReference: vi.fn(),
    showCellInput: vi.fn(),
    editMode: false,
    takeTabReturn: vi.fn().mockReturnValue(null),
    recordTabMove: vi.fn(),
    editorHasKeyboard: () => false,
    preventCommitKeyDefault: (
      Worksheet.prototype as unknown as { preventCommitKeyDefault: unknown }
    ).preventCommitKeyDefault,
    sheet: {
      move: vi.fn(),
      moveInRange: vi.fn(),
    },
    formulaBar: {
      getFormulaInput: vi.fn().mockReturnValue(formulaInput),
    },
    cellInput: {
      getInput: vi.fn().mockReturnValue(cellInput),
      hasFormula: vi.fn().mockReturnValue(false),
      isShown: vi.fn().mockReturnValue(true),
      imeNeedsCommitKey: vi.fn().mockReturnValue(false),
      suppressEnterInput: vi.fn(),
    },
  };
};

const createEvent = (
  key: string,
  mods?: Partial<
    Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>
  >,
) => {
  const preventDefault = vi.fn();
  const event = {
    key,
    altKey: mods?.altKey ?? false,
    shiftKey: mods?.shiftKey ?? false,
    ctrlKey: mods?.ctrlKey ?? false,
    metaKey: mods?.metaKey ?? false,
    isComposing: false,
    preventDefault,
  } as unknown as KeyboardEvent;
  return { event, preventDefault };
};

describe('Worksheet editor keymap', () => {
  it('commits and moves down for formula input Enter', async () => {
    const ctx = createContext();
    const { event, preventDefault } = createEvent('Enter');

    await handleEditorKeydown.call(ctx, event, 'formulaBar');

    expect(ctx.handleAutocompleteKeydown).toHaveBeenCalledTimes(1);
    expect(ctx.finishEditing).toHaveBeenCalledTimes(1);
    expect(ctx.focusGrid).toHaveBeenCalledTimes(1);
    expect(ctx.sheet.move).toHaveBeenCalledWith('down');
    expect(ctx.sheet.moveInRange).not.toHaveBeenCalled();
    expect(ctx.render).toHaveBeenCalledTimes(1);
    expect(ctx.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(ctx.primeCellInputForSelection).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalled();
  });

  it('commits and moves in range for cell input Enter', async () => {
    const ctx = createContext();
    const { event, preventDefault } = createEvent('Enter', { shiftKey: true });

    await handleEditorKeydown.call(ctx, event, 'cellInput');

    expect(ctx.finishEditing).toHaveBeenCalledTimes(1);
    expect(ctx.focusGrid).not.toHaveBeenCalled();
    expect(ctx.sheet.move).not.toHaveBeenCalled();
    expect(ctx.sheet.moveInRange).toHaveBeenCalledWith(-1, 0);
    expect(ctx.render).toHaveBeenCalledTimes(1);
    expect(ctx.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(ctx.primeCellInputForSelection).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalled();
  });

  it('keeps the caret on the cell when Enter is rejected by validation', async () => {
    const ctx = createContext();
    ctx.finishEditing.mockResolvedValue(false); // reject-mode dropdown blocked
    const { event } = createEvent('Enter');

    await handleEditorKeydown.call(ctx, event, 'cellInput');

    expect(ctx.finishEditing).toHaveBeenCalledTimes(1);
    expect(ctx.sheet.move).not.toHaveBeenCalled();
    expect(ctx.sheet.moveInRange).not.toHaveBeenCalled();
    // Still re-renders (restores the editor to the committed value).
    expect(ctx.render).toHaveBeenCalledTimes(1);
  });

  it('shows inline cell input when typing from formula bar', async () => {
    const ctx = createContext();
    ctx.cellInput.isShown.mockReturnValue(false);
    const { event } = createEvent('a');

    await handleEditorKeydown.call(ctx, event, 'formulaBar');

    expect(ctx.showCellInput).toHaveBeenCalledWith(true, true);
  });

  it('routes Shift+Arrow key to formula-range reference update', async () => {
    const ctx = createContext();
    ctx.isInFormulaRangeMode.mockReturnValue(true);
    ctx.applyFormulaRangeArrowKey.mockReturnValue({ r: 8, c: 9 });
    const { event, preventDefault } = createEvent('ArrowRight', {
      shiftKey: true,
    });

    await handleEditorKeydown.call(ctx, event, 'formulaBar');

    expect(ctx.applyFormulaRangeArrowKey).toHaveBeenCalledWith(event);
    expect(ctx.scrollIntoView).toHaveBeenCalledWith({ r: 8, c: 9 });
    expect(preventDefault).toHaveBeenCalled();
    expect(ctx.finishEditing).not.toHaveBeenCalled();
  });

  it('moves selection with arrow keys in plain cell input mode', async () => {
    const ctx = createContext();
    const { event, preventDefault } = createEvent('ArrowUp');

    await handleEditorKeydown.call(ctx, event, 'cellInput');

    expect(ctx.finishEditing).toHaveBeenCalledTimes(1);
    expect(ctx.sheet.move).toHaveBeenCalledWith('up');
    expect(ctx.render).toHaveBeenCalledTimes(1);
    expect(ctx.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(ctx.primeCellInputForSelection).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalled();
  });

  it('leaves Enter and arrows to an IME that must see the commit key', async () => {
    for (const key of ['Enter', 'ArrowDown']) {
      const ctx = createContext();
      ctx.cellInput.imeNeedsCommitKey.mockReturnValue(true);
      const { event, preventDefault } = createEvent(key);

      await handleEditorKeydown.call(ctx, event, 'cellInput');

      expect(ctx.finishEditing).toHaveBeenCalledTimes(1);
      expect(preventDefault).not.toHaveBeenCalled();
      expect(ctx.cellInput.suppressEnterInput).toHaveBeenCalledTimes(
        key === 'Enter' ? 1 : 0,
      );
    }
  });

  it('still swallows Tab, which the IME does not commit on', async () => {
    const ctx = createContext();
    ctx.cellInput.imeNeedsCommitKey.mockReturnValue(true);
    Object.assign(ctx.sheet, { getActiveCell: () => ({ r: 1, c: 1 }) });
    const { event, preventDefault } = createEvent('Tab');

    await handleEditorKeydown.call(ctx, event, 'cellInput');

    expect(preventDefault).toHaveBeenCalled();
  });
});

describe('Worksheet editor keymap — format chords', () => {
  /** The platform modifier (⌘ on a Mac, Ctrl elsewhere) of the test host. */
  const MOD = isMac ? { metaKey: true } : { ctrlKey: true };
  const execCommand = vi.fn();
  beforeEach(() => {
    execCommand.mockClear();
    vi.stubGlobal('document', { execCommand });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const styledContext = () => {
    const ctx = createContext();
    const sheet = Object.assign(ctx.sheet, {
      toggleRangeStyle: vi.fn().mockResolvedValue(true),
      setRangeStyle: vi.fn().mockResolvedValue(true),
      resetRangeStyleToDefault: vi.fn().mockResolvedValue(true),
    });
    return Object.assign(ctx, { sheet, readOnly: false });
  };

  it('aligns the cell on Mod+Shift+L / E / R instead of reloading', async () => {
    for (const [k, al] of [
      ['L', 'left'],
      ['E', 'center'],
      ['R', 'right'],
    ] as const) {
      const ctx = styledContext();
      const { event, preventDefault } = createEvent(k, {
        ...MOD,
        shiftKey: true,
      });
      await handleEditorKeydown.call(ctx, event, 'cellInput');
      expect(preventDefault).toHaveBeenCalled();
      expect(ctx.sheet.setRangeStyle).toHaveBeenCalledWith({ al });
      expect(ctx.finishEditing).not.toHaveBeenCalled();
    }
  });

  it('strikes the cell through on Mod+Shift+X', async () => {
    const ctx = styledContext();
    const { event, preventDefault } = createEvent('x', {
      ...MOD,
      shiftKey: true,
    });
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).toHaveBeenCalled();
    expect(ctx.sheet.toggleRangeStyle).toHaveBeenCalledWith('st');
  });

  it('leaves Alt+Shift+5 typing a percent sign while editing', async () => {
    const ctx = styledContext();
    const { event, preventDefault } = createEvent('%', {
      altKey: true,
      shiftKey: true,
    });
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).not.toHaveBeenCalled();
    expect(ctx.sheet.toggleRangeStyle).not.toHaveBeenCalled();
  });

  it('clears the cell formatting on Mod+\\', async () => {
    const ctx = styledContext();
    const { event, preventDefault } = createEvent('\\', MOD);
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).toHaveBeenCalled();
    expect(ctx.sheet.resetRangeStyleToDefault).toHaveBeenCalled();
  });

  it('does not restyle a read-only cell', async () => {
    const ctx = Object.assign(styledContext(), { readOnly: true });
    const { event, preventDefault } = createEvent('R', {
      ...MOD,
      shiftKey: true,
    });
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).toHaveBeenCalled();
    expect(ctx.sheet.setRangeStyle).not.toHaveBeenCalled();
  });

  it('redoes in the editor on Mod+Y instead of opening browser history', async () => {
    const ctx = styledContext();
    const { event, preventDefault } = createEvent('y', MOD);
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).toHaveBeenCalled();
    expect(execCommand).toHaveBeenCalledWith('redo');
  });

  it('swallows Mod+Shift+M so the browser profile menu stays shut', async () => {
    const ctx = styledContext();
    const { event, preventDefault } = createEvent('m', {
      ...MOD,
      shiftKey: true,
    });
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(preventDefault).toHaveBeenCalled();
    expect(ctx.finishEditing).not.toHaveBeenCalled();
  });

  it('cancels only on a bare Esc', async () => {
    const ctx = styledContext();
    const { event } = createEvent('Escape', { shiftKey: true });
    await handleEditorKeydown.call(ctx, event, 'cellInput');
    expect(ctx.focusGrid).not.toHaveBeenCalled();

    const bare = createEvent('Escape');
    await handleEditorKeydown.call(ctx, bare.event, 'cellInput');
    expect(ctx.focusGrid).toHaveBeenCalledTimes(1);
    expect(bare.preventDefault).toHaveBeenCalled();
  });
});
