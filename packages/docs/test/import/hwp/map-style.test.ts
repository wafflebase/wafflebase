import { hangulBaseline, hangulLineGap, hangulLinePitch } from '../../../src/import/hwp/master-page.js';
import { describe, it, expect } from 'vitest';
import { mapCharShape, mapParaShape, hwpLineHeight, percentPitchPt } from '../../../src/import/hwp/map-style.js';
import { mapHwpFontName } from '../../../src/import/hwp/fonts.js';
import { docsSingleLineMetrics } from '../../../src/view/font-metrics.js';
import { isKoreanCapableFamily } from '../../../src/view/fonts.js';
import { plainBoldFaces } from '../../../src/import/hwp/bold-face.js';
import { emptyFontFaces, perLang, type HwpParagraph } from '../../../src/import/hwp/ir.js';
import { makeDoc, charShape, paraShape, para, text, section, run, control, cell } from './map-fixtures.js';

describe('mapHwpFontName', () => {
  it('ignores Object.prototype keys used as face names', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(mapHwpFontName(name)).toBe(name);
    }
  });

  it('maps Hancom serif faces onto Noto Serif KR, sans faces onto Gothic A1', () => {
    expect(mapHwpFontName('함초롬바탕')).toBe('Noto Serif KR');
    expect(mapHwpFontName('한컴바탕')).toBe('Noto Serif KR');
    expect(mapHwpFontName('HY신명조')).toBe('Noto Serif KR');
    expect(mapHwpFontName('함초롬돋움')).toBe('Gothic A1');
    expect(mapHwpFontName('굴림')).toBe('Gothic A1');
    expect(mapHwpFontName('HY견고딕')).toBe('Gothic A1');
    expect(mapHwpFontName('HY헤드라인M')).toBe('Gothic A1');
  });

  it('substitutes only faces whose chain carries Korean glyphs', () => {
    const faces = ['함초롬바탕', '휴먼명조', '한양신명조', '함초롬돋움', '한양중고딕', '휴먼고딕', 'HY헤드라인M', 'Gulim'];
    for (const face of faces) {
      const family = mapHwpFontName(face);
      expect(family).toBeDefined();
      expect(isKoreanCapableFamily(family!)).toBe(true);
    }
  });

  it('keeps faces the editor already resolves, and Latin faces', () => {
    expect(mapHwpFontName('맑은 고딕')).toBe('맑은 고딕');
    expect(mapHwpFontName('바탕')).toBe('바탕');
    // Fixed pitch: digits and marks are half an em, as in the web face behind them.
    expect(mapHwpFontName('돋움체')).toBe('돋움체');
    // Layout knows the widths of 돋움 by its name.
    expect(mapHwpFontName('돋움')).toBe('돋움');
    expect(mapHwpFontName('Dotum')).toBe('Dotum');
    expect(isKoreanCapableFamily('Dotum')).toBe(true);
    expect(mapHwpFontName('굴림체')).toBe('굴림체');
    expect(mapHwpFontName('Arial')).toBe('Arial');
  });

  it('classifies unknown Hangul names by their family hint', () => {
    expect(mapHwpFontName('양재 명조')).toBe('Noto Serif KR');
    expect(mapHwpFontName('휴먼명조')).toBe('Noto Serif KR');
    expect(mapHwpFontName('한양신명조')).toBe('Noto Serif KR');
    expect(mapHwpFontName('휴먼고딕')).toBe('Gothic A1');
    expect(mapHwpFontName('한양중고딕')).toBe('Gothic A1');
    expect(mapHwpFontName('')).toBeUndefined();
  });
});

