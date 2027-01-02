import { normalizeListLevel } from '../../src/model/list-level.js';
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import type { TableCell } from '../../src/model/types.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE, DEFAULT_CELL_STYLE, type Block } from '../../src/model/types.js';
import { MAX_CELL_PADDING, MAX_FONT_SIZE, MAX_IMAGE_SIZE, MAX_LINE_HEIGHT, MAX_LINE_HEIGHT_PT } from '../../src/model/numeric-attrs.js';
import { MAX_ROW_HEIGHT } from '../../src/model/row-height.js';
import { dropCellFields, dropPresentationFields, serializeClipboard, deserializeClipboard, cloneTableCells, serializeBlocks, deserializeBlocks, parseHtmlToInlines, parseHtmlToBlocks, parseHtmlTableToTableCells, parseMarkdownTableToTableCells, parseMarkdownWithTables } from '../../src/view/clipboard.js';

describe('clipboard JSON serialization', () => {
  it('should round-trip blocks with formatting', () => {
    const blocks = [
      {
        id: 'b1',
        type: 'paragraph' as const,
        inlines: [
          { text: 'Hello ', style: { bold: true } },
          { text: 'world', style: {} },
        ],
        style: {
          alignment: 'left' as const,
          lineHeight: 1.5,
          marginTop: 0,
          marginBottom: 8,
          textIndent: 0,
          marginLeft: 0,
        },
      },
    ];
    const json = serializeBlocks(blocks);
    const parsed = deserializeBlocks(json);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].inlines[0].style.bold).toBe(true);
    expect(parsed[0].inlines[1].text).toBe('world');
  });

  it('should include version in payload', () => {
    const json = serializeBlocks([]);
    const payload = JSON.parse(json);
    expect(payload.version).toBe(1);
  });

  it('should return empty array for unsupported version', () => {
    const json = JSON.stringify({ version: 2, blocks: [{ id: 'x' }] });
    expect(deserializeBlocks(json)).toEqual([]);
  });

  it('should preserve block type and heading level', () => {
    const blocks = [
      {
        id: 'h1',
        type: 'heading' as const,
        headingLevel: 2 as const,
        inlines: [{ text: 'Title', style: { bold: true, fontSize: 20 } }],
        style: {
          alignment: 'left' as const,
          lineHeight: 1.5,
          marginTop: 0,
          marginBottom: 8,
          textIndent: 0,
          marginLeft: 0,
        },
      },
    ];
    const parsed = deserializeBlocks(serializeBlocks(blocks));
    expect(parsed[0].type).toBe('heading');
    expect(parsed[0].headingLevel).toBe(2);
  });

  it('should preserve list-item properties', () => {
    const blocks = [
      {
        id: 'li1',
        type: 'list-item' as const,
        listKind: 'ordered' as const,
        listLevel: 1,
        inlines: [{ text: 'Item', style: {} }],
        style: {
          alignment: 'left' as const,
          lineHeight: 1.5,
          marginTop: 0,
          marginBottom: 8,
          textIndent: 0,
          marginLeft: 0,
        },
      },
    ];
    const parsed = deserializeBlocks(serializeBlocks(blocks));
    expect(parsed[0].listKind).toBe('ordered');
    expect(parsed[0].listLevel).toBe(1);
  });

  it('should round-trip tableCells payload', () => {
    const cells: TableCell[][] = [
      [
        {
          blocks: [{
            id: 'c1',
            type: 'paragraph' as const,
            inlines: [{ text: 'A1', style: { bold: true } }],
            style: { alignment: 'left' as const, lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 },
          }],
          style: { padding: 4 },
        },
        {
          blocks: [{
            id: 'c2',
            type: 'paragraph' as const,
            inlines: [{ text: 'B1', style: {} }],
            style: { alignment: 'left' as const, lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 },
          }],
          style: { padding: 4 },
        },
      ],
    ];
    const json = serializeClipboard({ blocks: [], tableCells: cells });
    const result = deserializeClipboard(json);
    expect(result.tableCells).toBeDefined();
    expect(result.tableCells).toHaveLength(1);
    expect(result.tableCells![0]).toHaveLength(2);
    expect(result.tableCells![0][0].blocks[0].inlines[0].text).toBe('A1');
    expect(result.tableCells![0][0].blocks[0].inlines[0].style.bold).toBe(true);
    expect(result.tableCells![0][1].blocks[0].inlines[0].text).toBe('B1');
  });

  it('should return empty tableCells when absent in payload', () => {
    const json = serializeClipboard({ blocks: [] });
    const result = deserializeClipboard(json);
    expect(result.tableCells).toBeUndefined();
  });

  it('should preserve inline style properties', () => {
    const blocks = [
      {
        id: 'b1',
        type: 'paragraph' as const,
        inlines: [
          {
            text: 'styled',
            style: {
              bold: true,
              italic: true,
              underline: true,
              strikethrough: true,
              fontSize: 14,
              fontFamily: 'Courier',
              color: '#ff0000',
              backgroundColor: '#00ff00',
              superscript: true,
              href: 'https://example.com',
            },
          },
        ],
        style: {
          alignment: 'center' as const,
          lineHeight: 2.0,
          marginTop: 4,
          marginBottom: 12,
          textIndent: 20,
          marginLeft: 36,
        },
      },
    ];
    const parsed = deserializeBlocks(serializeBlocks(blocks));
    const style = parsed[0].inlines[0].style;
    expect(style.bold).toBe(true);
    expect(style.italic).toBe(true);
    expect(style.superscript).toBe(true);
    expect(style.href).toBe('https://example.com');
    expect(parsed[0].style.alignment).toBe('center');
  });

  it('round-trips the authored-spacing markers', () => {
    // A paragraph whose leading was deliberately set to 1.5, or a Word-imported
    // heading carrying `w:before="0"`, must paste as what its author chose.
    // Dropping the marker here would silently revert the paste to the named
    // style's value — the very defect the marker exists to fix, reintroduced by
    // the clipboard.
    const blocks = [
      {
        id: 'b1',
        type: 'heading' as const,
        headingLevel: 1 as const,
        inlines: [{ text: 'Decisions', style: {} }],
        style: {
          alignment: 'left' as const,
          lineHeight: 1.5, marginTop: 0, marginBottom: 8,
          textIndent: 0, marginLeft: 0,
          authoredLineHeight: true,
          authoredMarginTop: true,
          authoredMarginBottom: false,
        },
      },
    ];
    const style = deserializeBlocks(serializeBlocks(blocks))[0].style;
    expect(style.authoredLineHeight).toBe(true);
    expect(style.authoredMarginTop).toBe(true);
    // `false` is a value, not an absence — it says the style supplies this one.
    expect(style.authoredMarginBottom).toBe(false);
  });

  it('keeps an exact pitch and list marker, and bands what a page could forge', () => {
    const item = (style: object, marker: object) =>
      serializeBlocks([{ id: 'b', type: 'list-item', listKind: 'unordered', listLevel: 1, inlines: [{ text: 'x', style: {} }], style, marker } as unknown as Block]);
    const [good] = deserializeBlocks(item({ lineHeightPt: 18, minLineHeightPt: 1e9, breakCjk: true, hangulWidths: true, spaceSqueeze: 900 }, { char: '→', marginLevel: 1 }));
    expect(good.style.lineHeightPt).toBe(18);
    expect(good.style.breakCjk).toBe(true);
    expect(good.style.hangulWidths).toBe(true);
    // Not the same as absent: as wide as in the PDF.
    expect(deserializeBlocks(item({ hangulWidths: false }, {}))[0].style.hangulWidths).toBe(false);
    expect(good.style.spaceSqueeze).toBe(75);
    expect(good.style.minLineHeightPt).toBe(MAX_LINE_HEIGHT_PT);
    expect(good.marker).toEqual({ char: '→', marginLevel: 1 });
    const [bad] = deserializeBlocks(item({ lineHeightPt: 'x', minLineHeightPt: -1, breakCjk: 'x', spaceSqueeze: 'x' }, { char: 7, marginLevel: 1e9 }));
    expect(bad.style.lineHeightPt).toBeUndefined();
    expect(bad.style.breakCjk).toBeUndefined();
    expect(bad.style.spaceSqueeze).toBeUndefined();
    expect(bad.style.minLineHeightPt).toBeUndefined();
    expect(bad.marker).toEqual({ marginLevel: normalizeListLevel(1e9) });
  });

  it('keeps presentation paragraph fields and drops junk in them', () => {
    const style = { tabStops: [{ pos: 9, align: 'right' }], defaultTab: 48, justifyKind: 'thai', rtl: true };
    const marker = { numbering: 'alphaLcParenR', startAt: 2, sizeShare: 0.5, textRoom: 0.8, image: { src: 'u' } };
    const item = (style: object, marker: object) =>
      serializeBlocks([{ id: 'b', type: 'list-item', listKind: 'unordered', listLevel: 1, inlines: [{ text: 'x', style: {} }], style, marker } as unknown as Block]);
    const [good] = deserializeBlocks(item(style, marker));
    expect(good.style).toMatchObject(style);
    expect(good.marker).toEqual(marker);
    const [bad] = deserializeBlocks(item(
      { tabStops: 'x', defaultTab: -1, justifyKind: 'x', rtl: 'yes' },
      { numbering: 'x', sizeShare: 'x', textRoom: -1, image: { src: 7 } },
    ));
    for (const key of Object.keys(style)) expect(bad.style).not.toHaveProperty(key);
    expect(bad.marker ?? {}).toEqual({});
  });

  it('leaves a marker-free payload marker-free, and rejects a non-boolean', () => {
    // Absence must survive: a payload written by an older client carries no
    // marker and has to keep falling back to the value sentinel. And the
    // payload is untrusted input, so a truthy string must not become a marker.
    const base = {
      id: 'b1',
      type: 'paragraph' as const,
      inlines: [{ text: 'x', style: {} }],
      style: {
        alignment: 'left' as const,
        lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0,
      },
    };
    expect(deserializeBlocks(serializeBlocks([base]))[0].style.authoredLineHeight)
      .toBeUndefined();

    const hostile = JSON.stringify({
      version: 1,
      blocks: [{ ...base, style: { ...base.style, authoredLineHeight: 'yes' } }],
    });
    expect(deserializeBlocks(hostile)[0].style.authoredLineHeight).toBeUndefined();
  });
});

