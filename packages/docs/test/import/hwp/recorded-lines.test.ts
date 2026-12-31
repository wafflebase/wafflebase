import { describe, expect, it } from 'vitest';
import { emptyFontFaces, type HwpPageDef, type HwpParagraph } from '../../../src/import/hwp/ir.js';
import { fitToRecord, recordFit, type RecordedLines } from '../../../src/import/hwp/recorded-lines.js';
import { createBlock, type Block, type BlockStyle } from '../../../src/model/types.js';
import { withTextIndents } from '../../../src/model/list-geometry.js';
import { layoutBlock } from '../../../src/view/layout.js';
import { bin, control, makeDoc, para, paraShape, PNG_BYTES, run, section, text } from './map-fixtures.js';

/** 7.5 pt is 10 px: a syllable of 바탕 is 10 px, whatever the face of the reader. */
const block = (content: string, style: Partial<BlockStyle> = {}, fontFamily = '바탕'): Block => ({
  ...createBlock('paragraph'),
  inlines: [{ text: content, style: { fontSize: 7.5, fontFamily } }],
  style: { ...createBlock('paragraph').style, breakCjk: true, hangulWidths: true, ...style },
});
const { measurers } = recordFit();
const starts = (b: Block, width: number) => layoutBlock(b, measurers[0], width).map((line) => line.runs[0].charStart);
const fitted = (b: Block, record: RecordedLines, width: number) => {
  fitToRecord(b, record, width, recordFit());
  return b.style.marginRight ?? 0;
};
const SIX = '가나다라마바';

describe('fitToRecord', () => {
  it('widens a line that Hangul filled a hair too far', () => {
    const b = block(SIX);
    expect(starts(b, 29.8)).toEqual([0, 2, 4]);
    const right = fitted(b, [0, 3], 29.8);
    expect(right).toBeLessThan(0);
    expect(right).toBeGreaterThanOrEqual(-0.5);
    expect(starts(b, 29.8)).toEqual([0, 3]);
  });

  it('narrows one that Hangul left a syllable out of', () => {
    const b = block(SIX, { marginRight: 5 });
    expect(starts(b, 35.1)).toEqual([0, 3]);
    const right = fitted(b, [0, 2, 4], 35.1);
    expect(right).toBeGreaterThan(5);
    expect(right).toBeLessThanOrEqual(5.5);
    expect(starts(b, 35.1)).toEqual([0, 2, 4]);
  });

  it('widens by most of a px where it takes that', () => {
    expect(fitted(block(SIX), [0, 3], 29.2)).toBeLessThanOrEqual(-0.8);
  });

  it('goes no further than a px', () => {
    for (let width = 28.7; width < 29.3; width += 0.01) {
      const right = fitted(block(SIX), [0, 3], width);
      expect(right).toBeGreaterThanOrEqual(-1);
      if (right < 0) expect(starts(block(SIX, { marginRight: right }), width)).toEqual([0, 3]);
    }
  });

  it('lays a paragraph out three times at most where a hair changes nothing', () => {
    const fit = recordFit();
    const { left } = fit;
    fitToRecord(block(SIX), [0, 3], 25, fit);
    expect(left - fit.left).toBeLessThanOrEqual(3 * (SIX.length + 20));
  });

  it('goes by the number of lines where only that is recorded', () => {
    expect(fitted(block(SIX), 2, 29.8)).toBeLessThan(0);
    expect(fitted(block(SIX), 3, 29.8)).toBe(0);
  });

  it('leaves lines that are as recorded, or further off than a hair', () => {
    expect(fitted(block(SIX), [0, 2, 4], 29.8)).toBe(0);
    expect(fitted(block(SIX), [0, 3], 28.9)).toBe(0);
  });

  it('leaves what is not a record of the text', () => {
    expect(fitted(block(SIX), [0, 3, 3], 29.8)).toBe(0);
    expect(fitted(block(SIX), [3], 29.8)).toBe(0);
    expect(fitted(block('가나다라'), [0, 3, 9], 29.8)).toBe(0);
  });

  it('leaves a paragraph of thousands of characters', () => {
    const lines = (count: number) => Array.from({ length: count }, (_, i) => i * 3);
    expect(fitted(block('가'.repeat(4998)), lines(1666), 29.8)).toBeLessThan(0);
    expect(fitted(block('가'.repeat(5001)), lines(1667), 29.8)).toBe(0);
  });

  it('stops when a document has had its share of work', () => {
    const fit = recordFit(200);
    const right = () => {
      const b = block(SIX);
      fitToRecord(b, [0, 3], 29.8, fit);
      return b.style.marginRight;
    };
    expect(right()).toBeLessThan(0);
    for (let i = 0; i < 20; i++) right();
    expect(right()).toBeUndefined();
  });

  it('lays a list item out with the room its marker takes', () => {
    // Behind the 30 px of the marker every line has 29.8 px: two syllables, and three with a hair more.
    const item: Block = { ...block('가나다라마바사아자', { marginLeft: 30, textIndent: -30 }), type: 'list-item', listKind: 'unordered', listLevel: 0, marker: { marginLevel: 0 } };
    const shown = layoutBlock(withTextIndents(item), measurers[0], 59.8).map((line) => line.runs[0].charStart);
    expect(fitted(structuredClone(item), shown, 59.8)).toBe(0);
    const wider = layoutBlock(withTextIndents(item), measurers[0], 60.1).map((line) => line.runs[0].charStart);
    expect(wider).not.toEqual(shown);
    const right = fitted(item, wider, 59.8);
    expect(right).toBeLessThan(0);
    expect(layoutBlock(withTextIndents(item), measurers[0], 59.8).map((line) => line.runs[0].charStart)).toEqual(wider);
  });

  it('knows the line after a line break at the end', () => {
    expect(fitted(block(SIX + '\n'), [0, 3, 7], 29.8)).toBeLessThan(0);
  });

  it('leaves lines that depend on the font of the reader, and text not from Hangul', () => {
    // 20 letters are 110 px in one face and 120 in the other.
    expect(fitted(block('a'.repeat(20) + ' b', {}, 'Some Face'), [0, 21], 119.8)).toBe(0);
    // One face reaches the record by a hair, the other never.
    for (let width = 40; width < 55; width += 0.1) expect(fitted(block('aaaa bbbb', {}, 'Some Face'), [0], width)).toBe(0);
    expect(fitted(block(SIX, { hangulWidths: undefined }), [0, 3], 29.8)).toBe(0);
    expect(fitted(block(SIX, { oneLine: true }), [0, 3], 29.8)).toBe(0);
  });
});