describe('mapCharShape', () => {
  const ir = makeDoc();

  it('maps size × relSize, family, and toggles', () => {
    const { style } = mapCharShape(
      ir,
      charShape({
        height: 1200,
        relSizes: perLang(90),
        bold: true,
        italic: true,
        superscript: true,
        color: '#ff0000',
        shadeColor: '#ffff00',
      }),
    );
    expect(style.fontSize).toBe(10.8);
    expect(style.fontFamily).toBe('Noto Serif KR');
    expect(style).toMatchObject({ bold: true, italic: true, superscript: true, color: '#ff0000', backgroundColor: '#ffff00' });
  });

  it('falls back to the Latin face when the Hangul slot is missing', () => {
    const doc = makeDoc();
    doc.fontFaces[0] = [];
    expect(mapCharShape(doc, charShape({})).style.fontFamily).toBe('Arial');
  });

  it('maps underline/strike shapes and colours', () => {
    const s = mapCharShape(ir, charShape({ underline: 'bottom', underlineShape: 'wave', underlineColor: '#0000ff', strike: true, strikeShape: 'double' })).style;
    expect(s).toMatchObject({ underline: true, underlineStyle: 'wavy', underlineColor: '#0000ff', strikethrough: true, strikeStyle: 'double' });
    const top = mapCharShape(ir, charShape({ underline: 'top' })).style;
    expect(top.underline).toBeUndefined();
    const plain = mapCharShape(ir, charShape({ underline: 'bottom', underlineShape: 'solid' })).style;
    expect(plain.underline).toBe(true);
    expect(plain.underlineStyle).toBeUndefined();
  });

  // Of the serif faces one whose syllables are 1 em.
  const serif = makeDoc();
  serif.fontFaces[0] = [{ name: '한양신명조' }];

  it('turns 자간 percent into letterSpacing points and 장평 into charScale', () => {
    const r = mapCharShape(serif, charShape({ height: 1000, spacings: perLang(-10), ratios: perLang(95) }));
    // Hangul advances base × (장평 + 자간): 자간 is of the unscaled width.
    expect(r.style.charScale).toBe(0.95);
    expect(r.style.letterSpacing).toBe(-1);
    // Space: 10 × (0.5 × (0.95 − 0.1) − 0.95 × 0.256) + 1.
    expect(r.style.wordSpacing).toBe(2.82);
    expect(mapCharShape(ir, charShape({})).style.charScale).toBeUndefined();
  });

  it('gives syllables the width of the faces that do not have 1 em', () => {
    const of = (name: string, extra: Parameters<typeof charShape>[0] = {}) => {
      const doc = makeDoc();
      doc.fontFaces[0] = [{ name }];
      return mapCharShape(doc, charShape({ height: 1000, ...extra })).style;
    };
    expect(of('한양견고딕', { bold: true }).letterSpacing).toBe(0.5);
    // 1.05 × (0.95 − 0.1) − 0.95, and the space keeps its half em.
    const tight = of('한양견고딕', { bold: true, spacings: perLang(-10), ratios: perLang(95) });
    expect(tight.letterSpacing).toBeCloseTo(-0.575, 1);
    expect(tight.letterSpacing! + tight.wordSpacing!).toBeCloseTo(10 * (0.5 * 0.85 - 0.95 * 0.244), 1);
    expect(of('한양견고딕').letterSpacing).toBeUndefined();
    expect(of('HY견고딕', { bold: true }).letterSpacing).toBeUndefined();
    expect(of('함초롬바탕').letterSpacing).toBe(-0.3);
    expect(of('함초롬돋움').letterSpacing).toBe(-0.3);
  });

  it('keeps the faces of syllables, Latin and symbols where the painted font does not tell them', () => {
    const of = (names: string[], bold = false, hft = false) => {
      const doc = makeDoc();
      const [hangul, latin, symbol] = names;
      doc.fontFaces[0] = [{ name: hangul, ...(hft && { hft }) }];
      doc.fontFaces[1] = [{ name: latin }];
      doc.fontFaces[5] = [{ name: symbol }];
      return mapCharShape(doc, charShape({ height: 1000, bold })).style;
    };
    expect(of(['휴먼명조', 'HCI Poppy', '한양신명조']).hangulFaces).toBe('Noto Serif KR|휴먼명조|HCI Poppy|한양신명조');
    expect(of(['맑은 고딕', '맑은 고딕', '맑은 고딕']).hangulFaces).toBeUndefined();
    expect(of(['바탕', 'HCI Poppy', '바탕']).hangulFaces).toBe('바탕|바탕|HCI Poppy|바탕');
    // Only Hangul's own fonts get wider when bold; 휴먼명조 is one with the Latin face of that set.
    expect(of(['휴먼명조', 'HCI Poppy', '한양신명조'], true)).toMatchObject({ hangulFaces: 'Noto Serif KR|휴먼명조|HCI Poppy|한양신명조|+', letterSpacing: 0.5 });
    expect(of(['휴먼명조', '휴먼명조', '휴먼명조'], true).letterSpacing).toBeUndefined();
    expect(of(['휴먼명조', '휴먼명조', '휴먼명조'], true, true).letterSpacing).toBe(0.5);
  });

  it('marks heavy display faces bold', () => {
    for (const face of ['HY헤드라인M', 'HY견고딕', '견고딕', 'HY견명조', '견명조', 'HY태고딕']) {
      const doc = makeDoc();
      doc.fontFaces[0] = [{ name: face }];
      expect(mapCharShape(doc, charShape({})).style.bold, face).toBe(true);
    }
    expect(mapCharShape(ir, charShape({})).style.bold).toBeUndefined();
    const doc = makeDoc();
    doc.fontFaces[0] = [{ name: '견명조' }];
    expect(mapCharShape(doc, charShape({})).style.fontFamily).toBe('Noto Serif KR');
  });

  it('widens spaces to Hangul\'s half em, after 자간, with wordSpacing', () => {
    // Noto Serif KR's space is 0.256 em. At −10 % Hangul advances a space
    // 0.45 em; the space already carries letterSpacing (−1 pt), so
    // wordSpacing = 10 × (0.45 − 0.256) + 1.
    const tight = mapCharShape(serif, charShape({ height: 1000, spacings: perLang(-10) })).style;
    expect(tight.wordSpacing).toBe(2.94);
    const plain = mapCharShape(serif, charShape({ height: 1000 })).style;
    expect(plain.letterSpacing).toBeUndefined();
    expect(plain.wordSpacing).toBe(2.44);
    // No face at all: Hangul's default face, over a 0.25 em web space.
    const doc = makeDoc();
    doc.fontFaces.forEach((_, slot) => { doc.fontFaces[slot] = []; });
    expect(mapCharShape(doc, charShape({ height: 1000 })).style.wordSpacing).toBe(2.5);
  });

  it('uses the own space of a face only with 글꼴에 어울리는 빈칸 on', () => {
    const doc = makeDoc();
    doc.fontFaces[0] = [{ name: 'Arial' }];
    // Off by default: Hangul sets half-em spaces even in Arial.
    expect(mapCharShape(doc, charShape({ height: 1000 })).style.wordSpacing).toBe(2.5);
    const plain = mapCharShape(doc, charShape({ height: 1000, useFontSpace: true })).style;
    expect(plain.fontFamily).toBe('Arial');
    expect(plain.wordSpacing).toBeUndefined();
    // The Latin slot decides, by its source width when it is a known one.
    doc.fontFaces[1] = [{ name: '휴먼명조' }];
    expect(mapCharShape(doc, charShape({ height: 1000, useFontSpace: true })).style.wordSpacing).toBe(2.5);
    doc.fontFaces[1] = [{ name: 'Arial' }];
    // −10 %: the 0.25 em space loses 10 % of itself, not of the font size.
    const tight = mapCharShape(doc, charShape({ height: 1000, useFontSpace: true, spacings: perLang(-10) })).style;
    expect(tight.letterSpacing).toBe(-1);
    expect(tight.wordSpacing).toBe(0.75);
  });

  it('ignores a white shade (HWP5 "no shade")', () => {
    expect(mapCharShape(ir, charShape({ shadeColor: '#ffffff' })).style.backgroundColor).toBeUndefined();
  });
});

