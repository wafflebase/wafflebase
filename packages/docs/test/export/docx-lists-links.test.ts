// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { listMarkerText, listMarkerX, blockTextIndents, markerFontSize } from '../../src/model/list-geometry.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, generateBlockId, type Block, type BlockMarker, type Document, type InlineStyle, type TableCell,
} from '../../src/model/types.js';
import { cellListLabels, computeListCounters } from '../../src/view/layout.js';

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

  it('does not start a scheme over for a plain list inside it', async () => {
    const scheme = { numbering: 'arabicPeriod' };
    const blocks = [item('a', 'ordered', 0, scheme), item('b', 'ordered', 1), item('c', 'ordered', 0, scheme)];
    expect(labels(blocks)).toEqual(['1.', 'a.', '2.']);
    expect(labels((await roundTrip({ blocks })).doc.blocks)).toEqual(labels(blocks));
  });

  it('gives a marker without a look of its own that of the text', async () => {
    const block = item('a', 'unordered');
    block.inlines[0].style = { fontFamily: 'Georgia', fontSize: 20, color: '#FF0000' };
    const { part } = await roundTrip({ blocks: [block] });
    const [mark] = /<w:rPr>.*?<\/w:rPr><\/w:pPr>/.exec(await part('word/document.xml'))!;
    for (const xml of ['w:ascii="Georgia"', '<w:sz w:val="40"/>', '<w:color w:val="FF0000"/>']) expect(mark).toContain(xml);
  });

  it('draws a number as bold as the editor does', async () => {
    const bold = (marker?: BlockMarker) => {
      const block = item('a', 'ordered', 0, marker);
      block.inlines[0].style = { bold: true };
      return block;
    };
    const { part } = await roundTrip({ blocks: [bold({ numbering: 'arabicPeriod' }), bold()] });
    const marks = [...(await part('word/document.xml')).matchAll(/<w:pPr>.*?<\/w:pPr>/g)].map(([pPr]) => pPr.includes('<w:b/>'));
    expect(marks).toEqual([true, false]);
  });

  it('names every scheme so that Word shows the label the editor does', async () => {
    const schemes = {
      alphaUcParenR: ['upperLetter', '%1)'], romanLcParenBoth: ['lowerRoman', '(%1)'], arabicPlain: ['decimal', '%1'],
      arabicDbPeriod: ['decimalFullWidth', '%1．'], ea1ChsPeriod: ['chineseCountingThousand', '%1.'], ea1ChtPlain: ['taiwaneseCountingThousand', '%1'],
      ea1JpnKorPeriod: ['japaneseCounting', '%1.'], ea1JpnChsDbPeriod: ['japaneseCounting', '%1．'], circleNumWdBlackPlain: ['decimalEnclosedCircle', '%1'],
      arabic1Minus: ['arabicAlpha', '%1-'], arabic2Minus: ['arabicAbjad', '%1-'], hebrew2Minus: ['hebrew2', '%1-'],
      thaiAlphaPeriod: ['thaiLetters', '%1.'], thaiNumParenR: ['thaiNumbers', '%1)'],
      hindiAlphaPeriod: ['hindiConsonants', '%1.'], hindiAlpha1Period: ['hindiVowels', '%1.'], hindiNumParenR: ['hindiNumbers', '%1)'],
    };
    const { part } = await roundTrip({ blocks: Object.keys(schemes).map((numbering) => item('a', 'ordered', 0, { numbering })) });
    const levels = [...(await part('word/numbering.xml')).matchAll(/<w:lvl w:ilvl="0">.*?<w:numFmt w:val="(.*?)"\/><w:lvlText w:val="(.*?)"/g)];
    expect(levels.map(([, format, text]) => [format, text])).toEqual(Object.values(schemes));
  });

  it('writes a marker size that is a share of the text', async () => {
    const block = (sizeShare: number) => {
      const it = item('a', 'unordered', 0, { sizeShare });
      it.inlines[0].style = { fontSize: 20 };
      return it;
    };
    const { part } = await roundTrip({ blocks: [block(2)] });
    expect(await part('word/numbering.xml')).toContain('<w:sz w:val="80"/>');
    expect(await (await roundTrip({ blocks: [block(1)] })).part('word/numbering.xml')).not.toContain('<w:sz w:val="80"/>');
  });

  it('sizes markers as large as the text by the text of each item', async () => {
    const sized = (fontSize: number, marker: BlockMarker) => {
      const block = item('a', 'ordered', 0, marker);
      block.inlines[0].style = { fontSize };
      return block;
    };
    for (const marker of [{ sizeShare: 1 }, { sizeShare: 1, numbering: 'arabicPeriod' }]) {
      const { doc } = await roundTrip({ blocks: [sized(20, marker), sized(10, marker)] });
      expect(doc.blocks.map((block) => markerFontSize(block))).toEqual([20, 10]);
      expect(labels(doc.blocks)).toEqual(['1.', '2.']);
    }
  });

  it('leaves the font of a marker without one to the text', async () => {
    const { part } = await roundTrip({ blocks: [item('a', 'ordered', 0, { color: '#FF0000' })] });
    const xml = await part('word/numbering.xml');
    expect(xml).toContain('<w:rPr><w:color w:val="FF0000"/></w:rPr>');
    expect(xml).not.toContain('rFonts');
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

  it('goes on in a cell from the start an item has', async () => {
    const table = createTableBlock(1, 1);
    const on = { numbering: 'arabicPeriod', startAt: 3 };
    table.tableData!.rows[0].cells[0].blocks = [
      item('a', 'ordered'), item('b', 'ordered'), para('x'), item('c', 'ordered', 0, on), item('d', 'ordered', 0, on),
    ];
    const { doc, part } = await roundTrip({ blocks: [table] });
    expect(await part('word/numbering.xml')).toContain('<w:startOverride w:val="3"/>');
    // The import writes out what it does not take for the numbers of a cell.
    const { blocks } = doc.blocks[0].tableData!.rows[0].cells[0];
    const text = (b: Block) => b.inlines.map((i) => i.text).join('').trim();
    expect(blocks.map((b, i) => `${labels(blocks)[i]}${text(b)}`.replace(/\s/g, ''))).toEqual(['1.a', '2.b', 'x', '3.c', '4.d']);
  });

  it('counts as the cell does where a plain list meets one with a start', async () => {
    const own = (startAt: number) => ({ numbering: 'arabicPeriod', startAt });
    const cells = [
      [item('a', 'ordered'), item('b', 'ordered', 0, own(1)), item('c', 'ordered', 0, own(1)), item('d', 'ordered')],
      [item('a', 'ordered'), item('b', 'ordered', 1, own(3)), item('c', 'ordered')],
    ];
    for (const blocks of cells) {
      const shown = cellListLabels(blocks);
      const table = createTableBlock(1, 1);
      table.tableData!.rows[0].cells[0].blocks = blocks;
      const back = (await roundTrip({ blocks: [table] })).doc.blocks[0].tableData!.rows[0].cells[0].blocks;
      const counted = cellListLabels(back);
      const text = (b: Block) => b.inlines.map((i) => i.text).join('');
      expect(back.map((b) => `${counted.get(b.id) ?? ''}${text(b)}`.replace(/\s/g, '')))
        .toEqual(blocks.map((b) => `${shown.get(b.id)}${text(b)}`));
    }
  });

  it('counts the list of a cell on its own, in the numbers a cell shows', async () => {
    const table = createTableBlock(1, 2);
    const [left, right] = table.tableData!.rows[0].cells;
    left.blocks = [item('a', 'ordered'), item('b', 'ordered')];
    right.blocks = [item('c', 'ordered', 0, { numbering: 'romanUcPeriod' }), item('d', 'ordered', 1)];
    const { cells } = (await roundTrip({ blocks: [item('z', 'ordered'), table] })).doc.blocks[1].tableData!.rows[0];
    expect(cells.map((c) => labels(c.blocks))).toEqual([['1.', '2.'], ['1.', '1.']]);
  });

  it('numbers headers too, and names the part only when there is a list', async () => {
    const header = { blocks: [item('h', 'ordered')], marginFromEdge: 48 };
    const footer = { blocks: [item('f', 'ordered'), item('g', 'ordered')], marginFromEdge: 48 };
    const numbered = await roundTrip({ blocks: [item('x', 'ordered'), item('y', 'ordered')], header, footer });
    // One numbering part for all three, each counting on its own.
    expect([numbered.doc.header!, numbered.doc, numbered.doc.footer!].map((c) => labels(c.blocks))).toEqual([['1.'], ['1.', '2.'], ['1.', '2.']]);
    expect(await numbered.part('[Content_Types].xml')).toContain('PartName="/word/numbering.xml"');
    // From the main part, for the headers too: ECMA-376 Part 1, 11.3.11.
    expect(await numbered.part('word/_rels/document.xml.rels')).toContain('/relationships/numbering" Target="numbering.xml"');
    const { part } = await roundTrip({ blocks: [para('x')] });
    expect(await part('word/numbering.xml')).toBe('');
    expect(await part('[Content_Types].xml')).not.toContain('numbering');
  });

  it('escapes the bullet and the font a document holds', async () => {
    const blocks = [item('a', 'unordered', 0, { char: '"/><x>\u0001\ud800', fontFamily: 'A"&<B\u0001\udc00' }), item('b', 'unordered', 0, { char: '\u{1F600}' })];
    const { doc, part } = await roundTrip({ blocks });
    const xml = await part('word/numbering.xml');
    expect(xml).toContain('w:lvlText w:val="&quot;/&gt;&lt;x&gt;"');
    expect(xml).toContain('w:ascii="A&quot;&amp;&lt;B"');
    expect(xml).toContain('w:lvlText w:val="\u{1F600}"');
    expect(doc.blocks[0].type).toBe('list-item');
  });
});

