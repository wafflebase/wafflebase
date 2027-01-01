import { describe, it, expect } from 'vitest';
import { applyAlignment, computeLayout, DOCS_LAYOUT_OPTIONS, distributeLine, endsText, layoutBlock } from '../../src/view/layout.js';
import { advanceWidth, type ResolvedFont, type TextMeasurer } from '../../src/view/measurer.js';
import { createBlock, type Block, type BlockStyle, type InlineStyle } from '../../src/model/types.js';
import { deserializeBlocks, serializeBlocks } from '../../src/view/clipboard.js';
import { HANGUL_DOT_FACE } from '../../src/view/drawn-text.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';

/** Syllables of `syllable` em, brackets 0.5 em (1 em in the Noto faces), the rest as given. */
const face = (syllable = 1, space = 0.5): TextMeasurer => ({
  measureWidth: (text: string, font: ResolvedFont) => {
    let em = 0;
    for (const c of text) {
      if (c === ' ') em += space;
      else if ('「」'.includes(c)) em += font.family.includes('Noto') ? 1 : 0.5;
      else em += /[가-힣]/.test(c) ? syllable : 0.5;
    }
    return advanceWidth(em * font.size, text, font);
  },
});

/** The same with fixed-width spaces of a quarter em. */
const fixedFace = (): TextMeasurer => ({
  measureWidth: (text: string, font: ResolvedFont) => {
    const fixed = text.split('\u2007').length - 1;
    return face().measureWidth(text, font) - fixed * 0.25 * font.size;
  },
});

/** 7.5 pt is 10 px, so a syllable is 10 px and a space 5 px. */
const block = (texts: string[], style: Partial<BlockStyle>, inline: InlineStyle = {}): Block => ({
  ...createBlock('paragraph'),
  inlines: texts.map((text) => ({ text, style: { fontSize: 7.5, fontFamily: 'Test Face', ...inline } })),
  style: { ...createBlock('paragraph').style, ...style },
});
const lay = (text: string | string[], room: number, style: Partial<BlockStyle>, inline?: InlineStyle, measurer = face()) =>
  layoutBlock(block([text].flat(), style, inline), measurer, room);
const wrap = (...args: Parameters<typeof lay>) => lay(...args).map((l) => l.runs.map((r) => r.text).join(''));

