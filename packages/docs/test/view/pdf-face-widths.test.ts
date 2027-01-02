import { describe, it, expect } from 'vitest';
import { computeLayout } from '../../src/view/layout.js';
import { advanceWidth, type TextMeasurer } from '../../src/view/measurer.js';
import { pdfFaceEm } from '../../src/view/pdf-face-widths.js';
import { createBlock, type BlockStyle, type InlineStyle } from '../../src/model/types.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';

const measurerOf = (em: (char: string, bold: boolean) => number): TextMeasurer => ({
  measureWidth: (text, font) =>
    advanceWidth([...text].reduce((sum, c) => sum + em(c, font.weight === 'bold'), 0) * font.size, text, font),
});
/** Nanum Gothic Coding, in which the editor paints 돋움체. */
const editor = measurerOf((c) => (/[가-힣]/.test(c) ? 1 : 0.5));
const pdf = measurerOf((c, bold) => pdfFaceEm(c, '돋움체', bold)!);

const lay = (measurer: TextMeasurer, text: string, width: number, style: Partial<BlockStyle>, inline: InlineStyle = {}) => {
  const block = createBlock('paragraph');
  block.inlines = [{ text, style: { fontFamily: '돋움체', fontSize: 10, ...inline } }];
  block.style = { ...block.style, ...style };
  return computeLayout([block], measurer, width).layout.blocks[0].lines;
};
const SIGNATURE = `성명:${' '.repeat(40)}(서명 또는 인)`;

describe('a paragraph of a Hangul document with its glyphs at their own widths', () => {
  const own = { hangulWidths: false };

  it('breaks its lines where the PDF does, whatever face is painted', () => {
    for (const inline of [{}, { bold: true }, { letterSpacing: 0.5, wordSpacing: -0.3 }, { charScale: 0.9 }]) {
      for (let width = 120; width < 400; width += 7) {
        const [ours, theirs] = [editor, pdf].map((m) => lay(m, SIGNATURE, width, own, inline).map((line) => ({
          text: line.runs.map((run) => run.text).join(''), width: Number(line.width.toFixed(4)),
        })));
        expect(ours).toEqual(theirs);
      }
    }
  });

  it('keeps the label beside its blank', () => {
    expect(lay(editor, SIGNATURE, 250, own)).toHaveLength(1);
    // As painted, the 42 spaces alone are 280 px.
    expect(lay(editor, SIGNATURE, 250, {})).toHaveLength(2);
  });

  it('leaves the layout of the PDF as it was', () => {
    const [line] = lay(pdf, SIGNATURE, 250, own);
    expect(line.runs.every(({ inline }) => inline.style.letterSpacing === undefined)).toBe(true);
  });

  it('leaves capitals alone, which are not the letters that are stored', () => {
    const width = (text: string, inline: InlineStyle) => lay(pdf, text, 500, own, inline)[0].width;
    expect(width('ßß', { caps: 'all' })).toBeCloseTo(width('SSSS', {}), 4);
  });

  it('is told from one that says nothing, also after the document tree', () => {
    const read = (style: Partial<BlockStyle>) => parseBlockStyleAttrs(serializeBlockStyleAttrs(style)).hangulWidths;
    expect([false, true, undefined].map((hangulWidths) => read({ hangulWidths }))).toEqual([false, true, undefined]);
  });
});

describe('pdfFaceEm', () => {
  it('has the advances of Noto Sans KR and Noto Serif KR', () => {
    expect(['가', ' ', '(', 'A', '1', '※', '∼'].map((c) => pdfFaceEm(c, '돋움', false))).toEqual([0.92, 0.224, 0.338, 0.608, 0.555, 1, 0.555]);
    expect(['가', ' ', '(', 'A', '1', '￦', '✓'].map((c) => pdfFaceEm(c, '바탕', true))).toEqual([0.966, 0.25, 0.4, 0.746, 0.466, 1, 0.692]);
  });

  it('leaves what the PDF draws in Helvetica or Times', () => {
    expect(pdfFaceEm('A', 'Arial', false)).toBeUndefined();
    expect(pdfFaceEm('가', 'Arial', false)).toBe(0.92);
  });
});

describe('a character of a face that is not known', () => {
  it('is as wide as in the PDF in a paragraph with hangulWidths', () => {
    const widths = [editor, pdf].map((m) => lay(m, '(A) ➔1%', 500, { hangulWidths: true }, { fontFamily: '나눔고딕' })[0].width);
    expect(widths[0]).toBeCloseTo(widths[1], 4);
  });
});