/**
 * The internal flavour is JSON any page can put on the system clipboard, and
 * the paste handler prefers it over text/html — so the payload is untrusted
 * input, not our own model. It must be rebuilt key by key rather than cast to
 * `Block[]`, or a hostile page writes arbitrary values into the shared CRDT
 * and the exporters (`headingLevel` reaches an unescaped DOCX attribute).
 */
describe('clipboard payload validation', () => {
  function parseOne(block: unknown) {
    return deserializeBlocks(JSON.stringify({ version: 1, blocks: [block] }))[0];
  }

  it('drops a non-numeric headingLevel', () => {
    const block = parseOne({
      type: 'heading',
      headingLevel: '1" w:customStyle="1',
      inlines: [{ text: 'x', style: {} }],
    });
    expect(block.headingLevel).toBe(1);
  });

  it('drops an out-of-range headingLevel on a bulleted heading', () => {
    const block = parseOne({
      type: 'list-item',
      headingLevel: 99,
      inlines: [{ text: 'x', style: {} }],
    });
    expect(block.type).toBe('list-item');
    expect(block.headingLevel).toBeUndefined();
  });

  it('keeps a valid remembered level on a bulleted heading', () => {
    const block = parseOne({
      type: 'list-item',
      headingLevel: 2,
      listKind: 'ordered',
      listLevel: 1,
      inlines: [{ text: 'x', style: {} }],
    });
    expect(block.headingLevel).toBe(2);
    expect(block.listKind).toBe('ordered');
    expect(block.listLevel).toBe(1);
  });

  it('falls back to a paragraph for an unknown block type', () => {
    const block = parseOne({ type: 'script', inlines: [{ text: 'x', style: {} }] });
    expect(block.type).toBe('paragraph');
  });

  it('drops unknown keys and wrongly-typed known keys', () => {
    const block = parseOne({
      type: 'paragraph',
      inlines: [{ text: 'x', style: { bold: 'yes', fontSize: 'huge', evil: 1 } }],
      style: { alignment: 'drop-table', lineHeight: 'tall', marginLeft: 12 },
      onload: 'alert(1)',
    });
    expect((block as unknown as Record<string, unknown>).onload).toBeUndefined();
    expect((block.inlines[0].style as unknown as Record<string, unknown>).evil).toBeUndefined();
    expect(block.inlines[0].style.bold).toBeUndefined();
    expect(block.inlines[0].style.fontSize).toBeUndefined();
    // Bad values fall back to the defaults; good ones survive.
    expect(block.style.alignment).toBe('left');
    expect(block.style.lineHeight).toBe(1.5);
    expect(block.style.marginLeft).toBe(12);
  });

  it('drops a listLevel outside the indent range', () => {
    expect(parseOne({ type: 'list-item', listLevel: 5000 }).listLevel).toBe(8);
    expect(parseOne({ type: 'list-item', listLevel: -4 }).listLevel).toBe(0);
  });

  it('survives structurally broken payloads', () => {
    expect(deserializeBlocks(JSON.stringify({ version: 1, blocks: 'nope' }))).toEqual([]);
    expect(deserializeBlocks(JSON.stringify({ version: 1, blocks: [null, 7] }))).toHaveLength(2);
    expect(deserializeBlocks('not json')).toEqual([]);
    // A table block with no recoverable tableData is dropped, not rendered.
    expect(deserializeBlocks(JSON.stringify({ version: 1, blocks: [{ type: 'table' }] }))).toEqual([]);
  });

  // The cases above all assert what the sanitizer throws away. These assert
  // what it must let through: the rebuild is on the required path for every
  // internal paste, so a sanitizer that silently dropped every pasted table or
  // image would keep the rest of this file green.
  it('round-trips a real table block, merges included', () => {
    const table = createTableBlock(2, 3);
    table.tableData!.rows[0].cells[0].blocks[0].inlines = [{ text: 'top left', style: {} }];
    table.tableData!.rows[0].cells[0].style.backgroundColor = '#ff0000';
    // A 2-wide anchor, so cell [0][1] is a covered cell the layout must skip.
    table.tableData!.rows[0].cells[0].colSpan = 2;
    table.tableData!.rows[0].cells[1].colSpan = 0;

    const parsed = deserializeBlocks(serializeBlocks([table]));
    expect(parsed).toHaveLength(1);
    const td = parsed[0].tableData!;
    expect(td.rows).toHaveLength(2);
    expect(td.rows[0].cells).toHaveLength(3);
    expect(td.columnWidths).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(td.rows[0].cells[0].blocks[0].inlines[0].text).toBe('top left');
    expect(td.rows[0].cells[0].style.backgroundColor).toBe('#ff0000');
    expect(td.rows[0].cells[0].colSpan).toBe(2);
    expect(td.rows[0].cells[1].colSpan).toBe(0);
  });

  it('round-trips cantSplit, keepTogether and the hwp cell layout', () => {
    const table = createTableBlock(2, 1);
    table.tableData!.rows[1].cantSplit = true;
    table.tableData!.rows[0].repeatHeader = true;
    table.tableData!.rows[1].exactHeight = true;
    table.tableData!.keepTogether = true;
    table.tableData!.cellLayout = 'hwp';
    table.tableData!.anchorHeight = 13.5;

    const td = deserializeBlocks(serializeBlocks([table]))[0].tableData!;
    expect(td.rows[0].cantSplit).toBeUndefined();
    expect(td.rows[1].cantSplit).toBe(true);
    expect(td.rows.map((r) => r.repeatHeader)).toEqual([true, undefined]);
    expect(td.rows.map((r) => r.exactHeight)).toEqual([undefined, true]);
    expect(td.keepTogether).toBe(true);
    expect(td.cellLayout).toBe('hwp');
    expect(td.anchorHeight).toBe(13.5);
  });

  it('drops a non-boolean cantSplit / keepTogether and an unknown cellLayout', () => {
    for (const [cantSplit, keepTogether, cellLayout] of [
      ['true', 1, 'docx'],
      [1, 'yes', 'HWP'],
      [{}, null, { hwp: true }],
    ] as const) {
      const td = parseOne({
        type: 'table',
        tableData: { rows: [{ cells: [{}], cantSplit, repeatHeader: cantSplit, exactHeight: cantSplit }], keepTogether, cellLayout },
      }).tableData!;
      for (const flag of ['cantSplit', 'repeatHeader', 'exactHeight']) expect(td.rows[0]).not.toHaveProperty(flag);
      expect(td).not.toHaveProperty('keepTogether');
      expect(td).not.toHaveProperty('cellLayout');
    }
  });

  it('round-trips an inline image', () => {
    const block = parseOne({
      type: 'paragraph',
      inlines: [{
        text: '￼',
        style: {
          image: {
            src: 'https://example.com/a.png',
            width: 120, height: 80,
            alt: 'a picture', rotation: 90,
            cropLeft: 0.1, cropRight: 0.2, cropTop: 0.3, cropBottom: 0.4,
            originalWidth: 600, originalHeight: 400,
            float: { x: -5, y: 12.5, fromPage: true, behind: true },
          },
        },
      }],
    });
    expect(block.inlines[0].style.image).toEqual({
      src: 'https://example.com/a.png',
      width: 120, height: 80,
      alt: 'a picture', rotation: 90,
      cropLeft: 0.1, cropRight: 0.2, cropTop: 0.3, cropBottom: 0.4,
      originalWidth: 600, originalHeight: 400,
      float: { x: -5, y: 12.5, fromPage: true, behind: true },
    });
  });

  it('brings a picture placed off every page back, or into the line', () => {
    const float = (raw: unknown) => parseOne({
      type: 'paragraph',
      inlines: [{ text: '￼', style: { image: { src: 'https://example.com/a.png', width: 9, height: 9, float: raw } } }],
    }).inlines[0].style.image!.float;
    expect(float({ x: 1e9, y: 0 })).toEqual({ x: 9600, y: 0 });
    expect(float({ x: 'a', y: 0 })).toBeUndefined();
  });

  it('drops an image with no usable geometry', () => {
    const block = parseOne({
      type: 'paragraph',
      inlines: [{ text: '￼', style: { image: { src: 'https://example.com/a.png' } } }],
    });
    expect(block.inlines[0].style.image).toBeUndefined();
  });

  // `columnWidths` are fractions of the table width. A truncated payload used
  // to default the missing entries to `100`, i.e. 100 content-widths each.
  it('defaults a missing column width to an even share, not to pixels', () => {
    const block = parseOne({
      type: 'table',
      tableData: { rows: [{ cells: [{}, {}, {}, {}] }], columnWidths: [0.4] },
    });
    expect(block.tableData!.columnWidths).toEqual([0.4, 0.25, 0.25, 0.25]);
  });

  it('pads a short row and clamps a span that runs off the grid', () => {
    const block = parseOne({
      type: 'table',
      tableData: { rows: [{ cells: [{ colSpan: 99 }, {}, {}] }, { cells: [{}] }] },
    });
    const td = block.tableData!;
    expect(td.rows[1].cells).toHaveLength(3);
    expect(td.rows[0].cells[0].colSpan).toBe(3);
    expect(td.rows[0].cells[1].colSpan).toBe(0);
    expect(td.rows[0].cells[2].colSpan).toBe(0);
  });

  // The sanitizer is a *producer* of the same fields the CRDT read boundaries
  // band (`model/numeric-attrs.ts`, `model/row-height.ts`). Admitting any
  // finite number here would leave the pasting client holding a value every
  // other reader — a peer, the same user after reload, the PDF painter — reads
  // banded: a divergent render, and for an image a silent drop.
  describe('bands the numbers the CRDT readers band', () => {
    const styleOf = (style: unknown) =>
      parseOne({ type: 'paragraph', inlines: [{ text: 'x', style }] }).inlines[0].style;

    it('bands a pasted fontSize', () => {
      expect(styleOf({ fontSize: 11 }).fontSize).toBe(11);
      expect(styleOf({ fontSize: 1e9 }).fontSize).toBe(MAX_FONT_SIZE);
      expect(styleOf({ fontSize: 0 }).fontSize).toBeUndefined();
      expect(styleOf({ fontSize: -11 }).fontSize).toBeUndefined();
      // `letterSpacing` shares the loop but not the sink; it stays finite-only.
      expect(styleOf({ letterSpacing: -2 }).letterSpacing).toBe(-2);
      expect(styleOf({ charScale: 0.9 }).charScale).toBe(0.9);
      expect(styleOf({ charScale: 1e9 }).charScale).toBe(6);
      expect('charScale' in styleOf({ charScale: -1 })).toBe(false);
      expect(styleOf({ hangulFaces: 'A|B|C|D' }).hangulFaces).toBe('A|B|C|D');
      expect('hangulFaces' in styleOf({ hangulFaces: 5 })).toBe(false);
    });

    // The *other* paste path into the same field. `text/html` off the system
    // clipboard is no more trustworthy than the JSON flavour, and its regex
    // admits any magnitude — `999999999px` is ~7.5e8 pt.
    it('bands a font-size from external HTML CSS', () => {
      const sizeOf = (css: string) =>
        parseHtmlToBlocks(`<p><span style="font-size: ${css}">x</span></p>`)[0]
          .inlines[0].style.fontSize;

      expect(sizeOf('12pt')).toBe(12);
      expect(sizeOf('999999999px')).toBe(MAX_FONT_SIZE);
      expect(sizeOf('0pt')).toBeUndefined();
    });

    it('bands a pasted lineHeight', () => {
      const lineHeightOf = (lineHeight: unknown) =>
        parseOne({ type: 'paragraph', style: { lineHeight } }).style.lineHeight;
      expect(lineHeightOf(1.5)).toBe(1.5);
      expect(lineHeightOf(1e9)).toBe(MAX_LINE_HEIGHT);
      // Above the ceiling is clamped and kept (the line above); only a
      // non-positive multiple is dropped, leaving `DEFAULT_BLOCK_STYLE`'s.
      expect(lineHeightOf(0)).toBe(DEFAULT_BLOCK_STYLE.lineHeight);
      expect(lineHeightOf(-2)).toBe(DEFAULT_BLOCK_STYLE.lineHeight);
      // The other numerics in the same loop reach no such sink and stay
      // finite-only.
      expect(parseOne({ type: 'paragraph', style: { marginTop: -8 } }).style.marginTop).toBe(-8);
    });

    it('drops a pasted image whose size is out of band', () => {
      const image = (width: number, height: number) =>
        styleOf({ image: { src: 'https://example.com/a.png', width, height } }).image;
      expect(image(120, 80)).toMatchObject({ width: 120, height: 80 });
      expect(image(1e9, 80)).toBeUndefined();
      expect(image(120, MAX_IMAGE_SIZE + 1)).toBeUndefined();
      expect(image(120, -80)).toBeUndefined();
    });

    it('bands a pasted rowHeights entry', () => {
      const heights = (rowHeights: unknown[]) =>
        parseOne({
          type: 'table',
          tableData: { rows: [{ cells: [{}] }, { cells: [{}] }], rowHeights },
        }).tableData!.rowHeights;
      expect(heights([40, 60])).toEqual([40, 60]);
      expect(heights([1e9, -40])).toEqual([MAX_ROW_HEIGHT, undefined]);
    });

    it('bands a pasted cell padding', () => {
      const padding = (value: unknown) =>
        parseOne({
          type: 'table',
          tableData: { rows: [{ cells: [{ style: { padding: value } }] }] },
        }).tableData!.rows[0].cells[0].style.padding;
      expect(padding(8)).toBe(8);
      expect(padding(0)).toBe(0);
      expect(padding(1e9)).toBe(MAX_CELL_PADDING);
      // A negative one is dropped rather than clamped, so the default stands.
      expect(padding(-4)).toBe(DEFAULT_CELL_STYLE.padding);
    });
  });

  it('validates the tableCells half of the payload too', () => {
    const json = JSON.stringify({
      version: 1,
      blocks: [],
      tableCells: [[{ blocks: [{ type: 'heading', headingLevel: 'x' }], style: { padding: 'wide' } }]],
    });
    const cells = deserializeClipboard(json).tableCells!;
    expect(cells[0][0].blocks[0].headingLevel).toBe(1);
    expect(cells[0][0].style.padding).toBe(4);
  });
});

