import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFPage } from 'pdf-lib';
import { exportPdf } from '../../src/export/node-pdf.js';
import { footnoteReference } from '../../src/model/footnotes.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE, type Block, type Document } from '../../src/model/types.js';

const para = (text: string, style: Partial<Block['style']> = {}, more: Partial<Block> = {}): Block => ({
  id: text, type: 'paragraph', inlines: [{ text, style: {} }],
  style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0, ...style }, ...more,
});
const names = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

/** The words each page draws, hidden by a clip or not: what copying and searching find. */
async function textOfPages(doc: Document): Promise<string[][]> {
  const pages = new Map<PDFPage, string[]>();
  vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, text) {
    if (!pages.has(this)) pages.set(this, []);
    pages.get(this)!.push(text);
  });
  await exportPdf(doc, { sourcesOnly: true });
  return [...pages.values()];
}

afterEach(() => vi.restoreAllMocks());

describe('text of what is parted between pages', () => {
  it('has every line of a split row on one page only', async () => {
    const nested = createTableBlock(30, 1);
    names('nested', 30).forEach((name, i) => { nested.tableData!.rows[i].cells[0].blocks = [para(name)]; });
    const table = createTableBlock(1, 2);
    const [left, right] = table.tableData!.rows[0].cells;
    left.blocks = names('left', 90).map((name) => para(name));
    right.blocks = [
      ...names('item', 50).map((name) => para(name, {}, { type: 'list-item', listKind: 'ordered', listLevel: 0 })),
      nested,
    ];
    const pages = await textOfPages({ blocks: [table] });
    expect(pages.length).toBeGreaterThan(1);
    const all = pages.flat();
    const markers = names('', 50).map((n) => `${Number(n) + 1}.`);
    expect(all.sort()).toEqual([...names('left', 90), ...names('item', 50), ...names('nested', 30), ...markers].sort());
  });

  it('has a line the page break cuts through on both', async () => {
    const table = createTableBlock(1, 2);
    const [left, right] = table.tableData!.rows[0].cells;
    // No height below that of a page parts both cells between lines.
    left.blocks = names('left', 4).map((name) => para(name, { lineHeightPt: 300 }));
    right.blocks = names('right', 3).map((name) => para(name, { lineHeightPt: 450 }));
    const pages = await textOfPages({ blocks: [table] });
    const count = (name: string) => pages.filter((page) => page.includes(name)).length;
    expect([...names('left', 4), ...names('right', 3)].map(count)).toContain(2);
    expect([...names('left', 4), ...names('right', 3)].map(count)).not.toContain(0);
    expect(count('left0')).toBe(1);
  });

  it('has every line of a parted footnote on one page only', async () => {
    const pages = await textOfPages({
      blocks: [{ ...para('body'), inlines: [{ text: 'body', style: {} }, footnoteReference('n')] }],
      footnotes: { notes: [{ id: 'n', blocks: names('note', 90).map((name) => para(name)) }] },
    });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat().filter((text) => text.startsWith('note')).sort()).toEqual(names('note', 90).sort());
  });
});
