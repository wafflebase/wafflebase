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
/** The pitch of a paragraph, exact or least. */
const pitchOf = ({ style }: Block) => (style.lineHeightPt ?? style.minLineHeightPt)!;

/** `word/<part>.xml` of the file `blocks` come out as. */
async function partOf(blocks: Block[], part = 'document'): Promise<string> {
  const blob = await DocxExporter.export({ blocks });
  return (await JSZip.loadAsync(await blob.arrayBuffer())).file(`word/${part}.xml`)?.async('string') ?? '';
}

describe('hangulForWord', () => {
  it('gives lines the pitch Hangul has, whatever font Word sets them in', () => {
    const [block] = hangulForWord({ blocks: [para('가나다')] }).blocks;
    // 돋움체 has a single line of 1.15 em here.
    expect(pitchOf(block)).toBeCloseTo(16, 0);
  });

  it('lets a line grow with its text where the pitch is no lower than the line Word has for the face', () => {
    const exact = (style: Partial<BlockStyle>, inline: InlineStyle = {}, text = '가나 (A4) ㎡ ①') =>
      hangulForWord({ blocks: [para(text, style, inline)] }).blocks[0].style.lineHeightPt !== undefined;
    const pitch = (pt: number) => ({ minLineHeightPt: pt, lineHeight: 1 / 1.15 });
    // 1.30 em for the faces of Windows, 1.73 for 맑은 고딕.
    expect(exact(pitch(13))).toBe(false);
    expect(exact(pitch(12.9))).toBe(true);
    expect(exact(pitch(17), { fontFamily: '맑은 고딕' })).toBe(true);
    expect(exact(pitch(17.5), { fontFamily: '맑은 고딕' })).toBe(false);
    // Word puts a face of its own in place of one it does not have.
    expect(exact(pitch(17), { fontFamily: '나눔고딕' })).toBe(true);
    // Hangul in a run of a Latin face is set in Noto Sans KR.
    expect(exact(pitch(16), { fontFamily: 'Arial' }, 'A4')).toBe(false);
    expect(exact(pitch(16), { fontFamily: 'Arial' }, '가')).toBe(true);
    // No Korean face has these, so Word takes them from a face we do not know.
    expect(exact(pitch(16), {}, '➔ 가')).toBe(true);
    // Sizes are written in half points: 10.3 as 10.5, and 0.1 as none, which is the 11 pt of the style.
    expect(exact(pitch(13.5), { fontSize: 10.3 })).toBe(true);
    expect(exact({}, { fontSize: 0.1 }, '')).toBe(true);
    // The paragraph mark is part of the last line.
    expect(exact({ ...pitch(16), markFontSize: 14 })).toBe(true);
    // Text pasted from elsewhere into a cell of Hangul's.
    expect(cellOf(hangulForWord({ blocks: [table([para('가', { hangulWidths: undefined })], 60)] }).blocks[0]).blocks[0].style.lineHeightPt).toBeGreaterThan(0);
  });

  it('writes the size of the text to the mark of a line that may grow', async () => {
    const mark = /<w:pPr>.*?w:line="160" w:lineRule="atLeast"\/><w:rPr><w:rFonts w:ascii="돋움체"[^>]*\/><w:sz w:val="10"\/><w:szCs w:val="10"\/><\/w:rPr><\/w:pPr>/;
    // 11 pt of Arial, the style of the file, would be higher than 8 pt.
    expect(await partOf([para('가나다', {}, { fontSize: 5 })])).toMatch(mark);
  });

  it('writes the stops a tab has before the hanging indent, where Word would go on to that', async () => {
    const tabs = async (style: Partial<BlockStyle>, text = '가\t나') =>
      [...(await partOf([para(text, { marginLeft: 200, textIndent: -200, ...style })])).matchAll(/<w:tab w:val="(\w+)" w:pos="(\d+)"\/>/g)].map(([, align, pos]) => `${align} ${pos}`);
    // Every 40 pt.
    expect(await tabs({ defaultTab: 160 / 3 })).toEqual(['left 800', 'left 1600', 'left 2400']);
    expect(await tabs({ defaultTab: 160 / 3, tabStops: [{ pos: 60, align: 'left' }] })).toEqual(['left 900', 'left 1600', 'left 2400']);
    // A stop of the author's past the indent is the next one.
    expect(await tabs({ defaultTab: 160 / 3, tabStops: [{ pos: 300, align: 'right' }] })).toEqual(['right 4500']);
    expect(await tabs({ defaultTab: 160 / 3 }, '가나')).toEqual([]);
    expect(await tabs({ defaultTab: 160 / 3, hangulWidths: false })).toEqual([]);
  });

  it('turns the stop at the hanging indent off where nothing else needs it', async () => {
    const hanging = (hangulWidths: boolean) => para('가\t나', { marginLeft: 200, textIndent: -200, defaultTab: 160 / 3, hangulWidths });
    const off = '<w:compat><w:noTabHangInd/></w:compat>';
    expect(await partOf([table([hanging(true)], 40)], 'settings')).toContain(off);
    expect(await partOf([hanging(true), hanging(false)], 'settings')).not.toContain('noTabHangInd');
    const ownStop = hanging(false);
    ownStop.style.tabStops = [{ pos: 200, align: 'left' }];
    expect(await partOf([hanging(true), ownStop], 'settings')).toContain(off);
    expect(await partOf([hanging(true), { ...para('다'), type: 'list-item', listKind: 'unordered' }], 'settings')).not.toContain('noTabHangInd');
    expect(await partOf([para('가\t나', { defaultTab: 160 / 3 })], 'settings')).not.toContain('noTabHangInd');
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
    expect(pitchOf(high.blocks[0])).toBeCloseTo(16, 0);
    expect(high.style.paddingY).toBe(2);
  });

  it('spreads that over the lines of the paragraph', () => {
    const blocks = [para('가나다\n라마바')];
    // Two lines in Hangul: one pitch and the size of the text.
    const height = (16 + 10) * PX + 4 + 1;
    const cell = cellOf(hangulForWord({ blocks: [table(blocks, height)] }).blocks[0]);
    expect(2 * pitchOf(cell.blocks[0]) * PX).toBeLessThanOrEqual(height - 4);
    expect(pitchOf(cell.blocks[0])).toBeGreaterThan(12);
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
    expect(pitchOf(block)).toBe(20);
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
