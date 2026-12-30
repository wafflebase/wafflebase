import { describe, it, expect } from 'vitest';
import { layoutRegions } from '../../src/view/header-footer-layout.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { DEFAULT_PAGE_SETUP, normalizeBlockStyle, type Block, type BlockStyle } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

/** A line of 7.5 pt, or 10 px, at 200 %, with a picture `height` px high. */
const pictureLine = (height: number, style: Partial<BlockStyle>): Block => ({
  id: 'p', type: 'paragraph',
  inlines: [{ text: '\uFFFC', style: { fontSize: 7.5, image: { src: 'u', width: 50, height } } }],
  style: normalizeBlockStyle({ lineHeight: 2, authoredLineHeight: true, marginTop: 0, marginBottom: 0, ...style }),
});
const lay = (blocks: Block[]) =>
  computeLayout(blocks, stubMeasurer(8), 624, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout;
const withBottom = (bottom: number) => ({ ...DEFAULT_PAGE_SETUP, margins: { ...DEFAULT_PAGE_SETUP.margins, bottom } });
const HANGUL = { hangulWidths: true };
/** What the line spacing adds under a picture: the pitch less the font size, and less the glyph box elsewhere. */
const gap = (style: Partial<BlockStyle>) => lay([pictureLine(100, style)]).blocks[0].lines[0].height - 100;

describe('the line of a picture in an imported Hangul paragraph', () => {
  it('has the whole gap of the pitch under it', () => {
    const pitch = gap(HANGUL) + 10;
    expect(gap({})).toBeLessThan(gap(HANGUL));
    // As high as a line of text alone.
    const text = { ...pictureLine(1, HANGUL), inlines: [{ text: 'a', style: { fontSize: 7.5 } }] };
    expect(lay([text]).blocks[0].lines[0].height).toBeCloseTo(pitch);
  });

  it('may have that gap in the bottom margin of the page', () => {
    const { paperSize, margins } = DEFAULT_PAGE_SETUP;
    const room = paperSize.height - margins.top - margins.bottom;
    const pages = (style: Partial<BlockStyle>) => {
      const first = { ...pictureLine(20, style), id: 'a' };
      const used = lay([first]).blocks[0].lines[0].height;
      return paginateLayout(lay([first, pictureLine(room - used - 1, style)]), DEFAULT_PAGE_SETUP).pages.length;
    };
    expect(pages(HANGUL)).toBe(1);
    expect(pages({})).toBe(2);
  });

  it('has none of it at the end of a header or footer', () => {
    const height = (style: Partial<BlockStyle>) =>
      layoutRegions({ footer: { blocks: [pictureLine(40, style)], marginFromEdge: 48 } }, withBottom(200), lay, stubMeasurer(8)).footer!.totalHeight;
    expect(height(HANGUL)).toBeCloseTo(40);
    expect(height({})).toBeGreaterThan(40);
  });

  it('starts a footer too tall for its area below the body, and leaves one that fits at the end', () => {
    const height = (picture: number, style: Partial<BlockStyle>) =>
      layoutRegions({ footer: { blocks: [pictureLine(picture, style)], marginFromEdge: 48 } }, withBottom(98), lay, stubMeasurer(8)).footer!.totalHeight;
    expect(height(70, { ...HANGUL, spacingOverflow: true })).toBe(50);
    expect(height(40, { ...HANGUL, spacingOverflow: true })).toBeCloseTo(40);
    expect(height(70, {})).toBeGreaterThan(70);
  });
});
