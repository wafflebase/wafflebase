// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import { MemSlidesStore } from '../../../src/store/memory';
import { initialize } from '../../../src/view/editor/editor';
import { mountThumbnailPanel } from '../../../src/view/editor/thumbnail-panel';
import { dismiss } from '../../../src/view/editor/context-menu';

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => dismiss());

function mount(opts: { readOnly?: boolean } = {}) {
  const canvas = document.createElement('canvas');
  const overlay = document.createElement('div');
  const panel = document.createElement('div');
  document.body.append(canvas, overlay, panel);
  const store = new MemSlidesStore();
  let ids: string[] = [];
  let a = '';
  let b = '';
  store.batch(() => {
    ids = [0, 1, 2, 3].map(() => store.addSlide('blank'));
    a = store.addSection(ids[0], 'Intro');
    b = store.addSection(ids[2], 'Body');
  });
  const editor = initialize({ canvas, overlay, store, hostWidth: 960, hostHeight: 540, dpr: 1 });
  const handle = mountThumbnailPanel(panel, store, editor, opts);
  /** Section names in brackets, slides by index. */
  const rows = () =>
    [...panel.children].map((el) => {
      const slideId = (el as HTMLElement).dataset.slideId;
      return slideId ? ids.indexOf(slideId) : `[${el.querySelector('span')?.textContent ?? '…'}]`;
    }).join(' ');
  const header = (name: string) =>
    [...panel.querySelectorAll<HTMLButtonElement>('.wfb-slides-section button')]
      .find((x) => x.title === name)!;
  const menu = (target: Element, label: string) => {
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
    if (!item) throw new Error(`no menu item ${label}`);
    item.click();
  };
  const slide = (i: number) => panel.querySelector(`[data-slide-id="${ids[i]}"]`)!;
  return { store, editor, panel, handle, ids, a, b, rows, header, menu, slide };
}

describe('sections in the thumbnail panel', () => {
  it('heads each section, and folds it for this viewer alone', () => {
    const { rows, header, store, panel } = mount({ readOnly: true });
    expect(rows()).toBe('[Intro] 0 1 [Body] 2 3');
    const before = JSON.stringify(store.read());
    header('Intro').click();
    expect(rows()).toBe('[Intro] [Body] 2 3');
    expect(header('Intro').getAttribute('aria-expanded')).toBe('false');
    expect(header('Intro').getAttribute('aria-label')).toBe('Intro, 2 slides');
    // Slides keep their number.
    expect(panel.querySelector('.wfb-slides-thumb-number')!.textContent).toBe('3');
    header('Intro').click();
    expect(rows()).toBe('[Intro] 0 1 [Body] 2 3');
    expect(JSON.stringify(store.read())).toBe(before);
  });

  it('has no menu for a viewer', () => {
    const { header } = mount({ readOnly: true });
    header('Intro').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('unfolds the section of a slide that becomes current', () => {
    const { rows, header, editor, ids } = mount();
    header('Body').click();
    editor.setCurrentSlide(ids[3]);
    expect(rows()).toBe('[Intro] 0 1 [Body] 2 3');
  });

  it('lets the click that ends a rename do its work', () => {
    const { rows, header, menu, panel, store } = mount();
    menu(header('Intro'), 'Rename section');
    const input = panel.querySelector('input')!;
    input.value = 'Start';
    input.dispatchEvent(new Event('input'));
    const body = header('Body');
    body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('blur'));
    expect(body.isConnected).toBe(true);
    body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    body.click();
    expect(store.read().sections![0].name).toBe('Start');
    expect(rows()).toBe('[Start] 0 1 [Body]');
  });

  it('keeps the focus on a folded section far down the list', async () => {
    const { store, header, panel } = mount();
    let id = '';
    store.batch(() => {
      for (let i = 0; i < 30; i++) id = store.addSlide('blank');
      store.addSection(id, 'Far');
    });
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => requestAnimationFrame(r));
    };
    header('Intro').click();
    await until(() => !!header('Far'));
    header('Far').focus();
    header('Far').click();
    await until(() => !!header('Far'));
    expect(document.activeElement).toBe(header('Far'));
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it('renames in place', () => {
    const { rows, header, menu, panel, store } = mount();
    menu(header('Body'), 'Rename section');
    const input = panel.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    input.value = '  Main  ';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(rows()).toBe('[Intro] 0 1 [Main] 2 3');
    expect(store.read().slides).toHaveLength(4);
    menu(header('Main'), 'Rename section');
    const again = panel.querySelector('input')!;
    again.value = 'x';
    again.dispatchEvent(new Event('input'));
    again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(rows()).toBe('[Intro] 0 1 [Main] 2 3');
  });

  it('keeps the typed name when the list is redrawn', () => {
    const { header, menu, panel, store, handle } = mount();
    menu(header('Body'), 'Rename section');
    const input = panel.querySelector('input')!;
    input.value = 'Half ty';
    input.dispatchEvent(new Event('input'));
    store.batch(() => store.addSlide('blank'));
    handle.refreshContent();
    expect(panel.querySelector('input')!.value).toBe('Half ty');
    expect(store.read().sections![1].name).toBe('Body');
  });

  it('adds, moves and removes from the menus', () => {
    const { rows, header, menu, panel, slide, store } = mount();
    menu(slide(1), 'Add section');
    panel.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(rows()).toBe('[Intro] 0 [Untitled section] 1 [Body] 2 3');
    menu(header('Body'), 'Move section up');
    expect(rows()).toBe('[Intro] 0 [Body] 2 3 [Untitled section] 1');
    menu(header('Intro'), 'Remove section');
    expect(rows()).toBe('[Body] 0 2 3 [Untitled section] 1');
    menu(slide(3), 'Move down');
    expect(rows()).toBe('[Body] 0 2 [Untitled section] 3 1');
    expect(store.read().slides).toHaveLength(4);
  });

  it('puts a slide dropped on a header first in its section', () => {
    const { rows, header, ids } = mount();
    const drop = (el: Element, id: string) => {
      const e = new Event('drop', { bubbles: true, cancelable: true });
      Object.assign(e, { dataTransfer: { getData: () => id } });
      el.dispatchEvent(e);
    };
    drop(header('Body'), ids[0]);
    expect(rows()).toBe('[Intro] 1 [Body] 0 2 3');
    drop(header('Intro'), ids[3]);
    expect(rows()).toBe('[Intro] 3 1 [Body] 0 2');
  });

  it('follows a peer that renames a section without touching the slides', () => {
    const { rows, store, b, handle } = mount();
    store.batch(() => store.renameSection(b, 'Theirs'));
    handle.refreshContent();
    expect(rows()).toBe('[Intro] 0 1 [Theirs] 2 3');
  });

  it('leaves the slides alone on Delete over a header', () => {
    const { header, store } = mount();
    header('Body').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(store.read().slides).toHaveLength(4);
  });
});