describe('HTML paste parsing', () => {
  it('should parse bold tags', () => {
    const inlines = parseHtmlToInlines('<b>hello</b> world');
    expect(inlines[0].style.bold).toBe(true);
    expect(inlines[0].text).toBe('hello');
    expect(inlines[1].text).toBe(' world');
  });

  it('should parse strong tags as bold', () => {
    const inlines = parseHtmlToInlines('<strong>text</strong>');
    expect(inlines[0].style.bold).toBe(true);
    expect(inlines[0].text).toBe('text');
  });

  it('should parse italic tags', () => {
    const inlines = parseHtmlToInlines('<em>text</em>');
    expect(inlines[0].style.italic).toBe(true);
  });

  it('should parse i tag as italic', () => {
    const inlines = parseHtmlToInlines('<i>text</i>');
    expect(inlines[0].style.italic).toBe(true);
  });

  it('should parse underline tag', () => {
    const inlines = parseHtmlToInlines('<u>text</u>');
    expect(inlines[0].style.underline).toBe(true);
  });

  it('should parse strikethrough tags', () => {
    for (const tag of ['s', 'del', 'strike']) {
      const inlines = parseHtmlToInlines(`<${tag}>text</${tag}>`);
      expect(inlines[0].style.strikethrough).toBe(true);
      expect(inlines[0].text).toBe('text');
    }
  });

  it('should parse anchor tags as href', () => {
    const inlines = parseHtmlToInlines('<a href="https://example.com">link</a>');
    expect(inlines[0].style.href).toBe('https://example.com');
    expect(inlines[0].text).toBe('link');
  });

  it('should parse inline style attributes', () => {
    const inlines = parseHtmlToInlines('<span style="color: red; font-size: 16px">styled</span>');
    expect(inlines[0].style.color).toBe('red');
    expect(inlines[0].style.fontSize).toBe(12);
  });

  it('should parse background-color style', () => {
    const inlines = parseHtmlToInlines('<span style="background-color: yellow">highlighted</span>');
    expect(inlines[0].style.backgroundColor).toBe('yellow');
    expect(inlines[0].text).toBe('highlighted');
  });

  it('should handle nested formatting', () => {
    const inlines = parseHtmlToInlines('<b><i>bold italic</i></b>');
    expect(inlines[0].style.bold).toBe(true);
    expect(inlines[0].style.italic).toBe(true);
    expect(inlines[0].text).toBe('bold italic');
  });

  it('should fall back to plain text for unknown tags', () => {
    const inlines = parseHtmlToInlines('<div><custom>text</custom></div>');
    expect(inlines[0].text).toBe('text');
  });

  it('should return empty array for empty HTML', () => {
    const inlines = parseHtmlToInlines('');
    expect(inlines).toHaveLength(0);
  });

  it('should handle plain text without tags', () => {
    const inlines = parseHtmlToInlines('plain text');
    expect(inlines[0].text).toBe('plain text');
  });

  it('should merge adjacent inlines with same style', () => {
    const inlines = parseHtmlToInlines('<span>hello </span><span>world</span>');
    expect(inlines).toHaveLength(1);
    expect(inlines[0].text).toBe('hello world');
  });

  it('should not insert empty paragraphs between list items', () => {
    const blocks = parseHtmlToBlocks('<ul>\n<li>Item 1</li>\n<li>Item 2</li>\n</ul>');
    // Should produce exactly 2 list-item blocks, no empty paragraphs between them
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe('list-item');
    expect(blocks[0].inlines[0].text).toBe('Item 1');
    expect(blocks[1].type).toBe('list-item');
    expect(blocks[1].inlines[0].text).toBe('Item 2');
  });

  it('should preserve spaces between inline elements', () => {
    const inlines = parseHtmlToInlines('<b>hello</b> <i>world</i>');
    expect(inlines).toHaveLength(3);
    expect(inlines[0].text).toBe('hello');
    expect(inlines[1].text).toBe(' ');
    expect(inlines[2].text).toBe('world');
  });
});

