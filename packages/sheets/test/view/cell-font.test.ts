// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cellCanvasFont, setCellFontResolver } from '../../src/view/cell-font';
import { CellInput } from '../../src/view/cellinput';

afterEach(() => setCellFontResolver());

describe('cellCanvasFont', () => {
  it('draws an unset cell exactly as before', () => {
    expect(cellCanvasFont()).toBe('13px Arial');
    expect(cellCanvasFont({ b: true, i: true })).toBe('bold italic 13px Arial');
    expect(cellCanvasFont({ ff: 'Arial', fs: 10 })).toBe('13px Arial');
  });

  it('uses the family and size, and survives stored junk', () => {
    expect(cellCanvasFont({ ff: 'Open Sans', fs: 20, b: true })).toBe(
      'bold 26px "Open Sans", Arial, sans-serif',
    );
    const junk = { ff: 5, fs: 'big' } as unknown as { ff: string; fs: number };
    expect(cellCanvasFont(junk)).toBe('13px Arial');
  });

  it('asks a resolver set later about families already drawn', () => {
    cellCanvasFont({ ff: 'Calibri' });
    setCellFontResolver((family) => `'${family}', 'Carlito'`);
    expect(cellCanvasFont({ ff: 'Calibri' })).toBe("13px 'Calibri', 'Carlito'");
  });
});

describe('CellInput font', () => {
  it('takes the font of the cell, at the zoom, and gives it back', () => {
    const editor = new CellInput('light');
    const { style } = editor.getInput();
    const before = [style.fontFamily, style.fontSize, style.lineHeight];

    editor.applyStyle({ ff: 'Lato', fs: 20 });
    editor.setZoom(2);
    expect(style.fontFamily).toContain('Lato');
    expect(style.fontSize).toBe('52px');
    // 26px of text and the 6.5px every line has around it.
    expect(style.lineHeight).toBe('1.25');

    editor.setZoom(1);
    editor.applyStyle(undefined);
    expect([style.fontFamily, style.fontSize, style.lineHeight]).toEqual(before);
    editor.cleanup();
  });
});
