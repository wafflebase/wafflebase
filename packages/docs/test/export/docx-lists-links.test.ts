// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { listMarkerText, listMarkerX, blockTextIndents } from '../../src/model/list-geometry.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, generateBlockId, type Block, type BlockMarker, type Document, type InlineStyle, type TableCell,
} from '../../src/model/types.js';
import { computeListCounters } from '../../src/view/layout.js';

const readBlob = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as ArrayBuffer);
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

const para = (text: string, style: InlineStyle = {}): Block => ({
  id: generateBlockId(), type: 'paragraph', inlines: [{ text, style }], style: { ...DEFAULT_BLOCK_STYLE },
});
const item = (text: string, listKind: 'ordered' | 'unordered', listLevel = 0, marker?: BlockMarker, style = {}): Block => ({
  ...para(text), type: 'list-item', listKind, listLevel, ...(marker && { marker }), style: { ...DEFAULT_BLOCK_STYLE, ...style },
});

async function roundTrip(doc: Document) {
  const buffer = await readBlob(await DocxExporter.export(doc));
  const zip = await JSZip.loadAsync(buffer);
  const part = async (name: string) => (await zip.file(name)?.async('string')) ?? '';
  return { doc: await DocxImporter.import(buffer), part };
}

/** What a reader sees in front of each paragraph. */
function labels(blocks: Block[]): string[] {
  const counters = computeListCounters(blocks);
  return blocks.map((b) => (b.type === 'list-item' ? listMarkerText(b, counters.get(b.id)) : ''));
}

describe('lists in a DOCX export', () => {
  it('keeps kind, level and label of built-in lists', async () => {
    const blocks = [
      item('a', 'ordered'), item('b', 'ordered', 1), item('c', 'ordered', 2), item('d', 'ordered', 1), item('e', 'ordered'), item('f', 'ordered', 1),
      item('g', 'unordered'), item('h', 'unordered', 1), item('i', 'unordered', 2),
    ];
    const back = (await roundTrip({ blocks })).doc.blocks;
    expect(back.map((b) => [b.type, b.listKind, b.listLevel])).toEqual(blocks.map((b) => [b.type, b.listKind, b.listLevel]));
    expect(labels(back)).toEqual(['1.', 'a.', 'i.', 'b.', '2.', 'a.', '●', '○', '■']);
  });

  it('starts over where the editor does', async () => {
    const blocks = [item('a', 'ordered'), item('b', 'ordered'), para('x'), item('c', 'ordered'), item('y', 'unordered'), item('d', 'ordered')];
    const { doc, part } = await roundTrip({ blocks });
    expect(labels(doc.blocks)).toEqual(labels(blocks));
    // One look, however many lists show it.
    const numbering = await part('word/numbering.xml');
    expect(numbering.match(/<w:abstractNum /g)).toHaveLength(2);
    expect(numbering.lastIndexOf('</w:abstractNum>')).toBeLessThan(numbering.indexOf('<w:num '));
  });

  it('keeps number schemes, starts and what a sub-item does not restart', async () => {
    const upper = { numbering: 'romanUcPeriod' };
    const blocks = [
      item('a', 'ordered', 0, upper), item('s', 'unordered', 1), item('b', 'ordered', 0, upper), para('x'),
      item('c', 'ordered', 0, { numbering: 'arabicParenBoth', startAt: 4 }), item('d', 'ordered', 0, { numbering: 'arabicParenBoth', startAt: 4 }),
      item('e', 'ordered', 0, { numbering: 'circleNumDbPlain' }),
    ];
    expect(labels(blocks)).toEqual(['I.', '○', 'II.', '', '(4)', '(5)', '①']);
    expect(labels((await roundTrip({ blocks })).doc.blocks)).toEqual(labels(blocks));
  });

  it('keeps the look of a marker, and its place', async () => {
    const blocks = [
      item('a', 'unordered', 0, { char: '§', fontFamily: 'Wingdings', fontSize: 14, color: '#FF0000', marginLevel: 0 }, { marginLeft: 48, textIndent: -24 }),
      item('b', 'ordered', 1),
      item('c', 'ordered', 0, { numbering: 'arabicPeriod', marginLevel: 0 }, { marginLeft: 0, textIndent: 0 }),
    ];
    const back = (await roundTrip({ blocks })).doc.blocks;
    expect(back[0].marker).toMatchObject({ char: '§', fontFamily: 'Wingdings', fontSize: 14, color: '#FF0000' });
    back.forEach((b, i) => {
      expect(listMarkerX(b)).toBeCloseTo(listMarkerX(blocks[i]), 0);
      expect(blockTextIndents(b).marginLeft).toBeCloseTo(blockTextIndents(blocks[i]).marginLeft, 0);
    });
  });

  it('counts the list of a cell on its own, in the numbers a cell shows', async () => {
    const table = createTableBlock(1, 2);
    const [left, right] = table.tableData!.rows[0].cells;
    left.blocks = [item('a', 'ordered'), item('b', 'ordered')];
    right.blocks = [item('c', 'ordered'), item('d', 'ordered', 1)];
    const { cells } = (await roundTrip({ blocks: [item('z', 'ordered'), table] })).doc.blocks[1].tableData!.rows[0];
    expect(cells.map((c) => labels(c.blocks))).toEqual([['1.', '2.'], ['1.', '1.']]);
  });

  it('numbers headers too, and writes no part without a list', async () => {
    const header = { blocks: [item('h', 'ordered')], marginFromEdge: 48 };
    expect((await roundTrip({ blocks: [para('x')], header })).doc.header!.blocks[0].listKind).toBe('ordered');
    const { part } = await roundTrip({ blocks: [para('x')] });
    expect(await part('word/numbering.xml')).toBe('');
    expect(await part('[Content_Types].xml')).not.toContain('numbering');
  });

  it('escapes the bullet and the font a document holds', async () => {
    const blocks = [item('a', 'unordered', 0, { char: '"/><x>\u0001', fontFamily: 'A"&<B' })];
    const { doc, part } = await roundTrip({ blocks });
    expect(await part('word/numbering.xml')).not.toContain('<x>');
    expect(doc.blocks[0].type).toBe('list-item');
  });
});

