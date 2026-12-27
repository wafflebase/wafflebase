// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter, type DocxImportOptions } from '../../src/import/docx-importer.js';
import { computeListCounters } from '../../src/view/layout.js';
import { Doc } from '../../src/model/document.js';
import { MemDocStore } from '../../src/store/memory.js';
import { effectiveBlockSpacing } from '../../src/model/named-styles.js';
import { DEFAULT_BLOCK_STYLE, type Block } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface Parts {
  styles?: string;
  numbering?: string;
  theme?: string;
  settings?: string;
  rels?: string;
  files?: Record<string, Uint8Array | string>;
}

async function load(
  body: string,
  parts: Parts = {},
  uploader?: Parameters<typeof DocxImporter.import>[1],
  options?: DocxImportOptions,
) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.rels ?? ''}</Relationships>`);
  if (parts.styles) zip.file('word/styles.xml', `<w:styles ${NS}>${parts.styles}</w:styles>`);
  if (parts.numbering) zip.file('word/numbering.xml', `<w:numbering ${NS}>${parts.numbering}</w:numbering>`);
  if (parts.settings) zip.file('word/settings.xml', `<w:settings ${NS}>${parts.settings}</w:settings>`);
  if (parts.theme) zip.file('word/theme/theme1.xml', `<a:theme ${NS}><a:themeElements><a:fontScheme name="x">${parts.theme}</a:fontScheme></a:themeElements></a:theme>`);
  for (const [path, bytes] of Object.entries(parts.files ?? {})) zip.file(path, bytes);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), uploader, undefined, options);
}

const p = (text: string, pPr = '', rPr = '') =>
  `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const text = (b: Block) => b.inlines.map((i) => i.text).join('');

const DEFAULTS = '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Batang"/><w:sz w:val="24"/></w:rPr></w:rPrDefault>'
  + '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>';
const style = (id: string, name: string, inner: string, type = 'paragraph', extra = '') =>
  `<w:style w:type="${type}" w:styleId="${id}" ${extra}><w:name w:val="${name}"/>${inner}</w:style>`;

