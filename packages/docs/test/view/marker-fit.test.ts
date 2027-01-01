import { describe, expect, it } from 'vitest';
import { computeLayout, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '../../src/view/layout.js';
import { bulletPictureBox } from '../../src/view/bullet-picture.js';
import { listMarkerFont } from '../../src/view/list-marker.js';
import { listMarkerX } from '../../src/model/list-geometry.js';
import { findPositionAtPixel } from '../../src/view/find-position-at-pixel.js';
import { DEFAULT_BLOCK_STYLE, type Block, type BlockMarker, type BlockStyle } from '../../src/model/types.js';
import type { TextMeasurer } from '../../src/view/measurer.js';

/** Every character is as wide as its font is tall: 10px at 7.5pt. */
const measurer: TextMeasurer = { measureWidth: (text, font) => text.length * font.size };

let id = 0;
function item(text: string, marker: BlockMarker = {}, style: Partial<BlockStyle> = {}, extra: Partial<Block> = {}): Block {
  return {
    id: `m${id++}`,
    type: 'list-item',
    listKind: 'unordered',
    listLevel: 0,
    inlines: [{ text, style: { fontSize: 7.5 } }],
    style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0, lineHeight: 1, marginLeft: 30, textIndent: -20, ...style },
    marker: { char: '•', marginLevel: 0, ...marker },
    ...extra,
  };
}
const lay = (blocks: Block[], width = 200, opts: LayoutOptions = SLIDES_LAYOUT_OPTIONS) =>
  computeLayout(blocks, measurer, width, undefined, undefined, undefined, undefined, opts).layout;
const starts = (block: Block, width?: number, opts?: LayoutOptions) =>
  lay([block], width, opts).blocks[0].lines.map((line) => line.runs[0].x);

describe('a marker wider than its hanging indent', () => {
  it('pushes the first line to its end, and no other', () => {
    expect(starts(item('ab cd', { fontSize: 22.5 }), 70)).toEqual([40, 30]);
  });

  it('leaves the text at the margin when it fits', () => {
    expect(starts(item('ab', { fontSize: 15 }))).toEqual([30]);
  });

  it('wraps in the room that is left', () => {
    expect(starts(item('abcd'), 70)).toEqual([30]);
    expect(lay([item('ab cd', {}, { marginLeft: 20 })], 70).blocks[0].lines).toHaveLength(1);
    expect(lay([item('ab cd', { fontSize: 22.5 }, { marginLeft: 20 })], 70).blocks[0].lines).toHaveLength(2);
  });

  it('gives a bullet of a symbol font the width it has there', () => {
    // 0.99 em of 30px, less the room of 20px.
    const [x] = starts(item('ab', { char: 'u', fontFamily: 'Wingdings', fontSize: 22.5 }));
    expect(x).toBeCloseTo(39.7);
  });

  it('keeps the marker where it was, whatever the alignment', () => {
    for (const alignment of ['left', 'right', 'center'] as const) {
      const block = item('ab', { fontSize: 22.5 }, { alignment });
      const [line] = lay([block]).blocks[0].lines;
      expect(line.runs[0].x - listMarkerX(block, line.runs[0].x, line.markerShift)).toBe(30);
    }
  });

  it('puts clicks where the text went', () => {
    const block = item('ab', { fontSize: 22.5 });
    expect(findPositionAtPixel(lay([block]), 51, 1)?.offset).toBe(1);
  });

  it('is measured by its number, and again when another item changes that', () => {
    const numbered = () => item('ab', { char: undefined, numbering: 'arabicPeriod', startAt: 9 }, {}, { listKind: 'ordered' });
    const [a, b] = [numbered(), numbered()];
    const run = (blocks: Block[], cache?: ReturnType<typeof computeLayout>['cache']) =>
      computeLayout(blocks, measurer, 200, cache && new Set(), cache, undefined, undefined, SLIDES_LAYOUT_OPTIONS);
    const both = run([a, b]);
    expect(both.layout.blocks.map((lb) => lb.lines[0].runs[0].x)).toEqual([30, 40]);
    expect(run([b], both.cache).layout.blocks[0].lines[0].runs[0].x).toBe(30);
  });

  it('changes nothing in Docs, nor pushes a list with the built-in indent', () => {
    const wide = { fontSize: 22.5 };
    expect(starts(item('ab', wide), 200, DOCS_LAYOUT_OPTIONS)).toEqual([30]);
    const plain = item('ab', { ...wide, marginLevel: undefined }, { marginLeft: 0, textIndent: 0 });
    expect(starts(plain, 200, DOCS_LAYOUT_OPTIONS)).toEqual([36]);
    // That indent grows to the marker instead (`withListIndentSteps`).
    expect(starts(plain)).toEqual([72]);
  });
});

describe('listMarkerFont', () => {
  const family = (char: string, fontFamily: string) => listMarkerFont(item('a', { char, fontFamily })).family;

  it('looks for ● ○ ■ in Latin fonts before the full-width Korean ones', () => {
    for (const char of '●○■') {
      expect(family(char, 'Proxima Nova')).toMatch(/^'Proxima Nova'.*'Arial', 'Roboto', 'Noto Sans KR'/);
    }
  });

  it('leaves Korean fonts, other bullets and built-in ones alone', () => {
    expect(family('●', 'Malgun Gothic')).toBe('Malgun Gothic');
    expect(family('●', 'NanumMyeongjoExtraBold')).toBe('NanumMyeongjoExtraBold');
    expect(family('➢', 'Proxima Nova')).toBe('Proxima Nova');
    expect(listMarkerFont(item('a', { char: undefined, fontFamily: 'Corbel' })).family).toBe('Corbel');
  });

  it('draws bullets of symbol fonts at their size there', () => {
    expect(listMarkerFont(item('a', { char: 'l', fontFamily: 'Wingdings', fontSize: 10 })).sizePt).toBeCloseTo(13.5);
    expect(listMarkerFont(item('a', { char: '§', fontFamily: 'Wingdings', fontSize: 10 })).sizePt).toBeCloseTo(11.7);
    expect(listMarkerFont(item('a', { char: 'v', fontFamily: 'Wingdings', fontSize: 10 })).sizePt).toBeCloseTo(7.5);
    expect(listMarkerFont(item('a', { char: '❖', fontFamily: 'Noto Sans Symbols 2', fontSize: 10 })).sizePt).toBeCloseTo(7.2);
    expect(listMarkerFont(item('a', { char: 'n', fontFamily: 'Wingdings', fontSize: 10 })).sizePt).toBeCloseTo(12.6);
    expect(listMarkerFont(item('a', { char: 'u', fontFamily: 'Wingdings', fontSize: 10 })).sizePt).toBeCloseTo(8.4);
  });

  it('takes bold and italic from the first run for a PowerPoint number only', () => {
    const face = (marker: BlockMarker, listKind: 'ordered' | 'unordered') => {
      const { bold, italic } = listMarkerFont(item('a', marker, {}, {
        listKind, inlines: [{ text: 'a', style: { bold: true, italic: true } }, { text: 'b', style: {} }],
      }));
      return [bold, italic];
    };
    expect(face({ char: undefined, numbering: 'arabicPeriod' }, 'ordered')).toEqual([true, true]);
    expect(face({ char: '•' }, 'unordered')).toEqual([false, false]);
    expect(face({ char: undefined }, 'ordered')).toEqual([false, false]);
  });
});

describe('bulletPictureBox', () => {
  it('fits the whole picture in 0.7 em', () => {
    expect(bulletPictureBox({ width: 40, height: 20 }, 10)).toEqual({ width: 7, height: 3.5 });
  });
});