describe('cloneTableCells', () => {
  it('should deep clone cells with new block IDs', () => {
    const cells: TableCell[][] = [
      [
        {
          blocks: [{
            id: 'original-id',
            type: 'paragraph' as const,
            inlines: [{ text: 'hello', style: { bold: true } }],
            style: { alignment: 'left' as const, lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 },
          }],
          style: { padding: 4 },
        },
      ],
    ];
    const cloned = cloneTableCells(cells);

    // Different block ID
    expect(cloned[0][0].blocks[0].id).not.toBe('original-id');
    // Same content
    expect(cloned[0][0].blocks[0].inlines[0].text).toBe('hello');
    expect(cloned[0][0].blocks[0].inlines[0].style.bold).toBe(true);
    // Deep clone — mutating original does not affect clone
    cells[0][0].blocks[0].inlines[0].text = 'mutated';
    expect(cloned[0][0].blocks[0].inlines[0].text).toBe('hello');
  });

  it('should clone cell style independently', () => {
    const cells: TableCell[][] = [
      [{
        blocks: [{
          id: 'b1',
          type: 'paragraph' as const,
          inlines: [{ text: '', style: {} }],
          style: { alignment: 'left' as const, lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 },
        }],
        style: { padding: 8 },
      }],
    ];
    const cloned = cloneTableCells(cells);
    cells[0][0].style.padding = 99;
    expect(cloned[0][0].style.padding).toBe(8);
  });
});