describe('the baseline of a Hangul document', () => {
  const lines = (style: Partial<BlockStyle>, inlines: Block['inlines']) => {
    const b = { ...block([], style), inlines };
    return computeLayout([b], face(), 100, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.blocks[0].lines;
  };
  const text = { text: '가나', style: { fontSize: 7.5, fontFamily: 'Test Face' } };
  it('is there too where the next line is closer than the text is high', () => {
    for (const lineHeightPt of [6, 3, 0.01]) {
      const [line] = lines({ hangulWidths: true, spacingOverflow: true, lineHeightPt }, [text]);
      expect(line.baseline).toBeCloseTo(8.5, 6);
      expect(line.height).toBeCloseTo((lineHeightPt * 96) / 72, 6);
    }
    // PowerPoint's is 3/4 down the pitch.
    expect(lines({ lineHeightPt: 6 }, [text])[0].baseline).toBeCloseTo(6, 6);
  });

  const picture = { text: '\uFFFC', style: { image: { src: 'p', width: 20, height: 40 } } };

  it('leaves a picture lower than the text standing on it', () => {
    const low = { text: '\uFFFC', style: { image: { src: 'p', width: 6, height: 6 } } };
    const [line] = lines({ hangulWidths: true, spacingOverflow: true, lineHeightPt: 6 }, [text, low]);
    expect(line.height).toBeCloseTo(8, 6);
    // The picture's bottom is the line's.
    expect(line.baseline).toBeCloseTo(8, 6);
  });

  it('is 85 % down the text, however far the next line is', () => {
    for (const lineHeight of [0.9, 1.4, 2]) {
      expect(lines({ hangulWidths: true, spacingOverflow: true, lineHeight }, [text])[0].baseline).toBeCloseTo(8.5, 6);
    }
  });

  it('is 85 % down a picture on the line', () => {
    expect(lines({ hangulWidths: true, spacingOverflow: true, lineHeight: 1.4 }, [picture, text])[0].baseline).toBeCloseTo(34, 6);
  });

  it('has a picture lower than the text stand on the bottom of the text', () => {
    const low = { text: '\uFFFC', style: { image: { src: 'p', width: 8, height: 8 } } };
    expect(lines({ hangulWidths: true, spacingOverflow: true, lineHeight: 1.4 }, [text, low])[0].textHeight).toBeCloseTo(10, 6);
  });

  it('stays that of the font in documents imported before', () => {
    const old = lines({ hangulWidths: true, lineHeight: 1.4 }, [text])[0].baseline;
    expect(old).toBeCloseTo(lines({ lineHeight: 1.4 }, [text])[0].baseline!, 6);
    expect(old).not.toBeCloseTo(8.5, 1);
  });
});

describe('BlockStyle.spaceSqueeze', () => {
  const text = '가나 다라마';

  it('takes a word that fits once the spaces give up their share', () => {
    expect(wrap(text, 54, { spaceSqueeze: 25 })).toEqual([text]);
    // 1.25 px is all the one space has to give.
    expect(wrap(text, 53, { spaceSqueeze: 25 })).toEqual(['가나 ', '다라마']);
    expect(wrap(text, 54, {})).toEqual(['가나 ', '다라마']);
  });

  it('narrows the spaces by no more than it needs, in widths, offsets and spacing alike', () => {
    const [line] = lay(text, 54, { spaceSqueeze: 25 });
    expect(line.width).toBeCloseTo(54);
    const [first, second] = line.runs;
    expect(first.width).toBeCloseTo(24);
    expect(first.charOffsets.map((x) => Math.round(x * 100) / 100)).toEqual([10, 20, 24]);
    expect(second.x).toBeCloseTo(24);
    // -1 px is -0.75 pt: what the painters add to the space.
    expect(first.inline.style.wordSpacing).toBeCloseTo(-0.75);
    expect(second.inline.style.wordSpacing).toBeUndefined();
  });

  it('counts spaces whose formatting changes between them', () => {
    // 9 px over; three spaces give up to 11.25 px, the last run's two 7.5 px.
    expect(wrap(['가나 ', '  ', '다라마'], 56, { spaceSqueeze: 75, hangulWidths: true })).toEqual(['가나   다라마']);
    expect(lay(['가나 ', '  ', '다라마'], 56, { spaceSqueeze: 75, hangulWidths: true })[0].width).toBeCloseTo(56);
  });

  it('narrows the spaces before a tab, and no more than the text asked for', () => {
    const [line] = lay('가나 다라마\t바', 54, { spaceSqueeze: 25, defaultTab: 48 });
    expect(line.runs[0].width).toBeCloseTo(24);
    expect(line.runs[1].x).toBeCloseTo(24);
    // 0.76 pt after each letter, the last one's left out: 1 px over, not 2.
    const [tight] = lay('가나 다라마', 59, { spaceSqueeze: 25, hangulWidths: true }, { letterSpacing: 0.75 });
    expect(tight.runs.map((r) => r.text).join('')).toBe('가나 다라마');
    expect(tight.runs[0].width).toBeCloseTo(26.97, 2);
  });

  it('moves a tab to the next regular stop, not to the hanging indent', () => {
    // Three title boxes of a crime victim relief form stand three stops in, whatever their indent.
    const hanging = { defaultTab: 50, textIndent: -16, marginLeft: 16 };
    const at = (style: Partial<BlockStyle>) => lay('\t\t\t가', 400, style)[0].runs.at(-1)!.x;
    expect(at({ ...hanging, hangulWidths: true })).toBeCloseTo(150);
    expect(at(hanging)).toBeCloseTo(100);
  });

  it('measures the same text again from fresh widths', () => {
    const measurer = face();
    const plain = lay(text, 100, {}, {}, face());
    // A copy: the lines may share their offsets with the measurer's cache.
    const once = structuredClone(lay(text, 54, { spaceSqueeze: 25 }, {}, measurer));
    expect(lay(text, 54, { spaceSqueeze: 25 }, {}, measurer)).toEqual(once);
    expect(lay(text, 100, {}, {}, measurer)).toEqual(plain);
  });

  it('starts no new word on a line that is full by itself', () => {
    const words = '가 나 다 라 마';
    // 70 px natural; four spaces give 15 px. The text before the last word is 55 px.
    expect(wrap(words, 56, { spaceSqueeze: 75 })).toEqual([words]);
    expect(wrap(words, 55, { spaceSqueeze: 75 })).toEqual(['가 나 다 라 ', '마']);
  });

  it('squeezes the spaces behind a word that began on the line before', () => {
    const style: Partial<BlockStyle> = { hangulWidths: true };
    // The end of the word, a space and two syllables: 45 px, of which the space gives 1.25.
    expect(wrap('가나다라마바 사아', 44, { ...style, spaceSqueeze: 25 })).toEqual(['가나다라', '마바 사아']);
    expect(lay('가나다라마바 사아', 44, { ...style, spaceSqueeze: 25 })[1].width).toBeCloseTo(44);
    expect(wrap('가나다라마바 사아', 43, { ...style, spaceSqueeze: 25 })).toEqual(['가나다라', '마바 ', '사아']);
    expect(wrap('가나다라마바 사아', 44, style)).toEqual(['가나다라', '마바 ', '사아']);
    // Two blanks hang; the third starts at 30 px, or at 25 with both squeezed by half.
    expect(wrap('가나다라마바   ', 28, { ...style, spaceSqueeze: 50 })).toEqual(['가나', '다라', '마바   ']);
    expect(wrap('가나다라마바   ', 28, style)).toEqual(['가나', '다라', '마바  ', ' ']);
  });

  it('squeezes behind such a word only the spaces of the line it ends on, after its text', () => {
    const style: Partial<BlockStyle> = { hangulWidths: true, breakCjk: true, spaceSqueeze: 50 };
    // Blanks before fixed-width spaces belong to the word, and stay on the line before.
    const lines = lay('가나다라' + ' '.repeat(8) + '\u2007'.repeat(14) + ' 나다', 27, style, {}, fixedFace());
    for (const { runs } of lines) for (const r of runs) {
      r.charOffsets.forEach((x, i) => expect(x).toBeGreaterThanOrEqual(r.charOffsets[i - 1] ?? 0));
    }
    // Where not even two characters fit, the blanks start the next line.
    const narrow: Partial<BlockStyle> = { hangulWidths: true, spaceSqueeze: 50 };
    expect(wrap('가나' + ' '.repeat(6) + '다', 9, narrow)).toEqual(wrap('가나' + ' '.repeat(6) + '다', 9, { hangulWidths: true }));
    expect(wrap('가나   .', 9, { ...narrow, spaceSqueeze: 75 }).at(-1)).toBe('.');
  });

  it('squeezes no spaces that hang before a line break or a floating picture', () => {
    const style: Partial<BlockStyle> = { hangulWidths: true, spaceSqueeze: 50 };
    const end = (b: Block) => {
      const run = layoutBlock(b, face(), 23)[0].runs.find((r) => r.text.startsWith('나'))!;
      return run.x + run.charOffsets[0];
    };
    expect(end(block(['가 나 \n다'], style))).toBeCloseTo(23);
    const floating = { text: '\uFFFC', style: { image: { src: 'x', width: 10, height: 10, float: true } } } as unknown as Block['inlines'][0];
    const before = block(['가 나 '], style);
    expect(end({ ...before, inlines: [...before.inlines, floating] })).toBeCloseTo(23);
  });

  it('leaves the spaces a line starts with alone', () => {
    // 40 px, of which only the space between the words can give 3.75 px.
    expect(wrap('   가 나', 36.5, { spaceSqueeze: 75 })).toEqual(['   가 나']);
    expect(wrap('   가 나', 36, { spaceSqueeze: 75 })).toEqual(['   가 ', '나']);
  });

  it('leaves a squeezed line as it is when it is justified', () => {
    const style: Partial<BlockStyle> = { spaceSqueeze: 25, alignment: 'justify' };
    const lines = lay('가나 다라마 바사', 54, style);
    applyAlignment(lines[0], 54, 'justify', false);
    const end = lines[0].runs.at(-1)!;
    expect(end.text.trimEnd()).toBe('다라마');
    expect(end.x + end.charOffsets[2]).toBeCloseTo(54);
  });

  it('survives the document tree within the limit of Hangul', () => {
    const style = { ...createBlock('paragraph').style, spaceSqueeze: 25, hangulWidths: true };
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs(style))).toMatchObject({ spaceSqueeze: 25, hangulWidths: true });
    expect(parseBlockStyleAttrs({ spaceSqueeze: '900' }).spaceSqueeze).toBe(75);
    for (const junk of ['x', '-1', '0']) expect(parseBlockStyleAttrs({ spaceSqueeze: junk })).not.toHaveProperty('spaceSqueeze');
  });
});

