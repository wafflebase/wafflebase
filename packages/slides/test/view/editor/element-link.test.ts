// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemSlidesStore } from '../../../src/store/memory';
import { initialize, type SlidesEditor } from '../../../src/view/editor/editor';

const frame = { x: 200, y: 200, w: 400, h: 200, rotation: 0 };
let editor: SlidesEditor;
let store: MemSlidesStore;
let ids: string[];
let canvas: HTMLCanvasElement;

function open(element: object, readOnly = false): void {
  store = new MemSlidesStore();
  store.batch(() => {
    ids = [0, 1, 2].map(() => store.addSlide('blank'));
    store.addElement(ids[0], { frame, ...element } as never);
  });
  canvas = document.body.appendChild(document.createElement('canvas'));
  const overlay = document.body.appendChild(document.createElement('div'));
  editor = initialize({ canvas, overlay, store, hostWidth: 1920, hostHeight: 1080, dpr: 1, readOnly });
}
const element = () => store.read().slides[0].elements[0];
function menuItem(label: string): HTMLElement | undefined {
  editor.setSelection([element().id]);
  canvas.dispatchEvent(new MouseEvent('contextmenu', { clientX: 300, clientY: 300, bubbles: true, cancelable: true }));
  return [...document.querySelectorAll<HTMLElement>('.wfb-slides-context-menu li')].find((li) => li.textContent === label);
}

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { editor.detach(); vi.restoreAllMocks(); });

describe('the link of an element', () => {
  const shape = (link?: string) => ({ type: 'shape', data: { kind: 'rect', fill: '#ff0000', link } });

  it('goes to its slide', () => {
    open(shape('#slide:last'));
    menuItem('Open link')!.click();
    expect(editor.getCurrentSlideId()).toBe(ids[2]);
  });

  it('opens its URL', () => {
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    open(shape('https://example.com/'));
    menuItem('Open link')!.click();
    expect(openWindow).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
  });

  it('is removed, and undone', () => {
    open(shape('https://example.com/'));
    menuItem('Remove link')!.click();
    expect(element()).not.toHaveProperty('data.link', 'https://example.com/');
    store.undo();
    expect(element()).toHaveProperty('data.link', 'https://example.com/');
  });

  it('is not offered when there is none, or an unsafe one', () => {
    open(shape());
    expect(menuItem('Open link')).toBeUndefined();
    editor.detach();
    document.body.innerHTML = '';
    open(shape('javascript:alert(1)'));
    expect(menuItem('Open link')).toBeUndefined();
  });
});

it('opening a box with a slide number and closing it stores nothing', () => {
  const inlines = [{ text: '‹#›', style: { field: { type: 'slidenum' } } }];
  open({ type: 'text', data: { blocks: [{ id: 'b', type: 'paragraph', inlines, style: {} }] } });
  canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: 300, clientY: 300, bubbles: true }));
  expect(document.querySelector('.wfb-slides-text-box-editor')).not.toBeNull();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const el = element();
  expect(el.type === 'text' && el.data.blocks[0].inlines).toMatchObject(inlines);
});