describe('DOCX import: styles.xml', () => {
  it('applies document defaults and the default paragraph style', async () => {
    const doc = await load(p('Hi'), {
      styles: DEFAULTS + style('a', 'Normal', '<w:pPr><w:jc w:val="both"/></w:pPr>', 'paragraph', 'w:default="1"'),
    });
    const [b] = doc.blocks;
    expect(b.inlines[0].style).toMatchObject({ fontFamily: 'Calibri', fontSize: 12 });
    expect(b.style.alignment).toBe('justify');
    expect(b.style.marginBottom).toBeCloseTo(160 / 15);
    expect(b.style.lineHeight).toBeCloseTo(259 / 240);
    expect(b.style.marginTop).toBe(0);
    expect(b.style.authoredMarginTop).toBe(true);
  });

  it("falls back to Word's own defaults: single spacing, 10 pt Times New Roman", async () => {
    const doc = await load(p('Hi'), { styles: '<w:docDefaults/>' });
    expect(doc.blocks[0].inlines[0].style).toMatchObject({ fontFamily: 'Times New Roman', fontSize: 10 });
    expect(doc.blocks[0].style).toMatchObject({ lineHeight: 1, marginBottom: 0, authoredLineHeight: true });
  });

  it('merges a basedOn chain, attribute by attribute, under direct formatting', async () => {
    const doc = await load(p('x', '<w:pStyle w:val="Child"/><w:spacing w:before="300"/>', '<w:i/>'), {
      styles: DEFAULTS
        + style('Base', 'Base', '<w:pPr><w:spacing w:before="150" w:after="30"/></w:pPr><w:rPr><w:b/><w:color w:val="112233"/></w:rPr>')
        + style('Child', 'Child', '<w:basedOn w:val="Base"/><w:rPr><w:sz w:val="40"/></w:rPr>'),
    });
    const [b] = doc.blocks;
    expect(b.inlines[0].style).toMatchObject({ bold: true, italic: true, fontSize: 20, color: '#112233' });
    expect(b.style.marginTop).toBeCloseTo(20);
    expect(b.style.marginBottom).toBeCloseTo(2);
  });

  it('survives a basedOn cycle', async () => {
    const doc = await load(p('x', '<w:pStyle w:val="A"/>'), {
      styles: style('A', 'A', '<w:basedOn w:val="B"/><w:rPr><w:b/></w:rPr>') + style('B', 'B', '<w:basedOn w:val="A"/>'),
    });
    expect(doc.blocks[0].inlines[0].style.bold).toBe(true);
  });

  it('applies character styles, toggling bold against a bold paragraph style', async () => {
    const doc = await load(
      p('a', '', '<w:rStyle w:val="Strong"/>') + p('b', '<w:pStyle w:val="H"/>', '<w:rStyle w:val="Strong"/>'),
      { styles: style('Strong', 'Strong', '<w:rPr><w:b/></w:rPr>', 'character') + style('H', 'H', '<w:rPr><w:b/></w:rPr>') },
    );
    expect(doc.blocks[0].inlines[0].style.bold).toBe(true);
    expect(doc.blocks[1].inlines[0].style.bold).toBeFalsy();
  });

  it('resolves theme fonts, and the East Asian slot for Korean text', async () => {
    const doc = await load(p('Latin') + p('한글 2024'), {
      styles: '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:eastAsiaTheme="minorEastAsia"/></w:rPr></w:rPrDefault></w:docDefaults>',
      theme: '<a:minorFont><a:latin typeface="Aptos"/><a:ea typeface=""/><a:font script="Hang" typeface="맑은 고딕"/></a:minorFont>',
      settings: '<w:themeFontLang w:val="en-US" w:eastAsia="ko-KR"/>',
    });
    expect(doc.blocks[0].inlines[0].style.fontFamily).toBe('Aptos');
    expect(doc.blocks[1].inlines[0].style.fontFamily).toBe('맑은 고딕');
  });

  it('reads headings and titles from the style name, not a numeric id', async () => {
    const doc = await load(
      p('t', '<w:pStyle w:val="9"/>') + p('h', '<w:pStyle w:val="2"/>') + p('n', '<w:pStyle w:val="3"/>')
        + p('c', '<w:pStyle w:val="Custom"/>') + p('u', '<w:pStyle w:val="Heading3"/>'),
      {
        styles: style('9', 'Title', '') + style('2', 'heading 1', '') + style('3', 'Body Text', '')
          + style('Custom', 'My Heading', '<w:basedOn w:val="2"/>'),
      },
    );
    expect(doc.blocks.map((b) => [b.type, b.headingLevel])).toEqual([
      ['title', undefined], ['heading', 1], ['paragraph', undefined], ['heading', 1], ['heading', 3],
    ]);
  });

  it("does not let a named style's own bold or italic leak onto a heading", async () => {
    const doc = await load(p('h', '<w:pStyle w:val="H2"/>'), { styles: style('H2', 'heading 2', '') });
    expect(doc.blocks[0].inlines[0].style).toMatchObject({ bold: false, italic: false });
  });

  it('imports hanging indents and exact line pitch', async () => {
    const doc = await load(p('x', '<w:ind w:left="600" w:hanging="300"/><w:spacing w:line="400" w:lineRule="exact"/>'), { styles: DEFAULTS });
    expect(doc.blocks[0].style).toMatchObject({ marginLeft: 40, textIndent: -20, lineHeightPt: 20 });
  });

  it('imports "at least" line spacing as a minimum, from the style too', async () => {
    const styles = DEFAULTS + style('a', 'A', '<w:pPr><w:spacing w:line="400" w:lineRule="atLeast"/></w:pPr>');
    const doc = await load(
      p('x', '<w:pStyle w:val="a"/>')
        + p('y', '<w:pStyle w:val="a"/><w:spacing w:line="0"/>')
        + p('z', '<w:pStyle w:val="a"/><w:spacing w:line="360" w:lineRule="auto"/>')
        + p('s', '<w:spacing w:line="120" w:lineRule="atLeast"/>'),
      { styles },
    );
    const [min, none, multiple, small] = doc.blocks.map((b) => b.style);
    expect(min).toMatchObject({ minLineHeightPt: 20 });
    expect(min).not.toHaveProperty('lineHeightPt');
    // At least nothing is single spacing.
    expect(none).toMatchObject({ lineHeight: 1, authoredLineHeight: true });
    expect(none).not.toHaveProperty('minLineHeightPt');
    expect(multiple).toMatchObject({ lineHeight: 1.5 });
    expect(multiple).not.toHaveProperty('minLineHeightPt');
    // What older clients read never gets tighter than single.
    expect(small).toMatchObject({ lineHeight: 1, minLineHeightPt: 6 });
  });

  it('reads a first-line indent beside hanging="0", within one element and across layers', async () => {
    const styles = DEFAULTS + style('a', 'A', '<w:pPr><w:ind w:hanging="300"/></w:pPr>');
    const doc = await load(p('x', '<w:pStyle w:val="a"/><w:ind w:hanging="0" w:firstLine="300"/>')
      + p('y', '<w:pStyle w:val="a"/><w:ind w:firstLine="300" w:hanging="0"/>'), { styles });
    expect(doc.blocks.map((b) => b.style.textIndent)).toEqual([20, 20]);
  });

  it('sizes an empty line by its paragraph mark', async () => {
    const doc = await load('<w:p><w:pPr><w:rPr><w:sz w:val="40"/></w:rPr></w:pPr></w:p>', { styles: DEFAULTS });
    expect(doc.blocks[0].inlines).toMatchObject([{ text: '', style: { fontSize: 20, fontFamily: 'Calibri' } }]);
  });

  it('maps character spacing, logical alignments and w:start, and joins equal runs', async () => {
    const doc = await load(p('a', '<w:jc w:val="end"/><w:ind w:start="300"/>', '<w:spacing w:val="20"/>')
      + p('b', '<w:jc w:val="distribute"/>') + '<w:p><w:r><w:t>c</w:t></w:r><w:r><w:t>d</w:t></w:r></w:p>');
    expect(doc.blocks[0].style).toMatchObject({ alignment: 'right', marginLeft: 20 });
    expect(doc.blocks[0].inlines[0].style.letterSpacing).toBe(1);
    expect(doc.blocks[1].style.alignment).toBe('justify');
    expect(doc.blocks[2].inlines.map((i) => i.text)).toEqual(['cd']);
  });

  it('keeps text bold when the document default, not the paragraph style, is bold', async () => {
    const doc = await load(p('x', '', '<w:rStyle w:val="s"/>'), {
      styles: '<w:docDefaults><w:rPrDefault><w:rPr><w:b/></w:rPr></w:rPrDefault></w:docDefaults>'
        + style('s', 'Strong', '<w:rPr><w:b/></w:rPr>', 'character'),
    });
    expect(doc.blocks[0].inlines[0].style.bold).toBe(true);
  });

  it('accepts an English heading id under a localized name', async () => {
    const doc = await load(p('x', '<w:pStyle w:val="Heading2"/>'), { styles: DEFAULTS + style('Heading2', '제목 2', '') });
    expect(doc.blocks[0]).toMatchObject({ type: 'heading', headingLevel: 2 });
  });

  it('reads w:val="off" as off in a style', async () => {
    const styles = DEFAULTS + style('a', 'A', '<w:rPr><w:b/></w:rPr>') + style('b', 'B', '<w:basedOn w:val="a"/><w:rPr><w:b w:val="off"/></w:rPr>');
    const doc = await load(p('x', '<w:pStyle w:val="b"/>'), { styles });
    expect(doc.blocks[0].inlines[0].style.bold).toBeFalsy();
  });

  it("gives way to a named style's spacing when one is applied in the editor", async () => {
    const imported = await load(p('x'), { styles: DEFAULTS });
    const editor = new Doc(new MemDocStore(imported));
    const plain = effectiveBlockSpacing(editor.document.blocks[0], undefined, { namedStyleSpacing: true });
    expect(plain.marginBottom).toBeCloseTo(160 / 15);
    editor.setBlockType(imported.blocks[0].id, 'heading', { headingLevel: 1 });
    const fresh: Block = { ...imported.blocks[0], type: 'heading', headingLevel: 1, style: { ...DEFAULT_BLOCK_STYLE } };
    expect(effectiveBlockSpacing(editor.document.blocks[0], undefined, { namedStyleSpacing: true }))
      .toEqual(effectiveBlockSpacing(fresh, undefined, { namedStyleSpacing: true }));
  });

  it('honours contextualSpacing between paragraphs of one style', async () => {
    const cs = '<w:pStyle w:val="L"/>';
    const doc = await load(p('a', cs) + p('b', cs) + p('c'), {
      styles: DEFAULTS + style('L', 'List Paragraph', '<w:pPr><w:contextualSpacing/></w:pPr>'),
    });
    expect(doc.blocks[0].style.marginBottom).toBe(0);
    expect(doc.blocks[1].style.marginBottom).toBeCloseTo(160 / 15);
  });

  describe('the gap between two paragraphs', () => {
    const gap = (before: number, after: number) => `<w:spacing w:before="${before}" w:after="${after}"/>`;
    const margins = (blocks: Block[]) => blocks.map(({ style: s }) => [s.marginTop, s.marginBottom]);

    it('is the larger of the two spaces, not their sum', async () => {
      const body = p('a', gap(150, 300)) + p('b', gap(150, 150)) + p('c', gap(300, 150));
      const doc = await load(body, { styles: DEFAULTS });
      expect(margins(doc.blocks)).toEqual([[10, 20], [0, 0], [20, 10]]);
      const summed = await load(body, {
        styles: DEFAULTS, settings: '<w:compat><w:doNotUseHTMLParagraphAutoSpacing/></w:compat>',
      });
      expect(margins(summed.blocks)).toEqual([[10, 20], [10, 10], [20, 10]]);
    });

    it('is 14 pt where Word sets it, and none inside a list or a cell', async () => {
      const auto = '<w:spacing w:before="100" w:beforeAutospacing="1" w:after="100" w:afterAutospacing="1"/>';
      const num = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>${auto}`;
      const parts = {
        styles: DEFAULTS,
        numbering: '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="-"/></w:lvl></w:abstractNum>'
          + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
      };
      const gaps = (blocks: Block[]) => blocks.slice(1)
        .map((b, i) => Math.round(blocks[i].style.marginBottom + b.style.marginTop));
      const doc = await load(p('a', auto) + p('b', num) + p('c', num) + p('d', auto), parts);
      expect(gaps(doc.blocks)).toEqual([19, 0, 19]);
      const cell = await load(
        `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${p('a', auto)}${p('b', auto)}</w:tc></w:tr></w:tbl>`, parts,
      );
      const { blocks } = cell.blocks[0].tableData!.rows[0].cells[0];
      expect([blocks[0].style.marginTop, ...gaps(blocks), blocks[1].style.marginBottom]).toEqual([0, 19, 0]);
      // Off is off: the plain values count again.
      const off = await load(p('a', '<w:spacing w:before="150" w:beforeAutospacing="0"/>'), parts);
      expect(off.blocks[0].style.marginTop).toBe(10);
    });

    it('leaves a file without defaults to the named styles', async () => {
      const doc = await load(p('a') + p('b', '<w:spacing w:before="150"/>'));
      expect(doc.blocks[0].style.authoredMarginBottom).toBeUndefined();
      expect(doc.blocks[1].style.marginTop).toBe(10);
    });
  });

  it('takes borders and cell paragraph spacing from the table style', async () => {
    const doc = await load(
      `<w:tbl><w:tblPr><w:tblStyle w:val="G"/></w:tblPr><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${p('c')}</w:tc></w:tr></w:tbl>`,
      {
        styles: DEFAULTS + style('B', 'Base Grid', '<w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8" w:color="FF0000"/></w:tblBorders></w:tblPr>', 'table')
          + style('G', 'Table Grid', '<w:basedOn w:val="B"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>', 'table'),
      },
    );
    const cell = doc.blocks[0].tableData!.rows[0].cells[0];
    expect(cell.style.borderTop).toMatchObject({ color: '#FF0000', style: 'solid' });
    expect(cell.blocks[0].style).toMatchObject({ marginBottom: 0, lineHeight: 1 });
  });

  it('reads the right indent and what keeps a paragraph together', async () => {
    const doc = await load(
      p('a', '<w:keepNext/><w:keepLines/><w:wordWrap w:val="0"/><w:ind w:right="150"/>')
        + p('b', '<w:widowControl w:val="0"/><w:ind w:end="-150"/>'),
      { styles: DEFAULTS },
    );
    expect(doc.blocks[0].style)
      .toMatchObject({ marginRight: 10, breakCjk: true, widowControl: true, keepNext: true, keepLines: true });
    expect(doc.blocks[1].style.marginRight).toBe(-10);
    for (const key of ['breakCjk', 'widowControl', 'keepNext', 'keepLines']) {
      expect(doc.blocks[1].style).not.toHaveProperty(key);
    }
    // Off where the file does not say: this package's own export.
    expect((await load(p('a'))).blocks[0].style).not.toHaveProperty('widowControl');
  });

  it('lets the space of a multiple line height go over the end of a page', async () => {
    const line = (attrs: string) => p('a', `<w:spacing ${attrs}/>`);
    const { blocks } = await load(
      line('w:line="360" w:lineRule="auto"') + line('w:line="240" w:lineRule="auto"')
        + line('w:line="360" w:lineRule="exact"') + line('w:line="360" w:lineRule="atLeast"'),
      { styles: DEFAULTS },
    );
    expect(blocks.map(({ style }) => style.spacingOverflow)).toEqual([true, undefined, undefined, undefined]);
  });

  it('leaves out table rows Word hides, unless they hold something', async () => {
    const row = (name: string, trPr = '', rPr = '', tcPr = '') =>
      `<w:tr><w:trPr>${trPr}</w:trPr><w:tc><w:tcPr>${tcPr}</w:tcPr>${p(name, '', rPr)}</w:tc></w:tr>`;
    const rows = async (...trs: string[]) =>
      (await load(`<w:tbl><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid>${trs.join('')}</w:tbl>`))
        .blocks[0].tableData!.rows.map(({ cells: [cell] }) => cell.blocks.map(text).join());
    const [hidden, vanish] = ['<w:hidden/>', '<w:vanish/>'];
    expect(await rows(row('a'), row('b', hidden, vanish), row('c'))).toEqual(['a', 'c']);
    expect(await rows(row('a'), row('b', hidden), row('c', '<w:hidden w:val="0"/>'))).toEqual(['a', 'b', 'c']);
    // A merge across it, and a table with no other row, stay whole.
    const merge = (val: string) => `<w:vMerge w:val="${val}"/>`;
    const merged = row('a', '', '', merge('restart')) + row('b', hidden, vanish, merge('continue')) + row('c', '', '', merge('continue'));
    expect(await rows(merged)).toHaveLength(3);
    expect(await rows(row('b', hidden, vanish))).toHaveLength(1);
  });

  describe('width and place of a table', () => {
    // A page with 600 px for the text and 100 px beside it.
    const sect = '<w:sectPr><w:pgSz w:w="12000" w:h="15000"/><w:pgMar w:left="1500" w:right="1500" w:top="0" w:bottom="0"/></w:sectPr>';
    const mode = (val: number) => ({
      styles: DEFAULTS, settings: `<w:compat><w:compatSetting w:name="compatibilityMode" w:val="${val}"/></w:compat>`,
    });
    const table = async (tblPr: string, cols: number[], parts = mode(15), tail = sect) => {
      const grid = cols.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
      const doc = await load(
        `<w:tbl><w:tblPr>${tblPr}</w:tblPr><w:tblGrid>${grid}</w:tblGrid><w:tr>${cols.map(() => `<w:tc>${p('c')}</w:tc>`).join('')}</w:tr></w:tbl>${tail}`,
        parts,
      );
      const { style: s, tableData } = doc.blocks[0];
      return [s.marginLeft, ...tableData!.columnWidths];
    };

    it('keeps them, where every table used to be as wide as the text', async () => {
      expect(await table('', [1800, 2700])).toEqual([0, 0.2, 0.3]);
      expect(await table('<w:tblInd w:w="300" w:type="dxa"/>', [4500])).toEqual([20, 0.5]);
      expect(await table('<w:jc w:val="center"/><w:tblInd w:w="300" w:type="dxa"/>', [4500])).toEqual([150, 0.5]);
      expect(await table('<w:jc w:val="right"/>', [4500])).toEqual([300, 0.5]);
      expect(await table('<w:jc w:val="center"/>', [9900])).toEqual([-30, 1.1]);
    });

    it('reads where a table text can stand beside goes', async () => {
      const at = (attrs: string, cols = [4500]) => table(`<w:tblpPr ${attrs}/><w:jc w:val="right"/>`, cols);
      expect(await at('w:horzAnchor="margin" w:tblpXSpec="center"', [9900])).toEqual([-30, 1.1]);
      expect(await at('w:horzAnchor="text" w:tblpX="450"')).toEqual([30, 0.5]);
      expect(await at('w:horzAnchor="page" w:tblpX="1050"')).toEqual([-30, 0.5]);
      expect(await at('w:horzAnchor="page" w:tblpXSpec="right"')).toEqual([400, 0.5]);
      expect(await at('w:tblpY="1"')).toEqual([300, 0.5]);
      // Off the page: made for another one.
      expect(await at('w:horzAnchor="page" w:tblpX="-9000"')).toEqual([0, 1]);
    });

    it('lines the text up, not the edge, before Word 2013', async () => {
      const [indent] = await table('', [4500], mode(14));
      expect(indent).toBeCloseTo(-7.2);
    });

    it('fills the text width where the page is another one, or unknown', async () => {
      expect(await table('', [12000])).toEqual([0, 1]);
      expect(await table('', [4500], mode(15), '')).toEqual([0, 1]);
      expect(await table('', [4500, 0])).toEqual([0, 4500 / 4501, 1 / 4501]);
    });

    it.each([
      ['has no widths', '<w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>'],
      ['is missing', ''],
    ])('goes by the cells where the grid %s', async (_, grid) => {
      const tc = (w: number) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${p('c')}</w:tc>`;
      const doc = await load(
        `<w:tbl>${grid}<w:tr>${tc(900)}${tc(2700)}</w:tr></w:tbl>${sect}`, mode(15),
      );
      expect(doc.blocks[0].tableData!.columnWidths.map((w) => +w.toFixed(6))).toEqual([0.1, 0.3]);
    });
  });

  it('takes cell margins from the cell, the table, then its style', async () => {
    const mar = (name: string, sides: Record<string, number>) => `<w:${name}>${Object.entries(sides)
      .map(([side, w]) => `<w:${side} w:w="${w}" w:type="dxa"/>`).join('')}</w:${name}>`;
    const cellStyle = async (tblPr: string, tcPr: string, styleMar = '') => {
      const doc = await load(
        `<w:tbl><w:tblPr><w:tblStyle w:val="G"/>${tblPr}</w:tblPr><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid>`
          + `<w:tr><w:tc><w:tcPr>${tcPr}</w:tcPr>${p('c')}</w:tc></w:tr></w:tbl>`,
        { styles: DEFAULTS + style('B', 'Base', `<w:tblPr>${styleMar}</w:tblPr>`, 'table')
          + style('G', 'Grid', '<w:basedOn w:val="B"/>', 'table') },
      );
      return doc.blocks[0].tableData!.rows[0].cells[0].style;
    };
    // Word's own default is none above and below, 108 twips beside.
    expect(await cellStyle('', '')).toMatchObject({ padding: 7.2, paddingY: 0 });
    const fromStyle = mar('tblCellMar', { top: 30, left: 90, bottom: 60, right: 90 });
    expect(await cellStyle('', '', fromStyle)).toMatchObject({ padding: 6, paddingY: 3 });
    expect((await cellStyle(mar('tblCellMar', { left: 0, right: 15 }), '', fromStyle)).padding).toBe(1);
    expect((await cellStyle('', mar('tcMar', { start: 0, end: 0 }), fromStyle)).padding).toBe(0);
    expect((await cellStyle(mar('tblCellMar', { bottom: 90 }), '', fromStyle)).paddingY).toBe(4);
    // One side of a cell leaves the other to the table.
    expect((await cellStyle(mar('tblCellMar', { top: 15, bottom: 90 }), mar('tcMar', { bottom: 0 }))).paddingY).toBe(0.5);
    expect(await cellStyle('', mar('tcMar', { top: 150 }))).toMatchObject({ padding: 7.2, paddingY: 5 });
  });
});