describe('the lines a file records', () => {
  /** Text 21970 HWPUNIT wide: 22 syllables of 10 pt are 30 too many, and 21 beside a picture of 13 px are 5. */
  const pageDef: HwpPageDef = {
    width: 59528, height: 84188, landscape: false, marginLeft: 20000, marginRight: 59528 - 20000 - 21970,
    marginTop: 5000, marginBottom: 5000, marginHeader: 0, marginFooter: 0, marginGutter: 0,
  };
  const right = async (p: HwpParagraph) => {
    const fontFaces = emptyFontFaces();
    fontFaces.forEach((faces) => faces.push({ name: '바탕' }));
    const paraShapes = [paraShape({ breakHangul: true })];
    const binData = new Map([['1', bin(PNG_BYTES)]]);
    const { doc } = await run(makeDoc({ fontFaces, paraShapes, binData, sections: [section([p], { pageDef })] }), { imageUploader: async () => 'u' });
    return doc.blocks[0].style.marginRight ?? 0;
  };

  it('move its edge by a hair where that gives the same lines', async () => {
    const lines = (...starts: number[]) => right({ ...para([text('가'.repeat(40))]), lines: starts.map((start) => ({ start, width: 21970 })) });
    expect(await lines(0, 22)).toBeLessThan(0);
    expect(await lines(0, 21)).toBe(0);
    expect(await lines(0, 23)).toBe(0);
  });

  it('count beside a picture, where they do not say where they start', async () => {
    const picture = control({ kind: 'picture', binDataId: '1', width: 1000, height: 1000, placement: 'inline' });
    const beside = (count: number) => right({ ...para([picture, text('가'.repeat(21))]), laidOut: { top: 0, count, left: 0, width: 21970 } });
    expect(await beside(1)).toBeLessThan(0);
    expect(await beside(2)).toBe(0);
  });
});
