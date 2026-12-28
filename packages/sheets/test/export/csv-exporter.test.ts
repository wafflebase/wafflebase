import { describe, expect, it, vi } from 'vitest';
import {
  createWorksheet,
  exportWorksheetCsv,
  parseRef,
  toSref,
  writeWorksheetCell,
  type Cell,
  type Worksheet,
} from '../../src';

function sheet(
  cells: Record<string, Cell>,
  overrides: Partial<Worksheet> = {},
): Worksheet {
  const ws = createWorksheet(overrides);
  for (const [sref, cell] of Object.entries(cells)) {
    writeWorksheetCell(ws, parseRef(sref), cell);
  }
  return ws;
}

async function csv(ws: Worksheet): Promise<string> {
  const text = await exportWorksheetCsv(ws, { locale: 'en-US' });
  expect(text.startsWith('\ufeff')).toBe(true);
  return text.slice(1);
}

describe('exportWorksheetCsv', () => {
  it('writes a line per row, from A1 to the last value', async () => {
    const ws = sheet({
      B1: { v: '이름' },
      A3: { v: 'x' },
      D3: { s: { b: true } },
    });
    expect(await csv(ws)).toBe(',이름\r\n,\r\nx,\r\n');
    expect(await csv(sheet({}))).toBe('');
  });

  it('writes values as displayed', async () => {
    const ws = sheet(
      {
        A1: { v: '1234.5' },
        B1: { v: '0.5', s: { nf: 'percent', dp: 0 } },
        C1: { f: '=1+1', v: '2' },
        D1: { v: '2024-01-15', s: { nf: 'datetime' } },
      },
      { colStyles: { '1': { nf: 'currency', cu: 'USD' } } },
    );
    expect(await csv(ws)).toBe('"$1,234.50",50%,2,2024-01-15 00:00:00\r\n');
  });

  it('quotes per RFC 4180', async () => {
    const ws = sheet({
      A1: { v: 'a,b' },
      B1: { v: 'say "hi"' },
      C1: { v: 'two\nlines' },
      D1: { v: 'cr\rhere' },
      E1: { v: ' padded ' },
    });
    expect(await csv(ws)).toBe(
      '"a,b","say ""hi""","two\nlines","cr\rhere", padded \r\n',
    );
  });

  it('defuses formulas but not negative numbers', async () => {
    const ws = sheet({
      A1: { v: '=HYPERLINK("http://evil")' },
      B1: { v: ' @SUM(A1)' },
      C1: { v: '-5' },
      D1: { v: '-1234.5', s: { nf: 'currency', cu: 'USD' } },
      E1: { v: '-cmd' },
      F1: { v: '+82-10' },
    });
    expect(await csv(ws)).toBe(
      `"'=HYPERLINK(""http://evil"")",' @SUM(A1),-5,"-$1,234.50",'-cmd,'+82-10\r\n`,
    );
  });

  it('leaves out values hidden under a merge', async () => {
    const ws = sheet(
      { A1: { v: 'a' }, B1: { v: 'stale' }, C1: { v: 'c' } },
      { merges: { A1: { rs: 1, cs: 2 } } },
    );
    expect(await csv(ws)).toBe('a,,c\r\n');
  });

  it('lets the page paint inside a wide row', async () => {
    const cells = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [toSref({ r: 1, c: i + 1 }), { v: 'x' }]),
    );
    // Every look at the clock finds a slice used up.
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 100));
    const seen: number[] = [];
    try {
      await exportWorksheetCsv(sheet(cells), { onProgress: (done) => seen.push(done) });
    } finally {
      clock.mockRestore();
    }
    expect(seen).toContain(25);
    expect(Math.max(...seen)).toBe(50);
  });

  it('does not pad rows when one value is far away', async () => {
    const ws = sheet({ A1: { v: '1' }, ZZ100000: { v: '2' } });
    const text = await csv(ws);
    expect(text.split('\r\n')).toHaveLength(100001);
    expect(text.length).toBeLessThan(250_000);
  });
});