const lvl = (i: number, fmt: string, txt: string, extra = '') =>
  `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${extra}<w:lvlText w:val="${txt}"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
const abs = (id: number, levels: string) => `<w:abstractNum w:abstractNumId="${id}">${levels}</w:abstractNum>`;
const num = (id: number, a: number, over = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${a}"/>${over}</w:num>`;
const np = (id: number, i = 0) => `<w:numPr><w:ilvl w:val="${i}"/><w:numId w:val="${id}"/></w:numPr>`;

/** What a reader sees before each paragraph, native label or text. */
const labels = (blocks: Block[]) => {
  const counters = computeListCounters(blocks);
  return blocks.map((b) => (b.type === 'list-item' ? `${counters.get(b.id) ?? '*'}|` : '') + text(b));
};

describe('DOCX import: lists', () => {
  it('imports numbered and bulleted paragraphs as list items with their margins', async () => {
    const doc = await load(p('one', np(1)) + p('sub', np(1, 1)) + p('two', np(1)) + p('dot', np(2)), {
      numbering: abs(0, lvl(0, 'decimal', '%1)') + lvl(1, 'lowerLetter', '%2.'))
        + abs(1, lvl(0, 'bullet', '\uF0A7', '').replace('</w:lvl>', '<w:rPr><w:rFonts w:ascii="Wingdings"/></w:rPr></w:lvl>'))
        + num(1, 0) + num(2, 1),
    });
    expect(labels(doc.blocks)).toEqual(['1)|one', 'a.|sub', '2)|two', '*|dot']);
    expect(doc.blocks[1]).toMatchObject({
      type: 'list-item', listKind: 'ordered', listLevel: 1,
      style: { marginLeft: 96, textIndent: -24 },
      marker: { marginLevel: 1, numbering: 'alphaLcPeriod' },
    });
    expect(doc.blocks[3]).toMatchObject({ listKind: 'unordered', marker: { char: '\uF0A7', fontFamily: 'Wingdings' } });
  });

  it('continues numbering across a plain paragraph, as Word does', async () => {
    const doc = await load(p('a', np(1)) + p('break') + p('b', np(1)) + p('c', np(1)), {
      numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0),
    });
    expect(labels(doc.blocks)).toEqual(['1.|a', 'break', '2.|b', '3.|c']);
  });

  it('restarts for a num with startOverride', async () => {
    const doc = await load(p('a', np(1)) + p('b', np(1)) + p('x') + p('c', np(2)), {
      numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0)
        + num(2, 0, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride>'),
    });
    expect(labels(doc.blocks)).toEqual(['1.|a', '2.|b', 'x', '5.|c']);
  });

  it('keeps labels the model cannot count as text', async () => {
    const doc = await load(p('총칙', np(1)) + p('목적', np(1, 1)) + p('정의', np(1, 1)) + p('가항', np(2)), {
      numbering: abs(0, lvl(0, 'decimal', '제%1조') + lvl(1, 'decimal', '%1.%2')) + abs(1, lvl(0, 'ganada', '%1.')) + num(1, 0) + num(2, 1),
    });
    expect(doc.blocks.map((b) => text(b).replace(/\s/, ' '))).toEqual(['제1조 총칙', '1.1 목적', '1.2 정의', '가. 가항']);
    expect(doc.blocks.every((b) => b.type === 'paragraph')).toBe(true);
  });

  it('keeps a numbered heading a heading, with its number as text', async () => {
    const doc = await load(p('Intro', '<w:pStyle w:val="H1"/>') + p('Next', '<w:pStyle w:val="H1"/>'), {
      styles: style('H1', 'heading 1', `<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>`),
      numbering: abs(0, lvl(0, 'decimal', '%1.', '<w:pStyle w:val="H1"/>')) + num(1, 0),
    });
    expect(doc.blocks.map((b) => [b.type, text(b).replace(/\s/, ' ')])).toEqual([['heading', '1. Intro'], ['heading', '2. Next']]);
  });

  it('bounds the label an oversized start or level text would make', async () => {
    const doc = await load(p('a', np(1)) + p('b', np(2)), {
      numbering: abs(0, lvl(0, 'upperRoman', '%1.').replace('<w:start w:val="1"/>', '<w:start w:val="2000000000"/>'))
        + abs(1, lvl(0, 'decimal', '%1'.repeat(50_000))) + num(1, 0) + num(2, 1),
    });
    expect(text(doc.blocks[0])).toBe('2000000000.\ta');
    expect(text(doc.blocks[1]).length).toBeLessThan(200);
  });

  it('follows legal numbering, level restarts, suffixes, styled lists and other formats', async () => {
    const doc = await load(
      p('a', np(1)) + p('b', np(1, 1)) + p('c', np(1)) + p('d', np(1, 1)) + p('e', np(2)) + p('f', np(3)) + p('g', np(4)), {
        numbering: abs(0, lvl(0, 'upperRoman', '%1', '<w:suff w:val="space"/>')
          + lvl(1, 'decimal', '%1.%2', '<w:lvlRestart w:val="0"/><w:isLgl/><w:suff w:val="nothing"/>'))
          + abs(1, '<w:numStyleLink w:val="ls"/>') + abs(2, '<w:styleLink w:val="ls"/>' + lvl(0, 'chosung', '%1)'))
          + abs(3, lvl(0, 'decimalZero', '%1.')) + abs(4, lvl(0, 'decimalEnclosedCircle', '%1 ', ''))
          + num(1, 0) + num(2, 1) + num(3, 3) + num(4, 4),
      });
    expect(doc.blocks.map(text)).toEqual(['I a', '1.1b', 'II c', '2.2d', 'ㄱ)\te', '01.\tf', '① \tg']);
  });

  it('drops a symbol bullet with no look-alike, and shows no marker for a blank level', async () => {
    const doc = await load(p('a', np(1)) + p('b', np(2)), {
      numbering: abs(0, lvl(0, 'bullet', String.fromCharCode(0xe123), '')) + abs(1, lvl(0, 'none', '')) + num(1, 0) + num(2, 1),
    });
    expect(doc.blocks[0]).toMatchObject({ type: 'list-item', listKind: 'unordered' });
    expect(doc.blocks[0].marker).not.toHaveProperty('char');
    expect([doc.blocks[1].type, text(doc.blocks[1])]).toEqual(['paragraph', 'b']);
  });

  it('finds the level by the style that joined the list, through a derived one', async () => {
    const doc = await load(p('x', '<w:pStyle w:val="b"/>'), {
      styles: DEFAULTS + style('a', 'A', '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>') + style('b', 'B', '<w:basedOn w:val="a"/>'),
      numbering: abs(0, lvl(0, 'decimal', '%1.') + lvl(1, 'lowerLetter', '%2.', '<w:pStyle w:val="a"/>')) + num(1, 0),
    });
    expect(doc.blocks[0]).toMatchObject({ type: 'list-item', listLevel: 1 });
  });

  it('starts a level at its startOverride, also after its parent moves on', async () => {
    const doc = await load(p('a', np(1)) + p('b', np(1, 1)) + p('c', np(1)) + p('d', np(1, 1)), {
      numbering: abs(0, lvl(0, 'decimal', '%1.') + lvl(1, 'decimal', '%2.'))
        + num(1, 0, '<w:lvlOverride w:ilvl="1"><w:startOverride w:val="5"/></w:lvlOverride>'),
    });
    expect(labels(doc.blocks)).toEqual(['1.|a', '5.|b', '2.|c', '5.|d']);
  });

  it('restarts a level only after the level lvlRestart names', async () => {
    const doc = await load([0, 1, 2, 1, 2, 0, 1, 2].map((l) => p('x', np(1, l))).join(''), {
      numbering: abs(0, lvl(0, 'decimal', '%1.') + lvl(1, 'decimal', '%2.') + lvl(2, 'decimal', '%3.', '<w:lvlRestart w:val="1"/>')) + num(1, 0),
    });
    expect(labels(doc.blocks)).toEqual(['1.', '1.', '1.', '2.', '2.', '2.', '1.', '1.'].map((l) => `${l}|x`));
  });

  it("keeps an ordered label's own font, size and color", async () => {
    const doc = await load(p('x', np(1)), {
      numbering: abs(0, lvl(0, 'decimal', '%1.', '<w:rPr><w:rFonts w:ascii="Arial"/><w:color w:val="FF0000"/><w:sz w:val="24"/></w:rPr>')) + num(1, 0),
    });
    expect(doc.blocks[0].marker).toMatchObject({ numbering: 'arabicPeriod', fontFamily: 'Arial', fontSize: 12, color: '#FF0000' });
  });

  it('counts a header list apart from the body', async () => {
    const doc = await load(p('a', np(1)) + '<w:sectPr><w:headerReference w:type="default" r:id="h"/></w:sectPr>', {
      numbering: abs(0, lvl(0, 'ganada', '%1.')) + num(1, 0),
      rels: `<Relationship Id="h" Type="${REL}/header" Target="header1.xml"/>`,
      files: { 'word/header1.xml': `<w:hdr ${NS}>${p('h', np(1))}</w:hdr>` },
    });
    expect(text(doc.blocks[0])).toBe('가.\ta');
    expect(text(doc.header!.blocks[0])).toBe('가.\th');
  });

  it('treats numId 0 and an undefined num as no list', async () => {
    const doc = await load(p('a', np(0)) + p('b', np(77)), { numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0) });
    expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('numbers table cells natively only when the cell painter would agree', async () => {
    const cell = (inner: string) => `<w:tc>${inner}</w:tc>`;
    const doc = await load(
      `<w:tbl><w:tblGrid><w:gridCol w:w="1"/><w:gridCol w:w="1"/></w:tblGrid><w:tr>${cell(p('a', np(1)) + p('b', np(1)))}${cell(p('c', np(1)))}</w:tr></w:tbl>`,
      { numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0) },
    );
    const [first, second] = doc.blocks[0].tableData!.rows[0].cells;
    expect(first.blocks.map((b) => b.type)).toEqual(['list-item', 'list-item']);
    expect(second.blocks[0].type).toBe('paragraph');
    expect(text(second.blocks[0])).toMatch(/^3\.\sc$/);
  });
});

