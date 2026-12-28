// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';

describe('Worksheet F4 on a reference to another sheet', () => {
  const toggle = (
    Worksheet.prototype as unknown as {
      toggleAbsoluteReference: (inputEl: HTMLDivElement) => void;
    }
  ).toggleAbsoluteReference;

  it.each(["'Bob''s $5'!", '둘째!', 'Sheet2!'])(
    'cycles the markers and keeps %s',
    (prefix) => {
      const input = document.createElement('div');
      document.body.append(input);
      const setText = (text: string) => {
        // jsdom has no `innerText`.
        Object.assign(input, { innerText: text });
        input.textContent = text;
        const range = document.createRange();
        range.setStart(input.firstChild!, text.length);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
      };
      const context = {
        formulaBar: { setValue: vi.fn() },
        cellInput: { setValue: setText },
        computeFormulaRanges: () => [],
        renderOverlay: vi.fn(),
      };
      setText(`=${prefix}A1`);

      const seen: string[] = [];
      for (let i = 0; i < 4; i++) {
        toggle.call(context, input);
        seen.push(input.innerText);
      }
      expect(seen).toEqual(
        ['$A$1', 'A$1', '$A1', 'A1'].map((ref) => `=${prefix}${ref}`),
      );
      input.remove();
    },
  );
});
