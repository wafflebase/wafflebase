// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { exportPptx } from '../../../src/export/pptx/index.js';
import { wrapEot } from '../../../src/export/pptx/embedded-fonts.js';
import { importPptx } from '../../../src/import/pptx/index.js';
import { extractFont } from '../../../src/import/pptx/embedded-fonts.js';
import type { DeckFont } from '../../../src/model/deck-fonts.js';
import type { SlidesDocument } from '../../../src/model/presentation.js';
import { MemSlidesStore } from '../../../src/store/memory.js';
import { buildSfnt } from '../../import/pptx/__fixtures__/synthetic-font.js';

const src = (n: number, ext = 'ttf') =>
  `/fonts/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.${ext}`;

/** A deck whose one text box uses `families` and which stores `fonts`. */
function deckWith(families: string[], fonts: DeckFont[]): SlidesDocument {
  const store = new MemSlidesStore();
  store.batch(() => {
    const slide = store.addSlide('blank');
    store.addElement(slide, {
      type: 'text',
      frame: { x: 0, y: 0, w: 400, h: 100, rotation: 0 },
      data: {
        blocks: families.map((fontFamily, i) => ({
          id: `b${i}`, type: 'paragraph', inlines: [{ text: 'Hi', style: { fontFamily } }], style: {},
        })),
      },
    } as never);
  });
  const deck = store.read();
  deck.meta.fonts = fonts;
  return deck;
}

const bufferOf = (b: Uint8Array) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** Export with `files` behind the font route, then import again. */
async function roundTrip(deck: SlidesDocument, files: Record<string, Uint8Array>) {
  const onFontError = vi.fn();
  const fetchFont = vi.fn(async (s: string) => {
    if (!files[s]) throw new Error('404');
    return files[s];
  });
  const pptx = await exportPptx(deck, { fetchFont, onFontError });
  const stored: Uint8Array[] = [];
  const { document, report } = await importPptx(bufferOf(pptx), {
    uploadFont: async (bytes, mime) => {
      stored.push(bytes);
      return src(100 + stored.length, mime === 'font/otf' ? 'otf' : 'ttf');
    },
  });
  return { zip: await JSZip.loadAsync(pptx), fonts: document.meta.fonts, stored, report, fetchFont, onFontError };
}

describe('wrapEot', () => {
  it('writes a container the importer unwraps to the same bytes', () => {
    for (const opts of [{}, { otf: true, weight: 700, italic: true, fsType: 8 }]) {
      const font = buildSfnt(opts);
      const eot = wrapEot(font, 'Brand', 'Regular')!;
      expect(extractFont(eot)?.bytes).toEqual(font);
      const v = new DataView(eot.buffer);
      expect(v.getUint32(0, true)).toBe(eot.length);
      expect(v.getUint32(4, true)).toBe(font.length);
      expect(v.getUint32(8, true)).toBe(0x00020002);
      expect(v.getUint16(32, true)).toBe(opts.fsType ?? 0);
      // No name table: the declared family stands in.
      expect(v.getUint16(82, true)).toBe('Brand'.length * 2);
    }
  });

  it('refuses a file that is no font or may not be embedded', () => {
    expect(wrapEot(new TextEncoder().encode('<html>'.repeat(40)), 'A', 'Regular')).toBeNull();
    expect(wrapEot(buildSfnt({ fsType: 2 }), 'A', 'Regular')).toBeNull();
    expect(wrapEot(buildSfnt({ fsType: 4 }), 'A', 'Regular')).toBeNull();
  });
});

