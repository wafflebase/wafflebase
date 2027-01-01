import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { hangulForWord } from '../../src/export/docx-hangul.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE, type Block, type BlockStyle, type InlineStyle, type TableData } from '../../src/model/types.js';

const authored = { authoredMarginTop: true, authoredMarginBottom: true, authoredLineHeight: true };

/** A paragraph as the Hangul import leaves it: 10 pt at 160 %. */
const para = (text: string, style: Partial<BlockStyle> = {}, inline: InlineStyle = {}): Block => ({
  id: 'p', type: 'paragraph', inlines: [{ text, style: { fontFamily: '돋움체', fontSize: 10, ...inline } }],
  style: { ...DEFAULT_BLOCK_STYLE, ...authored, hangulWidths: true, lineHeight: 1.6 / 1.15, marginTop: 0, marginBottom: 0, ...style },
});

/** A table of one cell, `height` px high, as the Hangul import leaves it. */
function table(cell: Block[], height: number, style: Partial<BlockStyle> = {}, data: Partial<TableData> = {}): Block {
  const block = createTableBlock(1, 1);
  Object.assign(block.style, authored, { marginTop: 0, marginBottom: 0 }, style);
  Object.assign(block.tableData!, { cellLayout: 'hwp', rowHeights: [height], columnWidths: [1] }, data);
  Object.assign(block.tableData!.rows[0].cells[0], { blocks: cell });
  Object.assign(block.tableData!.rows[0].cells[0].style, { padding: 2, paddingY: 2 });
  return block;
}

const cellOf = (block: Block) => block.tableData!.rows[0].cells[0];
const PX = 96 / 72;

