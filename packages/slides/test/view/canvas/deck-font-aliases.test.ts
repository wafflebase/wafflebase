// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import { resolveFontFamily } from '@wafflebase/docs';
import {
  aliasBlockFonts, aliasFontFamily, deckFontAliases, type DeckFont,
} from '../../../src/model/deck-fonts';
import type { Element, ElementInit } from '../../../src/model/element';
import type { SlidesDocument } from '../../../src/model/presentation';
import { MemSlidesStore } from '../../../src/store/memory';
import { renderThumbnail } from '../../../src/view/canvas/thumbnail';

const src = (n: number) => `/fonts/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.ttf`;
const font = (family: string, n: number, rest: Partial<DeckFont> = {}): DeckFont => ({ family, src: src(n), ...rest });
const nameOf = (family: string, fonts: DeckFont[]) => deckFontAliases(fonts).get(family.toLowerCase());

describe('deckFontAliases', () => {
  it('names a family after its files: same files share, others never meet', () => {
    const a = nameOf('Inter', [font('Inter', 1), font('Inter', 2, { weight: '700' })]);
    expect(a).toMatch(/^wafflebase-deck-font-\d+$/);
    expect(nameOf('INTER', [font('inter', 2, { weight: '700' }), font('inter', 1)])).toBe(a);
    expect(nameOf('Inter', [font('Inter', 3)])).not.toBe(a);
    expect(nameOf('Inter', [font('Inter', 1)])).not.toBe(a);
  });

  it('is empty without usable fonts', () => {
    for (const raw of [undefined, [], 'x', [null], [{ family: 'a;b', src: src(1) }]]) {
      expect(deckFontAliases(raw).size).toBe(0);
    }
  });

  it('points runs, markers and unstyled text at the deck\'s faces and stores nothing', () => {
    const fonts = [font('Brand', 1), font('Arial', 2)];
    const blocks = [{
      id: 'b', type: 'list-item', style: {}, marker: { fontFamily: 'BRAND' },
      inlines: [{ text: 'a', style: { fontFamily: 'brand' } }, { text: 'b', style: {} }, { text: 'c', style: { fontFamily: 'Other' } }],
    }] as never;
    const before = JSON.stringify(blocks);
    const [out] = aliasBlockFonts(blocks, deckFontAliases(fonts));
    expect(resolveFontFamily(out.marker!.fontFamily!)).toContain(`'${nameOf('Brand', fonts)}', 'BRAND'`);
    expect(resolveFontFamily(out.inlines[0].style.fontFamily!)).toContain(`'${nameOf('Brand', fonts)}', 'brand'`);
    expect(resolveFontFamily(out.inlines[1].style.fontFamily!)).toContain(`'${nameOf('Arial', fonts)}', 'Arial'`);
    expect(out.inlines[2].style.fontFamily).toBe('Other');
    expect(JSON.stringify(blocks)).toBe(before);
    expect(aliasFontFamily('Other', deckFontAliases(fonts))).toBe('Other');
  });
});

describe('painting a deck with embedded fonts', () => {
  const body = (text: string) => ({
    blocks: [{ id: 'b', type: 'paragraph', style: {}, inlines: [{ text, style: { fontFamily: 'Brand' } }] }],
  });
  const frame = { x: 0, y: 0, w: 400, h: 200, rotation: 0 };
  const elements = [
    { type: 'text', frame, data: body('box') },
    { type: 'shape', frame, data: { kind: 'rect', text: body('shape') } },
    { type: 'table', frame, data: { columnWidths: [400], rows: [{ height: 40, cells: [{ body: body('cell'), style: {} }] }] } },
    {
      type: 'connector', frame, routing: 'straight', arrowheads: {}, label: body('label'),
      start: { kind: 'free', x: 0, y: 0 }, end: { kind: 'free', x: 400, y: 0 },
    },
  ] as unknown as ElementInit[];

  let drawn: Map<string, string>;
  const ctx = () => {
    const state: Record<string, unknown> = { font: '' };
    return new Proxy(state, {
      get: (t, k: string) => {
        if (k in t) return t[k];
        if (k === 'measureText') return (s: string) => ({ width: s.length * 8 });
        if (k === 'fillText') return (s: string) => drawn.set(s, String(t.font));
        return () => undefined;
      },
      set: (t, k: string, v) => { t[k] = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
  };
  beforeEach(() => { drawn = new Map(); });

  const deck = (fonts?: DeckFont[]): SlidesDocument => {
    const store = new MemSlidesStore();
    store.batch(() => {
      const id = store.addSlide('blank');
      for (const el of elements) store.addElement(id, el as Element);
    });
    const doc = store.read();
    if (fonts) doc.meta.fonts = fonts;
    return doc;
  };
  const paint = (doc: SlidesDocument) =>
    renderThumbnail(ctx(), doc.slides[0], doc, { hostWidth: 1920, hostHeight: 1080, dpr: 1 });

  it('draws every kind of text with the deck\'s own faces', () => {
    const fonts = [font('Brand', 1)];
    paint(deck(fonts));
    expect([...drawn.keys()].sort()).toEqual(['box', 'cell', 'label', 'shape']);
    for (const css of drawn.values()) expect(css).toContain(`'${nameOf('Brand', fonts)}', 'Brand'`);
  });

  it('keeps two decks with one family name apart', () => {
    paint(deck([font('Brand', 1)]));
    const first = drawn.get('box');
    paint(deck([font('Brand', 2)]));
    expect(drawn.get('box')).not.toBe(first);
    paint(deck());
    expect(drawn.get('box')).not.toContain('wafflebase-deck-font');
  });
});