const link = (id: string, target: string) => `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${target}" TargetMode="External"/>`;

describe('DOCX import: hyperlinks', () => {
  const h = (attrs: string, t: string) => `<w:p><w:hyperlink ${attrs}><w:r><w:t>${t}</w:t></w:r></w:hyperlink><w:r><w:t>after</w:t></w:r></w:p>`;

  it('keeps external targets, with their fragment', async () => {
    const doc = await load(h('r:id="r1"', 'go') + h('r:id="r1" w:anchor="top"', 'go'), { rels: link('r1', 'https://example.com/a?b=1&amp;c=2') });
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([['go', 'https://example.com/a?b=1&c=2'], ['after', undefined]]);
    expect(doc.blocks[1].inlines[0].style.href).toBe('https://example.com/a?b=1&c=2#top');
  });

  it('normalizes a target other URL readers would resolve elsewhere', async () => {
    const doc = await load('<w:p><w:hyperlink r:id="r1"><w:r><w:t>x</w:t></w:r></w:hyperlink></w:p>',
      { rels: link('r1', 'https://good.example\\@evil.example/') });
    expect(doc.blocks[0].inlines[0].style.href).toBe('https://good.example/@evil.example/');
  });

  it('reads the bare and anchored forms of a HYPERLINK field', async () => {
    const field = (instr: string) => `<w:p><w:fldSimple w:instr='${instr}'><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>`;
    const doc = await load(field('HYPERLINK https://a.example/') + field('HYPERLINK "https://a.example/" \\l "sec"'));
    expect(doc.blocks.map((b) => b.inlines[0].style.href)).toEqual(['https://a.example/', 'https://a.example/#sec']);
  });

  it('reads an unquoted bookmark switch', async () => {
    const doc = await load(`<w:p><w:fldSimple w:instr='HYPERLINK "https://a.example/" \\l sec \\o "tip"'><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>`);
    expect(doc.blocks[0].inlines[0].style.href).toBe('https://a.example/#sec');
  });

  it('looks for the bookmark switch outside quoted arguments', async () => {
    const field = (rest: string) => `<w:p><w:fldSimple w:instr='HYPERLINK "https://a.example/" ${rest}'><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>`;
    const doc = await load(field('\\o "C:\\logs\\l sec"') + field('\\o "C:\\logs\\l sec" \\l "real"'));
    expect(doc.blocks.map((b) => b.inlines[0].style.href)).toEqual(['https://a.example/', 'https://a.example/#real']);
  });

  it('links a field result up to its end mark, within a run and across paragraphs', async () => {
    const mark = (t: string) => `<w:fldChar w:fldCharType="${t}"/>`;
    const open = `<w:r>${mark('begin')}<w:instrText>HYPERLINK "https://a.example/"</w:instrText>${mark('separate')}`;
    const doc = await load(`<w:p>${open}<w:t>in</w:t>${mark('end')}<w:t>out</w:t></w:r></w:p>`
      + `<w:p>${open}<w:t>one</w:t></w:r></w:p><w:p><w:r><w:t>two</w:t>${mark('end')}</w:r></w:p>${p('three')}`);
    expect(doc.blocks.map((b) => b.inlines.map((i) => [i.text, i.style.href]))).toEqual([
      [['in', 'https://a.example/'], ['out', undefined]],
      [['one', 'https://a.example/']], [['two', 'https://a.example/']], [['three', undefined]],
    ]);
  });

  it('closes a field whose end mark sits in a tracked deletion', async () => {
    const mark = (t: string) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
    const doc = await load(`<w:p>${mark('begin')}<w:r><w:instrText>HYPERLINK "https://a.example/"</w:instrText></w:r>`
      + `${mark('separate')}<w:r><w:t>in</w:t></w:r><w:del>${mark('end')}</w:del><w:r><w:t>out</w:t></w:r></w:p>`);
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([['in', 'https://a.example/'], ['out', undefined]]);
  });

  it('drops unsafe and internal targets but keeps the text', async () => {
    const doc = await load(h('r:id="r1"', 'x') + h('w:anchor="bm"', 'y'), { rels: link('r1', 'javascript:alert(1)') });
    for (const b of doc.blocks) {
      expect(b.inlines.every((i) => i.style.href === undefined)).toBe(true);
      expect(text(b)).toMatch(/after$/);
    }
  });

  it('reads HYPERLINK fields, complex and simple', async () => {
    const f = (t: string) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
    const doc = await load(
      `<w:p>${f('begin')}<w:r><w:instrText> HYPERLINK "https://example.com/" </w:instrText></w:r>${f('separate')}<w:r><w:t>go</w:t></w:r>${f('end')}<w:r><w:t>after</w:t></w:r></w:p>`
      + '<w:p><w:fldSimple w:instr=" HYPERLINK &quot;https://example.org/&quot; "><w:r><w:t>s</w:t></w:r></w:fldSimple></w:p>',
    );
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([['go', 'https://example.com/'], ['after', undefined]]);
    expect(doc.blocks[1].inlines[0].style.href).toBe('https://example.org/');
  });
});

