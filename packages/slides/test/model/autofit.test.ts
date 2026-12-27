import { describe, it, expect } from 'vitest';
import {
  DEFAULT_BLOCK_STYLE,
  type Block,
  type ResolvedFont,
  type TextMeasurer,
} from '@wafflebase/docs';
import {
  autofitLimit,
  blocksToFit,
  savedAutofit,
  scaleBlocks,
  computeAutofitScale,
} from '../../src/model/autofit';

// Width proportional to font size so wrapping (and therefore totalHeight)
// changes with scale — exercises the non-linear binary search.
const fakeMeasurer: TextMeasurer = {
  measureWidth: (text: string, font: ResolvedFont) => text.length * font.size * 0.6,
};

function para(text: string, fontSize = 20): Block {
  return {
    id: `b-${text}`,
    type: 'paragraph',
    inlines: [{ text, style: { fontSize } }],
    style: { ...DEFAULT_BLOCK_STYLE },
  };
}

describe('text PowerPoint fitted with reduced line spacing', () => {
  // Ten 20 pt lines at 0.84 em fill 224 px; at 1 em they take 267 px.
  const body = (tightLines?: true): Block[] =>
    Array.from({ length: 10 }, (_, i) => {
      const b = para(`line ${i}`);
      b.style = { ...b.style, marginTop: 0, marginBottom: 0, lineHeight: 0.84, ...(tightLines && { tightLines }) };
      return b;
    });

  it('is not shrunk a second time', () => {
    expect(computeAutofitScale(body(true), fakeMeasurer, 1000, 226, 0)).toBe(1);
  });

  it('still shrinks in a deck imported before the mark', () => {
    expect(computeAutofitScale(body(), fakeMeasurer, 1000, 226, 0)).toBeLessThan(0.86);
  });

  it('keeps the mark while shrinking', () => {
    expect(scaleBlocks(body(true), 0.5)[0].style).toMatchObject({ lineHeight: 0.84, tightLines: true });
  });
});

describe('a body with a limit of its own', () => {
  const body = Array.from({ length: 10 }, (_, i) => para(`line ${i}`));
  const fit = (min?: number, h = 40) =>
    computeAutofitScale(body, fakeMeasurer, 1000, h, 0, undefined, min);

  it('does not shrink below it, even when the text still overflows', () => {
    expect(fit()).toBeLessThan(0.3);
    expect(fit(0.9)).toBe(0.9);
    expect(fit(1)).toBe(1);
    expect(fit(0.9, 0)).toBe(0.9);
  });

  it('shrinks no further than it has to', () => {
    expect(fit(0.25, 250)).toBeCloseTo(fit(undefined, 250), 1);
  });

  it('leaves blank paragraphs at the end out, as PowerPoint does', () => {
    const blanks = [...body, para(''), para(' ')];
    const scale = (min?: number) => computeAutofitScale(blanks, fakeMeasurer, 1000, 250, 0, undefined, min);
    expect(scale(0.25)).toBeCloseTo(fit(0.25, 250), 6);
    expect(scale()).toBeLessThan(scale(0.25) - 0.05);
    const between = [para('a'), para(''), para('b')];
    expect(blocksToFit(between, 0.25)).toBe(between);
    expect(blocksToFit([para(''), para('')], 0.25)).toHaveLength(1);
  });

  it('ignores a stored value that is no limit', () => {
    for (const min of [NaN, 0, -1]) expect(fit(min)).toBe(fit());
    expect(fit(7)).toBe(1);
  });
});

describe('text PowerPoint fitted', () => {
  const body = [para('one'), para('two', 30)];
  const size = { w: 200, h: 100 };
  const saved = savedAutofit(body, size, 0.4);

  it('stays at its stored size while text and box are as saved', () => {
    expect(autofitLimit(saved, body, size)).toBe(1);
    expect(autofitLimit(saved, body, { w: 300, h: 100 })).toBe(1);
    const split = [{ ...body[0], inlines: [{ text: 'on', style: { fontSize: 20 } }, { text: 'e', style: { fontSize: 20, underline: true } }] }, body[1]];
    expect(autofitLimit(saved, split, size)).toBe(1);
  });

  it('is fitted again once the text, a size or the box changes', () => {
    expect(autofitLimit(saved, [para('one!'), body[1]], size)).toBe(0.4);
    expect(autofitLimit(saved, [para('one', 24), body[1]], size)).toBe(0.4);
    expect(autofitLimit(saved, body, { w: 200, h: 80 })).toBe(0.4);
    expect(autofitLimit(saved, [...body, para('')], size)).toBe(0.4);
    const styled = (style: object) => [{ ...body[0], inlines: [{ text: 'one', style: { fontSize: 20, ...style } }] }, body[1]];
    for (const style of [{ bold: true }, { fontFamily: 'Verdana' }, { letterSpacing: 2 }, { superscript: true }, { charScale: 1.5 }]) {
      expect(autofitLimit(saved, styled(style), size), JSON.stringify(style)).toBe(0.4);
    }
    const spaced = [{ ...body[0], style: { ...body[0].style, lineHeight: 2 } }, body[1]];
    expect(autofitLimit(saved, spaced, size)).toBe(0.4);
    const listed = [{ ...body[0], type: 'list-item' as const, listKind: 'unordered' as const }, body[1]];
    expect(autofitLimit(saved, listed, size)).toBe(0.4);
  });

  it('does not depend on the text of a field', () => {
    const field = (text: string) => [{ ...para('p'), inlines: [{ text, style: { fontSize: 20, field: { type: 'slidenum' } } }] }] as Block[];
    expect(autofitLimit(savedAutofit(field('#'), size, 0.4), field('12'), size)).toBe(1);
  });

  it('has no say over native text', () => {
    expect(autofitLimit(undefined, body, size)).toBeUndefined();
  });
});

