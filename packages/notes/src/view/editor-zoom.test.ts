import { describe, it, expect } from 'vitest';
import { EditorView } from '@codemirror/view';
import { MemNoteStore } from '../store/memory.js';
import { initialize } from './editor.js';
import { NOTE_FONT_SIZE_PX } from './theme.js';

/**
 * The font size the mounted editor's root resolves to. jsdom does not
 * cascade injected rules into `getComputedStyle`, so this reads the rule
 * text CodeMirror mounted for the editor root's own theme classes, last
 * one winning as in the cascade.
 */
function editorFontSize(container: HTMLElement): string | null {
  const dom = container.querySelector<HTMLElement>('.cm-editor')!;
  const classes = [...dom.classList];
  const sheets = [
    ...Array.from(document.styleSheets),
    ...((document as Document & { adoptedStyleSheets?: CSSStyleSheet[] })
      .adoptedStyleSheets ?? []),
  ];
  let found: string | null = null;
  for (const sheet of sheets) {
    for (const rule of Array.from(sheet.cssRules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      if (!classes.some((c) => rule.selectorText === `.${c}`)) continue;
      const size = rule.style.getPropertyValue('font-size');
      if (size) found = size;
    }
  }
  return found;
}

function mount(zoom?: number) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const api = initialize(
    container,
    new MemNoteStore('# Title\n\nhello'),
    'light',
    false,
    'both',
    zoom === undefined ? {} : { zoom },
  );
  const preview = container.querySelector<HTMLElement>(
    '[data-role="note-preview"]',
  )!;
  return {
    api,
    container,
    preview,
    cleanup: () => {
      api.dispose();
      container.remove();
    },
  };
}

describe('note zoom', () => {
  it('opens at 100%: the base font size and no preview scale', () => {
    const { api, container, preview, cleanup } = mount();
    expect(api.getZoom()).toBe(1);
    expect(editorFontSize(container)).toBe(`${NOTE_FONT_SIZE_PX}px`);
    expect(preview.style.getPropertyValue('--note-zoom')).toBe('1');
    cleanup();
  });

  it('mounts at the zoom it is given', () => {
    const { api, container, preview, cleanup } = mount(1.5);
    expect(api.getZoom()).toBe(1.5);
    expect(editorFontSize(container)).toBe(`${NOTE_FONT_SIZE_PX * 1.5}px`);
    expect(preview.style.getPropertyValue('--note-zoom')).toBe('1.5');
    cleanup();
  });

  // Font zoom, not a transform: the text re-wraps at the new size, and the
  // compartment reconfigure keeps the editor's state (selection, scroll).
  it('scales the source font and the preview in place', () => {
    const { api, container, preview, cleanup } = mount();
    const view = EditorView.findFromDOM(
      container.querySelector<HTMLElement>('.cm-editor')!,
    )!;
    view.dispatch({ selection: { anchor: 3, head: 7 } });

    api.setZoom(2);
    expect(api.getZoom()).toBe(2);
    expect(editorFontSize(container)).toBe(`${NOTE_FONT_SIZE_PX * 2}px`);
    expect(preview.style.getPropertyValue('--note-zoom')).toBe('2');
    expect(
      EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!),
    ).toBe(view);
    expect(view.state.selection.main.from).toBe(3);
    expect(view.state.selection.main.to).toBe(7);
    cleanup();
  });

  it('ignores a zoom that is not a positive number', () => {
    const { api, container, cleanup } = mount(1.25);
    api.setZoom(0);
    api.setZoom(-1);
    api.setZoom(Number.NaN);
    api.setZoom(Number.POSITIVE_INFINITY);
    expect(api.getZoom()).toBe(1.25);
    expect(editorFontSize(container)).toBe(`${NOTE_FONT_SIZE_PX * 1.25}px`);
    cleanup();
  });
});
