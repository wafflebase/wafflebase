// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';

import { MemSlidesStore } from '../../../src/store/memory';
import { initialize } from '../../../src/view/editor/editor';
import { mountThumbnailPanel } from '../../../src/view/editor/thumbnail-panel';
import { dismiss } from '../../../src/view/editor/context-menu';
import { LONG_PRESS_DELAY_MS } from '../../../src/view/editor/interactions/drag';

/**
 * On a tablet the filmstrip is scrolled by the same finger that picks a
 * slide, and iOS fires no `contextmenu` for a held thumbnail. So a touch
 * press selects on the tap's click (a scroll ends in none), a hold opens
 * the thumbnail menu, and no native drag races the hold.
 */
function makeFixture(extraSlides = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 540;
  const overlay = document.createElement('div');
  const panel = document.createElement('div');
  document.body.append(canvas, overlay, panel);
  const store = new MemSlidesStore();
  store.batch(() => {
    store.addSlide('blank'); store.addSlide('title');
    for (let i = 0; i < extraSlides; i++) store.addSlide('blank');
  });
  const editor = initialize({ canvas, overlay, store, hostWidth: 960, hostHeight: 540, dpr: 1 });
  mountThumbnailPanel(panel, store, editor);
  const ids = store.read().slides.map((s) => s.id);
  const thumb = (i: number) =>
    panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[i]}"]`)!;
  return { editor, ids, thumb, store };
}

const touch = (type: string, x = 10, y = 10) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: 'touch', isPrimary: true });
const menu = () => document.body.querySelector('.wfb-slides-context-menu');

beforeEach(() => {
  document.body.innerHTML = '';
  vi.useFakeTimers();
});
afterEach(() => {
  dismiss();
  vi.useRealTimers();
});

describe('thumbnail panel on touch', () => {
  it('a touch press does not switch slides; the tap’s click does', () => {
    const { editor, ids, thumb } = makeFixture();
    thumb(1).dispatchEvent(touch('pointerdown'));
    expect(editor.getCurrentSlideId()).toBe(ids[0]);
    thumb(1).dispatchEvent(touch('pointerup'));
    thumb(1).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.getCurrentSlideId()).toBe(ids[1]);
  });

  it('a press the panel took for a scroll selects nothing', () => {
    const { editor, ids, thumb } = makeFixture();
    thumb(1).dispatchEvent(touch('pointerdown'));
    thumb(1).dispatchEvent(touch('pointermove', 10, 40));
    thumb(1).dispatchEvent(touch('pointercancel', 10, 40));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS * 2);
    expect(editor.getCurrentSlideId()).toBe(ids[0]);
    expect(menu()).toBeNull();
  });

  it('a hold opens the thumbnail menu and swallows its click', () => {
    const { editor, ids, thumb } = makeFixture();
    thumb(1).dispatchEvent(touch('pointerdown'));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
    expect(menu()).toBeTruthy();
    const labels = [...menu()!.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(labels.some((l) => /Duplicate/.test(l))).toBe(true);
    thumb(1).dispatchEvent(touch('pointerup'));
    thumb(1).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.getCurrentSlideId()).toBe(ids[0]);
  });

  it("opens once when Android's contextmenu follows the timer", () => {
    const { thumb } = makeFixture();
    thumb(1).dispatchEvent(touch('pointerdown'));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
    const first = menu();
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
    thumb(1).dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    // A second open would have replaced the menu element.
    expect(menu()).toBe(first);
  });

  it("opens once when Android's contextmenu beats the timer", () => {
    const { thumb } = makeFixture();
    thumb(1).dispatchEvent(touch('pointerdown'));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS - 100);
    thumb(1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    const first = menu();
    expect(first).toBeTruthy();
    vi.advanceTimersByTime(1000);
    expect(menu()).toBe(first);
  });

  it('a held thumbnail reorders through Move up / Move down', () => {
    const { ids, thumb, store } = makeFixture();
    const item = (label: string) =>
      [...menu()!.querySelectorAll('li')].find((li) => li.textContent?.startsWith(label))!;
    thumb(0).dispatchEvent(touch('pointerdown'));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
    // The first slide has nowhere to go up.
    expect(item('Move up').getAttribute('aria-disabled')).toBe('true');
    item('Move down').click();
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[1], ids[0]]);
    // The row moved, so hold it where it now sits and move it back.
    thumb(0).dispatchEvent(touch('pointerdown'));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
    item('Move up').click();
    expect(store.read().slides.map((s) => s.id)).toEqual(ids);
  });

  it('Move down rechecks the deck when it runs, not when the menu opened', () => {
    const { store } = makeFixture(3);
    const [a, b, c, d, e] = store.read().slides.map((s) => s.id);
    const at = (id: string) =>
      document.querySelector<HTMLDivElement>(`[data-slide-id="${id}"]`)!;
    for (const id of [b, c]) {
      at(id).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    }
    at(b).dispatchEvent(touch('pointerdown'));
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
    const down = [...menu()!.querySelectorAll('li')].find((li) => li.textContent?.startsWith('Move down'))!;
    expect(down.getAttribute('aria-disabled')).not.toBe('true');
    // A collaborator puts C at the end while the menu is open: the block
    // now touches the bottom, so Move down must not pull C back up.
    store.batch(() => store.moveSlides([c], 4));
    down.click();
    expect(store.read().slides.map((s) => s.id)).toEqual([a, b, d, e, c]);
  });

  it('a touch press turns native drag off; a mouse press turns it back on', () => {
    const { thumb } = makeFixture();
    thumb(1).dispatchEvent(touch('pointerdown'));
    expect(thumb(1).draggable).toBe(false);
    thumb(1).dispatchEvent(touch('pointerup'));
    thumb(1).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    expect(thumb(1).draggable).toBe(true);
  });
});
