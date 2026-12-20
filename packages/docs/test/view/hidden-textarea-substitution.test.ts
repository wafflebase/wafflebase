// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { Doc } from '../../src/model/document.js';
import { Cursor } from '../../src/view/cursor.js';
import { Selection } from '../../src/view/selection.js';
import { TextEditor } from '../../src/view/text-editor.js';
import type { DocumentLayout } from '../../src/view/layout.js';
import type { PaginatedLayout } from '../../src/view/pagination.js';
import type { TextMeasurer } from '../../src/view/measurer.js';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('hidden input textarea', () => {
  // It sits behind the canvas: macOS autocorrect or smart quotes would
  // rewrite text the user never sees being changed.
  test('turns off spellcheck, autocorrect, auto-capitalisation and autocomplete', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const unreached = () => {
      throw new Error('layout is not read while constructing');
    };
    new TextEditor(
      container,
      new Doc(new MemDocStore()),
      new Cursor('a', 0),
      new Selection(),
      unreached as unknown as () => DocumentLayout,
      unreached as unknown as () => PaginatedLayout,
      unreached as unknown as () => TextMeasurer,
      () => 800,
      () => 1,
      () => 0,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
    );
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.spellcheck).toBe(false);
    expect(textarea.getAttribute('autocorrect')).toBe('off');
    expect(textarea.getAttribute('autocapitalize')).toBe('off');
    expect(textarea.getAttribute('autocomplete')).toBe('off');
  });
});
