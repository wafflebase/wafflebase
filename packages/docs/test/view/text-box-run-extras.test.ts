// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initializeTextBox, type TextBoxEditorAPI } from '../../src/view/text-box-editor.js';
import type { Block, InlineStyle } from '../../src/model/types.js';
import { MOD } from './_mod-keys';

const fakeCtx = new Proxy(
  {},
  {
    get: (_, prop) =>
      prop === 'measureText'
        ? (text: string) => ({ width: text.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
        : prop === 'font' ? '12px sans-serif' : prop === 'canvas' ? null : () => {},
    set: () => true,
  },
);
let api: TextBoxEditorAPI;
let container: HTMLElement;
let committed: Block[] | undefined;
const onFollowLink = vi.fn<(href: string) => boolean>();

function mount(text: string, style: InlineStyle): HTMLCanvasElement {
  const canvas = container.appendChild(document.createElement('canvas'));
  api = initializeTextBox({
    container, canvas, contentWidth: 400, contentHeight: 200, onFollowLink,
    blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text, style }], style: {} } as unknown as Block],
    onCommit: (blocks) => { committed = blocks; },
  });
  api.focus();
  return canvas;
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeCtx as never);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queueMicrotask(() => cb(0)); return 0; });
  container = document.body.appendChild(document.createElement('div'));
  committed = undefined;
});
afterEach(() => {
  api.detach();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('sets a picked family on every script, and keeps them otherwise', () => {
  mount('a한', { fontFamily: 'Arial', eaFontFamily: 'Batang', csFontFamily: 'Amiri' });
  container.querySelector('textarea')!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'a', ...MOD, bubbles: true, cancelable: true }),
  );
  api.applyStyle({ bold: true });
  expect(api.getSelectionStyle()).toMatchObject({ eaFontFamily: 'Batang', bold: true });
  api.applyStyle({ fontFamily: 'Roboto' });
  api.detach();
  const { style } = committed![0].inlines[0];
  expect(style.fontFamily).toBe('Roboto');
  expect(style.eaFontFamily ?? style.csFontFamily).toBeUndefined();
});

it('offers a followed link to the host before opening it', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const canvas = mount('link text', { href: '#slide:next' });
  const click = () =>
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 6, button: 0, ...MOD, bubbles: true, cancelable: true }));
  onFollowLink.mockReturnValueOnce(true);
  click();
  expect(onFollowLink).toHaveBeenCalledWith('#slide:next');
  click();
  expect(onFollowLink).toHaveBeenCalledTimes(2);
  // Not taken, and no URL either.
  expect(open).not.toHaveBeenCalled();
});
