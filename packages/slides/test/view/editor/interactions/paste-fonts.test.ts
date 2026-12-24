// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../../src/view/canvas/test-canvas-env';
import type { DeckFont } from '../../../../src/model/deck-fonts';
import { MAX_DECK_FONTS } from '../../../../src/model/deck-fonts';
import type { Element } from '../../../../src/model/element';
import { MemSlidesStore } from '../../../../src/store/memory';
import {
  FONTS_MIME, deserializeClipboard, deserializeElements, serializeElements,
} from '../../../../src/view/editor/interactions/clipboard';
import { initialize, type SlidesEditor } from '../../../../src/view/editor/editor';
import { isMac } from '@wafflebase/core/keymap';

const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

const src = (n: number) => `/fonts/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.ttf`;
const font = (family: string, n: number, rest: Partial<DeckFont> = {}): DeckFont => ({ family, src: src(n), ...rest });

const text = (...families: string[]) => ({
  id: 'src', type: 'text',
  frame: { x: 0, y: 0, w: 400, h: 100, rotation: 0 },
  data: {
    blocks: families.map((fontFamily, i) => ({
      id: `b${i}`, type: 'paragraph', inlines: [{ text: 'Hi', style: { fontFamily } }], style: {},
    })),
  },
}) as unknown as Element;

const storeWith = (fonts?: DeckFont[]) => {
  const doc = new MemSlidesStore().read();
  if (fonts) doc.meta.fonts = fonts;
  const store = new MemSlidesStore(doc);
  store.batch(() => { store.addSlide('blank'); });
  return store;
};

describe('MemSlidesStore.addDeckFonts', () => {
  const add = (store: MemSlidesStore, fonts: DeckFont[]) => {
    store.batch(() => store.addDeckFonts(fonts));
    return store.read().meta.fonts;
  };

  it('appends families the deck lacks and keeps the ones it has', () => {
    const fonts = add(storeWith([font('Brand', 1)]), [
      font('brand', 2), font('brand', 3, { weight: '700' }), font('Other', 4), font('Other', 5),
    ]);
    expect(fonts).toEqual([font('Brand', 1), font('Other', 4)]);
  });

  it('drops entries that are not stored fonts', () => {
    expect(add(storeWith(), [
      { family: 'Evil', src: 'https://attacker.example/x.ttf' }, font('a;b', 1), null as never, font('Ok', 2),
    ])).toEqual([font('Ok', 2)]);
  });

  it('takes whole families only, within the cap', () => {
    const have = Array.from({ length: MAX_DECK_FONTS - 1 }, (_, i) => font(`F${i}`, i));
    const fonts = add(storeWith(have), [font('Pair', 90), font('Pair', 91, { weight: '700' }), font('One', 92)]);
    expect(fonts).toHaveLength(MAX_DECK_FONTS);
    expect(fonts!.at(-1)).toEqual(font('One', 92));
  });
});

describe('clipboard payload fonts', () => {
  it('carries the fonts and validates them on the way in', () => {
    const json = serializeElements([text('Brand')], [font('Brand', 1)]);
    expect(deserializeClipboard(json).fonts).toEqual([font('Brand', 1)]);
    expect(deserializeElements(json)).toHaveLength(1);
    const forged = JSON.stringify({ ...JSON.parse(json), fonts: [{ family: 'Brand', src: 'https://x.example/f' }] });
    expect(deserializeClipboard(forged).fonts).toEqual([]);
    expect(deserializeClipboard(serializeElements([text('Brand')])).fonts).toEqual([]);
  });
});