describe('links in a DOCX export', () => {
  it('keeps targets in body, cells and headers, one element for a run of one target', async () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [para('cell', { href: 'mailto:a@example.com' })];
    const body = para('one', { href: 'https://example.com/?a=1&b=2#c' });
    body.inlines.push({ text: 'two', style: { href: 'https://example.com/?a=1&b=2#c', bold: true } }, { text: 'three', style: {} }, { text: 'four', style: { href: 'https://example.com/?a=1&b=2#c' } });
    const { doc, part } = await roundTrip({
      blocks: [body, table], header: { blocks: [para('head', { href: 'https://example.com/h' })], marginFromEdge: 48 },
    });
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([
      ['one', 'https://example.com/?a=1&b=2#c'], ['two', 'https://example.com/?a=1&b=2#c'], ['three', undefined],
      ['four', 'https://example.com/?a=1&b=2#c'],
    ]);
    expect(doc.blocks[1].tableData!.rows[0].cells[0].blocks[0].inlines[0].style.href).toBe('mailto:a@example.com');
    expect(doc.header!.blocks[0].inlines[0].style.href).toBe('https://example.com/h');
    expect((await part('word/document.xml')).match(/<w:hyperlink /g)).toHaveLength(3);
    // One relationship per target.
    expect((await part('word/_rels/document.xml.rels')).match(/TargetMode="External"/g)).toHaveLength(2);
  });

  it('writes no link to a target XML cannot hold', async () => {
    const { doc, part } = await roundTrip({ blocks: [para('x', { href: 'https://example.com/a\uFFFFb' })] });
    expect(doc.blocks[0].inlines[0].text).toBe('x');
    expect(await part('word/_rels/document.xml.rels')).not.toContain('example.com');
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
    const blocks = [para('a', { letterSpacing: 1.5, color: '#FF0000', underline: true, fontSize: 9, charScale: 0.5 }), para('b', { letterSpacing: -0.25 }), para('c', { letterSpacing: NaN })];
    const { doc, part } = await roundTrip({ blocks });
    expect(doc.blocks.map((b) => b.inlines[0].style.letterSpacing)).toEqual([1.5, -0.25, undefined]);
    // The order of CT_RPr.
    const [rPr] = /<w:r><w:rPr>.*?<\/w:rPr>/.exec(await part('word/document.xml'))!;
    expect([...rPr.matchAll(/<w:(\w+) /g)].map(([, name]) => name)).toEqual(['rFonts', 'color', 'spacing', 'w', 'sz', 'szCs', 'u']);
  });

  it('keeps a continuation that reaches past the merge above it', async () => {
    const tc = (pr: string, text = '') => `<w:tc><w:tcPr>${pr}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>'
      + '<w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>'
      + `<w:tr>${tc('<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>', 'A')}${tc('', 'B')}</w:tr>`
      + `<w:tr>${tc('<w:vMerge/>')}${tc('<w:gridSpan w:val="2"/><w:vMerge/>', 'KEEP')}</w:tr></w:tbl></w:body></w:document>`);
    const { blocks } = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
    expect(shape(blocks[0])).toEqual([['A2x2', '-', 'B1x1'], ['-', '-', 'KEEP1x1']]);
  });

  it('keeps the text of a continuation that no merge above it owns', async () => {
    const tc = (pr: string, text = '') => `<w:tc><w:tcPr>${pr}</w:tcPr><w:p>${text && `<w:r><w:t>${text}</w:t></w:r>`}</w:p></w:tc>`;
    const read = async (grid: number, rows: string[]) => {
      const zip = new JSZip();
      zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>'
        + `<w:tblGrid>${'<w:gridCol w:w="1000"/>'.repeat(grid)}</w:tblGrid>${rows.map((row) => `<w:tr>${row}</w:tr>`).join('')}</w:tbl></w:body></w:document>`);
      return shape((await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }))).blocks[0]);
    };
    const wide = tc('<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>', 'A');
    const merged = tc('<w:vMerge/>') + tc('<w:vMerge/>', 'KEEP');
    expect(await read(3, [wide + tc('', 'B'), `<w:trPr><w:gridAfter w:val="1"/></w:trPr>${merged}`]))
      .toEqual([['A2x2', '-', 'B1x1'], ['-', '-', 'KEEP1x1']]);
    // There is no room for it beside a cell of the row's own.
    expect(await read(3, [wide + tc('', 'B'), merged + tc('', 'C')]))
      .toEqual([['A2x2', '-', 'B1x1'], ['-', '-', 'C1x1']]);
    // A width below one is no width.
    expect(await read(2, [tc('<w:gridSpan w:val="-1"/><w:vMerge/>', 'x') + tc('<w:gridSpan w:val="3"/>', 'y')]))
      .toEqual([['x1x1', 'y1x1']]);
  });

  it('takes the next merge of a file by Word for its own, also after a cell that is too narrow', async () => {
    const tc = (pr: string, text = '') => `<w:tc><w:tcPr>${pr}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>'
      + '<w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>'
      + `<w:tr>${tc('<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>', 'A')}${tc('<w:vMerge w:val="restart"/>', 'B')}</w:tr>`
      + `<w:tr>${tc('<w:vMerge/>')}${tc('<w:vMerge/>')}</w:tr></w:tbl></w:body></w:document>`);
    const { blocks } = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
    expect(shape(blocks[0])).toEqual([['A2x2', '-', 'B1x2'], ['-', '-', '-']]);
  });

  /** What exports up to v0.7.4 made of `xml`: a continuation cell for every column. */
  const columnwise = (xml: string) => xml.replace(
    /<w:tc><w:tcPr>(?:<w:tcW[^>]*>)?(?:<w:gridSpan w:val="(\d)"\/>)?<w:vMerge\/><\/w:tcPr><w:p\/><\/w:tc>/g,
    (_, span = '1') => '<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>'.repeat(Number(span)),
  );
  const merged = (text: string, colSpan: number, rowSpan = 2) => cell(text, { colSpan, rowSpan });

  it.each([
    ['one merge', [[merged('M', 2), covered(), cell('x')], [covered(), covered(), cell('y')]]],
    ['a merge of one column beside it', [[merged('A', 2), covered(), merged('B', 1), cell('x')], [covered(), covered(), covered(), cell('y')]]],
    ['a wide merge beside it', [[merged('A', 2), covered(), merged('B', 2), covered(), cell('x')], [covered(), covered(), covered(), covered(), cell('y')]]],
    ['a merge that ended above', [
      [cell('a'), merged('S', 1), cell('b')], [cell('c'), covered(), cell('d')],
      [merged('M', 2), covered(), cell('x')], [covered(), covered(), cell('y')],
    ]],
  ])('reads the merged cells earlier exports wrote one column at a time: %s', async (_, rows) => {
    const block = table(rows);
    const { doc, part } = await roundTrip({ blocks: [block] });
    const xml = await part('word/document.xml');
    expect(columnwise(xml)).not.toBe(xml);
    const zip = new JSZip();
    zip.file('word/document.xml', columnwise(xml));
    const back = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
    expect(shape(back.blocks[0])).toEqual(shape(block));
    expect(shape(doc.blocks[0])).toEqual(shape(block));
  });
});