describe('parseHtmlTableToTableCells', () => {
  it('should parse a simple HTML table', () => {
    const html = '<table><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(2);
    expect(cells![0]).toHaveLength(2);
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('A1');
    expect(cells![0][1].blocks[0].inlines[0].text).toBe('B1');
    expect(cells![1][0].blocks[0].inlines[0].text).toBe('A2');
    expect(cells![1][1].blocks[0].inlines[0].text).toBe('B2');
  });

  it('should preserve inline formatting in cells', () => {
    const html = '<table><tr><td><b>bold</b></td><td><i>italic</i></td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells![0][0].blocks[0].inlines[0].style.bold).toBe(true);
    expect(cells![0][1].blocks[0].inlines[0].style.italic).toBe(true);
  });

  it('should handle th elements', () => {
    const html = '<table><tr><th>Header</th></tr><tr><td>Data</td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(2);
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('Header');
    expect(cells![1][0].blocks[0].inlines[0].text).toBe('Data');
  });

  it('should handle thead/tbody wrappers', () => {
    const html = '<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>D</td></tr></tbody></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(2);
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('H');
    expect(cells![1][0].blocks[0].inlines[0].text).toBe('D');
  });

  it('should pad ragged rows', () => {
    const html = '<table><tr><td>A</td><td>B</td><td>C</td></tr><tr><td>D</td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells![0]).toHaveLength(3);
    expect(cells![1]).toHaveLength(3);
    expect(cells![1][1].blocks[0].inlines[0].text).toBe('');
  });

  it('should return null for non-table HTML', () => {
    const html = '<p>Just a paragraph</p>';
    expect(parseHtmlTableToTableCells(html)).toBeNull();
  });

  it('should return null for mixed table + paragraph content', () => {
    const html = '<p>Some text</p><table><tr><td>A</td></tr></table>';
    expect(parseHtmlTableToTableCells(html)).toBeNull();
  });

  it('should return null for empty string', () => {
    expect(parseHtmlTableToTableCells('')).toBeNull();
  });

  it('should allow meta/style tags alongside table (Google Sheets)', () => {
    const html = '<meta charset="utf-8"><style>td{}</style><table><tr><td>A</td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('A');
  });

  it('should handle empty cells', () => {
    const html = '<table><tr><td></td><td>B</td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('');
    expect(cells![0][1].blocks[0].inlines[0].text).toBe('B');
  });

  it('should handle links in cells', () => {
    const html = '<table><tr><td><a href="https://example.com">link</a></td></tr></table>';
    const cells = parseHtmlTableToTableCells(html);
    expect(cells).not.toBeNull();
    expect(cells![0][0].blocks[0].inlines[0].style.href).toBe('https://example.com');
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('link');
  });
});