describe('exportPptx embedded fonts', () => {
  it('round-trips every face with its descriptors and bytes', async () => {
    const files = {
      [src(1)]: buildSfnt(),
      [src(2)]: buildSfnt({ weight: 700 }),
      [src(3)]: buildSfnt({ italic: true }),
      [src(4)]: buildSfnt({ weight: 700, italic: true }),
      [src(5, 'otf')]: buildSfnt({ weight: 900, otf: true }),
      [src(6)]: buildSfnt({ italic: true, fsType: 8 }),
    };
    const fonts: DeckFont[] = [
      { family: 'Brand', src: src(1) },
      { family: 'Brand', src: src(2), weight: '700' },
      { family: 'Brand', src: src(3), style: 'italic' },
      { family: 'Brand', src: src(4), weight: '700', style: 'italic' },
      { family: 'Brand & Co Black', src: src(5, 'otf'), weight: '1 1000' },
      { family: 'Slanted', src: src(6), style: 'italic' },
    ];
    const out = await roundTrip(deckWith(['brand', 'Brand & Co Black', 'Slanted'], fonts), files);
    expect(out.onFontError).not.toHaveBeenCalled();
    expect(out.report.skippedFonts).toBe(0);
    expect(out.fonts?.map(({ family, weight, style }) => ({ family, weight, style }))).toEqual(
      fonts.map(({ family, weight, style }) => ({ family, weight, style })),
    );
    expect(out.stored).toEqual(Object.values(files));
  });

  it('declares the parts the way PowerPoint expects', async () => {
    const { zip } = await roundTrip(
      deckWith(['Brand'], [{ family: 'Brand', src: src(1) }]), { [src(1)]: buildSfnt() },
    );
    const presentation = await zip.file('ppt/presentation.xml')!.async('string');
    // Schema order: right after `<p:notesSz>`.
    expect(presentation).toMatch(
      /<p:notesSz [^>]*\/><p:embeddedFontLst><p:embeddedFont><p:font typeface="Brand"\/><p:regular r:id="(rId\d+)"\/><\/p:embeddedFont><\/p:embeddedFontLst><\/p:presentation>$/,
    );
    expect(presentation).toContain('embedTrueTypeFonts="1"');
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain(
      '<Default Extension="fntdata" ContentType="application/x-fontdata"/>',
    );
    expect(await zip.file('ppt/_rels/presentation.xml.rels')!.async('string')).toContain(
      'relationships/font" Target="fonts/font1.fntdata"',
    );
  });

  it('writes a file two families share once, and leaves unused families out', async () => {
    const { zip, fetchFont } = await roundTrip(
      deckWith(['A', 'B'], [
        { family: 'A', src: src(1) }, { family: 'B', src: src(1) }, { family: 'Unused', src: src(2) },
      ]),
      { [src(1)]: buildSfnt(), [src(2)]: buildSfnt() },
    );
    expect(fetchFont.mock.calls).toEqual([[src(1)]]);
    expect(Object.keys(zip.files).filter((f) => f.endsWith('.fntdata'))).toEqual(['ppt/fonts/font1.fntdata']);
  });

  it('exports without a font that cannot be fetched or may not travel', async () => {
    const { fonts, onFontError } = await roundTrip(
      deckWith(['Gone', 'Locked', 'Fine'], [
        { family: 'Gone', src: src(1) }, { family: 'Locked', src: src(2) }, { family: 'Fine', src: src(3) },
      ]),
      { [src(2)]: buildSfnt({ fsType: 2 }), [src(3)]: buildSfnt() },
    );
    expect(fonts?.map((f) => f.family)).toEqual(['Fine']);
    expect(onFontError.mock.calls.map((c) => c[0])).toEqual([src(1), src(2)]);
  });

  it('never fetches a src outside our own font route', async () => {
    const { fetchFont, zip } = await roundTrip(
      deckWith(['Evil'], [{ family: 'Evil', src: 'https://attacker.example/x.ttf' }]), {},
    );
    expect(fetchFont).not.toHaveBeenCalled();
    expect(await zip.file('ppt/presentation.xml')!.async('string')).not.toContain('embedded');
  });

  it('exports a deck with fonts when no fetcher is given', async () => {
    await expect(exportPptx(deckWith(['A'], [{ family: 'A', src: src(1) }]))).resolves.toBeInstanceOf(Uint8Array);
  });
});