describe('scaleBlocks', () => {
  it('scales letter spacing and an exact line pitch with the text', () => {
    const block: Block = {
      id: 'b',
      type: 'paragraph',
      inlines: [{ text: 'a', style: { fontSize: 10, letterSpacing: -2 } }],
      style: { ...DEFAULT_BLOCK_STYLE, lineHeightPt: 20 },
    };
    const [b] = scaleBlocks([block], 0.5);
    expect(b.inlines[0].style.letterSpacing).toBe(-1);
    expect(b.style.lineHeightPt).toBe(10);
    expect(b.style.lineHeight).toBe(DEFAULT_BLOCK_STYLE.lineHeight);
  });

  it('returns the same reference when scale is 1', () => {
    const blocks = [para('hello')];
    expect(scaleBlocks(blocks, 1)).toBe(blocks);
  });

  it('multiplies inline fontSize and block margins, preserving identity', () => {
    const source = [para('hello', 20)];
    const [b] = scaleBlocks(source, 0.5);
    expect(b.inlines[0].style.fontSize).toBe(10);
    expect(b.id).toBe('b-hello');
    expect(b.inlines[0].text).toBe('hello');
    expect(b.style.marginBottom).toBe(DEFAULT_BLOCK_STYLE.marginBottom * 0.5);
    // Source blocks must not be mutated (binary search re-scales them repeatedly).
    expect(source[0].inlines[0].style.fontSize).toBe(20);
  });

  it('falls back to the default font size (11) when inline has none', () => {
    const blocks: Block[] = [{
      id: 'x', type: 'paragraph',
      inlines: [{ text: 'a', style: {} }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }];
    expect(scaleBlocks(blocks, 0.5)[0].inlines[0].style.fontSize).toBe(5.5);
  });

  it('scales marker.fontSize alongside inline fontSize', () => {
    const source: Block[] = [{
      id: 'b-marker',
      type: 'list-item',
      inlines: [{ text: 'x', style: { fontSize: 18 } }],
      style: { ...DEFAULT_BLOCK_STYLE },
      listKind: 'unordered',
      listLevel: 0,
      marker: { fontSize: 18, fontFamily: 'Arial', color: '#FF9900' },
    }];
    const [b] = scaleBlocks(source, 0.5);
    expect(b.marker?.fontSize).toBe(9);
    // Non-size axes pass through unchanged.
    expect(b.marker?.fontFamily).toBe('Arial');
    expect(b.marker?.color).toBe('#FF9900');
    // Source must not be mutated (binary search re-scales repeatedly).
    expect(source[0].marker?.fontSize).toBe(18);
  });

  it('scales horizontal indent so the bullet hang stays proportional to font size', () => {
    // A PPTX list item with `marL=48 textIndent=-36` (the post-9525-EMU
    // values for `<a:pPr marL="457200" indent="-342900"/>`).
    const source: Block[] = [{
      id: 'b-indent',
      type: 'list-item',
      inlines: [{ text: 'x', style: { fontSize: 18 } }],
      style: { ...DEFAULT_BLOCK_STYLE, marginLeft: 48, textIndent: -36 },
      listKind: 'unordered',
      listLevel: 0,
    }];
    const [b] = scaleBlocks(source, 2);
    // Both horizontal fields ride the scale so the bullet→text gap (= -textIndent)
    // grows in lockstep with the body font size.
    expect(b.style.marginLeft).toBe(96);
    expect(b.style.textIndent).toBe(-72);
    // Source must not be mutated.
    expect(source[0].style.marginLeft).toBe(48);
    expect(source[0].style.textIndent).toBe(-36);
  });

  it('preserves marker objects without fontSize untouched', () => {
    const source: Block[] = [{
      id: 'b-color-only',
      type: 'list-item',
      inlines: [{ text: 'x', style: { fontSize: 18 } }],
      style: { ...DEFAULT_BLOCK_STYLE },
      listKind: 'unordered',
      listLevel: 0,
      marker: { color: '#FF9900' },
    }];
    const [b] = scaleBlocks(source, 0.5);
    expect(b.marker).toEqual({ color: '#FF9900' });
  });
});

describe('computeAutofitScale', () => {
  it('returns 1 when content already fits the box', () => {
    const scale = computeAutofitScale([para('hi', 20)], fakeMeasurer, 1000, 1000, 0);
    expect(scale).toBe(1);
  });

  it('returns a scale < 1 when content overflows', () => {
    const blocks = Array.from({ length: 20 }, (_, i) => para(`line ${i}`, 40));
    const scale = computeAutofitScale(blocks, fakeMeasurer, 200, 200, 0);
    expect(scale).toBeGreaterThan(0.1);
    expect(scale).toBeLessThan(1);
  });

  it('never returns below the floor', () => {
    const blocks = Array.from({ length: 500 }, (_, i) => para(`line ${i}`, 80));
    const scale = computeAutofitScale(blocks, fakeMeasurer, 50, 20, 0);
    expect(scale).toBeGreaterThanOrEqual(0.1);
  });
});

describe('empty content (e.g. a freshly inserted text box)', () => {
  it('computeAutofitScale returns 1 for no blocks', () => {
    expect(computeAutofitScale([], fakeMeasurer, 200, 200, 0)).toBe(1);
  });
});