describe('a blank to fill in, before a bracket', () => {
  it('ends a line in Hangul paragraphs', () => {
    // 2 syllables and 4 blanks: 40 px.
    const text = '가나____(이하)';
    expect(wrap(text, 42, { hangulWidths: true, breakCjk: true })).toEqual(['가나____', '(이하)']);
    expect(wrap(text, 42, { breakCjk: true })[0]).toBe('가나');
    expect(wrap('가나 ____(이하)', 47, { hangulWidths: true })[0]).toBe('가나 ');
  });
});

describe('marks where a Hangul line may break', () => {
  const style = { hangulWidths: true, breakCjk: true };

  it('is not before a middle dot', () => {
    // 나 fits in the 26 px, the dot behind it does not.
    expect(wrap('가나·다', 21, style)[0]).toBe('가');
    expect(wrap('가나·다', 21, { breakCjk: true })[0]).toBe('가나');
    expect(wrap('가나 ·다', 26, style)[0]).toBe('가나 ');
  });

  it('is after a space of fixed width', () => {
    expect(wrap('가나\u2007(다라)', 36, style)[0]).toBe('가나\u2007');
  });

  it('is behind a hyphen between digits or a wave before one, not behind a tilde', () => {
    expect(wrap('02-2187-4117', 45, style)).toEqual(['02-2187-', '4117']);
    expect(wrap('가월-2015', 26, style)[0]).toBe('가월');
    expect(wrap('13일∼6월', 28, style)[0]).toBe('13일∼');
    expect(wrap('가 1~3종', 27, style)[0]).toBe('가 ');
    expect(wrap('가 02-2187', 35, { breakCjk: true })[0]).toBe('가 ');
  });
});

describe('a run of blanks at the end of a Hangul line', () => {
  const style = { hangulWidths: true, breakCjk: true };

  it('leaves two on the line, and more only where they start inside it', () => {
    expect(wrap('가나     다라', 21, style)).toEqual(['가나  ', '   ', '다라']);
    expect(wrap('가나     다라', 32, style)).toEqual(['가나   ', '  다라']);
    expect(wrap(['가나 ', '  ', '  다라'], 21, style)).toEqual(['가나  ', '   ', '다라']);
    expect(wrap('가나  다라', 21, style)).toEqual(['가나  ', '다라']);
    expect(wrap('가나     다라', 21, { breakCjk: true })).toEqual(['가나     ', '다라']);
  });

  it('gives those behind the last word a line, too, and counts what spaces may give up', () => {
    expect(wrap('가나     ', 21, style)).toEqual(['가나  ', '   ']);
    // Behind a word longer than its line, too.
    expect(wrap('가나다라     ', 21, { hangulWidths: true })).toEqual(['가나', '다라  ', '   ']);
    // The third starts at 30 px, 25 when the two before it are squeezed.
    expect(wrap('가나   다', 26, { ...style, spaceSqueeze: 50 })).toEqual(['가나   ', '다']);
    expect(wrap('가나   다', 26, style)).toEqual(['가나  ', ' 다']);
    expect(wrap('가나   다', 23, { ...style, spaceSqueeze: 50 })[0]).toBe('가나  ');
  });

  it('counts from where the blank starts, whatever the letter spacing', () => {
    // The third starts at 26 px, at 38 with the wide spacing.
    expect(wrap('가나     다라', 26.5, style, { letterSpacing: -0.75 })[0]).toBe('가나   ');
    expect(wrap('가나     다라', 38.5, style, { letterSpacing: 1.5 })[0]).toBe('가나   ');
    expect(wrap('가나     다라', 37.5, style, { letterSpacing: 1.5 })[0]).toBe('가나  ');
  });

  it('stays one run where it does not wrap, or where there is no room at all', () => {
    expect(lay('가     나 다라마', 60, style)[0].runs.map((r) => r.text)).toEqual(['가     ', '나 ', '다']);
    expect(wrap('가     나', 15, { ...style, marginLeft: 20 })).toEqual(['가 ', '    ', '나']);
  });

  it('fills line after line, also where spaces may be squeezed', () => {
    const lengths = (text: string, room: number, more: Partial<BlockStyle>, inline?: InlineStyle) =>
      wrap(text, room, { ...style, ...more }, inline).map((line) => line.length);
    const text = '가나' + ' '.repeat(60);
    // A blank stays when it starts at 100 px or before.
    expect(lengths(text, 100, {})).toEqual([19, 21, 21, 1]);
    // On the first line the blanks give up half: 20 px and 32 of 2.5 px.
    expect(lengths(text, 100, { spaceSqueeze: 50 })).toEqual([35, 21, 6]);
    expect(lengths(' '.repeat(100) + '가나', 200, { spaceSqueeze: 25 })).toEqual([41, 41, 20]);
    // 24 px of text and blanks of 7 px that give up 2.9: 19 of them.
    expect(lengths(text, 100, { spaceSqueeze: 50 }, { letterSpacing: 1.5 })[0]).toBe(21);
  });

  it('is measured once, however many lines it takes', () => {
    let calls = 0;
    const counting: TextMeasurer = { measureWidth: (...args) => { calls++; return face().measureWidth(...args); } };
    lay('가' + ' '.repeat(3000), 100, style, undefined, counting);
    expect(calls).toBeLessThan(4000);
  });

  it('keeps the places of its characters', () => {
    const runs = lay(['가나 ', '  ', '  다라'], 21, style).flatMap((l) => l.runs);
    expect(runs.map((r) => [r.inlineIndex, r.charStart, r.charEnd, r.text])).toEqual([
      [0, 0, 3, '가나 '], [1, 0, 1, ' '], [1, 1, 2, ' '], [2, 0, 2, '  '], [2, 2, 4, '다라'],
    ]);
    for (const r of runs) expect(r.charOffsets[r.text.length - 1]).toBeCloseTo(r.width);
  });

  it('leaves the last text of a justified paragraph as wide as it is', () => {
    const last = (text: string, more: Partial<BlockStyle> = {}) => {
      const { layout } = computeLayout([block([text], { ...style, alignment: 'justify', ...more })], face(), 200);
      return layout.blocks[0].lines[0].runs.map((r) => [r.x, r.text.trim(), r.charOffsets[r.text.trim().length - 1]]);
    };
    expect(last('가나' + ' '.repeat(60))).toEqual([[0, '가나', 20]]);
    expect(last('가나 다라' + ' '.repeat(50))).toEqual([[0, '가나', 20], [25, '다라', 20]]);
    const floating = { text: '\uFFFC', style: { image: { src: 'x', width: 10, height: 10, position: { wrap: 'front' } } } } as unknown as Block['inlines'][0];
    expect(endsText([{ runs: [{ text: '가' }] }, { runs: [{ text: '  ' }, { ...floating, floating: true }] }] as never, 0)).toBe(true);
    expect(last('가나 다라' + ' '.repeat(50) + '\n마')).toEqual([[0, '가나', 20], [25, '다라', 20]]);
  });
});

