// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import JSZip from 'jszip';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { DocxImporter } from '../../src/import/docx-importer.js';
import type { Document } from '../../src/model/types.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE, generateBlockId } from '../../src/model/types.js';
import { setThemeMode } from '../../src/view/theme.js';

// jsdom's Blob shim lacks arrayBuffer(); polyfill via FileReader.
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

describe('DocxExporter', () => {
  it('should export a simple paragraph and re-import it', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'Hello World', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    const blob = await DocxExporter.export(doc);
    expect(blob.size).toBeGreaterThan(0);

    // Re-import and verify round-trip
    const buffer = await blob.arrayBuffer();
    const reimported = await DocxImporter.import(buffer);
    expect(reimported.blocks).toHaveLength(1);
    expect(reimported.blocks[0].inlines[0].text).toBe('Hello World');
  });

  it('writes the spacing of a Word document back to its settings', async () => {
    const block = (style: object, text = '가 나') =>
      ({ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE, ...style } });
    const flags = async (blocks: Document['blocks']) => {
      const zip = await JSZip.loadAsync(await (await DocxExporter.export({ blocks })).arrayBuffer());
      const again = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
      return { settings: zip.file('word/settings.xml'), styles: again.blocks.map(({ style: s }) => [s.halfEmSpaces, s.shrinkSpaces]) };
    };
    const word = await flags([block({ halfEmSpaces: true, shrinkSpaces: true, alignment: 'justify' })]);
    expect(word.styles).toEqual([[true, true]]);
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [block({ halfEmSpaces: true })];
    expect((await flags([table])).settings).not.toBeNull();
    expect((await flags([block({})])).settings).toBeNull();
  });

  it('writes a line break as `w:br`, since Word shows a line feed as a space', async () => {
    const text = 'one\ntwo\r\n\tthree';
    const blob = await DocxExporter.export({
      blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml.match(/<w:br\/>/g)).toHaveLength(2);
    expect(xml).not.toMatch(/<w:t[^>]*>[^<]*[\r\n]/);
    const again = await DocxImporter.import(await blob.arrayBuffer());
    expect(again.blocks[0].inlines.map((inline) => inline.text).join('')).toBe('one\ntwo\n\tthree');
  });

  it('should export styled text', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: 'Normal ', style: {} },
          { text: 'Bold', style: { bold: true } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const buffer = await blob.arrayBuffer();
    const reimported = await DocxImporter.import(buffer);
    expect(reimported.blocks[0].inlines).toHaveLength(2);
    expect(reimported.blocks[0].inlines[1].style.bold).toBe(true);
  });

  it('should export a table', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [
              { blocks: [{ id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'A1', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }], style: {} },
              { blocks: [{ id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'B1', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }], style: {} },
            ],
          }],
          columnWidths: [0.5, 0.5],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const buffer = await blob.arrayBuffer();
    const reimported = await DocxImporter.import(buffer);
    expect(reimported.blocks[0].type).toBe('table');
    expect(reimported.blocks[0].tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('A1');
  });

  it('should emit per-cell <w:tcW> widths matching the column ratios', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [
              { blocks: [{ id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'A', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }], style: {} },
              { blocks: [{ id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'B', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }], style: {} },
            ],
          }],
          columnWidths: [0.25, 0.75],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const docXml = await zip.file('word/document.xml')!.async('string');
    // Letter paper with 1 inch margins leaves 9360 twips for the text.
    expect(docXml).toContain('<w:tcW w:w="2340" w:type="dxa"/>');
    expect(docXml).toContain('<w:tcW w:w="7020" w:type="dxa"/>');
  });

  it('normalizes a table cell background into w:shd and drops a hostile one', async () => {
    // `CellStyle.backgroundColor` is untrusted: the DOCX importer copies
    // `w:shd/@w:fill` verbatim and HTML paste copies browser CSS. Emitted
    // raw it both injects into document.xml and produces an invalid
    // ST_HexColor, so it goes through the same normalizer as run props.
    const cell = (text: string, backgroundColor?: string) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: backgroundColor !== undefined ? { backgroundColor } : {},
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [
              cell('A', '#ff0000'),
              cell('B', 'a"/><w:b'),
              cell('C', 'rgb(0, 128, 255)'),
            ],
          }],
          columnWidths: [0.34, 0.33, 0.33],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="FF0000"/>');
    expect(docXml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="0080FF"/>');
    // The hostile value must not reach the attribute in any form — raw
    // (attribute injection) or escaped (invalid ST_HexColor).
    expect(docXml).not.toContain('w:fill="a"/>');
    expect(docXml).not.toContain('a&quot;/&gt;&lt;w:b');
    expect(docXml.match(/<w:shd /g)!.length).toBe(2);
  });

  it('exports cell border kinds as w:tcBorders and re-imports them', async () => {
    const edge = (style: 'solid' | 'dotted' | 'dashed' | 'double' | 'none') =>
      ({ width: 1, color: '#808080', style });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [{
              blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text: 'A', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
              style: {
                borderTop: edge('dotted'),
                borderBottom: edge('dashed'),
                borderLeft: edge('double'),
                borderRight: edge('none'),
                borderDiagonalDown: edge('solid'),
                borderDiagonalUp: edge('dotted'),
              },
            }],
          }],
          columnWidths: [1],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain(
      '<w:tcBorders><w:top w:val="dotted" w:sz="8" w:space="0" w:color="808080"/>' +
      '<w:left w:val="double" w:sz="8" w:space="0" w:color="808080"/>' +
      '<w:bottom w:val="dashed" w:sz="8" w:space="0" w:color="808080"/>' +
      '<w:right w:val="nil"/>' +
      '<w:tl2br w:val="single" w:sz="8" w:space="0" w:color="808080"/>' +
      '<w:tr2bl w:val="dotted" w:sz="8" w:space="0" w:color="808080"/></w:tcBorders>',
    );

    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    const style = reimported.blocks[0].tableData!.rows[0].cells[0].style;
    expect(style.borderTop).toEqual({ width: 1, color: '#808080', style: 'dotted' });
    expect(style.borderBottom?.style).toBe('dashed');
    expect(style.borderLeft?.style).toBe('double');
    expect(style.borderRight?.style).toBe('none');
    expect(style.borderDiagonalDown).toEqual({ width: 1, color: '#808080', style: 'solid' });
    expect(style.borderDiagonalUp?.style).toBe('dotted');
  });

  it('should skip horizontal merge placeholder cells (no extra w:tc with w:vMerge)', async () => {
    // Owner with colSpan=2 covers the next grid column; the placeholder
    // at cell index 1 must NOT round-trip as a stray vMerge continuation,
    // because that would push the trailing real cell off the grid.
    const cell = (text: string, colSpan?: number) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: {},
      ...(colSpan !== undefined ? { colSpan } : {}),
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [cell('AB', 2), cell('', 0), cell('C')],
          }],
          columnWidths: [1 / 3, 1 / 3, 1 / 3],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const docXml = await zip.file('word/document.xml')!.async('string');
    // The single row must contain exactly two <w:tc> elements (owner + C),
    // not three with a spurious <w:vMerge/>.
    const tcCount = (docXml.match(/<w:tc[ >]/g) ?? []).length;
    expect(tcCount).toBe(2);
    expect(docXml).not.toContain('<w:vMerge/>');

    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    const cells = reimported.blocks[0].tableData!.rows[0].cells;
    expect(cells).toHaveLength(3);
    expect(cells[0].colSpan).toBe(2);
    expect(cells[1].colSpan).toBe(0);
    expect(cells[2].blocks[0].inlines[0].text).toBe('C');
  });

  it('should round-trip vertical merge with w:vMerge restart/continue', async () => {
    const cell = (text: string, opts: { colSpan?: number; rowSpan?: number } = {}) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: {},
      ...(opts.colSpan !== undefined ? { colSpan: opts.colSpan } : {}),
      ...(opts.rowSpan !== undefined ? { rowSpan: opts.rowSpan } : {}),
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [
            { cells: [cell('A', { rowSpan: 2 }), cell('B1')] },
            { cells: [cell('', { colSpan: 0 }), cell('B2')] },
          ],
          columnWidths: [0.5, 0.5],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(docXml).toContain('w:vMerge w:val="restart"');
    expect(docXml).toMatch(/<w:vMerge\/>/);

    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    const rows = reimported.blocks[0].tableData!.rows;
    expect(rows[0].cells[0].rowSpan).toBe(2);
    expect(rows[1].cells[0].colSpan).toBe(0);
    expect(rows[1].cells[1].blocks[0].inlines[0].text).toBe('B2');
  });

  it('should round-trip charScale through <w:w>', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(), type: 'paragraph',
        inlines: [{ text: '또는', style: { charScale: 0.9 } }, { text: ' x', style: { bold: true } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };
    const blob = await DocxExporter.export(doc);
    const buffer = await blob.arrayBuffer();
    const docXml = await (await (await import('jszip')).default.loadAsync(buffer)).file('word/document.xml')!.async('string');
    expect(docXml.match(/<w:w w:val="90"\/>/g)).toHaveLength(1);
    const back = await DocxImporter.import(buffer);
    expect(back.blocks[0].inlines.map((i) => i.style.charScale)).toEqual([0.9, undefined]);
  });

  it('should round-trip capitals through <w:caps> and <w:smallCaps>', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(), type: 'paragraph',
        inlines: [{ text: 'All', style: { caps: 'all' } }, { text: 'Small', style: { caps: 'small' } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };
    const back = await DocxImporter.import(await (await DocxExporter.export(doc)).arrayBuffer());
    expect(back.blocks[0].inlines.map((i) => [i.text, i.style.caps])).toEqual([['All', 'all'], ['Small', 'small']]);
  });

  it('should round-trip cell padding through <w:tcMar>', async () => {
    const block = createTableBlock(1, 5);
    const { cells } = block.tableData!.rows[0];
    cells[1].style = { padding: 4, paddingY: 0 };
    cells[2].style = { padding: 4, paddingY: 10 };
    cells[3].style = { padding: 20 };
    cells[4].style = { padding: 0, paddingY: Infinity };
    const blob = await DocxExporter.export({ blocks: [block] });
    const back = await DocxImporter.import(await blob.arrayBuffer());
    expect(back.blocks[0].tableData!.rows[0].cells.map((c) => [c.style.padding, c.style.paddingY]))
      .toEqual([[4, 4], [4, 0], [4, 10], [20, 20], [0, 0]]);
  });

  it('should round-trip the width and the indent of a table', async () => {
    const block = createTableBlock(1, 2);
    block.tableData!.columnWidths = [0.25, 0.5];
    block.style.marginLeft = 40;
    const back = await DocxImporter.import(await (await DocxExporter.export({ blocks: [block, createTableBlock(1, 2)] })).arrayBuffer());
    expect(back.blocks[0].tableData!.columnWidths).toEqual([0.25, 0.5]);
    expect(back.blocks[0].style.marginLeft).toBe(40);
    expect(back.blocks[1].tableData!.columnWidths).toEqual([0.5, 0.5]);
    expect(back.blocks[1].style.marginLeft).toBe(0);
  });

  it('keeps the widths of a table that has a column of none', async () => {
    const table = createTableBlock(2, 4);
    table.tableData!.columnWidths = [0.5, 0.2, 0, 0.3];
    const blob = await DocxExporter.export({ blocks: [table] });
    const xml = await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(xml).not.toContain('<w:gridCol w:w="0"/>');
    // Else Word widens a column for its longest word.
    expect(xml).toContain('<w:tblLayout w:type="fixed"/>');
    const again = await DocxImporter.import(await blob.arrayBuffer());
    again.blocks[0].tableData!.columnWidths.forEach((width, i) => {
      expect(width).toBeCloseTo([0.5, 0.2, 0, 0.3][i], 3);
    });
  });

  it('sets tables apart, which Word would join, and gives a last one a low paragraph', async () => {
    const outer = createTableBlock(1, 1);
    outer.tableData!.rows[0].cells[0].blocks = [createTableBlock(1, 1), createTableBlock(1, 2)];
    const doc: Document = {
      blocks: [createTableBlock(1, 1), outer],
      header: { blocks: [createTableBlock(1, 1)], marginFromEdge: 20 },
    };
    const blob = await DocxExporter.export(doc);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    const header = await zip.file('word/header1.xml')!.async('string');
    expect(xml).not.toMatch(/<\/w:tbl>\s*<w:(tbl|sectPr)>/);
    expect(xml + header).not.toMatch(/<\/w:tbl>\s*<\/w:(tc|hdr)>/);
    // One between the inner ones, one after them, one between the outer ones and one at the end.
    expect(xml.match(/<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"\/>/g)).toHaveLength(4);
    // They are ours, so they do not come back.
    const again = await DocxImporter.import(await blob.arrayBuffer());
    expect(again.blocks.map(({ type }) => type)).toEqual(['table', 'table']);
    expect(again.blocks[1].tableData!.rows[0].cells[0].blocks.map(({ type }) => type)).toEqual(['table', 'table']);
  });

  it('writes the lines and margins of a plain table, which Word has other defaults for', async () => {
    const xmlOf = async (table: Document['blocks'][number]) => {
      const blob = await DocxExporter.export({ blocks: [table] });
      return (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    };
    const plain = await xmlOf(createTableBlock(2, 2));
    expect(plain).toContain('<w:insideV w:val="single" w:sz="8" w:space="0" w:color="auto"/>');
    expect(plain).toContain('<w:tblCellMar><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar>');
    const lined = createTableBlock(1, 1);
    const none = { width: 0, color: '#000000', style: 'none' as const };
    Object.assign(lined.tableData!.rows[0].cells[0].style, { borderTop: none, borderLeft: none, borderBottom: none, borderRight: none });
    expect(await xmlOf(lined)).not.toContain('<w:tblBorders>');
  });

  it('should round-trip row cantSplit through <w:cantSplit/>', async () => {
    const cell = (text: string) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: {},
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{ cells: [cell('A')], cantSplit: true }, { cells: [cell('B')] }],
          columnWidths: [1],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(docXml.match(/<w:cantSplit\/>/g)).toHaveLength(1);
    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    expect(reimported.blocks[0].tableData!.rows.map((r) => r.cantSplit)).toEqual([true, undefined]);
  });

  it('should round-trip header rows and exact and least row heights', async () => {
    const table = createTableBlock(3, 1);
    table.tableData!.rows[0].repeatHeader = true;
    table.tableData!.rows[1].exactHeight = true;
    table.tableData!.rowHeights = [undefined, 20, 30];
    const blob = await DocxExporter.export({ blocks: [table] });
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(docXml.match(/<w:trPr>.*?<\/w:trPr>/g)).toEqual([
      '<w:trPr><w:tblHeader/></w:trPr>',
      '<w:trPr><w:trHeight w:val="300" w:hRule="exact"/></w:trPr>',
      '<w:trPr><w:trHeight w:val="450" w:hRule="atLeast"/></w:trPr>',
    ]);
    const { rows, rowHeights } = (await DocxImporter.import(await blob.arrayBuffer())).blocks[0].tableData!;
    expect(rows.map((r) => r.repeatHeader)).toEqual([true, undefined, undefined]);
    expect(rows.map((r) => r.exactHeight)).toEqual([undefined, true, undefined]);
    expect(rowHeights!.slice(1)).toEqual([20, 30]);
  });

  it('should write keepTogether as cantSplit rows chained by keepNext and read it back', async () => {
    const para = (text: string) => ({
      id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE },
    });
    const cell = (...texts: string[]) => ({ blocks: texts.map(para), style: {} });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [
            // Row 0: a two-paragraph cell and a cell merged down into row 1.
            { cells: [cell('A1', 'A1b'), { ...cell('B1'), rowSpan: 2 }] },
            // Row 1: an empty cell (exported as a bare paragraph) and the
            // vMerge continuation.
            { cells: [{ blocks: [], style: {} }, { ...cell(''), colSpan: 0 }] },
            { cells: [cell('A3'), cell('B3')] },
          ],
          columnWidths: [0.5, 0.5],
          keepTogether: true,
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    const rowXml = docXml.match(/<w:tr>.*?<\/w:tr>/gs)!;
    expect(rowXml).toHaveLength(3);
    for (const tr of rowXml) expect(tr).toContain('<w:trPr><w:cantSplit/></w:trPr>');
    // Every paragraph of rows 0 and 1 keeps with the next; row 2's do not.
    const paras = (tr: string) => tr.match(/<w:p>.*?<\/w:p>|<w:p\/>/gs)!;
    expect(paras(rowXml[0])).toHaveLength(3);
    expect(paras(rowXml[1])).toHaveLength(2);
    for (const tr of rowXml.slice(0, 2)) {
      for (const p of paras(tr)) expect(p).toContain('<w:pPr><w:keepNext/>');
    }
    expect(rowXml[2]).not.toContain('keepNext');

    const td = (await DocxImporter.import(await blob.arrayBuffer())).blocks[0].tableData!;
    expect(td.keepTogether).toBe(true);
    expect(td.rows.map((r) => r.cantSplit)).toEqual([undefined, undefined, undefined]);
    // keepNext is pagination metadata here, not cell content.
    expect(td.rows[0].cells[0].blocks.map((b) => b.inlines[0].text)).toEqual(['A1', 'A1b']);
    expect(td.rows[0].cells[1].rowSpan).toBe(2);
  });

  it('should leave a table whose rows are all cantSplit as it was', async () => {
    const cell = (text: string) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: {},
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{ cells: [cell('A')], cantSplit: true }, { cells: [cell('B')], cantSplit: true }],
          columnWidths: [1],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(docXml.match(/<w:cantSplit\/>/g)).toHaveLength(2);
    expect(docXml).not.toContain('keepNext');
    const td = (await DocxImporter.import(await blob.arrayBuffer())).blocks[0].tableData!;
    expect(td.keepTogether).toBeUndefined();
    expect(td.rows.map((r) => r.cantSplit)).toEqual([true, true]);
  });

  it('writes the lines of a merged cell on every cell Word has for it', async () => {
    const table = createTableBlock(3, 2);
    const { rows } = table.tableData!;
    const none = { style: 'none', width: 0, color: '#000000' } as const;
    rows[0].cells[0].rowSpan = 3;
    rows[0].cells[0].style = { borderTop: none, borderLeft: none, borderBottom: none, borderRight: none };
    for (const r of [1, 2]) rows[r].cells[0].colSpan = 0;
    const zip = await JSZip.loadAsync(await (await DocxExporter.export({ blocks: [table] })).arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    const covered = [...xml.matchAll(/<w:vMerge\/>(.*?)<\/w:tcPr>/g)].map(([, more]) => [...more.matchAll(/<w:(left|bottom|right|top) w:val="(\w+)"/g)].map(([, side, line]) => `${side} ${line}`));
    expect(covered).toEqual([['left nil', 'right nil'], ['left nil', 'bottom nil', 'right nil']]);
  });

  it('takes out only its own paragraphs between tables', async () => {
    const low = { ...DEFAULT_BLOCK_STYLE, lineHeightPt: 1, marginTop: 0, marginBottom: 20, authoredMarginTop: true, authoredMarginBottom: true };
    const own = { id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text: '', style: { fontSize: 1 } }], style: low };
    const shape = async (blocks: Document['blocks']) => (await DocxImporter.import(await (await DocxExporter.export({ blocks })).arrayBuffer())).blocks.map((b) => b.type);
    expect(await shape([createTableBlock(1, 1), own, createTableBlock(1, 1)])).toEqual(['table', 'paragraph', 'table']);
    expect(await shape([createTableBlock(1, 1), createTableBlock(1, 1)])).toEqual(['table', 'table']);
  });

  it('should emit gridBefore for leading placeholders with no vMerge owner above', async () => {
    // Leading covered cell in the first row cannot be a vMerge continue
    // (no row above), so it must round-trip as <w:gridBefore w:val="1"/>
    // rather than a stray <w:vMerge/> tc.
    const cell = (text: string, colSpan?: number) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: {},
      ...(colSpan !== undefined ? { colSpan } : {}),
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [cell('', 0), cell('B')],
          }],
          columnWidths: [0.5, 0.5],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(docXml).toContain('<w:gridBefore w:val="1"/>');
    expect(docXml).not.toContain('<w:vMerge/>');

    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    const cells = reimported.blocks[0].tableData!.rows[0].cells;
    expect(cells).toHaveLength(2);
    expect(cells[0].colSpan).toBe(0);
    expect(cells[1].blocks[0].inlines[0].text).toBe('B');
  });

  it('should emit gridAfter for trailing placeholders with no vMerge owner above', async () => {
    const cell = (text: string, colSpan?: number) => ({
      blocks: [{ id: generateBlockId(), type: 'paragraph' as const, inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
      style: {},
      ...(colSpan !== undefined ? { colSpan } : {}),
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'table',
        inlines: [],
        style: { ...DEFAULT_BLOCK_STYLE },
        tableData: {
          rows: [{
            cells: [cell('A'), cell('', 0)],
          }],
          columnWidths: [0.5, 0.5],
        },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const docXml = await (await (await import('jszip')).default.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(docXml).toContain('<w:gridAfter w:val="1"/>');
    expect(docXml).not.toContain('<w:vMerge/>');

    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    const cells = reimported.blocks[0].tableData!.rows[0].cells;
    expect(cells).toHaveLength(2);
    expect(cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(cells[1].colSpan).toBe(0);
  });

  it('should produce a valid .docx zip', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'Test', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(zip.file('word/document.xml')).not.toBeNull();
    expect(zip.file('[Content_Types].xml')).not.toBeNull();
    expect(zip.file('_rels/.rels')).not.toBeNull();
  });

  it('should throw when image inline has no matching media entry (no imageFetcher)', async () => {
    // Issue 1: When a document contains an image inline but no imageFetcher is
    // provided (so no media entries are collected), the exporter must throw a
    // descriptive error rather than silently falling through to a text run.
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: '\uFFFC', style: { image: { src: 'https://example.com/photo.jpg', width: 100, height: 80 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    await expect(DocxExporter.export(doc)).rejects.toThrow(
      'DOCX export: image inline references https://example.com/photo.jpg but no matching media entry was collected.',
    );
  });

  it('should drop a failed image when the caller reports errors', async () => {
    // An image URL is document content and can be stale, unreachable, or
    // refused by the CLI's SSRF guard; the export is what the user asked for.
    // A caller that supplies a reporter has said so, and then the run is
    // omitted (no dangling r:embed) and the rest still exports.
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: 'before ', style: {} },
          { text: '￼', style: { image: { src: 'http://10.0.0.5/photo.jpg', width: 100, height: 80 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    const reported: Array<[string, string]> = [];
    const blob = await DocxExporter.export(
      doc,
      async () => {
        throw new Error('Refusing to fetch image from a non-public address');
      },
      undefined,
      (src, error) => reported.push([src, (error as Error).message]),
    );
    expect(reported).toEqual([
      ['http://10.0.0.5/photo.jpg', 'Refusing to fetch image from a non-public address'],
    ]);

    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const documentXml = await zip.file('word/document.xml')!.async('string');
    expect(documentXml).toContain('before ');
    expect(documentXml).not.toContain('<w:drawing>');
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    expect(rels).not.toContain('/image"');
  });

  it('should fail the export when a failed image is not opted into', async () => {
    // The browser exporter passes no reporter: there a failed fetch is a real
    // fault and the export UI reports the thrown error. Dropping the image
    // quietly would produce a .docx missing content the user can still see
    // on screen, with nothing to tell them why.
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: '￼', style: { image: { src: 'https://cdn.example.com/photo.jpg', width: 100, height: 80 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(
        DocxExporter.export(doc, async () => {
          throw new Error('Image fetch failed: 404 Not Found');
        }),
      ).rejects.toThrow(/Image fetch failed: 404/);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('should derive media extension from blob MIME type, not URL', async () => {
    // Issue 2: Extension must come from blob.type so that JPEG bytes served
    // under a .png URL (or an extensionless URL) are packaged correctly.
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          // URL has no extension — previously would fall back to 'png'
          { text: '\uFFFC', style: { image: { src: 'https://cdn.example.com/images/abcdef', width: 100, height: 80 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };

    // Return a JPEG blob despite the URL having no extension
    const fetcher = async (_url: string): Promise<Blob> =>
      new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });

    const blob = await DocxExporter.export(doc, fetcher);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    // The media file should be stored as .jpg, not .png or 'abcdef'
    const mediaFiles: string[] = [];
    zip.forEach((path, entry) => {
      if (path.startsWith('word/media/') && !entry.dir) mediaFiles.push(path);
    });
    expect(mediaFiles).toHaveLength(1);
    expect(mediaFiles[0]).toMatch(/\.jpg$/);
  });

  it('turns a picture about the middle of the box it takes', async () => {
    const image = { src: 'https://example.com/a.png', width: 100, height: 200, rotation: 90, float: { x: 10, y: 20 } };
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    png.set([0, 0, 0, 40, 0, 0, 0, 10], 16);
    const xmlOf = async (over: object) => {
      const doc: Document = { blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text: '\uFFFC', style: { image: { ...image, ...over } } }], style: { ...DEFAULT_BLOCK_STYLE } }] };
      const blob = await DocxExporter.export(doc, async () => new Blob([png], { type: 'image/png' }));
      const JSZip = (await import('jszip')).default;
      return (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    };
    const quarter = await xmlOf({});
    expect(quarter).toContain('<a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/>');
    expect(quarter).toContain('<wp:extent cx="1905000" cy="952500"/><wp:effectExtent l="0" t="476250" r="0" b="476250"/>');
    expect(quarter.match(/<wp:posOffset>(-?\d+)/g)).toEqual(['<wp:posOffset>-381000', '<wp:posOffset>666750']);
    // Between the quarters it keeps the shape of the source, 4 to 1.
    const [, cx, cy] = /<a:ext cx="(\d+)" cy="(\d+)"/.exec(await xmlOf({ rotation: 45 }))!;
    expect(Number(cx) / Number(cy)).toBeCloseTo(4, 3);
    expect(await xmlOf({ rotation: undefined })).not.toMatch(/rot=|effectExtent/);
  });

  it('should package header/footer images with part-scoped rels', async () => {
    // Header/footer blocks with image inlines must be accompanied by
    // media files in the zip AND their own part-scoped .rels files
    // (word/_rels/header1.xml.rels, word/_rels/footer1.xml.rels).
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'Body', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
      header: {
        blocks: [{
          id: generateBlockId(),
          type: 'paragraph',
          inlines: [
            { text: '\uFFFC', style: { image: { src: 'https://example.com/logo.png', width: 80, height: 20 } } },
          ],
          style: { ...DEFAULT_BLOCK_STYLE },
        }],
        marginFromEdge: 48,
      },
      footer: {
        blocks: [{
          id: generateBlockId(),
          type: 'paragraph',
          inlines: [
            { text: '\uFFFC', style: { image: { src: 'https://example.com/stamp.png', width: 40, height: 40, cropTop: 0.25 } } },
          ],
          style: { ...DEFAULT_BLOCK_STYLE },
        }],
        marginFromEdge: 48,
      },
    };

    const fetches: string[] = [];
    const fakeFetcher = async (url: string): Promise<Blob> => {
      fetches.push(url);
      return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    };

    const blob = await DocxExporter.export(doc, fakeFetcher);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    // Both header and footer images should be fetched and packaged.
    expect(fetches).toContain('https://example.com/logo.png');
    expect(fetches).toContain('https://example.com/stamp.png');

    // Header and footer rels files must exist and reference image relationships.
    const headerRels = await zip.file('word/_rels/header1.xml.rels')?.async('string');
    const footerRels = await zip.file('word/_rels/footer1.xml.rels')?.async('string');
    expect(headerRels).toBeDefined();
    expect(footerRels).toBeDefined();
    expect(headerRels!).toContain('relationships/image');
    expect(footerRels!).toContain('relationships/image');

    // Header xml should reference the image via a:blip r:embed.
    const headerXml = await zip.file('word/header1.xml')?.async('string');
    const footerXml = await zip.file('word/footer1.xml')?.async('string');
    expect(headerXml!).toContain('a:blip');
    expect(footerXml!).toContain('a:blip');
    expect(headerXml!).not.toContain('a:srcRect');
    expect(footerXml!).toMatch(/<a:blip [^>]*\/><a:srcRect t="25000"\/><a:stretch>/);

    // Media files from header and footer should not collide in word/media/.
    const mediaFiles: string[] = [];
    zip.forEach((path, entry) => {
      if (path.startsWith('word/media/') && !entry.dir) {
        mediaFiles.push(path);
      }
    });
    expect(mediaFiles.length).toBe(2);
    expect(new Set(mediaFiles).size).toBe(2);
  });

  it('reports per-image progress ending at total', async () => {
    const PNG = new Blob(
      [Uint8Array.from(atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII='
      ), (c) => c.charCodeAt(0))],
      { type: 'image/png' },
    );
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: '', style: { image: { src: 'a.png', width: 10, height: 10 } } },
          { text: '', style: { image: { src: 'b.png', width: 10, height: 10 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };
    const calls: Array<[number, number, string]> = [];
    await DocxExporter.export(doc, async () => PNG, (d, t, p) => calls.push([d, t, p]));
    expect(calls[0]).toEqual([0, 2, 'images']);
    expect(calls[calls.length - 1]).toEqual([2, 2, 'images']);
    const dones = calls.map((c) => c[0]);
    expect(dones).toEqual([...dones].sort((a, b) => a - b));
    expect(calls.every((c) => c[1] === 2 && c[2] === 'images')).toBe(true);
  });

  it('emits no progress when onProgress is given without an imageFetcher', async () => {
    // A doc with images but no fetcher still throws the existing guard. The
    // point of this test: we must NOT emit a misleading (0, N) beforehand —
    // that would briefly show a progress bar stuck at 0 before the error.
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: '', style: { image: { src: 'a.png', width: 10, height: 10 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };
    const calls: Array<[number, number, string]> = [];
    await expect(
      DocxExporter.export(doc, undefined, (d, t, p) => calls.push([d, t, p])),
    ).rejects.toThrow(/imageFetcher/);
    expect(calls).toEqual([]);
  });

  it('emits no progress for an image-free document', async () => {
    // total would be 0; reporting (0, 0) then nothing is pointless noise, and
    // the toast layer would flash a descriptionless spinner. Emit nothing.
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'No images here', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
    };
    const calls: Array<[number, number, string]> = [];
    await DocxExporter.export(doc, async () => new Blob(), (d, t, p) =>
      calls.push([d, t, p]),
    );
    expect(calls).toEqual([[0, 0, 'images']]);
  });

  it('should export and re-import a table inside a header', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'Body', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
      header: {
        blocks: [{
          id: generateBlockId(),
          type: 'table',
          inlines: [],
          style: { ...DEFAULT_BLOCK_STYLE },
          tableData: {
            rows: [{
              cells: [
                { blocks: [{ id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'Left', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }], style: {} },
                { blocks: [{ id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'Right', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }], style: {} },
              ],
            }],
            columnWidths: [0.5, 0.5],
          },
        }],
        marginFromEdge: 48,
      },
    };

    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const headerXml = await zip.file('word/header1.xml')?.async('string');
    expect(headerXml!).toContain('<w:tbl>');
    // A header part must not end with a table; a trailing paragraph follows it.
    expect(headerXml!.trimEnd().endsWith('</w:hdr>')).toBe(true);
    expect(headerXml!).toMatch(/<\/w:tbl>\s*<w:p>/);

    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    const tableBlock = reimported.header!.blocks.find((b) => b.type === 'table');
    expect(tableBlock).toBeDefined();
    expect(tableBlock!.tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('Left');
    expect(tableBlock!.tableData!.rows[0].cells[1].blocks[0].inlines[0].text).toBe('Right');
  });
});

// ---------------------------------------------------------------------------
// Unusable stored geometry
// ---------------------------------------------------------------------------
// `resolvePageSetup` is the model's single read path for a stored page setup,
// and the only place that sees geometry nobody validated. `EditorAPI.
// setPageSetup` guards the write it owns, but two paths never touch that
// write: a `.docx` import stores parsed geometry through `setDocument`, and a
// collaborator's CRDT write lands in `document.pageSetup` unchecked — where
// `YorkieDocStore.readPageSetup` turns a missing or non-numeric field into
// `NaN` via `Number(undefined)`. Reading `doc.pageSetup` raw here hands that
// NaN straight to the twips conversion and writes `w:w="NaN"` into
// `word/document.xml`, which is not a smaller page but an unopenable file.
describe('DocxExporter — unusable stored page setup', () => {
  const nanSetup = {
    // Exactly the shape `YorkieDocStore.readPageSetup` produces for a
    // `pageSetup` whose fields never made it into the CRDT.
    paperSize: { name: 'Letter', width: NaN, height: NaN },
    orientation: 'portrait' as const,
    margins: { top: NaN, bottom: NaN, left: NaN, right: NaN },
  };

  const docWith = (pageSetup: unknown): Document => ({
    blocks: [{
      id: generateBlockId(),
      type: 'paragraph',
      inlines: [{ text: 'Hello', style: {} }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pageSetup: pageSetup as any,
  });

  async function documentXml(doc: Document): Promise<string> {
    const blob = await DocxExporter.export(doc);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    return (await zip.file('word/document.xml')?.async('string'))!;
  }

  it('never writes NaN geometry into the section properties', async () => {
    const xml = await documentXml(docWith(nanSetup));
    expect(xml).not.toContain('NaN');
    // It falls back to the resolver's defaults rather than emitting nothing.
    expect(xml).toMatch(/<w:pgSz w:w="\d+" w:h="\d+"/);
    expect(xml).toMatch(/<w:pgMar w:top="\d+"/);
  });

  it('falls back for an unusable header distance', async () => {
    for (const marginFromEdge of [NaN, -5, Infinity]) {
      const xml = await documentXml({ ...docWith(nanSetup), header: { blocks: [], marginFromEdge } });
      expect(xml).toContain('w:header="720"');
    }
  });

  it('survives a page setup missing paperSize and margins entirely', async () => {
    const xml = await documentXml(docWith({ orientation: 'portrait' }));
    expect(xml).not.toContain('NaN');
    expect(xml).not.toContain('undefined');
    expect(xml).toMatch(/<w:pgSz w:w="\d+" w:h="\d+"/);
  });

  it('re-imports to a document a reader can open', async () => {
    const blob = await DocxExporter.export(docWith(nanSetup));
    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    expect(reimported.blocks[0].inlines[0].text).toBe('Hello');
  });
});

describe('DocxExporter and the named-style greys', () => {
  afterEach(() => {
    setThemeMode('light');
  });

  // DOCX export serializes `block.inlines` raw and emits a `w:pStyle` for
  // headings — it never calls `resolveStyleInline`, so the catalog's greys
  // (light or dark) do not reach the file at all and Word applies its own
  // Heading N color. That is a pre-existing fidelity gap, unaffected by the
  // dark-surface work; this pins that the theme mode cannot leak into it.
  const heading3Doc = (): Document => ({
    blocks: [{
      id: generateBlockId(),
      type: 'heading',
      headingLevel: 3,
      inlines: [{ text: 'Heading three', style: {} }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }],
  });

  it('carries no named-style color into the run, in either theme mode', async () => {
    setThemeMode('dark');
    const dark = await DocxImporter.import(await (await DocxExporter.export(heading3Doc())).arrayBuffer());
    setThemeMode('light');
    const light = await DocxImporter.import(await (await DocxExporter.export(heading3Doc())).arrayBuffer());

    for (const imported of [dark, light]) {
      const color = imported.blocks[0].inlines[0]?.style.color;
      expect(color).not.toBe('#B0B0B0');
      expect(color).not.toBe('#434343');
    }
    expect(dark.blocks[0].inlines[0]?.style.color)
      .toEqual(light.blocks[0].inlines[0]?.style.color);
  });
});

describe('DocxExporter and the contextual list rhythm', () => {
  // The editor's rule (`effectiveBlockSpacing` + `contextualListSpacing`) zeroes
  // the gap only *between adjacent* `list-item` blocks; the last bullet keeps
  // its 8 px against whatever follows the list.
  //
  // Word's rule is not "between bullets" — ECMA-376 §17.3.1.9 scopes
  // `<w:contextualSpacing/>` to paragraphs of the **same style**. Since this
  // exporter emits no `<w:pStyle>` for body paragraphs, every `<w:p>` in an
  // exported file used to be the default `Normal`, so the element also
  // suppressed the last bullet's space-after against the paragraph following
  // the list. 8 px on screen, 0 in Word — the two rules disagreed.
  //
  // These assert the export in the terms of Word's rule rather than ours: what
  // each paragraph's *effective style* is, and which pairs the element can
  // therefore reach.
  const doc = (): Document => ({
    blocks: [
      {
        id: generateBlockId(), type: 'paragraph',
        inlines: [{ text: 'Intro', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      },
      {
        id: generateBlockId(), type: 'list-item', listKind: 'unordered', listLevel: 0,
        inlines: [{ text: 'First', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      },
      {
        id: generateBlockId(), type: 'list-item', listKind: 'unordered', listLevel: 0,
        inlines: [{ text: 'Second', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      },
      {
        id: generateBlockId(), type: 'paragraph',
        inlines: [{ text: 'Outro', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      },
    ],
  });

  /** Each `<w:p>` as `{ style, contextual }` — Word's view of the body. */
  async function paragraphs(): Promise<Array<{ style: string; contextual: boolean }>> {
    const blob = await DocxExporter.export(doc());
    const zip = await (await import('jszip')).default.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    return [...xml.matchAll(/<w:p>([\s\S]*?)<\/w:p>/g)].map((m) => ({
      // No `w:pStyle` means the default style, which `styles.xml` marks
      // `w:default="1"` on `Normal` — that fallback is the whole bug.
      style: /<w:pStyle w:val="([^"]*)"\/>/.exec(m[1])?.[1] ?? 'Normal',
      contextual: m[1].includes('<w:contextualSpacing/>'),
    }));
  }

  it('gives list items a style body paragraphs do not share', async () => {
    const ps = await paragraphs();
    expect(ps.map((p) => p.style)).toEqual([
      'Normal', 'ListParagraph', 'ListParagraph', 'Normal',
    ]);
    expect(ps.map((p) => p.contextual)).toEqual([false, true, true, false]);
  });

  it('never lets contextual spacing reach a paragraph outside the list', async () => {
    const ps = await paragraphs();
    // Word suppresses the gap between i and i+1 exactly when one of them
    // carries the element AND both resolve to the same style. Encode that and
    // compare against what the editor paints for the same four blocks.
    const suppressed = ps.slice(0, -1).map((p, i) => {
      const next = ps[i + 1];
      return (p.contextual || next.contextual) && p.style === next.style;
    });
    // paragraph|bullet: kept. bullet|bullet: suppressed. bullet|paragraph: kept.
    expect(suppressed).toEqual([false, true, false]);
  });

  it('still emits the space-after every paragraph carries', async () => {
    // The suppression above must come from the style scoping, not from the
    // exporter having dropped `w:after` on list items — otherwise the gap after
    // the list would be gone for a different reason.
    const blob = await DocxExporter.export(doc());
    const zip = await (await import('jszip')).default.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml.match(/w:after="120"/g)).toHaveLength(4);
  });

  it('defines ListParagraph in the package it references it from', async () => {
    // A dangling `w:pStyle` resolves to the default style, which would silently
    // put all four paragraphs back on `Normal` and restore the defect.
    const blob = await DocxExporter.export(doc());
    const zip = await (await import('jszip')).default.loadAsync(await blob.arrayBuffer());
    const styles = await zip.file('word/styles.xml')!.async('string');
    expect(styles).toContain('w:styleId="ListParagraph"');
  });

  it('re-imports the list paragraphs as readable text', async () => {
    // `ListParagraph` must not be mistaken for a heading id by the importer's
    // `pStyle` matcher (`/^(?:Heading|heading)(\d)$/`, plus the bare-digit
    // Korean case), and the round-trip must not lose the text.
    const blob = await DocxExporter.export(doc());
    const reimported = await DocxImporter.import(await blob.arrayBuffer());
    expect(reimported.blocks.map((b) => b.inlines[0]?.text))
      .toEqual(['Intro', 'First', 'Second', 'Outro']);
    expect(reimported.blocks.every((b) => b.type !== 'heading')).toBe(true);
  });

  it('has Word control widows only where the document does', async () => {
    const block = (widowControl?: boolean): Document['blocks'][number] => ({
      id: generateBlockId(), type: 'paragraph', inlines: [{ text: 'a', style: {} }],
      style: { ...DEFAULT_BLOCK_STYLE, ...(widowControl && { widowControl }) },
    });
    const blob = await DocxExporter.export({ blocks: [block(), block(true)] });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(await zip.file('word/styles.xml')!.async('string')).toContain('<w:pPr><w:widowControl w:val="0"/></w:pPr>');
    expect((await zip.file('word/document.xml')!.async('string')).match(/<w:widowControl\/>/g)).toHaveLength(1);
    const { blocks } = await DocxImporter.import(await blob.arrayBuffer());
    expect(blocks.map((b) => b.style.widowControl)).toEqual([undefined, true]);
  });
});