describe('parseHtmlToBlocks with tables', () => {
  it('should convert inline <table> to table block in mixed HTML', () => {
    const html = '<p>Before</p><table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table><p>After</p>';
    const blocks = parseHtmlToBlocks(html);
    const tableBlock = blocks.find(b => b.type === 'table');
    expect(tableBlock).toBeDefined();
    expect(tableBlock!.tableData).toBeDefined();
    expect(tableBlock!.tableData!.rows).toHaveLength(2);
    expect(tableBlock!.tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(tableBlock!.tableData!.rows[1].cells[1].blocks[0].inlines[0].text).toBe('2');

    // Text blocks should also exist
    const textBlocks = blocks.filter(b => b.type === 'paragraph' && b.inlines[0].text.length > 0);
    const texts = textBlocks.map(b => b.inlines[0].text);
    expect(texts).toContain('Before');
    expect(texts).toContain('After');
  });

  it('should handle multiple tables in mixed HTML', () => {
    const html = '<p>Intro</p><table><tr><td>T1</td></tr></table><p>Middle</p><table><tr><td>T2</td></tr></table>';
    const blocks = parseHtmlToBlocks(html);
    const tables = blocks.filter(b => b.type === 'table');
    expect(tables).toHaveLength(2);
    expect(tables[0].tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('T1');
    expect(tables[1].tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('T2');
  });

  it('should preserve inline formatting inside table cells', () => {
    const html = '<table><tr><td><strong>bold</strong> text</td></tr></table>';
    const blocks = parseHtmlToBlocks(html);
    const tableBlock = blocks.find(b => b.type === 'table');
    expect(tableBlock).toBeDefined();
    const inlines = tableBlock!.tableData!.rows[0].cells[0].blocks[0].inlines;
    expect(inlines[0].style.bold).toBe(true);
    expect(inlines[0].text).toBe('bold');
    expect(inlines[1].text).toBe(' text');
  });

  it('should handle thead/tbody wrappers in mixed HTML', () => {
    const html = '<h1>Title</h1><table><thead><tr><th>H</th></tr></thead><tbody><tr><td>D</td></tr></tbody></table>';
    const blocks = parseHtmlToBlocks(html);
    const tableBlock = blocks.find(b => b.type === 'table');
    expect(tableBlock).toBeDefined();
    expect(tableBlock!.tableData!.rows).toHaveLength(2);
  });
});

describe('parseMarkdownTableToTableCells', () => {
  it('should parse a simple markdown table', () => {
    const text = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    const cells = parseMarkdownTableToTableCells(text);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(2); // header + 1 data row
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('A');
    expect(cells![0][1].blocks[0].inlines[0].text).toBe('B');
    expect(cells![1][0].blocks[0].inlines[0].text).toBe('1');
    expect(cells![1][1].blocks[0].inlines[0].text).toBe('2');
  });

  it('should handle multiple data rows', () => {
    const text = '| H1 | H2 |\n| --- | --- |\n| A | B |\n| C | D |';
    const cells = parseMarkdownTableToTableCells(text);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(3);
    expect(cells![2][0].blocks[0].inlines[0].text).toBe('C');
    expect(cells![2][1].blocks[0].inlines[0].text).toBe('D');
  });

  it('should handle alignment separators', () => {
    const text = '| L | C | R |\n| :--- | :---: | ---: |\n| a | b | c |';
    const cells = parseMarkdownTableToTableCells(text);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(2);
  });

  it('should pad ragged rows', () => {
    const text = '| A | B | C |\n| --- | --- | --- |\n| 1 |';
    const cells = parseMarkdownTableToTableCells(text);
    expect(cells).not.toBeNull();
    expect(cells![1]).toHaveLength(3);
    expect(cells![1][1].blocks[0].inlines[0].text).toBe('');
  });

  it('should return null for non-table text', () => {
    expect(parseMarkdownTableToTableCells('Just some text')).toBeNull();
  });

  it('should return null for text without separator line', () => {
    expect(parseMarkdownTableToTableCells('| A | B |\n| C | D |')).toBeNull();
  });

  it('should return null for empty string', () => {
    expect(parseMarkdownTableToTableCells('')).toBeNull();
  });

  it('should return null for single line', () => {
    expect(parseMarkdownTableToTableCells('| A | B |')).toBeNull();
  });

  it('should handle tables without leading/trailing pipes', () => {
    const text = 'A | B\n--- | ---\n1 | 2';
    const cells = parseMarkdownTableToTableCells(text);
    expect(cells).not.toBeNull();
    expect(cells![0][0].blocks[0].inlines[0].text).toBe('A');
    expect(cells![1][1].blocks[0].inlines[0].text).toBe('2');
  });

  it('should handle empty cells in markdown', () => {
    const text = '| A | |\n| --- | --- |\n| | B |';
    const cells = parseMarkdownTableToTableCells(text);
    expect(cells).not.toBeNull();
    expect(cells![0][1].blocks[0].inlines[0].text).toBe('');
    expect(cells![1][0].blocks[0].inlines[0].text).toBe('');
    expect(cells![1][1].blocks[0].inlines[0].text).toBe('B');
  });
});

describe('parseMarkdownWithTables', () => {
  it('should parse mixed text and table', () => {
    const text = 'Some intro text\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nSome outro text';
    const blocks = parseMarkdownWithTables(text);
    expect(blocks).not.toBeNull();

    // Find the table block
    const tableBlock = blocks!.find(b => b.type === 'table');
    expect(tableBlock).toBeDefined();
    expect(tableBlock!.tableData).toBeDefined();
    expect(tableBlock!.tableData!.rows).toHaveLength(2);
    expect(tableBlock!.tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(tableBlock!.tableData!.rows[1].cells[1].blocks[0].inlines[0].text).toBe('2');

    // Text blocks should exist
    const textBlocks = blocks!.filter(b => b.type === 'paragraph' && b.inlines[0].text.length > 0);
    const texts = textBlocks.map(b => b.inlines[0].text);
    expect(texts).toContain('Some intro text');
    expect(texts).toContain('Some outro text');
  });

  it('should handle multiple tables in text', () => {
    const text = 'Before\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nMiddle\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n\nAfter';
    const blocks = parseMarkdownWithTables(text);
    expect(blocks).not.toBeNull();

    const tables = blocks!.filter(b => b.type === 'table');
    expect(tables).toHaveLength(2);
    expect(tables[0].tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(tables[1].tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('C');
  });

  it('should return null when no tables present', () => {
    const text = 'Just some plain text\nWith multiple lines';
    expect(parseMarkdownWithTables(text)).toBeNull();
  });

  it('should pad with empty paragraph when table is first', () => {
    const text = '| A | B |\n| --- | --- |\n| 1 | 2 |\n\nAfter text';
    const blocks = parseMarkdownWithTables(text);
    expect(blocks).not.toBeNull();
    // First block should be an empty paragraph (padding for insertBlocks)
    expect(blocks![0].type).toBe('paragraph');
    expect(blocks![0].inlines[0].text).toBe('');
  });

  it('should pad with empty paragraph when table is last', () => {
    const text = 'Before text\n\n| A | B |\n| --- | --- |\n| 1 | 2 |';
    const blocks = parseMarkdownWithTables(text);
    expect(blocks).not.toBeNull();
    const last = blocks![blocks!.length - 1];
    expect(last.type).toBe('paragraph');
    expect(last.inlines[0].text).toBe('');
  });

  it('should return null for empty string', () => {
    expect(parseMarkdownWithTables('')).toBeNull();
  });

  it('should handle table at start and end of text', () => {
    const text = '| A |\n| --- |\n| 1 |\n\n| B |\n| --- |\n| 2 |';
    const blocks = parseMarkdownWithTables(text);
    expect(blocks).not.toBeNull();
    const tables = blocks!.filter(b => b.type === 'table');
    expect(tables).toHaveLength(2);
    // Should be padded at start and end
    expect(blocks![0].type).toBe('paragraph');
    expect(blocks![blocks!.length - 1].type).toBe('paragraph');
  });

  it('should preserve blank lines as empty paragraphs', () => {
    const text = 'Line 1\n\nLine 2\n\n| A |\n| --- |\n| 1 |';
    const blocks = parseMarkdownWithTables(text);
    expect(blocks).not.toBeNull();
    // Should have paragraphs for text and empty lines
    const nonTableBlocks = blocks!.filter(b => b.type !== 'table');
    expect(nonTableBlocks.length).toBeGreaterThanOrEqual(3);
  });
});

it('keeps from a document the run fields only presentations store', () => {
  const inline = {
    text: 'x',
    style: { bold: true, underline: true, underlineKind: 'wavyDbl', baselineShift: 5, eaFontFamily: 'Batang', textEffects: { glow: { color: '#ff0000', radius: 3 } } },
  };
  const data = deserializeClipboard(JSON.stringify({ version: 1, blocks: [{ id: 'b', type: 'paragraph', style: {}, inlines: [inline] }] }));
  expect(data.blocks[0].inlines[0].style.baselineShift).toBe(5);
  dropPresentationFields(data);
  expect(data.blocks[0].inlines[0].style).toEqual({ bold: true, underline: true });
});

it('keeps tight lines between slides and drops them from a document', () => {
  const copy = (tightLines: unknown) => deserializeClipboard(JSON.stringify({
    version: 1,
    blocks: [{ id: 'b', type: 'paragraph', style: { lineHeight: 0.84, tightLines }, inlines: [] }],
  }));
  expect(copy('yes').blocks[0].style).not.toHaveProperty('tightLines');
  const data = copy(true);
  expect(data.blocks[0].style).toMatchObject({ lineHeight: 0.84, tightLines: true });
  dropPresentationFields(data);
  expect(data.blocks[0].style).not.toHaveProperty('tightLines');
});

it('keeps text on one line in pasted cells, not in paragraphs taken out of one', () => {
  const block = { id: 'b', type: 'paragraph', style: { oneLine: true }, inlines: [] };
  const data = deserializeClipboard(JSON.stringify({ version: 1, blocks: [block], tableCells: [[{ blocks: [block], style: {} }]] }));
  dropCellFields(data);
  expect(data.blocks[0].style).not.toHaveProperty('oneLine');
  expect(data.tableCells![0][0].blocks[0].style.oneLine).toBe(true);
});