describe('the end of a Hangul line', () => {
  const style = { hangulWidths: true, breakCjk: true };

  it('forgives a word what rounding can add, and no more', () => {
    const text = '가'.repeat(20);
    expect(wrap(text + '나', 209.96, style)[0]).toHaveLength(21);
    expect(wrap(text + '나', 209.92, style)[0]).toHaveLength(20);
    expect(wrap(text + '나', 209.96, { breakCjk: true })[0]).toHaveLength(20);
  });

  it('forgives text in 맑은 고딕 a quarter of a pixel', () => {
    const text = '가'.repeat(20) + '나';
    for (const fontFamily of ['맑은 고딕', 'Malgun Gothic']) {
      expect(wrap(text, 209.75, style, { fontFamily })[0]).toHaveLength(21);
      expect(wrap(text, 209.7, style, { fontFamily })[0]).toHaveLength(20);
    }
  });

  it('leaves out the spacing of its last character, not of the space after it', () => {
    const tight = (space: number) => {
      const b = block(['가나', '다', ' ', '라마'], style);
      b.inlines[1].style.letterSpacing = -3;
      b.inlines[2].style.letterSpacing = space;
      return layoutBlock(b, face(), 28)[0].runs.map((r) => r.text).join('');
    };
    // 26 px with the spacing of -4 px, 30 px without.
    expect(tight(-3)).toBe('가나');
    expect(tight(0)).toBe('가나');
  });

  it('counts what a narrower face lacks of its last character', () => {
    // 1 px a syllable is added to the 9 px of the face; only the author's 1 px goes.
    const fits = (room: number) =>
      lay('가나 다', room, { hangulWidths: true }, { letterSpacing: 0.75 }, face(0.9))[0].runs.map((r) => r.text).join('') === '가나 다';
    expect(fits(38)).toBe(true);
    expect(fits(37.5)).toBe(false);
  });

  it('starts a word too long for a line where the line is, and cuts it across formatting', () => {
    const latin = { hangulWidths: true, breakLatin: true };
    // `(` is the third run's: the cut is the word's, not a run's.
    expect(wrap(['시군', '구지', '(업무담당)'], 62, latin)).toEqual(['시군구지', '(업무담당)']);
    // A closing mark never starts a line: it takes a syllable along.
    expect(wrap('가나다라마바)사', 62, latin)).toEqual(['가나다라마', '바)사']);
    // Offsets of a cut run are its own.
    const lines = lay(['시군', '구지업무담당'], 42, latin);
    const last = lines[1].runs[0];
    expect([last.charStart, last.charEnd, last.x]).toEqual([2, 6, 0]);
    expect(last.charOffsets.map(Math.round)).toEqual([10, 20, 30, 40]);
  });

  it('cuts a word too long for it before an opening bracket', () => {
    const latin = { hangulWidths: true, breakLatin: true };
    expect(wrap('시군구(지적업무 담당)', 62, latin)).toEqual(['시군구', '(지적업무 ', '담당)']);
    expect(wrap('시군구(지적업무 담당)', 62, { hangulWidths: true })[0]).toBe('시군구(지적');
    // Nothing is left of a word that starts with one, and one that fits is whole.
    expect(wrap('(지적업무담당)', 42, latin)[0]).toBe('(지적업');
    expect(wrap('가 시군구(지적)', 62, latin)).toEqual(['가 ', '시군구(지적)']);
  });
});

describe('BlockStyle.oneLine', () => {
  it('takes letter spacing off until the text fits, and leaves text that does', () => {
    const [line, ...rest] = lay('가나다라 마바', 51, { oneLine: true });
    expect(rest).toEqual([]);
    expect(line.width).toBeCloseTo(51);
    // 14 px over, from the six gaps of seven characters; 0.75 pt a px.
    expect(line.runs[0].inline.style.letterSpacing).toBeCloseTo((-14 / 6) * 0.75);
    const end = line.runs[line.runs.length - 1];
    expect(end.x + end.width).toBeCloseTo(51);
    expect(end.x + end.charOffsets[end.charOffsets.length - 1]).toBeCloseTo(51);
    expect(lay('가나', 51, { oneLine: true })[0].runs[0].inline.style.letterSpacing).toBeUndefined();
  });

  it('starts at the edge whatever its alignment, as it fills the line', () => {
    for (const alignment of ['center', 'right'] as const) {
      const { layout } = computeLayout([block(['가나다라 마바'], { oneLine: true, hangulWidths: true, alignment })], face(), 51);
      expect(layout.blocks[0].lines[0].runs[0].x).toBeCloseTo(0);
    }
  });

  it('takes a boxed number as one character', () => {
    // 5 + 10 + 5 px in 14: 3 px from each of two gaps.
    const [line] = lay('a12\u20DEb', 14, { oneLine: true });
    expect(line.runs[0].charOffsets.map((x) => Math.round(x * 100) / 100)).toEqual([2, 9, 9, 9, 14]);
  });

  it('takes a number and the box in another run as they are drawn, apart', () => {
    const [line] = lay('a1', 100, {});
    const [run] = line.runs;
    line.runs = [
      { ...run, text: 'a1', x: 0, width: 10, charOffsets: [5, 10] },
      { ...run, text: '2\u20DEb', x: 10, width: 10, charOffsets: [5, 5, 10] },
    ];
    line.width = 20;
    distributeLine(line, 14, true);
    const end = line.runs[1];
    // Four characters, three gaps of 2 px.
    expect(line.letterSpread).toBeCloseTo(-2);
    expect(end.x + end.width).toBeCloseTo(14);
  });

  it('takes text of any length before a boxed number', () => {
    const line = { ...lay('가', 100, {})[0], width: 300_000 };
    line.runs = [{ ...line.runs[0], text: `${'a'.repeat(300_000)}1\u20DE`, charOffsets: [] }];
    expect(() => distributeLine(line, 200_000, true)).not.toThrow();
  });

  it('does not count the spaces a paragraph ends with', () => {
    // 30 px of text fit 20 squeezed; 45 with the spaces would not.
    expect(wrap('가나다   ', 20, { oneLine: true })).toEqual(['가나다   ']);
  });

  it('keeps line breaks, and wraps text more than twice as long', () => {
    expect(wrap('가나다\n라', 25, { oneLine: true })).toEqual(['가나다\n', '라']);
    expect(wrap('가나다라마', 24, { oneLine: true })).toEqual(wrap('가나다라마', 24, {}));
  });

  it('survives the document tree', () => {
    const attrs = serializeBlockStyleAttrs({ ...createBlock('paragraph').style, oneLine: true });
    expect(parseBlockStyleAttrs(attrs).oneLine).toBe(true);
  });
});

