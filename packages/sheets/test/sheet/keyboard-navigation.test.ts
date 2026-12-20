import { describe, expect, it } from 'vitest';
import { MemStore } from '../../src/store/memory';
import { Sheet } from '../../src/model/worksheet/sheet';

/**
 * The model halves of the Google Sheets navigation chords: Mod+Shift+Arrow
 * (`resizeRangeToEdge`), Home / End / Mod+Home / Mod+End (`moveToBoundary`),
 * PageUp / PageDown (`moveActiveCellRows`) and Mod+Shift+V (`pasteValues`).
 */
async function sheetWithColumn(): Promise<Sheet> {
  const sheet = new Sheet(new MemStore());
  // A1:A5 filled, then a gap, then A8.
  for (let r = 1; r <= 5; r++) await sheet.setData({ r, c: 1 }, `${r}`);
  await sheet.setData({ r: 8, c: 1 }, '8');
  return sheet;
}

describe('resizeRangeToEdge', () => {
  it('extends the selection from the active cell to the data edge', async () => {
    const sheet = await sheetWithColumn();
    sheet.selectStart({ r: 1, c: 1 });

    expect(await sheet.resizeRangeToEdge('down')).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 1, c: 1 });
    expect(sheet.getRange()).toEqual([
      { r: 1, c: 1 },
      { r: 5, c: 1 },
    ]);

    // From the moving end (A5) the next edge is the next block's start.
    expect(await sheet.resizeRangeToEdge('down')).toBe(true);
    expect(sheet.getRange()).toEqual([
      { r: 1, c: 1 },
      { r: 8, c: 1 },
    ]);
  });

  it('shrinks back toward the anchor', async () => {
    const sheet = await sheetWithColumn();
    sheet.selectStart({ r: 1, c: 1 });
    sheet.selectEnd({ r: 5, c: 1 });

    expect(await sheet.resizeRangeToEdge('up')).toBe(true);
    expect(sheet.getRange()).toBeUndefined();
    expect(sheet.getActiveCell()).toEqual({ r: 1, c: 1 });
  });
});

describe('moveToBoundary', () => {
  it('moves to the row start and the data end of the row', async () => {
    const sheet = new Sheet(new MemStore());
    await sheet.setData({ r: 1, c: 1 }, 'a');
    await sheet.setData({ r: 3, c: 4 }, 'd');
    sheet.selectStart({ r: 2, c: 2 });

    expect(await sheet.moveToBoundary('rowEnd')).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 2, c: 4 });

    expect(await sheet.moveToBoundary('rowStart')).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 2, c: 1 });
  });

  it('moves to A1 and to the last cell with data', async () => {
    const sheet = new Sheet(new MemStore());
    await sheet.setData({ r: 1, c: 1 }, 'a');
    await sheet.setData({ r: 3, c: 4 }, 'd');
    sheet.selectStart({ r: 2, c: 2 });

    expect(await sheet.moveToBoundary('sheetEnd')).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 3, c: 4 });

    expect(await sheet.moveToBoundary('sheetStart')).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 1, c: 1 });
    expect(await sheet.moveToBoundary('sheetStart')).toBe(false);
  });
});

describe('moveActiveCellRows', () => {
  it('moves by a page and clamps at the top', () => {
    const sheet = new Sheet(new MemStore());
    sheet.selectStart({ r: 3, c: 2 });

    expect(sheet.moveActiveCellRows(20)).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 23, c: 2 });

    expect(sheet.moveActiveCellRows(-50)).toBe(true);
    expect(sheet.getActiveCell()).toEqual({ r: 1, c: 2 });
    expect(sheet.moveActiveCellRows(-50)).toBe(false);
  });
});

describe('pasteValues', () => {
  it('pastes computed values, not formulas or formatting', async () => {
    const sheet = new Sheet(new MemStore());
    await sheet.setData({ r: 1, c: 1 }, '2');
    await sheet.setData({ r: 1, c: 2 }, '=A1*10');
    await sheet.setStyle({ r: 1, c: 2 }, { b: true });
    // The destination's own formatting survives.
    await sheet.setStyle({ r: 3, c: 2 }, { i: true });

    sheet.selectStart({ r: 1, c: 2 });
    const { text } = await sheet.copy();
    sheet.selectStart({ r: 3, c: 2 });
    await sheet.pasteValues({ text });

    const pasted = await sheet.getCell({ r: 3, c: 2 });
    expect(pasted?.f).toBeUndefined();
    expect(pasted?.v).toBe('20');
    expect(pasted?.s).toEqual({ i: true });
  });

  it('keeps a cut in place: values only moves nothing', async () => {
    const sheet = new Sheet(new MemStore());
    await sheet.setData({ r: 1, c: 1 }, 'x');
    sheet.selectStart({ r: 1, c: 1 });
    const { text } = await sheet.cut();
    sheet.selectStart({ r: 2, c: 1 });
    await sheet.pasteValues({ text });

    expect((await sheet.getCell({ r: 1, c: 1 }))?.v).toBe('x');
    expect((await sheet.getCell({ r: 2, c: 1 }))?.v).toBe('x');
  });

  it('writes external text that looks like a formula as text', async () => {
    const sheet = new Sheet(new MemStore());
    sheet.selectStart({ r: 1, c: 1 });
    await sheet.pasteValues({ text: '=1+1\t3' });

    expect(await sheet.getCell({ r: 1, c: 1 })).toEqual({ v: '=1+1' });
    expect((await sheet.getCell({ r: 1, c: 2 }))?.v).toBe('3');
  });
});