describe('copy and paste between decks', () => {
  let clip = '';
  const editors: SlidesEditor[] = [];
  const saved = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  beforeEach(() => {
    clip = '';
    // No ClipboardItem in jsdom: the editor falls back to writeText/readText.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (t: string) => { clip = t; },
        readText: async () => clip,
      },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    editors.splice(0).forEach((e) => e.detach());
    vi.restoreAllMocks();
    if (saved) Object.defineProperty(navigator, 'clipboard', saved);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });

  const press = async (key: string) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key, ...MOD, bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  };
  const open = (store: MemSlidesStore, options = {}) => {
    editors.splice(0).forEach((e) => e.detach());
    document.body.innerHTML = '';
    const canvas = document.body.appendChild(document.createElement('canvas'));
    const overlay = document.body.appendChild(document.createElement('div'));
    const editor = initialize({ canvas, overlay, store, hostWidth: 960, hostHeight: 540, dpr: 1, ...options });
    editors.push(editor);
    return editor;
  };

  it('brings only the used fonts along, in one undo step', async () => {
    const from = storeWith([font('Brand', 1), font('Brand', 2, { weight: '700' }), font('Unused', 3)]);
    let id = '';
    from.batch(() => { id = from.addElement(from.read().slides[0].id, text('Brand')); });
    open(from).setSelection([id]);
    await press('c');
    expect(JSON.parse(clip).fonts).toHaveLength(2);

    const to = storeWith();
    open(to);
    await press('v');
    expect(to.read().slides[0].elements).toHaveLength(1);
    expect(to.read().meta.fonts).toEqual([font('Brand', 1), font('Brand', 2, { weight: '700' })]);
    to.undo();
    expect(to.read().slides[0].elements).toHaveLength(0);
    expect(to.read().meta.fonts).toBeUndefined();
  });

  /** A copy or paste event over `data`, as the browser's clipboard carries it. */
  const fire = (type: string, data: Map<string, string>) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
      clipboardData: {
        items: [],
        getData: (t: string) => data.get(t) ?? '',
        setData: (t: string, v: string) => void data.set(t, v),
      },
    });
    document.querySelector('textarea')!.dispatchEvent(event);
  };
  const edit = async (store: MemSlidesStore, el: Element, options = {}) => {
    let id = '';
    store.batch(() => { id = store.addElement(store.read().slides[0].id, el); });
    const editor = open(store, options);
    editor.setSelection([id]);
    editor.enterTextEditing(id);
    await new Promise((r) => setTimeout(r, 0));
    return editor;
  };
  const copyText = async () => {
    const from = storeWith([font('Brand', 1), font('Brand', 2, { weight: '700' }), font('Unused', 3)]);
    const editor = await edit(from, text('Brand'));
    const data = new Map<string, string>();
    editor.getActiveTextEditor()!.focus();
    document.querySelector('textarea')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', ...MOD, bubbles: true }),
    );
    fire('copy', data);
    return data;
  };

  it('brings the fonts of text copied inside a text box, in one undo step', async () => {
    const data = await copyText();
    expect(JSON.parse(data.get(FONTS_MIME)!)).toEqual([font('Brand', 1), font('Brand', 2, { weight: '700' })]);

    const to = storeWith();
    const held: string[] = [];
    const release = vi.fn();
    const editor = await edit(to, text('Arial'), {
      holdFonts: (fonts: DeckFont[]) => { held.push(...fonts.map((f) => f.family)); return release; },
    });
    fire('paste', data);
    expect(held).toEqual(['Brand', 'Brand']);
    expect(to.read().meta.fonts).toBeUndefined();
    editor.getActiveTextEditor()!.commit();
    expect(release).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(to.read().slides[0].elements)).toContain('Brand');
    expect(to.read().meta.fonts).toEqual([font('Brand', 1), font('Brand', 2, { weight: '700' })]);
    to.undo();
    expect(JSON.stringify(to.read().slides[0].elements)).not.toContain('Brand');
    expect(to.read().meta.fonts).toBeUndefined();
  });

  it('takes no forged or unused font with pasted text', async () => {
    const data = await copyText();
    data.set(FONTS_MIME, JSON.stringify([
      { family: 'Brand', src: 'https://attacker.example/x.ttf' }, font('Smuggled', 9),
    ]));
    const to = storeWith();
    const holdFonts = vi.fn();
    const editor = await edit(to, text('Arial'), { holdFonts });
    fire('paste', data);
    editor.getActiveTextEditor()!.commit();
    expect(holdFonts).not.toHaveBeenCalled();
    expect(to.read().meta.fonts).toBeUndefined();
  });

  it('ignores clipboard fonts the pasted elements do not use', async () => {
    clip = serializeElements([text('Brand')], [font('Brand', 1), font('Smuggled', 2)]);
    const to = storeWith();
    open(to);
    await press('v');
    expect(to.read().meta.fonts).toEqual([font('Brand', 1)]);
  });
});