describe('text in a DOCX export', () => {
  it('drops the characters XML cannot hold, one of which would break the file', async () => {
    const { doc } = await roundTrip({ blocks: [para('a\u0001b\ud800c\t\u{1F600}<&')] });
    expect(doc.blocks[0].inlines.map((i) => i.text).join('')).toBe('abc\t\u{1F600}<&');
  });
});

describe('fonts in a DOCX export', () => {
  it('names a Korean font we do not have', async () => {
    const fonts = ['HY중고딕', '휴먼명조', '한컴돋움', 'HYHeadLine M', 'NanumBarunGothic', 'Haansoft Batang', 'Apple SD Gothic Neo', 'Noto Sans CJK KR'];
    const { doc, part } = await roundTrip({ blocks: fonts.map((fontFamily) => para('한글', { fontFamily })) });
    expect(doc.blocks.map((b) => b.inlines[0].style.fontFamily)).toEqual(fonts);
    expect(await part('word/document.xml')).not.toContain('Noto Sans KR');
  });

  it('keeps the look of an empty paragraph, which its mark carries', async () => {
    const style = { fontFamily: 'HY중고딕', fontSize: 16, bold: true, color: '#123456' };
    const { doc } = await roundTrip({ blocks: [para('', style), para('', { fontFamily: 'Georgia' }), para('text')] });
    expect(doc.blocks[0].inlines[0].style).toMatchObject(style);
    expect(doc.blocks[1].inlines[0].style.fontFamily).toBe('Georgia');
    expect(await (await roundTrip({ blocks: [para('', { bold: false, color: '' })] })).part('word/document.xml')).not.toContain('<w:pPr><w:rPr>');
  });

  it('keeps the font a line of pictures takes its height from', async () => {
    const block = para('\uFFFC', { fontFamily: 'Georgia', fontSize: 20, image: { src: 'a.png', width: 5, height: 5 } });
    const blob = Object.assign(new Blob(['x'], { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });
    const back = await DocxImporter.import(await readBlob(await DocxExporter.export({ blocks: [block] }, async () => blob)), async () => 'a.png');
    expect(back.blocks[0].inlines[0].style).toMatchObject({ fontFamily: 'Georgia', fontSize: 20 });
  });
});
