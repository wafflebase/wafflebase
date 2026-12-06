// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { CellInput } from '../../src/view/cellinput';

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

    input.suppressNextLineBreak();

    expect(lineBreak(input).defaultPrevented).toBe(true);
    expect(lineBreak(input).defaultPrevented).toBe(false);
    input.cleanup();
  });

  it('drops a suppression no line break claimed once a new edit opens', () => {
    // On a phone layout the re-primed input is not focused, so the IME's
    // line break never arrives; the next edit must not inherit the arming.
    const input = new CellInput();

    input.suppressNextLineBreak();
    input.show(10, 20, '', false);

    expect(lineBreak(input).defaultPrevented).toBe(false);
    input.cleanup();
  });
});