describe('mapParaShape', () => {
  const font = { family: 'Noto Serif KR', sizePt: 10 };
  const em = (() => {
    const m = docsSingleLineMetrics('Noto Serif KR');
    return m.above + m.below;
  })();

  it('maps alignment, margins, indent and marks spacing authored', () => {
    const s = mapParaShape(
      paraShape({ align: 'distribute', marginLeft: 7200, indent: 3600, spacingBefore: 720, spacingAfter: 0 }),
      font,
    );
    expect(s).toMatchObject({ alignment: 'justify', justifyKind: 'distribute' });
    expect(mapParaShape(paraShape({ align: 'divide' }), font)).toMatchObject({ alignment: 'justify', justifyKind: 'divide' });
    expect(mapParaShape(paraShape({ align: 'justify' }), font)).not.toHaveProperty('justifyKind');
    expect(s.marginLeft).toBe(96);
    expect(s.textIndent).toBe(48);
    expect(s.marginTop).toBe(9.6);
    expect(s.marginBottom).toBe(0);
    expect(s).toMatchObject({ authoredMarginTop: true, authoredMarginBottom: true, authoredLineHeight: true });
  });

  it('rounds the gap of a percentage to 4 HWPUNIT, halves away from zero', () => {
    expect(percentPitchPt(14, 155)).toBeCloseTo(21.72, 9);
    expect(percentPitchPt(15, 155)).toBeCloseTo(23.24, 9);
    expect(percentPitchPt(15, 90)).toBeCloseTo(13.48, 9);
    expect(percentPitchPt(14, 160)).toBeCloseTo(22.4, 9);
  });

  it('keeps a pitch below the font size, which a multiple cannot say', () => {
    expect(mapParaShape(paraShape({ lineSpacing: 90 }), font).lineHeightPt).toBe(9);
    expect(mapParaShape(paraShape({ lineSpacingType: 'fixed', lineSpacing: 800 }), font).lineHeightPt).toBe(8);
    // 0 % sets the lines on top of each other.
    expect(mapParaShape(paraShape({ lineSpacing: 0 }), font).lineHeightPt).toBe(0.01);
    for (const shape of [{ lineSpacing: 100 }, { lineSpacingType: 'atLeast' as const, lineSpacing: 800 }]) {
      expect(mapParaShape(paraShape(shape), font)).not.toHaveProperty('lineHeightPt');
    }
  });

  it('maps a hanging indent (내어쓰기) to a wider margin and negative first line', () => {
    const s = mapParaShape(paraShape({ marginLeft: 0, indent: -1440 }), font);
    expect(s.marginLeft).toBe(19.2);
    expect(s.textIndent).toBe(-19.2);
  });

  it('breaks Hangul between syllables only where the paragraph says so', () => {
    expect(mapParaShape(paraShape({ breakHangul: true }), font).breakCjk).toBe(true);
    expect(mapParaShape(paraShape({}), font)).not.toHaveProperty('breakCjk');
    expect(mapParaShape(paraShape({ breakLatin: true }), font).breakLatin).toBe(true);
    expect(mapParaShape(paraShape({ oneLine: true }), font).oneLine).toBe(true);
    expect(mapParaShape(paraShape({}), font)).not.toHaveProperty('oneLine');
    // 맑은 고딕 is the one face of these forms that is not 1 em high.
    const pitch = (family: string, fontLineHeight?: boolean) =>
      mapParaShape(paraShape({ lineSpacingType: 'percent', lineSpacing: 150, fontLineHeight }), { family, sizePt: 12 }).lineHeight;
    expect(pitch('맑은 고딕', true) / pitch('맑은 고딕')).toBeCloseTo(1.332, 1);
    expect(pitch('돋움체', true)).toBe(pitch('돋움체'));
    expect(mapParaShape(paraShape({}), font)).not.toHaveProperty('breakLatin');
  });

  it('keeps the right margin, which right-aligned dates in forms stand off by', () => {
    expect(mapParaShape(paraShape({ marginRight: 1500 }), font).marginRight).toBe(20);
    expect(mapParaShape(paraShape({ marginRight: 0 }), font)).not.toHaveProperty('marginRight');
    // Text in a cell may run into its padding on both sides.
    expect(mapParaShape(paraShape({ marginLeft: -750, marginRight: -1500 }), font)).toMatchObject({ marginLeft: -10, marginRight: -20 });
  });

  it('lays text out in the widths of Hangul, with its minimum space', () => {
    expect(mapParaShape(paraShape({ condense: 25 }), font)).toMatchObject({ hangulWidths: true, spaceSqueeze: 25 });
    expect(mapParaShape(paraShape({ condense: 127 }), font).spaceSqueeze).toBe(75);
    expect(mapParaShape(paraShape({}), font)).not.toHaveProperty('spaceSqueeze');
  });

  it('solves percent spacing for the same pitch as HWP (size × percent)', () => {
    const lh = hwpLineHeight(paraShape({ lineSpacingType: 'percent', lineSpacing: 160 }), font)!;
    expect(lh).toBeCloseTo(1.6 / em, 2);
    // Arial's single line is much shorter, so the same 160 % needs a bigger multiplier.
    const arial = hwpLineHeight(paraShape({ lineSpacing: 160 }), { family: 'Arial', sizePt: 10 })!;
    expect(arial).toBeGreaterThan(lh);
  });

  it('converts fixed and between-lines spacing relative to the font', () => {
    const fixed = hwpLineHeight(paraShape({ lineSpacingType: 'fixed', lineSpacing: 2000 }), font)!;
    expect(fixed).toBeCloseTo(20 / (10 * em), 2);
    const between = hwpLineHeight(paraShape({ lineSpacingType: 'betweenLines', lineSpacing: 500 }), font)!;
    expect(between).toBeCloseTo(15 / (10 * em), 2);
    const atLeast = hwpLineHeight(paraShape({ lineSpacingType: 'atLeast', lineSpacing: 100 }), font)!;
    expect(atLeast).toBeCloseTo(10 / (10 * em), 2);
  });
});

