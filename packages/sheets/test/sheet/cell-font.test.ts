// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  normalizeCellFontFamily,
  normalizeCellFontSize,
} from '../../src/model/core/cell-font';
import { html2grid } from '../../src/model/worksheet/grids';
import { Sheet } from '../../src/model/worksheet/sheet';
import { MemStore } from '../../src/store/memory';
import type { Range } from '../../src/model/core/types';

const select = (sheet: Sheet, [start, end]: Range) => {
  sheet.selectStart(start);
  sheet.selectEnd(end);
};
const cell = (r: number, c = 1): Range => [
  { r, c },
  { r, c },
];

describe('font values', () => {
  it('bounds sizes and drops what is not one', () => {
    expect(normalizeCellFontSize(10.5)).toBe(10.5);
    expect(normalizeCellFontSize(10.3)).toBe(10.5);
    expect(normalizeCellFontSize(0.1)).toBe(1);
    expect(normalizeCellFontSize(1e9)).toBe(400);
    for (const bad of [0, -4, NaN, Infinity, '12', null, undefined]) {
      expect(normalizeCellFontSize(bad)).toBeUndefined();
    }
  });

  it('keeps one family name, without what could leave a font string', () => {
    expect(normalizeCellFontFamily(' 맑은 고딕 ')).toBe('맑은 고딕');
    expect(normalizeCellFontFamily('"Open Sans", Arial')).toBe('Open Sans');
    expect(normalizeCellFontFamily('a"; color: red}')).toBe('a color: red');
    expect(normalizeCellFontFamily('""')).toBeUndefined();
    expect(normalizeCellFontFamily(12)).toBeUndefined();
    expect(normalizeCellFontFamily('x'.repeat(500))).toHaveLength(100);
  });
});

describe('Sheet fonts', () => {
  it('merges through every layer and looks sizes up the same way', async () => {
    const sheet = new Sheet(new MemStore());
    expect(sheet.getFontSizeLookup()).toBeUndefined();

    sheet.selectAllCells();
    await sheet.setRangeStyle({ fs: 11, ff: 'Lato' });
    sheet.selectColumn(1);
    await sheet.setRangeStyle({ fs: 12 });
    sheet.selectRow(2);
    await sheet.setRangeStyle({ fs: 14 });
    select(sheet, [
      { r: 3, c: 1 },
      { r: 200, c: 1 },
    ]);
    await sheet.setRangeStyle({ fs: 16 });
    select(sheet, cell(4));
    await sheet.setRangeStyle({ fs: 18 });
    await sheet.setStyle({ r: 5, c: 1 }, { fs: 20 });

    for (const [r, c, fs] of [
      [1, 2, 11],
      [1, 1, 12],
      [2, 1, 14],
      [3, 1, 16],
      [4, 1, 18],
      [5, 1, 20],
    ]) {
      const own = (await sheet.getCell({ r, c }))?.s;
      const style = await sheet.getStyle({ r, c });
      expect(style).toMatchObject({ fs, ff: 'Lato' });
      expect(sheet.getFontSizeLookup()?.(r, c, own)).toBe(fs);
    }
  });

  it('sees a patch that is rewritten in place', async () => {
    const sheet = new Sheet(new MemStore());
    select(sheet, cell(1));
    await sheet.setRangeStyle({ fs: 20 });
    expect(sheet.getFontSizeLookup()?.(1, 1)).toBe(20);
    await sheet.setRangeStyle({ fs: 30 });
    expect(sheet.getFontSizeLookup()?.(1, 1)).toBe(30);
  });

  it('refuses a size that is not one, on ranges and on columns', async () => {
    const sheet = new Sheet(new MemStore());
    select(sheet, cell(1));
    await sheet.setRangeStyle({ fs: NaN });
    expect(await sheet.getStyle({ r: 1, c: 1 })).toBeUndefined();
    sheet.selectColumn(2);
    await sheet.setRangeStyle({ fs: 9999 });
    expect(await sheet.getStyle({ r: 1, c: 2 })).toEqual({ fs: 400 });
  });

  it('stores nothing for the default font', async () => {
    const sheet = new Sheet(new MemStore());
    select(sheet, cell(1));
    await sheet.setRangeStyle({ fs: 24, ff: 'Lato' });
    await sheet.setRangeStyle({ fs: 10, ff: 'Arial' });
    expect(sheet.getRangeStyles()).toEqual([]);
  });

  it('clears to the default over a styled column', async () => {
    const sheet = new Sheet(new MemStore());
    sheet.selectColumn(1);
    await sheet.setRangeStyle({ fs: 24, ff: 'Lato' });
    select(sheet, cell(1));
    await sheet.resetRangeStyleToDefault();
    expect(await sheet.getStyle({ r: 1, c: 1 })).toMatchObject({
      fs: 10,
      ff: 'Arial',
    });
  });

  it('copies and pastes', async () => {
    const sheet = new Sheet(new MemStore());
    await sheet.setData({ r: 1, c: 1 }, 'x');
    select(sheet, cell(1));
    await sheet.setRangeStyle({ fs: 24, ff: 'Lato' });
    const { text } = await sheet.copy();
    select(sheet, cell(5));
    await sheet.paste({ text });
    expect(await sheet.getStyle({ r: 5, c: 1 })).toEqual({
      fs: 24,
      ff: 'Lato',
    });
  });

  it('reads fonts from pasted HTML, but not the default one', () => {
    const grid = html2grid(
      `<table><tr>
        <td style="font-family:docs-Roboto;font-size:24pt">a</td>
        <td style="font-family:Arial;font-size:10pt">b</td>
        <td style="font-size:16px">c</td></tr></table>`,
      { r: 1, c: 1 },
    );
    expect(grid.get('A1')?.s).toEqual({ ff: 'Roboto', fs: 24 });
    expect(grid.get('B1')?.s).toBeUndefined();
    expect(grid.get('C1')?.s).toEqual({ fs: 12 });
  });
});