describe('links in a DOCX export', () => {
  it('keeps targets in body, cells and headers, one element for a run of one target', async () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [para('cell', { href: 'mailto:a@example.com' })];
    const body = para('one', { href: 'https://example.com/?a=1&b=2#c' });
    body.inlines.push({ text: 'two', style: { href: 'https://example.com/?a=1&b=2#c', bold: true } }, { text: 'three', style: {} });
    const { doc, part } = await roundTrip({
      blocks: [body, table], header: { blocks: [para('head', { href: 'https://example.com/h' })], marginFromEdge: 48 },
    });
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([
      ['one', 'https://example.com/?a=1&b=2#c'], ['two', 'https://example.com/?a=1&b=2#c'], ['three', undefined],
    ]);
    expect(doc.blocks[1].tableData!.rows[0].cells[0].blocks[0].inlines[0].style.href).toBe('mailto:a@example.com');
    expect(doc.header!.blocks[0].inlines[0].style.href).toBe('https://example.com/h');
    expect((await part('word/document.xml')).match(/<w:hyperlink /g)).toHaveLength(2);
    expect(await part('word/_rels/document.xml.rels')).toContain('TargetMode="External"');
  });

  it('leaves the text of a target it may not write', async () => {
    const { doc, part } = await roundTrip({ blocks: [para('x', { href: 'javascript:alert(1)' })] });
    expect(doc.blocks[0].inlines[0]).toMatchObject({ text: 'x' });
    expect(await part('word/_rels/document.xml.rels')).not.toContain('javascript');
  });
});