describe('hangulForWord', () => {
  it('gives lines the pitch Hangul has, whatever font Word sets them in', () => {
    const [block] = hangulForWord({ blocks: [para('가나다')] }).blocks;
    // 돋움체 has a single line of 1.15 em here.
    expect(block.style.lineHeightPt).toBeCloseTo(16, 0);
  });

  it('leaves a picture the room it needs', () => {
    const block = para('');
    block.inlines = [{ text: '\uFFFC', style: { image: { src: 'x', width: 90, height: 90 } } }];
    const { style } = hangulForWord({ blocks: [block] }).blocks[0];
    expect(style.lineHeightPt).toBeUndefined();
    expect(style.minLineHeightPt).toBeGreaterThan(0);
  });

  it('takes the space under the last line from a cell that has no room for it', () => {
    const low = cellOf(hangulForWord({ blocks: [table([para('가나다')], 19)] }).blocks[0]);
    const needed = low.blocks[0].style.lineHeightPt! * PX + 2 * low.style.paddingY!;
    expect(needed).toBeLessThanOrEqual(19);
    // Not lower than the text itself.
    expect(low.blocks[0].style.lineHeightPt).toBeGreaterThanOrEqual(9.5);
    const high = cellOf(hangulForWord({ blocks: [table([para('가나다')], 60)] }).blocks[0]);
    expect(high.blocks[0].style.lineHeightPt).toBeCloseTo(16, 0);
    expect(high.style.paddingY).toBe(2);
  });

  it('spreads that over the lines of the paragraph', () => {
    const blocks = [para('가나다\n라마바')];
    // Two lines in Hangul: one pitch and the size of the text.
    const height = (16 + 10) * PX + 4 + 1;
    const cell = cellOf(hangulForWord({ blocks: [table(blocks, height)] }).blocks[0]);
    expect(2 * cell.blocks[0].style.lineHeightPt! * PX).toBeLessThanOrEqual(height - 4);
    expect(cell.blocks[0].style.lineHeightPt).toBeGreaterThan(12);
  });

  it('keeps an indent wider than its cell inside it', () => {
    // 60 px of hanging indent in 80 px.
    const pageSetup = { paperSize: { name: 'A4', width: 232, height: 1123 }, orientation: 'portrait' as const, margins: { top: 76, bottom: 38, left: 76, right: 76 } };
    const inner = [para('가격공시\n위원회', { marginLeft: 60, textIndent: -60 })];
    const [block] = hangulForWord({ blocks: [table(inner, 60)], pageSetup }).blocks;
    expect(cellOf(block).blocks[0].style).toMatchObject({ marginLeft: 0, textIndent: 0 });
  });

  it('sets the letters closer where Hangul keeps a text on one line', () => {
    const pageSetup = { paperSize: { name: 'A4', width: 252, height: 1123 }, orientation: 'portrait' as const, margins: { top: 76, bottom: 38, left: 76, right: 76 } };
    const spacing = (oneLine?: boolean) => cellOf(hangulForWord({
      blocks: [table([para('가나다라마바사아', { oneLine })], 30)], pageSetup,
    }).blocks[0]).blocks[0].inlines[0].style.letterSpacing;
    // 80 pt of text in 72 pt.
    expect(spacing(true)).toBeCloseTo(-1, 1);
    expect(spacing()).toBeUndefined();
  });

  it('puts the margins of a table on the paragraphs beside it', () => {
    const { blocks } = hangulForWord({ blocks: [para('위', { marginBottom: 3 }), table([para('')], 40, { marginTop: 5, marginBottom: 7 }), para('아래')] });
    expect(blocks[0].style.marginBottom).toBe(8);
    expect(blocks[1].style).toMatchObject({ marginTop: 0, marginBottom: 0 });
    expect(blocks[2].style.marginTop).toBe(7);
  });

  it('does not let what is empty under a table open a page', () => {
    const full = () => table([para('')], 900, { marginBottom: 20 });
    // The export writes a line of 1 pt after a table that ends the body.
    expect(hangulForWord({ blocks: [full(), para('')] }).blocks.map((b) => b.type)).toEqual(['table']);
    const pageBreak: Block = { ...para(''), type: 'page-break', inlines: [] };
    const { blocks } = hangulForWord({ blocks: [full(), para(''), pageBreak, para('나')] });
    expect(blocks[1].style).toMatchObject({ lineHeightPt: 1, marginTop: 0, marginBottom: 0 });
  });

  it('keeps an empty paragraph under a table that turns the paper', () => {
    const { blocks } = hangulForWord({ blocks: [table([para('')], 900), para('', { pageOrientation: 'landscape' })] });
    expect(blocks[1]?.style.pageOrientation).toBe('landscape');
  });

  it('keeps the least height the lines of a paragraph ask for', () => {
    const [block] = hangulForWord({ blocks: [para('가나다', { minLineHeightPt: 20 })] }).blocks;
    expect(block.style.lineHeightPt).toBe(20);
  });

  it('counts the lines of a word wider than its cell', () => {
    const pageSetup = { paperSize: { name: 'A4', width: 256, height: 1123 }, orientation: 'portrait' as const, margins: { top: 76, bottom: 38, left: 76, right: 76 } };
    // Two lines of 10 pt in 100 px, in a row with room for one.
    const [block] = hangulForWord({ blocks: [table([para('가나다라마바사아자차')], 30)], pageSetup }).blocks;
    expect(cellOf(block).blocks[0].style.lineHeightPt).toBeLessThan(14);
  });

  it('knows that a hanging indent leaves the first line more room', () => {
    const pageSetup = { paperSize: { name: 'A4', width: 256, height: 1123 }, orientation: 'portrait' as const, margins: { top: 76, bottom: 38, left: 76, right: 76 } };
    const pitch = (style: Partial<BlockStyle>) =>
      cellOf(hangulForWord({ blocks: [table([para('가나다라마바사', style)], 30)], pageSetup }).blocks[0]).blocks[0].style.lineHeightPt;
    // 93 px of text in 100 px, of which later lines have 60.
    expect(pitch({ marginLeft: 40, textIndent: -40 })).toBe(pitch({}));
  });

  it('makes room for a table that Hangul lets run into the bottom margin', () => {
    const pageSetup = {
      paperSize: { name: 'A4', width: 794, height: 1123 }, orientation: 'portrait' as const,
      margins: { top: 76, bottom: 38, left: 76, right: 76 },
    };
    const bottom = (height: number) => hangulForWord({
      blocks: [table([para('')], height, {}, { keepTogether: true })], pageSetup,
    }).pageSetup!.margins.bottom;
    expect(bottom(1015)).toBeCloseTo(1123 - 76 - 1015 - 8);
    expect(bottom(600)).toBe(38);
    expect(bottom(2000)).toBe(38);
  });

  it('lets the last line of a page go as far under its end as Hangul does', () => {
    const { pageSetup } = hangulForWord({ blocks: [para('가나다 '.repeat(100), { spacingOverflow: true })], pageSetup: {
      paperSize: { name: 'A4', width: 794, height: 1123 }, orientation: 'portrait',
      margins: { top: 76, bottom: 57, left: 76, right: 76 },
    } });
    // The 6 pt between lines of 10 pt that are 16 pt apart.
    expect(pageSetup!.margins.bottom).toBeCloseTo(57 - 8, 0);
  });

  it('keeps a header and a footer from pushing the text, as they do not in Hangul', () => {
    const doc = hangulForWord({
      blocks: [para('')],
      header: { blocks: [para('가'), para('나'), para('다')], marginFromEdge: 38 },
      footer: { blocks: [para('가')], marginFromEdge: 20 },
      pageSetup: {
        paperSize: { name: 'A4', width: 794, height: 1123 }, orientation: 'portrait',
        margins: { top: 76, bottom: 57, left: 76, right: 76 },
      },
    });
    // Three lines of 16 pt.
    expect(doc.header!.marginFromEdge).toBeCloseTo(76 - 64, 0);
    expect(doc.footer!.marginFromEdge).toBe(20);
  });

  it('gives a page break no line that a full page has no room for', async () => {
    const pageBreak: Block = { ...para(''), type: 'page-break', inlines: [] };
    const blob = await DocxExporter.export({ blocks: [para('가'), pageBreak, para('나')] });
    const xml = await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(xml).toMatch(/w:line="20" w:lineRule="exact"\/><\/w:pPr><w:r><w:br w:type="page"\/>/);
  });

  it('leaves other documents as they are', () => {
    const block = para('가나다', { hangulWidths: undefined });
    const plain = createTableBlock(1, 1);
    expect(hangulForWord({ blocks: [block, plain] }).blocks).toEqual([block, plain]);
  });
});
