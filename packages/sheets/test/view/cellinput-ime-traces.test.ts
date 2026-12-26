// @vitest-environment jsdom

/**
 * Replays recorded IME event traces through the real `CellInput` and the
 * editor keymap, one profile per input environment, typing a word into one
 * cell, committing it, and typing a second word into the next.
 *
 * The iOS profile was recorded on the iPad simulator (iOS 18.5, hardware
 * keyboard, Korean 2-set). That IME sends no composition events; it rewrites
 * the open syllable with `deleteContentBackward` + `insertText`, and keeps the
 * syllable open in UIKit until it sees a commit key itself. When the editor
 * swallows the commit key, the second word composes onto the stale syllable:
 * the recorded `leaked` steps below are what it sent then.
 *
 * The composition profile follows the desktop browsers' documented shape
 * (Chrome/Safari/Edge Korean IME): composition events, and a commit key
 * pressed mid-composition arrives as keyCode 229 with `isComposing`.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';
import { CellInput } from '../../src/view/cellinput';

type Op = { inputType: 'insertText' | 'deleteContentBackward'; data?: string };
type Step = { key: string; ops: Op[] };

const del: Op = { inputType: 'deleteContentBackward' };
const ins = (data: string): Op => ({ inputType: 'insertText', data });

// `한국어`, as the iOS IME sent it from a fresh state.
const IosHangukeo: Step[] = [
  { key: 'ㅎ', ops: [ins('ㅎ')] },
  { key: 'ㅏ', ops: [del, ins('하')] },
  { key: 'ㄴ', ops: [del, ins('한')] },
  { key: 'ㄱ', ops: [ins('ㄱ')] },
  { key: 'ㅜ', ops: [del, ins('구')] },
  { key: 'ㄱ', ops: [del, ins('국')] },
  { key: 'ㅇ', ops: [ins('ㅇ')] },
  { key: 'ㅓ', ops: [del, ins('어')] },
];

// `가나` from a fresh state, and with `어` still open from the previous cell.
const IosGanaClean: Step[] = [
  { key: 'ㄱ', ops: [ins('ㄱ')] },
  { key: 'ㅏ', ops: [del, ins('가')] },
  { key: 'ㄴ', ops: [del, ins('간')] },
  { key: 'ㅏ', ops: [del, ins('가나')] },
];
const IosGanaLeaked: Step[] = [
  { key: 'ㄱ', ops: [ins('억')] },
  { key: 'ㅏ', ops: [del, ins('어가')] },
  { key: 'ㄴ', ops: [del, ins('간')] },
  { key: 'ㅏ', ops: [del, ins('가나')] },
];

beforeAll(() => {
  // jsdom has no layout, so no `innerText`; the editor only needs plain text.
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
    set(this: HTMLElement, value: string) {
      this.textContent = value;
    },
  });
});

const handleEditorKeydown = (
  Worksheet.prototype as unknown as {
    handleEditorKeydown: (
      e: KeyboardEvent,
      source: 'cellInput',
    ) => Promise<void>;
  }
).handleEditorKeydown;

/** A cell input wired to the editor keymap, committing into `cells`. */
function mount() {
  const cellInput = new CellInput();
  const input = (): HTMLDivElement => cellInput.getInput();
  document.body.appendChild(cellInput.getContainer());
  // jsdom only focuses elements with a tab index.
  input().tabIndex = 0;

  const cells: string[] = [];
  let row = 1;
  const ctx = {
    cellInput,
    editMode: false,
    tabRun: null,
    handleAutocompleteKeydown: () => false,
    isArrowKey: (e: KeyboardEvent) => e.key.startsWith('Arrow'),
    isInFormulaRangeMode: () => false,
    takeTabReturn: () => null,
    recordTabMove: vi.fn(),
    render: vi.fn(),
    scrollIntoView: vi.fn(),
    focusGrid: vi.fn(),
    formulaBar: { getFormulaInput: () => null },
    sheet: {
      move: () => row++,
      moveInRange: (dr: number) => (row += dr),
    },
    // Mirrors `finishEditing`: reads the value synchronously, hides after.
    finishEditing: async () => {
      const value = cellInput.getValue();
      await Promise.resolve();
      cells[row - 1] = value;
      cellInput.hide();
      return true;
    },
    primeCellInputForSelection: () => cellInput.prime(0, row * 20),
    editorHasKeyboard: () => false,
    preventCommitKeyDefault: (
      Worksheet.prototype as unknown as {
        preventCommitKeyDefault: unknown;
      }
    ).preventCommitKeyDefault,
  };

  // Routes a keydown the way `Worksheet.handleKeyDown` does: a primed input
  // belongs to the grid keymap, which leaves printable keys to the input.
  let pending: Promise<void> = Promise.resolve();
  const onKeyDown = (e: KeyboardEvent) => {
    if (document.activeElement === input() && !cellInput.isPrimed()) {
      pending = handleEditorKeydown.call(ctx, e, 'cellInput');
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const keydown = async (
    key: string,
    init: { keyCode?: number; isComposing?: boolean } = {},
  ): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      isComposing: init.isComposing ?? false,
    });
    Object.defineProperty(event, 'keyCode', { value: init.keyCode ?? 0 });
    (document.activeElement ?? document.body).dispatchEvent(event);
    await pending;
    return event;
  };

  /** Fires `beforeinput` and, unless cancelled, applies it and fires `input`. */
  const edit = (inputType: string, data: string | null, composing = false) => {
    const target = input();
    const init = { inputType, data, isComposing: composing, bubbles: true };
    const before = new InputEvent('beforeinput', { ...init, cancelable: true });
    target.dispatchEvent(before);
    if (before.defaultPrevented) return;
    const text = target.innerText;
    if (inputType === 'deleteContentBackward') {
      target.innerText = text.slice(0, -1);
    } else if (inputType === 'insertParagraph') {
      target.innerText = text + '\n';
    } else {
      target.innerText = text + (data ?? '');
    }
    target.dispatchEvent(new InputEvent('input', init));
  };

  const cleanup = () => {
    document.removeEventListener('keydown', onKeyDown);
    cellInput.cleanup();
  };

  ctx.primeCellInputForSelection();
  return { cellInput, cells, keydown, edit, cleanup };
}