describe('cells and spacing in a DOCX export', () => {
  const cell = (text: string, span: Partial<TableCell> = {}): TableCell => ({ blocks: [para(text)], style: {}, ...span });
  const covered = () => cell('', { colSpan: 0 });
  const table = (rows: TableCell[][]): Block => ({
    ...para(''), type: 'table', inlines: [],
    tableData: { rows: rows.map((cells) => ({ cells })), columnWidths: rows[0].map(() => 1 / rows[0].length) },
  });
  const shape = (block: Block) => block.tableData!.rows.map((r) => r.cells.map((c) => (c.colSpan === 0 ? '-'
    : `${c.blocks[0].inlines.map((i) => i.text).join('')}${c.colSpan ?? 1}x${c.rowSpan ?? 1}`)));

  it.each([0, 1, 2])('keeps what stands beside a cell merged both ways, %i columns in', async (at) => {
    const row = (name: string, merged: TableCell[]) => {
      const others = [cell(`${name}1`), cell(`${name}2`)];
      return [...others.slice(0, at), ...merged, ...others.slice(at)];
    };
    const block = table([
      row('a', [cell('M', { colSpan: 2, rowSpan: 3 }), covered()]), row('b', [covered(), covered()]), row('c', [covered(), covered()]),
      row('d', [cell('N', { colSpan: 2 }), covered()]),
    ]);
    const { doc, part } = await roundTrip({ blocks: [block] });
    expect(shape(doc.blocks[0])).toEqual(shape(block));
    // Word joins cells of the same width only.
    expect((await part('word/document.xml')).match(/<w:gridSpan w:val="2"\/><w:vMerge\/>/g)).toHaveLength(2);
    expect(await part('word/document.xml')).not.toContain('gridAfter');
  });

  it('keeps vertical alignment', async () => {
    const block = table([[
      cell('a', { style: { verticalAlign: 'middle' } }), cell('b', { style: { verticalAlign: 'bottom' } }), cell('c'),
    ]]);
    const [row] = (await roundTrip({ blocks: [block] })).doc.blocks[0].tableData!.rows;
    expect(row.cells.map((c) => c.style.verticalAlign ?? 'top')).toEqual(['middle', 'bottom', 'top']);
  });

  it('keeps letter spacing', async () => {
    const blocks = [para('a', { letterSpacing: 1.5 }), para('b', { letterSpacing: -0.25 }), para('c', { letterSpacing: NaN })];
    expect((await roundTrip({ blocks })).doc.blocks.map((b) => b.inlines[0].style.letterSpacing)).toEqual([1.5, -0.25, undefined]);
  });

  it('reads the merged cells earlier exports wrote one column at a time', async () => {
    const { part } = await roundTrip({ blocks: [table([[cell('M', { colSpan: 2, rowSpan: 2 }), covered(), cell('x')], [covered(), covered(), cell('y')]])] });
    const xml = (await part('word/document.xml')).replace(
      /<w:tc><w:tcPr>(?:<w:tcW[^>]*>)?<w:gridSpan w:val="2"\/><w:vMerge\/><\/w:tcPr><w:p\/><\/w:tc>/, '<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>'.repeat(2),
    );
    expect(xml).toContain('<w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:tcPr><w:vMerge/>');
    const zip = new JSZip();
    zip.file('word/document.xml', xml);
    const back = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
    expect(shape(back.blocks[0])).toEqual([['M2x2', '-', 'x1x1'], ['-', '-', 'y1x1']]);
  });
});

describe('fonts in a DOCX export', () => {
  it('names a Korean font we do not have', async () => {
    const fonts = ['HY중고딕', '휴먼명조', '한컴돋움', 'HYHeadLine M', 'NanumBarunGothic'];
    const { doc, part } = await roundTrip({ blocks: fonts.map((fontFamily) => para('한글', { fontFamily })) });
    expect(doc.blocks.map((b) => b.inlines[0].style.fontFamily)).toEqual(fonts);
    expect(await part('word/document.xml')).not.toContain('Noto Sans KR');
  });

  it('keeps the look of an empty paragraph, which its mark carries', async () => {
    const style = { fontFamily: 'HY중고딕', fontSize: 16, bold: true, color: '#123456' };
    const { doc } = await roundTrip({ blocks: [para('', style), para('', { fontFamily: 'Georgia' }), para('text')] });
    expect(doc.blocks[0].inlines[0].style).toMatchObject(style);
    expect(doc.blocks[1].inlines[0].style.fontFamily).toBe('Georgia');
  });

  it('keeps the font a line of pictures takes its height from', async () => {
    const block = para('\uFFFC', { fontFamily: 'Georgia', fontSize: 20, image: { src: 'a.png', width: 5, height: 5 } });
    const blob = Object.assign(new Blob(['x'], { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });
    const back = await DocxImporter.import(await readBlob(await DocxExporter.export({ blocks: [block] }, async () => blob)), async () => 'a.png');
    expect(back.blocks[0].inlines[0].style).toMatchObject({ fontFamily: 'Georgia', fontSize: 20 });
  });
});