describe('inline mapping through the document mapper', () => {
  it('maps runs, href, tab, line break and page number; merges equal runs', async () => {
    const ir = makeDoc({
      charShapes: [charShape({}), charShape({ bold: true })],
      sections: [
        section([
          para([
            text('A'),
            text('B'),
            { kind: 'tab' },
            text('bold', 1, 'https://example.com'),
            { kind: 'lineBreak' },
            { kind: 'pageNumber', charShapeId: 0 },
          ]),
        ]),
      ],
    });
    const { doc, report } = await run(ir);
    const inlines = doc.blocks[0].inlines;
    // A body page number would paint its bare `#` placeholder: dropped.
    expect(inlines.map((i) => i.text)).toEqual(['AB\t', 'bold\n']);
    expect(inlines[1].style).toMatchObject({ bold: true, href: 'https://example.com' });
    expect(report.fieldsDropped).toBe(1);
  });

  it('keeps a page number inside a header, even in a table cell', async () => {
    const cellPara = para([{ kind: 'pageNumber', charShapeId: 0 }]);
    const ir = makeDoc({
      sections: [
        section([para([text('body')])], {
          headers: [
            {
              kind: 'header',
              apply: 'both',
              paragraphs: [
                para([text('p. '), { kind: 'pageNumber', charShapeId: 0 }]),
                para([
                  control({
                    kind: 'table',
                    rowCount: 1,
                    colCount: 1,
                    placement: 'inline',
                    cells: [cell(0, 0, '', { paragraphs: [cellPara] })],
                  }),
                ]),
              ],
            },
          ],
        }),
      ],
    });
    const { doc, report } = await run(ir);
    const inlines = doc.header!.blocks[0].inlines;
    expect(inlines.map((i) => i.text)).toEqual(['p. ', '#']);
    expect(inlines[1].style.pageNumber).toBe(true);
    const table = doc.header!.blocks.find((b) => b.type === 'table') as never as {
      tableData: { rows: { cells: { blocks: { inlines: { style: { pageNumber?: boolean } }[] }[] }[] }[] };
    };
    expect(table.tableData.rows[0].cells[0].blocks[0].inlines.some((i) => i.style.pageNumber)).toBe(true);
    expect(report.fieldsDropped).toBe(0);
  });

  it('imports 장평 without a notice', async () => {
    const ir = makeDoc({
      charShapes: [charShape({ ratios: perLang(90) })],
      sections: [section([para([text('a')]), para([text('b')]), para([text('c')])])],
    });
    const { doc, report } = await run(ir);
    expect(doc.blocks[0].inlines[0].style.charScale).toBe(0.9);
    expect(report.notices()).toEqual([]);
  });

  it('keeps one styled empty inline for an empty paragraph', async () => {
    const ir = makeDoc({
      charShapes: [charShape({ height: 2000 })],
      sections: [section([para([]), para([text('')])])],
    });
    const { doc } = await run(ir);
    expect(doc.blocks).toHaveLength(2);
    for (const b of doc.blocks) {
      expect(b.type).toBe('paragraph');
      expect(b.inlines).toHaveLength(1);
      expect(b.inlines[0].text).toBe('');
      expect(b.inlines[0].style.fontSize).toBe(20);
    }
  });
});