type Mounted = ReturnType<typeof mount>;

/**
 * The iOS hardware-keyboard Hangul IME: holds the open syllable until a
 * commit key reaches it, i.e. until the page leaves the key's default alone.
 */
function iosHangulIme(m: Mounted) {
  let open = false;
  return {
    async type(steps: Step[]) {
      for (const step of steps) {
        await m.keydown(step.key);
        for (const op of step.ops) m.edit(op.inputType, op.data ?? null);
        open = true;
      }
    },
    /** The second word, as the IME sends it given what it still holds. */
    async typeGana() {
      await this.type(open ? IosGanaLeaked : IosGanaClean);
    },
    async press(key: string, keyCode: number) {
      const event = await m.keydown(key, { keyCode });
      if (event.defaultPrevented) return event;
      open = false;
      if (key === 'Enter') m.edit('insertParagraph', null);
      return event;
    },
  };
}

/** A composition-based IME (desktop Korean): one composition per syllable. */
function compositionHangulIme(m: Mounted) {
  const input = () => m.cellInput.getInput();
  let composing = false;
  const end = () => {
    if (!composing) return;
    composing = false;
    input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  };
  return {
    async type(syllables: string[]) {
      for (const syllable of syllables) {
        end();
        await m.keydown('Process', { keyCode: 229, isComposing: composing });
        input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        composing = true;
        m.edit('insertText', syllable, true);
      }
    },
    /** A commit key pressed mid-composition, then pressed again. */
    async press(key: string, keyCode: number) {
      await m.keydown(key, { keyCode: 229, isComposing: true });
      end();
      return m.keydown(key, { keyCode });
    },
  };
}

describe('CellInput IME traces', () => {
  let mounted: Mounted | undefined;
  afterEach(() => {
    mounted?.cleanup();
    mounted = undefined;
  });

  describe('iOS hardware keyboard, Hangul (no composition events)', () => {
    it('starts the next cell clean after Enter', async () => {
      const m = (mounted = mount());
      const ime = iosHangulIme(m);

      await ime.type(IosHangukeo);
      const enter = await ime.press('Enter', 13);
      await ime.typeGana();
      await ime.press('Enter', 13);

      expect(m.cells).toEqual(['한국어', '가나']);
      expect(m.cellInput.getValue()).toBe('');
      expect(enter.defaultPrevented).toBe(false);
    });

    it('starts the next cell clean after an arrow key', async () => {
      const m = (mounted = mount());
      const ime = iosHangulIme(m);

      await ime.type(IosHangukeo);
      const arrow = await ime.press('ArrowDown', 40);
      await ime.typeGana();
      await ime.press('Enter', 13);

      expect(m.cells).toEqual(['한국어', '가나']);
      expect(arrow.defaultPrevented).toBe(false);
    });

    it('cancels only the line break the released Enter produces', async () => {
      const m = (mounted = mount());
      const ime = iosHangulIme(m);

      await ime.type(IosHangukeo);
      await ime.press('Enter', 13);
      // A later line break is the user's own (the suppression is one-shot).
      await m.keydown('ㄱ');
      m.edit('insertParagraph', null);

      expect(m.cellInput.getValue()).toBe('\n');
    });
  });

  describe('composition-based IME (desktop Korean)', () => {
    it('keeps swallowing the commit key and commits each cell', async () => {
      const m = (mounted = mount());
      const ime = compositionHangulIme(m);

      await ime.type(['한', '국', '어']);
      const enter = await ime.press('Enter', 13);
      await ime.type(['가', '나']);
      const arrow = await ime.press('ArrowDown', 40);

      expect(enter.defaultPrevented).toBe(true);
      expect(arrow.defaultPrevented).toBe(true);
      expect(m.cells).toEqual(['한국어', '가나']);
    });
  });

  describe('no IME (Latin text)', () => {
    it('keeps swallowing the commit key and commits each cell', async () => {
      const m = (mounted = mount());
      const type = async (text: string) => {
        for (const ch of text) {
          await m.keydown(ch);
          m.edit('insertText', ch);
        }
      };

      await type('abc');
      const enter = await m.keydown('Enter', { keyCode: 13 });
      await type('de');
      const arrow = await m.keydown('ArrowDown', { keyCode: 40 });

      expect(enter.defaultPrevented).toBe(true);
      expect(arrow.defaultPrevented).toBe(true);
      expect(m.cells).toEqual(['abc', 'de']);
    });
  });
});