describe('BlockStyle.hangulWidths', () => {
  const narrow = face(0.9, 0.25);
  const width = (text: string | string[], style: Partial<BlockStyle>, inline?: InlineStyle) =>
    lay(text, 1000, style, inline, narrow)[0].width;

  it('gives a syllable 1 em in a narrower face, and leaves digits and spaces', () => {
    expect(width('가나 12', {})).toBeCloseTo(18 + 2.5 + 10);
    expect(width('가나 12', { hangulWidths: true })).toBeCloseTo(20 + 2.5 + 10);
    expect(width(['가', '나'], { hangulWidths: true })).toBeCloseTo(20);
    expect(width('가나', { hangulWidths: true }, { charScale: 0.8 })).toBeCloseTo(16);
  });

  it('gives a bracket 1 em from a face that has it so', () => {
    const [line] = lay('「가나」 다', 1000, { hangulWidths: true }, {}, narrow);
    expect(line.width).toBeCloseTo(10 + 20 + 10 + 2.5 + 10);
    expect(line.runs.filter((r) => r.inline.style.eaFontFamily).map((r) => r.text)).toEqual(['「', '」 ']);
    // Malgun Gothic itself has narrow ones.
    const malgun = lay('「가나」', 1000, { hangulWidths: true }, { fontFamily: '맑은 고딕' }, narrow);
    expect(malgun[0].runs.some((r) => r.inline.style.eaFontFamily)).toBe(false);
  });

  it('gives a squared unit 1 em, in another face where the painted one has it narrower', () => {
    const style = { hangulWidths: true };
    const [line] = lay('10㎡', 1000, style, {}, narrow);
    expect(line.width).toBeCloseTo(5 + 5 + 10);
    expect(line.runs.at(-1)!.inline.style.eaFontFamily).toBeDefined();
    const wide: TextMeasurer = { measureWidth: (text, font) => face().measureWidth(text.replace('㎡', '가'), font) };
    const kept = lay('10㎡', 1000, style, {}, wide)[0];
    expect(kept.width).toBeCloseTo(20);
    expect(kept.runs.some((r) => r.inline.style.eaFontFamily)).toBe(false);
  });

  it('gives the small square bullet 1 em', () => {
    expect(width('▪ 가', {})).toBeCloseTo(5 + 2.5 + 9);
    expect(width('▪ 가', { hangulWidths: true })).toBeCloseTo(10 + 2.5 + 10);
  });

  it('keeps every character at its place in the inline', () => {
    const text = '제1조「가나」 다라';
    const runs = lay(text, 1000, { hangulWidths: true }, {}, narrow)[0].runs;
    expect(runs.map((r) => text.slice(r.charStart, r.charEnd))).toEqual(runs.map((r) => r.text));
    expect(runs.map((r) => r.text).join('')).toBe(text);
    for (const r of runs) expect(r.charOffsets.at(-1)).toBeCloseTo(r.width);
  });

  it('gives a space the width the import solved whatever the face of the reader', () => {
    // The import takes 맑은 고딕 to have a space of 0.352 em; this face has 0.25.
    const wordSpacing = 7.5 * (0.5 - 0.352);
    expect(width('가 나', { hangulWidths: true }, { fontFamily: '맑은 고딕', wordSpacing })).toBeCloseTo(25);
  });

  it('leaves the letter spacing after the last character out of the fit', () => {
    // 1 px after each character: 22 + 6 + 22, and Hangul asks for 49.
    const spaced = { letterSpacing: 0.75 };
    expect(wrap('가나 다라 마', 49, { hangulWidths: true }, spaced)).toEqual(['가나 다라 ', '마']);
    expect(wrap('가나 다라 마', 49, {}, spaced)).toEqual(['가나 ', '다라 마']);
  });

  it('leaves it out where the paragraph ends too, but never makes that line wider', () => {
    // 22 + 6 + 22, one less without the last pixel.
    expect(wrap('가나 다라', 49, { hangulWidths: true }, { letterSpacing: 0.75 })).toEqual(['가나 다라']);
    expect(wrap('가나 다라', 48, { hangulWidths: true }, { letterSpacing: 0.75 })).toEqual(['가나 ', '다라']);
    // 18 + 4 + 18.
    expect(wrap('가나 다라', 40, { hangulWidths: true }, { letterSpacing: -0.75 })).toEqual(['가나 다라']);
  });

  it('does not break inside a lone word that passes the line by a hair', () => {
    expect(wrap('(가나)', 29.6, { hangulWidths: true })).toEqual(['(가나)']);
    expect(wrap('(가나)', 29.6, {}).length).toBe(2);
    expect(wrap('(가나)', 28, { hangulWidths: true }).length).toBe(2);
  });

  it('keeps spaces that stand alone, before a word or after a break, in numbers', () => {
    const lines = lay('  가나\n  다', 1000, { hangulWidths: true, spaceSqueeze: 25 }, { fontFamily: '맑은 고딕' }, face(0.96, 0.25));
    for (const { width, runs } of lines) {
      expect(width).toBeGreaterThan(0);
      for (const { x, inline: { style } } of runs) {
        expect([x, style.letterSpacing ?? 0, style.wordSpacing ?? 0].every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('changes nothing without the flag, or where the face has the widths', () => {
    const plain = block(['가나 「다」'], {});
    const runs = layoutBlock(plain, narrow, 1000)[0].runs;
    for (const r of runs) expect(r.inline).toBe(plain.inlines[0]);
    const native = block(['가나 다'], { hangulWidths: true });
    for (const r of layoutBlock(native, face(), 1000)[0].runs) expect(r.inline).toBe(native.inlines[0]);
  });

  it('rounds letter spacing to 0.04 pt for each character, as Hangul does', () => {
    const pt = (text: string, letterSpacing: number) =>
      width(text, { hangulWidths: true }, { fontSize: 14, letterSpacing }) * (72 / 96);
    // -1 % of 14 pt is -0.14 and counts as -0.16; of a digit half as wide, -0.07 as -0.08.
    expect(pt('가나다', -0.14)).toBeCloseTo(3 * (14 - 0.16));
    expect(pt('12', -0.14)).toBeCloseTo(2 * (7 - 0.08));
    // Half a step goes away from zero on both sides: 3 % is 0.42, 0.44 here.
    expect(pt('가나다', 0.42)).toBeCloseTo(3 * (14 + 0.44));
    expect(pt('가나다', -0.42)).toBeCloseTo(3 * (14 - 0.44));
    // Nothing is added to what has no spacing.
    expect(pt('가나다', 0)).toBeCloseTo(42);
  });

  it('gives back what the painted face kerns, which Hangul does not', () => {
    const kerned: TextMeasurer = {
      measureWidth: (text, font) => face().measureWidth(text, font) - (text.includes('D.') ? font.size * 0.1 : 0),
    };
    expect(lay('D.C.', 1000, { hangulWidths: true }, {}, kerned)[0].width).toBeCloseTo(20);
    expect(lay('D.C.', 1000, {}, {}, kerned)[0].width).toBeCloseTo(19);
  });

  it('gives marks and digits the widths of the face the text names', () => {
    // 0.583 em a digit, 0.375 a parenthesis, 0.5 an underscore.
    const dotum = (text: string, inline?: InlineStyle) =>
      width(text, { hangulWidths: true }, { fontFamily: '돋움', ...inline });
    expect(dotum('12')).toBeCloseTo(11.66);
    expect(dotum('(가)')).toBeCloseTo(17.5);
    expect(dotum('____')).toBeCloseTo(20);
    expect(width('12', {}, { fontFamily: '돋움' })).toBeCloseTo(10);
    // Spacing is a percent of each advance: a tenth of a digit, not of an em.
    // 0.437 pt, which Hangul counts as 0.44.
    expect(dotum('12', { letterSpacing: 0.75 })).toBeCloseTo(11.66 + 2 * 0.44 * (96 / 72));
    // Also in a face whose widths we do not know: half an em gives back half,
    // 0.76 pt of 1.52.
    expect(width('(가', { hangulWidths: true }, { letterSpacing: -1.5 })).toBeCloseTo(15 - 2.28 * (96 / 72));
    expect(width('(가', {}, { letterSpacing: -1.5 })).toBeCloseTo(3 + 7);
    // Titles name 한양견고딕, imported as Gothic A1.
    const title = (text: string, bold = false) => width(text, { hangulWidths: true }, { fontFamily: 'Gothic A1', bold });
    expect([title('[]'), title('()'), title('[]', true), title('()', true)].map((w) => Math.round(w * 100) / 100))
      .toEqual([6.76, 7.34, 7.36, 8]);
    // Hangul lays bold Malgun Gothic out with the widths of the regular font.
    const malgun = { fontFamily: '맑은 고딕' };
    expect(width('12', { hangulWidths: true }, malgun)).toBeCloseTo(11.02);
    expect(width('12', { hangulWidths: true }, { ...malgun, bold: true })).toBeCloseTo(11.02);
  });

  describe('Latin text wider than in the face the text names', () => {
    /** Capitals of 0.7 em, all else 0.5 em; 굴림체 has every one of them 0.5 em wide. */
    const capitals: TextMeasurer = {
      measureWidth: (text, font) => advanceWidth(
        [...text].reduce((sum, c) => sum + (c === ' ' ? 0.25 : /[A-Z]/.test(c) ? 0.7 : /[가-힣]/.test(c) ? 0.9 : 0.5), 0) * font.size, text, font),
    };
    const runs = (text: string, inline: InlineStyle = {}, room = 1000, style: Partial<BlockStyle> = {}) =>
      lay(text, room, { hangulWidths: true, ...style }, { fontFamily: '굴림체', wordSpacing: 0.001, ...inline }, capitals)[0].runs;

    it('draws a tick in the room its own face has for it', () => {
      const ticks: TextMeasurer = {
        measureWidth: (text, font) => advanceWidth([...text].reduce((sum, c) => sum + (/[√가]/.test(c) ? 1 : 0.5), 0) * font.size, text, font),
      };
      const tick = (fontFamily: string, inline: InlineStyle = {}) => {
        const [line] = lay(['[', '√', ']가'], 1000, { hangulWidths: true }, { fontFamily, ...inline }, ticks);
        const run = line.runs[1];
        const { charScale = 1, letterSpacing = 0 } = run.inline.style;
        return { width: run.width, drawn: 10 * charScale, spacing: letterSpacing };
      };
      // Half an em in 돋움, and 1 em in the painted face.
      const narrow = tick('돋움');
      expect(narrow.width).toBeCloseTo(5);
      expect(narrow.drawn).toBeCloseTo(5);
      // The author's spacing takes from its room as well, but not all of it.
      const tight = tick('돋움', { letterSpacing: -0.6 });
      expect(tight.drawn).toBeCloseTo(tight.width);
      expect(tick('돋움', { letterSpacing: -3 }).drawn).toBeCloseTo(4);
      // Where it has its room nothing changes.
      expect(tick('돋움체')).toEqual({ width: 10, drawn: 10, spacing: 0 });
      expect(tick('돋움체', { letterSpacing: -0.6 }).drawn).toBe(10);
    });

    it('has narrower glyphs instead of letters over each other', () => {
      const [first, second] = runs('NGUYEN THAO');
      expect(first.inline.style.charScale).toBeCloseTo(0.5 / 0.7, 3);
      expect(first.inline.style.letterSpacing).toBeCloseTo(0, 6);
      // Half an em each and the half em of its space, as before.
      expect(first.width).toBeCloseTo(35, 1);
      expect(second.x).toBeCloseTo(35, 1);
      expect(first.charOffsets[2]).toBeCloseTo(15, 1);
    });

    it('keeps the letter spacing and the glyph scale of the author', () => {
      // -10 % of half an em at 10 px a character, in steps: 0.36 pt of 0.375.
      const [spaced] = runs('NGUYEN', { letterSpacing: -0.75 });
      expect(spaced.inline.style.charScale).toBeCloseTo(0.5 / 0.7, 3);
      expect(spaced.inline.style.letterSpacing).toBeCloseTo(-0.36, 6);
      expect(spaced.width).toBeCloseTo(6 * (5 - 0.48), 6);
      const [scaled] = runs('NGUYEN', { charScale: 0.8 });
      expect(scaled.inline.style.charScale).toBeCloseTo((0.8 * 0.5) / 0.7, 3);
      expect(scaled.width).toBeCloseTo(24, 6);
    });

    it('narrows a short word in capitals like the others of a name', () => {
      const wide = (text: string) => runs(text)[0].inline.style.charScale;
      expect(wide('AAiiii')).toBeCloseTo(3 / 3.4, 3);
      // As much too wide, but not in capitals.
      expect(wide('AiiAii')).toBeUndefined();
    });

    it('leaves text alone that nearly fits, or has Korean in it', () => {
      for (const text of ['2024.12.31', 'nguyen', 'Nguyen', 'N', '가NGUYEN']) {
        expect(runs(text)[0].inline.style.charScale).toBeUndefined();
      }
    });

    it('narrows the unit of a size alone, whose m is wider than any digit', () => {
      const metric: TextMeasurer = {
        measureWidth: (text, font) => advanceWidth([...text].reduce((sum, c) => sum + (c === '가' ? 1 : c === 'm' ? 0.9 : 0.5), 0) * font.size, text, font),
      };
      const [line] = lay(['210mm×297mm[가'], 1000, { hangulWidths: true }, { fontFamily: '돋움체' }, metric);
      const units = line.runs.filter((run) => run.text === 'mm');
      expect(units).toHaveLength(2);
      for (const { width, inline } of units) {
        expect(width).toBeCloseTo(10, 6);
        expect(inline.style.charScale).toBeCloseTo(0.5 / 0.9, 3);
      }
      // The digits keep their glyphs and their place.
      expect(line.runs[0].text).toBe('210');
      expect(line.runs[0].inline.style.charScale).toBeUndefined();
      expect(line.runs[1].x).toBeCloseTo(15, 6);
      // Also where Latin text breaks between any two letters, and comes in letter by letter.
      const [broken] = lay(['210mm×297mm[가'], 1000, { hangulWidths: true, breakLatin: true }, { fontFamily: '돋움체' }, metric);
      expect(broken.runs.map((run) => run.text)).toEqual(line.runs.map((run) => run.text));
      expect(broken.runs.map((run) => run.x)).toEqual(line.runs.map((run) => run.x));
      // Not within a word.
      expect(lay(['5mmol'], 1000, { hangulWidths: true }, { fontFamily: '돋움체' }, metric)[0].runs).toHaveLength(1);
    });

    it('has the ink of a centred line in its middle', () => {
      const b = { ...block(['NGUYEN'], { hangulWidths: true, alignment: 'center' }, { fontFamily: '굴림체' }) };
      const [line] = computeLayout([b], capitals, 100, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.blocks[0].lines;
      expect(line.runs[0].x).toBeCloseTo(35, 6);
    });
  });

  describe('InlineStyle.hangulFaces', () => {
    const style = { hangulWidths: true };
    const named = (hangulFaces: string, inline: InlineStyle = {}): InlineStyle =>
      ({ fontFamily: 'Noto Serif KR', hangulFaces: `Noto Serif KR|${hangulFaces}`, ...inline });

    it('takes digits and quotes from the Latin face, symbols from that of symbols', () => {
      const mixed = named('휴먼명조|HCI Poppy|한양신명조');
      expect(width('12', style, mixed)).toBeCloseTo(2 * 4.98);
      expect(width('‘가’', style, mixed)).toBeCloseTo(2.77 + 10 + 2.77);
      expect(width('□', style, mixed)).toBeCloseTo(10);
      // The Latin glyphs of 휴먼명조 itself have wide quotes.
      expect(width('‘가’', style, named('휴먼명조|휴먼명조|휴먼명조'))).toBeCloseTo(30);
      expect(width('12', {}, mixed)).toBeCloseTo(10);
    });

    it('counts only while the run has the font the import gave it', () => {
      const mixed = named('휴먼명조|HCI Poppy|한양신명조', { fontFamily: 'Test Face' });
      expect(width('12', style, mixed)).toBeCloseTo(10);
    });

    it('widens the syllables of an emboldened outline font, and not its Latin digits', () => {
      // The import adds the 0.05 em of a syllable as letter spacing.
      const bold = named('휴먼명조|HCI Poppy|한양신명조|+', { bold: true, letterSpacing: 0.375 });
      expect(width('가나', style, bold)).toBeCloseTo(21);
      expect(width('12', style, bold)).toBeCloseTo(2 * 4.98);
    });

    it('takes the small square from the faces that have one', () => {
      const square = (face: string) => width('▪', style, named(`휴먼명조|HCI Poppy|${face}`));
      expect(square('바탕') / square('한양신명조')).toBeCloseTo(0.368, 2);
      expect(square('굴림') / square('한양신명조')).toBeCloseTo(0.374, 2);
    });

    it('has the bullets of 경기천년바탕 a little under 1 em', () => {
      const gyeonggi = named('경기천년바탕 Regular|경기천년바탕 Regular|경기천년바탕 Regular', { letterSpacing: -0.675 });
      for (const bullet of '○□※') expect(width(bullet, style, gyeonggi)).toBeCloseTo(9.6);
    });

    it('has a narrower slash in the bold cut of HCI Poppy', () => {
      const faces = '휴먼명조|HCI Poppy|한양신명조';
      expect(width('/', style, named(faces))).toBeCloseTo(6.05);
      expect(width('/', style, named(faces, { bold: true }))).toBeCloseTo(2.98);
    });

    it('does not take a narrow syllable for letter spacing at the end of a line', () => {
      // 0.91 em a syllable: 18.2 + 2.56 + 18.2, of which no pixel is spacing.
      const narrowFace = named('경기천년바탕 Regular|경기천년바탕 Regular|경기천년바탕 Regular', { letterSpacing: -0.675, wordSpacing: 0.675 });
      const lines = (room: number) => lay('가나 다라 마', room, style, narrowFace, face(1, 0.256))
        .map((l) => l.runs.map((r) => r.text).join(''));
      expect(lines(39.1)).toEqual(['가나 다라 ', '마']);
      expect(lines(38.8)[0]).toBe('가나 ');
    });

    it('sets a number in a box as one character', () => {
      const boxed = `12${String.fromCharCode(0x20DD)}`;
      const dotum = (letterSpacing?: number) => width(`${boxed}가`, style, named('돋움체|돋움체|돋움체', { letterSpacing }));
      expect(dotum()).toBeCloseTo(20);
      // A tenth of an em off each of the two: 0.75 pt, counted as 0.76.
      expect(dotum(-0.75)).toBeCloseTo(20 - 2 * 0.76 * (96 / 72));
    });
  });

  it('keeps a fixed-width space at a quarter em, also on a justified line', () => {
    const style: Partial<BlockStyle> = { hangulWidths: true, alignment: 'justify' };
    expect(width('가\u2007나', { hangulWidths: true })).toBeCloseTo(22.5);
    const [line] = lay('1.\u2007가 나 다라마바', 60, style);
    applyAlignment(line, 60, 'justify', false);
    const at = (text: string) => line.runs.find((r) => r.text.startsWith(text))!.x;
    expect(at('가') - at('1')).toBeCloseTo(12.5);
    expect(at('나') - at('가')).toBeGreaterThan(16);
  });

  it('keeps a fixed-width space on the line the paragraph ends with', () => {
    expect(wrap('가\u2007', 11, { hangulWidths: true })).toEqual(['가\u2007']);
    expect(wrap('가\u2007\n나', 11, { hangulWidths: true })).toEqual(['가\u2007\n', '나']);
    expect(wrap('가\u2007나', 11, { hangulWidths: true }).length).toBeGreaterThan(1);
  });

  it('starts no line with a fixed-width space', () => {
    expect(wrap('가나\u2007다라', 21, { hangulWidths: true, breakCjk: true }).some((line) => line.startsWith('\u2007'))).toBe(false);
    expect(wrap('ab\u2007cd', 11, { hangulWidths: true, breakLatin: true }).some((line) => line.startsWith('\u2007'))).toBe(false);
  });

  it('justifies a line of one word between its letters', () => {
    const at = (style: Partial<BlockStyle>, text = '가나다 라마바사') => {
      const { layout } = computeLayout([block([text], { alignment: 'justify', ...style })], face(), 50);
      const [line] = layout.blocks[0].lines;
      return [Math.round(line.width), line.runs[0].charOffsets.slice(0, 3).map(Math.round)];
    };
    // 20 px over two gaps; the letter spacing of the last letter is left out.
    expect(at({ hangulWidths: true })).toEqual([50, [20, 40, 50]]);
    expect(at({})[1]).toEqual([10, 20, 30]);
    expect(at({ hangulWidths: true }, '가나다\n라마바사')[1]).toEqual([10, 20, 30]);
    expect(at({ hangulWidths: true }, '가나다')[1]).toEqual([10, 20, 30]);
  });

  it('aligns body text without the letter spacing after its last character', () => {
    const at = (style: Partial<BlockStyle>) => {
      const { layout } = computeLayout([block(['가나'], style, { letterSpacing: 3 })], face(), 100);
      return layout.blocks[0].lines[0].runs[0].x;
    };
    // 10 + 4 + 10 px of ink, and 4 px behind it.
    expect(at({ alignment: 'center', hangulWidths: true })).toBeCloseTo(38);
    expect(at({ alignment: 'right', hangulWidths: true })).toBeCloseTo(76);
    expect(at({ alignment: 'right' })).toBeCloseTo(72);
  });

  it('names the face of the middle dot as hosts without CSS look it up', () => {
    const families = new Set<string>();
    const measurer: TextMeasurer = {
      measureWidth: (text, font) => {
        if (text.includes('\u30FB')) families.add(font.family);
        return face().measureWidth(text, font);
      },
    };
    lay('가ㆍ나', 1000, { hangulWidths: true }, {}, measurer);
    expect([...families]).toEqual(['Noto Serif KR']);
  });

  it('gives a character of two UTF-16 units all the width it lacks', () => {
    // The syllable lacks 1 px, and two characters share it.
    const [line] = lay('가\u{1F600}', 1000, { hangulWidths: true }, {}, face(0.9));
    expect(line.runs[0].inline.style.letterSpacing).toBeCloseTo(0.375);
  });

  it('gives the middle dot 1 em and a face of its own', () => {
    const [line] = lay('가ㆍ나', 1000, { hangulWidths: true });
    expect(line.width).toBeCloseTo(30);
    expect(line.runs.map((r) => [r.text, r.inline.style.eaFontFamily])).toEqual([
      ['가', undefined], ['ㆍ', HANGUL_DOT_FACE], ['나', undefined],
    ]);
  });

  it('lets the trailing spaces hang where their formatting changes', () => {
    expect(wrap(['가나 ', ' ', '다'], 20, { hangulWidths: true })).toEqual(['가나  ', '다']);
    expect(wrap(['가 나 ', ' ', '다'], 25, { hangulWidths: true })).toEqual(['가 나  ', '다']);
    // Without the flag only the last run's own spaces do.
    expect(wrap(['가 나 ', ' ', '다'], 25, {})).toEqual(['가 ', '나  ', '다']);
  });
});

describe('BlockStyle.breakLatin', () => {
  const units = (text: string, room: number, breakCjk?: boolean) =>
    [undefined, true].map((breakLatin) => wrap(text, room, { breakCjk, breakLatin }));

  it('breaks between letters and digits, and beside them inside a Korean word', () => {
    expect(units('가 abcdef', 30)).toEqual([['가 ', 'abcdef'], ['가 abc', 'def']]);
    expect(units('가나 제12조제3항', 50)).toEqual([['가나 ', '제12조제3', '항'], ['가나 제12', '조제3항']]);
    expect(units('가나 다라마', 40)[1]).toEqual(['가나 ', '다라마']);
  });

  it('leaves marks where they may stand', () => {
    expect(units('가 ab), c', 20)[1]).toEqual(['가 a', 'b), ', 'c']);
  });

  it('survives the document tree and the clipboard', () => {
    const attrs = serializeBlockStyleAttrs({ ...createBlock('paragraph').style, breakLatin: true });
    expect(parseBlockStyleAttrs(attrs).breakLatin).toBe(true);
    const copied = deserializeBlocks(serializeBlocks([block(['a'], { breakLatin: true })]));
    expect(copied[0].style.breakLatin).toBe(true);
  });
});
