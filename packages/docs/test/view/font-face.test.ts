// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withFontFace } from '../../src/model/font-face.js';
import { listMarkerText } from '../../src/model/list-geometry.js';
import type { Block } from '../../src/model/types.js';
import { WAFFLEDOCS_MIME, deserializeClipboard } from '../../src/view/clipboard.js';
import { docsSingleLineMetrics } from '../../src/view/font-metrics.js';
import { resolveFontFamily } from '../../src/view/fonts.js';
import { initializeTextBox } from '../../src/view/text-box-editor.js';
import { buildFont } from '../../src/view/theme.js';
import { MOD } from './_mod-keys';

describe('withFontFace', () => {
  it('draws with the private face, then the family\'s own stack', () => {
    expect(resolveFontFamily(withFontFace('Gothic A1', 'face-1'))).toBe(
      `'face-1', ${resolveFontFamily('Gothic A1')}`,
    );
    expect(buildFont(12, withFontFace('Inter', 'face-2'), true)).toBe(
      `bold 16px 'face-2', ${resolveFontFamily('Inter')}`,
    );
  });

  it('keeps the line metrics of the family it stands for', () => {
    for (const family of ['Montserrat', 'Gothic A1 Bold', 'Unknown Brand']) {
      expect(docsSingleLineMetrics(withFontFace(family, 'f'))).toEqual(docsSingleLineMetrics(family));
    }
  });

  it('keeps symbol-font bullets readable', () => {
    const bullet = (fontFamily: string) =>
      listMarkerText({ listKind: 'unordered', marker: { char: 'ü', fontFamily } } as Block);
    expect(bullet(withFontFace('Wingdings', 'f'))).toBe(bullet('Wingdings'));
  });

  it('cannot escape the quoted name', () => {
    expect(resolveFontFamily("A\u0001x', serif, 'y")).toMatch(/^'x\\', serif, \\'y', /);
  });
});

describe('text box copy', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('copies the stored text, not the transformed copy it lays out', () => {
    const container = document.body.appendChild(document.createElement('div'));
    const canvas = container.appendChild(document.createElement('canvas'));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      new Proxy({ measureText: (t: string) => ({ width: t.length * 8 }) }, {
        get: (target, key) => Reflect.get(target, key) ?? (() => {}),
      }) as never,
    );
    const api = initializeTextBox({
      container, canvas, contentWidth: 100, contentHeight: 50,
      blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text: 'Hi', style: { fontSize: 10 } }], style: {} }] as never,
      transformLayoutBlocks: (blocks) => blocks.map((b) => ({
        ...b, inlines: b.inlines.map((i) => ({ ...i, style: { ...i.style, fontSize: 20 } })),
      })),
    });
    const textarea = container.querySelector('textarea')!;
    api.focus();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ...MOD, bubbles: true }));
    const written = new Map<string, string>();
    const copy = Object.assign(new Event('copy'), {
      clipboardData: { setData: (t: string, v: string) => void written.set(t, v) },
    });
    textarea.dispatchEvent(copy);
    const [block] = deserializeClipboard(written.get(WAFFLEDOCS_MIME)!).blocks;
    expect(block.inlines[0]).toEqual({ text: 'Hi', style: { fontSize: 10 } });
    api.detach();
  });
});

describe('text box and late fonts', () => {
  afterEach(() => {
    delete (document as unknown as { fonts?: unknown }).fonts;
  });

  it('lays out again when a font arrives, until detached', async () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    const container = document.body.appendChild(document.createElement('div'));
    const canvas = container.appendChild(document.createElement('canvas'));
    // `transformLayoutBlocks` runs once per layout, so it counts them.
    const layouts = vi.fn((b: Block[]) => b);
    canvas.getContext = (() => null) as never;
    const api = initializeTextBox({
      container, canvas, blocks: [], contentWidth: 100, contentHeight: 50,
      transformLayoutBlocks: layouts,
    });
    const before = layouts.mock.calls.length;
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(layouts.mock.calls.length).toBe(before + 1);
    api.detach();
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(layouts.mock.calls.length).toBe(before + 1);
  });
});