describe('DOCX import: images the editor cannot show', () => {
  const WMF = new Uint8Array(32);
  WMF.set([0xd7, 0xcd, 0xc6, 0x9a]);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const img = (id: string) => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><a:blip r:embed="${id}"/></wp:inline></w:drawing></w:r></w:p>`;
  const rel = (id: string, f: string) => `<Relationship Id="${id}" Type="${REL}/image" Target="media/${f}"/>`;
  const parts: Parts = {
    rels: rel('r1', 'a.wmf') + rel('r2', 'b.png'),
    files: { 'word/media/a.wmf': WMF, 'word/media/b.png': PNG },
  };
  /** Refuses what the backend refuses. */
  const strict = async (blob: Blob, name: string) => {
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(blob.type)) throw new Error('400');
    return `u/${name}`;
  };
  const srcs = (blocks: Block[]) => blocks.flatMap((b) => b.inlines).flatMap((i) => i.style.image?.src ?? []);

  it('skips and counts them instead of failing the import', async () => {
    const onImageSkipped = vi.fn();
    const doc = await load(img('r1') + img('r2') + p('text'), parts, strict, { onImageSkipped });
    expect(srcs(doc.blocks)).toEqual(['u/r2.png']);
    expect(text(doc.blocks[2])).toBe('text');
    expect(onImageSkipped).toHaveBeenCalledTimes(1);
  });

  it('converts them when a converter is supplied', async () => {
    const convertImage = vi.fn(async () => ({ bytes: PNG, mime: 'image/png' }));
    const doc = await load(img('r1'), parts, strict, { convertImage });
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/wmf');
    expect(srcs(doc.blocks)).toEqual(['u/r1.png']);
  });

  it('skips an image whose conversion throws', async () => {
    const doc = await load(img('r1') + p('t'), parts, strict, { convertImage: async () => { throw new Error('bad'); } });
    expect(srcs(doc.blocks)).toEqual([]);
  });

  it('skips an image the converter returns nothing usable for', async () => {
    for (const out of [undefined, { bytes: WMF, mime: 'image/png' }]) {
      const onImageSkipped = vi.fn();
      const doc = await load(img('r1'), parts, strict, { convertImage: async () => out, onImageSkipped });
      expect(srcs(doc.blocks)).toEqual([]);
      expect(onImageSkipped).toHaveBeenCalledTimes(1);
    }
  });

  it('brings progress to its total when a picture is left out', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document ${NS}><w:body>${img('r1')}${img('r2')}</w:body></w:document>`);
    zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.rels}</Relationships>`);
    for (const [path, bytes] of Object.entries(parts.files!)) zip.file(path, bytes);
    const seen: number[][] = [];
    await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), strict,
      (done, total) => seen.push([done, total]), { convertImage: async () => undefined });
    expect(seen).toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it('links a picture by the field marks before it in its run', async () => {
    const mark = (t: string) => `<w:fldChar w:fldCharType="${t}"/>`;
    const open = `${mark('begin')}<w:instrText>HYPERLINK "https://a.example/"</w:instrText>${mark('separate')}`;
    const vml = '<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:10pt;height:10pt"><v:imagedata r:id="r2"/></v:shape></w:pict></w:r></w:p>';
    const linked = (xml: string) => xml.replace('<w:r>', `<w:r>${open}`).replace('</w:r>', `${mark('end')}</w:r>`);
    const doc = await load([img('r2'), vml].map((x) => linked(x) + p('after')).join(''), parts, strict);
    expect(doc.blocks.map((b) => [!!b.inlines[0].style.image, b.inlines[0].style.href])).toEqual([
      [true, 'https://a.example/'], [false, undefined], [true, 'https://a.example/'], [false, undefined],
    ]);
  });

  it('links a picture by the fields still open where it stands', async () => {
    const mark = (t: string) => `<w:fldChar w:fldCharType="${t}"/>`;
    const open = `${mark('begin')}<w:instrText>HYPERLINK "https://a.example/"</w:instrText>${mark('separate')}`;
    const page = `${mark('begin')}<w:instrText>PAGE</w:instrText>${mark('separate')}`;
    const at = (before: string, after: string) => img('r2').replace('<w:r>', `<w:r>${before}`).replace('</w:r>', `${after}</w:r>`);
    const end = mark('end');
    const doc = await load(at(open + end, '') + at(open + page, end + end) + at(open + page + end, end), parts, strict);
    expect(doc.blocks.map((b) => b.inlines[0].style.href)).toEqual([undefined, 'https://a.example/', 'https://a.example/']);
  });

  it('leaves alone a picture only a tracked deletion refers to', async () => {
    const onImageSkipped = vi.fn();
    const deleted = img('r1').replace('<w:r>', '<w:del><w:r>').replace('</w:r>', '</w:r></w:del>');
    await load(deleted + p('text'), parts, strict, { onImageSkipped });
    expect(onImageSkipped).not.toHaveBeenCalled();
  });

  it('leaves alone a picture no paragraph refers to any more', async () => {
    const onImageSkipped = vi.fn();
    const uploader = vi.fn(strict);
    await load(p('text'), parts, uploader, { onImageSkipped });
    expect(onImageSkipped).not.toHaveBeenCalled();
    expect(uploader).not.toHaveBeenCalled();
  });

  it('does not hand the converter a bitmap too large to decode', async () => {
    const bmp = new Uint8Array(64);
    bmp.set([0x42, 0x4d]);
    const view = new DataView(bmp.buffer);
    view.setUint32(14, 40, true);
    view.setInt32(18, 100_000, true);
    view.setInt32(22, 100_000, true);
    const convertImage = vi.fn(async () => ({ bytes: PNG, mime: 'image/png' }));
    const onImageSkipped = vi.fn();
    const huge = { rels: rel('r1', 'a.bmp'), files: { 'word/media/a.bmp': bmp } };
    await load(img('r1'), huge, strict, { convertImage, onImageSkipped });
    expect(convertImage).not.toHaveBeenCalled();
    expect(onImageSkipped).toHaveBeenCalledTimes(1);
    view.setInt32(18, 10, true);
    view.setInt32(22, 10, true);
    await load(img('r1'), huge, strict, { convertImage });
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/bmp');
  });

  it('still fails when a supported image cannot be uploaded', async () => {
    await expect(load(img('r2'), parts, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  });
});
