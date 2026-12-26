import { afterEach, describe, it, expect, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { MemNoteStore } from '../store/memory.js';
import { initialize, type NoteViewMode } from './editor.js';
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

function mount(
  zoom?: number,
  { readOnly = false, mode = 'both' as NoteViewMode } = {},
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const api = initialize(
    container,
    new MemNoteStore('# Title\n\nhello'),
    'light',
    readOnly,
    mode,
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

describe('note zoom on a coarse pointer', () => {
  const coarse = () =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  afterEach(() => vi.unstubAllGlobals());
  /** The size the host stylesheet gives the split preview, in px. */
  const splitPreviewPx = (preview: HTMLElement) =>
    14 * Number(preview.style.getPropertyValue('--note-zoom'));

  it('opens the source at 16px, the preview beside it in step', () => {
    coarse();
    const { container, preview, cleanup } = mount();
    expect(editorFontSize(container)).toBe('16px');
    expect(splitPreviewPx(preview)).toBeCloseTo(16, 5);
    cleanup();
  });

  it('never draws an editable source under 16px', () => {
    coarse();
    const { api, container, preview, cleanup } = mount(0.75);
    expect(api.getZoom()).toBe(0.75);
    expect(editorFontSize(container)).toBe('16px');
    expect(splitPreviewPx(preview)).toBeCloseTo(16, 5);
    api.setZoom(1.5);
    expect(editorFontSize(container)).toBe('24px');
    expect(splitPreviewPx(preview)).toBeCloseTo(24, 5);
    cleanup();
  });

  it('lets a viewer, who has nothing to focus, go smaller', () => {
    coarse();
    const { container, cleanup } = mount(0.75, { readOnly: true });
    expect(editorFontSize(container)).toBe('12px');
    cleanup();
  });

  it('gives the preview alone its own size, at the zoom as set', () => {
    coarse();
    const { api, preview, cleanup } = mount(0.75, { mode: 'view' });
    expect(preview.style.getPropertyValue('--note-zoom')).toBe('0.75');
    api.setViewMode('both');
    expect(splitPreviewPx(preview)).toBeCloseTo(16, 5);
    cleanup();
  });
});

describe('startEditing', () => {
  it('shows the source and focuses it at once', () => {
    const { api, container, preview, cleanup } = mount(undefined, { mode: 'view' });
    api.startEditing();
    expect(api.getViewMode()).toBe('edit');
    expect(preview.style.display).toBe('none');
    const content = container.querySelector('.cm-content')!;
    expect(document.activeElement).toBe(content);
    api.setViewMode('view');
    expect(document.activeElement).not.toBe(content);
    cleanup();
  });

  it('does nothing on a read-only mount', () => {
    const { api, cleanup } = mount(undefined, { mode: 'view', readOnly: true });
    api.startEditing();
    expect(api.getViewMode()).toBe('view');
    cleanup();
  });
});

/**
 * jsdom has no layout, so give every rendered block `BLOCK_PX` of height, in
 * document order, under a preview `PANE_PX` tall.
 */
describe('the place kept between the preview and the source', () => {
  const BLOCK_PX = 100;
  const PANE_PX = 300;
  const text = Array.from({ length: 20 }, (_, i) => `para ${i}`).join('\n\n');
  const rect = Element.prototype.getBoundingClientRect;
  afterEach(() => {
    Element.prototype.getBoundingClientRect = rect;
  });

  function mountReading() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api = initialize(container, new MemNoteStore(text), 'light', false, 'view');
    const preview = container.querySelector<HTMLElement>('[data-role="note-preview"]')!;
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const blocks = [...preview.querySelectorAll('[data-source-line]')];
      const i = blocks.indexOf(this);
      const top = i < 0 ? 0 : i * BLOCK_PX - preview.scrollTop;
      const height = i < 0 ? PANE_PX : BLOCK_PX;
      return { top, bottom: top + height, left: 0, right: 100, width: 100, height } as DOMRect;
    };
    const lineOfCaret = () => view.state.doc.lineAt(view.state.selection.main.head).text;
    return {
      api, preview, view, lineOfCaret,
      cleanup: () => {
        api.dispose();
        container.remove();
      },
    };
  }

  it('puts the caret on the line being read', () => {
    const { api, preview, view, lineOfCaret, cleanup } = mountReading();
    expect(preview.querySelectorAll('[data-source-line]')).toHaveLength(20);
    preview.scrollTop = 5 * BLOCK_PX;
    api.startEditing();
    expect(lineOfCaret()).toBe('para 5');
    // At its end, to go on writing from.
    expect(view.state.selection.main.head).toBe(text.indexOf('para 5') + 'para 5'.length);
    cleanup();
  });

  it('leaves the caret where it was while that is in sight', () => {
    const { api, preview, view, lineOfCaret, cleanup } = mountReading();
    view.dispatch({ selection: { anchor: text.indexOf('para 6') + 2 } });
    preview.scrollTop = 5 * BLOCK_PX;
    api.startEditing();
    expect(lineOfCaret()).toBe('para 6');
    expect(view.state.selection.main.head).toBe(text.indexOf('para 6') + 2);
    cleanup();
  });

  it('opens the preview on the line at the top of the source', () => {
    const { api, preview, view, cleanup } = mountReading();
    api.setViewMode('edit');
    const at = text.indexOf('para 7');
    vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue({ from: at } as never);
    api.setViewMode('view');
    const block = preview.querySelectorAll('[data-source-line]')[7];
    const { top } = block.getBoundingClientRect();
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(BLOCK_PX / 2);
    cleanup();
  });
});
