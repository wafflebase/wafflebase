import { describe, it, expect } from 'vitest';
import { computeLayout } from '../../src/view/layout.js';
import { withWordWidths } from '../../src/view/word-widths.js';
import { hangulWidth } from '../../src/view/fonts.js';
import { createBlock, type Block, type BlockStyle, type InlineStyle } from '../../src/model/types.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { stubMeasurer } from './_stub-measurer.js';

/** A face with 0.9 em syllables and 0.25 em spaces. */
const advance = (text: string) => (text === ' ' ? 0.25 : 0.9);
const added = (texts: string[], flags: Partial<BlockStyle>, style: InlineStyle = {}) =>
  withWordWidths(
    texts.map((text) => ({ text, style: { fontFamily: '바탕', fontSize: 10, ...style } })),
    { ...createBlock('paragraph').style, ...flags }, advance,
  ).map((inline) => inline.style.wordSpacing ?? 0);

describe('widths of Korean text from Word', () => {
  it('knows the faces with syllables of an em', () => {
    expect(['바탕', 'Batang', 'Malgun Gothic', 'HY신명조'].map(hangulWidth)).toEqual(['em', 'em', 'em', 'em']);
    expect(['Arial', 'Nanum Unheard Of', undefined].map(hangulWidth)).toEqual([undefined, undefined, undefined]);
  });

  it('makes a space between Hangul half an em, also across runs', () => {
    expect(added(['가 나'], { halfEmSpaces: true })[0]).toBeCloseTo(2.5);
    const [, space] = added(['가', ' ', '나'], { halfEmSpaces: true });
    expect(space).toBeCloseTo(2.5);
  });

  it('leaves the other spaces as they are', () => {
    expect(added(['가 a'], { halfEmSpaces: true })).toEqual([0]);
    expect(added(['가  나'], { halfEmSpaces: true })).toEqual([0]);
    expect(added(['a b'], { halfEmSpaces: true, namedFontLines: true })).toEqual([0]);
  });

  it('gives the spaces what the syllables lack of an em', () => {
    // 1/3 - 1/4 em for the space, and 0.1 em for each of two syllables.
    expect(added(['가 나'], { namedFontLines: true })[0]).toBeCloseTo((1 / 3 - 0.25 + 0.2) * 10);
    // A word of any length moves no more than 0.4 em into one space.
    expect(added([`${'가'.repeat(500)} 나`], { namedFontLines: true })[0]).toBeCloseTo((1 / 3 - 0.25 + 0.4) * 10);
  });

  it('changes nothing without the flags, or in a face it does not know', () => {
    expect(added(['가 나'], {})).toEqual([0]);
    expect(added(['가 나'], { halfEmSpaces: true, namedFontLines: true }, { fontFamily: 'Arial' })).toEqual([0]);
  });
});

describe('the flags of a Word import', () => {
  it('survive the document tree', () => {
    const attrs = serializeBlockStyleAttrs({ ...createBlock('paragraph').style, halfEmSpaces: true, shrinkSpaces: true });
    expect(parseBlockStyleAttrs(attrs)).toMatchObject({ halfEmSpaces: true, shrinkSpaces: true });
  });
});

describe('justified lines that squeeze their spaces', () => {
  const lay = (text: string, style: Partial<BlockStyle>, width = 196) => {
    const block: Block = createBlock('paragraph');
    block.inlines = [{ text, style: {} }];
    block.style = { ...block.style, alignment: 'justify', ...style };
    return computeLayout([block], stubMeasurer(), width).layout.blocks[0].lines;
  };
  const textOf = (line: { runs: { text: string }[] }) => line.runs.map((run) => run.text).join('').trim();
  // 25 characters of 8 px: 4 px too wide, with 32 px of spaces.
  const FIRST = 'aaaaa aaaa aaaa aaaa aaaa';

  it('holds one more word and ends at the margin', () => {
    const [line] = lay(`${FIRST} bbb`, { shrinkSpaces: true });
    expect(textOf(line)).toBe(FIRST);
    const last = line.runs.filter((run) => run.text.trim()).pop()!;
    expect(last.x + last.text.trimEnd().length * 8).toBeCloseTo(196);
    expect(line.runs[0].x).toBe(0);
  });

  it('also squeezes the last line', () => {
    const lines = lay(FIRST, { shrinkSpaces: true });
    expect(lines).toHaveLength(1);
    expect(lines[0].width).toBeCloseTo(196);
  });

  it('breaks as before without the flag, unjustified, or when a fifth is not enough', () => {
    const before = 'aaaaa aaaa aaaa aaaa';
    expect(textOf(lay(FIRST, {})[0])).toBe(before);
    expect(textOf(lay(FIRST, { shrinkSpaces: true, alignment: 'left' })[0])).toBe(before);
    expect(textOf(lay(FIRST, { shrinkSpaces: true }, 193)[0])).toBe(before);
  });
});
