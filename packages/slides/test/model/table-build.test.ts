import { describe, expect, it } from 'vitest';
import { buildTableElement } from '../../src/model/table-build';

describe('buildTableElement', () => {
  it('builds a header-styled table keeping the frame-sync invariant', () => {
    const t = buildTableElement({
      x: 100,
      y: 200,
      width: 1200,
      rows: [['Plan', 'Price'], ['Free', '$0'], ['Pro']],
      columnWeights: [2, 1],
      cellFills: [{ row: 2, col: 1, fill: { kind: 'srgb', value: '#FFEEEE' } }],
    });
    expect(t.type).toBe('table');
    expect(t.data.columnWidths).toEqual([800, 400]);
    expect(t.frame.w).toBe(1200);
    expect(t.frame.h).toBeCloseTo(t.data.rows.reduce((a, r) => a + r.height, 0));
    const [head, , last] = t.data.rows;
    expect(head.cells[0].style.fill).toEqual({ kind: 'role', role: 'accent1' });
    expect(head.cells[0].body.blocks[0].inlines[0].style.bold).toBe(true);
    expect(t.data.rows[1].cells[0].style.fill).toBeUndefined();
    expect(last.cells).toHaveLength(2);
    expect(last.cells[1].style.fill).toEqual({ kind: 'srgb', value: '#FFEEEE' });
    expect(last.cells[1].body.blocks[0].inlines[0].text).toBe('');
  });

  it('reads cell text as plain lines by default', () => {
    const t = buildTableElement({ x: 0, y: 0, width: 600, header: false, rows: [['**a**\n\nb']] });
    expect(t.data.rows[0].cells[0].body.blocks.map((b) => b.inlines[0].text)).toEqual([
      '**a**',
      '',
      'b',
    ]);
  });

  it('stretches rows to a requested height and reads cells with a given reader', () => {
    const t = buildTableElement(
      { x: 0, y: 0, width: 600, height: 600, header: false, rows: [['a'], ['b']] },
      (text, base) => [
        {
          id: `cell-${text}`,
          type: 'paragraph',
          inlines: [{ text: text.toUpperCase(), style: { ...base.inline, bold: true } }],
          style: { ...base.block },
        },
      ],
    );
    expect(t.frame.h).toBeCloseTo(600);
    expect(t.data.rows[0].cells[0].style.fill).toBeUndefined();
    expect(t.data.rows[0].cells[0].body.blocks[0].inlines[0]).toMatchObject({
      text: 'A',
      style: { bold: true, fontSize: 18 },
    });
  });

  it('grows a row for wrapped text', () => {
    const short = buildTableElement({ x: 0, y: 0, width: 300, rows: [['x']] });
    const long = buildTableElement({ x: 0, y: 0, width: 300, rows: [['x '.repeat(80)]] });
    expect(long.frame.h).toBeGreaterThan(short.frame.h * 2);
  });
});