describe('which 휴먼명조 a file was laid out with', () => {
  /** Two lines of `n` bold syllables in `width`: each 1000 wide, or 1050 widened. */
  const facesOf = (n: number, width?: number, hft = true, place: 'body' | 'cell' | 'box' = 'body', starts = [0, n]) => {
    const fontFaces = emptyFontFaces().map(() => [{ name: '휴먼명조', hft }]) as unknown as ReturnType<typeof emptyFontFaces>;
    const lines = width === undefined ? {} : {
      lines: starts.map((start) => ({ start, width })), laidOut: { top: 0, count: 2, left: 0, width },
    };
    const own = para([text('가'.repeat(2 * n))], lines);
    const control = place === 'cell' ? { kind: 'table', cells: [{ paragraphs: [own] }] } : { kind: 'shape', children: [{ kind: 'shape', textParagraphs: [own] }] };
    const outer = place === 'body' ? own : para([{ kind: 'control', control } as unknown as HwpParagraph['inlines'][number]]);
    return [...plainBoldFaces(makeDoc({
      fontFaces, charShapes: [charShape({ bold: true, height: 1000 })], paraShapes: [paraShape({ breakHangul: true })],
      sections: [section([outer])],
    }))];
  };

  it('is the plain one where only plain letters fit the lines', () => {
    expect(facesOf(20, 20100)).toEqual(['휴먼명조']);
    expect(facesOf(20, 21100)).toEqual([]);
  });

  it('is told by the lines of a table and a text box too', () => {
    expect(facesOf(20, 20100, true, 'cell')).toEqual(['휴먼명조']);
    expect(facesOf(20, 20100, true, 'box')).toEqual(['휴먼명조']);
  });

  it('is read in no time from a line of blanks', () => {
    const blanks = para([text(`${' '.repeat(300_000)}가`)], { lines: [{ start: 0, width: 1000 }], laidOut: { top: 0, count: 1, left: 0, width: 1000 } });
    expect([...plainBoldFaces(makeDoc({
      fontFaces: emptyFontFaces().map(() => [{ name: '휴먼명조' }]) as unknown as ReturnType<typeof emptyFontFaces>,
      charShapes: [charShape({ bold: true, height: 1000 })], sections: [section([blanks])],
    }))]).toEqual([]);
  });

  it('is not read from lines that go back in the text, which would take a pass each', () => {
    expect(facesOf(20, 20100, true, 'body', [0, 40, 0, 40, 0])).toEqual([]);
  });

  it('is the one the file names when it has no lines', () => {
    expect(facesOf(20)).toEqual([]);
    expect(facesOf(20, undefined, false)).toEqual(['휴먼명조']);
  });
});

describe('hangulLineGap', () => {
  it('counts the height of the font where the paragraph asks for it', () => {
    const ps = paraShape({ lineSpacingType: 'percent', lineSpacing: 150, fontLineHeight: true });
    expect(hangulLinePitch(ps, 16, '맑은 고딕')).toBeCloseTo(31.97, 1);
    // Half of its 1.332 em, not what the pitch has over one em.
    expect(hangulLineGap(ps, 16, '맑은 고딕')).toBeCloseTo(10.66, 1);
    expect(hangulLineGap(ps, 16, '돋움체')).toBeCloseTo(8, 1);
  });

  it('has the baseline where that font has it', () => {
    const own = paraShape({ fontLineHeight: true });
    expect(hangulBaseline(own, 100, '맑은 고딕')).toBeCloseTo(108.9);
    expect([hangulBaseline(own, 100, '바탕'), hangulBaseline(paraShape({}), 100, '맑은 고딕')]).toEqual([85, 85]);
  });
});
