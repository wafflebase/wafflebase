// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { CellInput, EnterAnswerWindowMs } from '../../src/view/cellinput';
import { CellFontSize } from '../../src/view/layout';

describe('CellInput zoom', () => {
  it('scales the editor font with the grid', () => {
    const input = new CellInput();
    expect(input.getInput().style.fontSize).toBe(`${CellFontSize}px`);

    input.setZoom(2);
    expect(input.getInput().style.fontSize).toBe(`${CellFontSize * 2}px`);

    input.setZoom(0.5);
    expect(input.getInput().style.fontSize).toBe(`${CellFontSize * 0.5}px`);

    input.cleanup();
  });
});

describe('CellInput primed placement', () => {
  it('keeps pointer events disabled while primed after placement updates', () => {
    const input = new CellInput();

    input.prime(10, 20, 100, 24, 300, 120);
    expect(input.getContainer().style.pointerEvents).toBe('none');

    input.updatePlacement(15, 25, 120, 30, 320, 140);
    expect(input.getContainer().style.pointerEvents).toBe('none');

    input.cleanup();
  });

  it('keeps pointer events enabled in normal editing mode after placement updates', () => {
    const input = new CellInput();

    input.show(10, 20, 'abc', false, 100, 24, 300, 120);
    expect(input.getContainer().style.pointerEvents).toBe('auto');

    input.updatePlacement(15, 25, 120, 30, 320, 140);
    expect(input.getContainer().style.pointerEvents).toBe('auto');

    input.cleanup();
  });
});

describe('CellInput focus', () => {
  // The browser's own scroll-into-view reaches past the grid: in an embedded
  // sheet it scrolls the page around the iframe to the sheet.
  it('takes focus for the selected cell without scrolling anything', () => {
    const input = new CellInput();
    const focus = vi.spyOn(input.getInput(), 'focus');

    input.prime(10, 20);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });

    input.cleanup();
  });
});

describe('CellInput line-break suppression', () => {
  const lineBreak = (input: CellInput) => {
    const event = new InputEvent('beforeinput', {
      inputType: 'insertParagraph',
      cancelable: true,
    });
    input.getInput().dispatchEvent(event);
    return event;
  };

  it('cancels only the next line break', () => {
    const input = new CellInput();

    input.suppressEnterInput();

    expect(lineBreak(input).defaultPrevented).toBe(true);
    expect(lineBreak(input).defaultPrevented).toBe(false);
    input.cleanup();
  });

  it('drops a suppression no line break claimed once a new edit opens', () => {
    // On a phone layout the re-primed input is not focused, so the IME's
    // line break never arrives; the next edit must not inherit the arming.
    const input = new CellInput();

    input.suppressEnterInput();
    input.show(10, 20, '', false);

    expect(lineBreak(input).defaultPrevented).toBe(false);
    input.cleanup();
  });
});

describe('CellInput uncomposed-Hangul detection', () => {
  it('does not count pasted Hangul as IME input', () => {
    // WebKit fires `beforeinput` for the paste handler's execCommand.
    const input = new CellInput();
    const original = document.execCommand;
    document.execCommand = ((_cmd: string, _ui?: boolean, text?: string) => {
      input.getInput().dispatchEvent(
        new InputEvent('beforeinput', { inputType: 'insertText', data: text }),
      );
      return true;
    }) as typeof document.execCommand;
    try {
      const paste = new Event('paste', { cancelable: true }) as ClipboardEvent;
      Object.defineProperty(paste, 'clipboardData', {
        value: { getData: () => '한국어' },
      });
      input.getInput().dispatchEvent(paste);
    } finally {
      document.execCommand = original;
    }

    expect(input.imeNeedsCommitKey()).toBe(false);
    input.cleanup();
  });

  it('counts typed Hangul without composition as IME input', () => {
    const input = new CellInput();

    input.getInput().dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'insertText', data: 'ㅎ' }),
    );

    expect(input.imeNeedsCommitKey()).toBe(true);
    input.cleanup();
  });
});

describe('CellInput Enter-input suppression', () => {
  const edit = (input: CellInput, inputType: string, data: string | null = null) => {
    const event = new InputEvent('beforeinput', {
      inputType,
      data,
      cancelable: true,
    });
    input.getInput().dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('cancels whatever the IME emits for the Enter, through its line break', () => {
    const input = new CellInput();

    input.suppressEnterInput();

    expect(edit(input, 'deleteContentBackward')).toBe(true);
    expect(edit(input, 'insertText', '어')).toBe(true);
    expect(edit(input, 'insertParagraph')).toBe(true);
    // The next cell's first jamo; macOS Safari sends it before its keydown.
    expect(edit(input, 'insertText', 'ㄱ')).toBe(false);
    input.cleanup();
  });

  it('lapses on its own when the IME never answers', () => {
    // A phone layout leaves the re-primed input unfocused, so no line break
    // comes; a later paste or drop into the cell must still land.
    vi.useFakeTimers();
    try {
      const input = new CellInput();

      input.suppressEnterInput();
      vi.advanceTimersByTime(EnterAnswerWindowMs);

      expect(edit(input, 'insertFromPaste', 'x')).toBe(false);
      input.cleanup();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CellInput text substitution', () => {
  // macOS smart quotes would turn `="a"` into an invalid `=“a”`.
  it('turns off spellcheck, autocorrect and auto-capitalisation', () => {
    const input = new CellInput();
    const el = input.getInput();
    expect(el.spellcheck).toBe(false);
    expect(el.getAttribute('autocorrect')).toBe('off');
    expect(el.getAttribute('autocapitalize')).toBe('off');
    input.cleanup();
  });
});
