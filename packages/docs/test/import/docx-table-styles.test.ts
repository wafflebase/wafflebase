// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import type { TableCell, TableData } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const DEFAULTS = '<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="20"/></w:rPr></w:rPrDefault></w:docDefaults>';

async function load(body: string, styles = DEFAULTS) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  if (styles) zip.file('word/styles.xml', `<w:styles ${NS}>${styles}</w:styles>`);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
}

const p = (pPr = '', rPr = '') => `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t>x</w:t></w:r></w:p>`;
const tc = (tcPr = '', content = p()) => `<w:tc><w:tcPr>${tcPr}</w:tcPr>${content}</w:tc>`;
const tr = (cells: string, trPr = '') => `<w:tr><w:trPr>${trPr}</w:trPr>${cells}</w:tr>`;
const tbl = (rows: string, tblPr = '', cols = 1) =>
  `<w:tbl><w:tblPr>${tblPr}</w:tblPr><w:tblGrid>${'<w:gridCol w:w="1000"/>'.repeat(cols)}</w:tblGrid>${rows}</w:tbl>`;
const fill = (color: string) => `<w:tcPr><w:shd w:val="clear" w:fill="${color}"/></w:tcPr>`;
const part = (type: string, inner: string) => `<w:tblStylePr w:type="${type}">${inner}</w:tblStylePr>`;
const tableStyle = (inner: string, id = 'T', extra = '') =>
  `<w:style w:type="table" w:styleId="${id}"><w:name w:val="${id}"/>${extra}${inner}</w:style>`;

/** A 4 x 4 table of a style; `at` overrides the XML of single cells. */
async function styled(inner: string, look: string, at: Record<string, string> = {}, styles = tableStyle(inner)): Promise<TableData> {
  const rows = [0, 1, 2, 3].map((r) => tr([0, 1, 2, 3].map((c) => at[`${r}${c}`] ?? tc()).join(''))).join('');
  const doc = await load(tbl(rows, `<w:tblStyle w:val="T"/>${look}`, 4), DEFAULTS + styles);
  return doc.blocks[0].tableData!;
}
const ALL = '<w:tblLook w:val="01E0"/>';
const map = (data: TableData, of: (cell: TableCell) => unknown) => data.rows.map(({ cells }) => cells.map(of));
const fills = (data: TableData) => map(data, (cell) => cell.style.backgroundColor?.slice(1) ?? '-').map((row) => row.join(' '));

describe('DOCX import: conditional formats of a table style', () => {
  const PARTS = ['wholeTable', 'band1Vert', 'band2Vert', 'band1Horz', 'band2Horz', 'firstCol', 'lastCol', 'firstRow', 'lastRow'];
  const code = (name: string) => (PARTS.indexOf(name) + 1).toString().repeat(6);

  it('lays rows over columns over bands, whatever order the file has them in', async () => {
    const parts = ['nwCell', 'lastRow', 'firstRow', 'firstCol', 'lastCol', 'band1Horz', 'band2Horz']
      .map((name) => part(name, fill(name === 'nwCell' ? 'ABCDEF' : code(name)))).join('');
    expect(fills(await styled(parts, ALL))).toEqual([
      `ABCDEF ${code('firstRow')} ${code('firstRow')} ${code('firstRow')}`,
      `${code('firstCol')} ${code('band1Horz')} ${code('band1Horz')} ${code('lastCol')}`,
      `${code('firstCol')} ${code('band2Horz')} ${code('band2Horz')} ${code('lastCol')}`,
      `${code('lastRow')} ${code('lastRow')} ${code('lastRow')} ${code('lastRow')}`,
    ]);
  });

  it('uses only what the look of the table turns on', async () => {
    const parts = part('firstRow', fill('111111')) + part('band1Horz', fill('222222')) + part('band1Vert', fill('333333'));
    const none = '- - - -';
    // No header: the first band starts at the first row.
    const bands = ['222222 222222 222222 222222', none];
    expect(fills(await styled(parts, '<w:tblLook w:val="0400"/>'))).toEqual([...bands, ...bands]);
    expect(fills(await styled(parts, '<w:tblLook w:val="0600"/>'))).toEqual([none, none, none, none]);
    // The attributes win over the older bits.
    const named = '<w:tblLook w:val="0000" w:firstRow="1" w:noHBand="1" w:noVBand="1"/>';
    expect(fills(await styled(parts, named))).toEqual(['111111 111111 111111 111111', none, none, none]);
    // Neither says anything: bands, no header.
    expect(fills(await styled(parts, ''))[0]).toBe('222222 222222 222222 222222');
  });

  it('goes by the look, not by what a cell says it is', async () => {
    const lie = tc('<w:cnfStyle w:val="100000000000" w:firstRow="1"/>');
    const data = await styled(part('firstRow', fill('111111')), '<w:tblLook w:val="0620"/>', { 22: lie });
    expect(fills(data)[2]).toBe('- - - -');
  });

  it('bands by the size the style gives, and by one where that makes no sense', async () => {
    const bands = (size: string) =>
      `<w:tblPr><w:tblStyleRowBandSize w:val="${size}"/></w:tblPr>${part('band1Horz', fill('111111'))}`;
    const first = async (size: string) =>
      (await styled(bands(size), '<w:tblLook w:val="0400"/>')).rows.map(({ cells }) => !!cells[0].style.backgroundColor);
    expect(await first('2')).toEqual([true, true, false, false]);
    for (const size of ['0', '-1', 'x', 'NaN']) expect(await first(size)).toEqual([true, false, true, false]);
  });

  it('formats the text and paragraphs of a part, below their own formatting', async () => {
    const header = part('firstRow',
      '<w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr>');
    const own = tc('', p('<w:spacing w:after="150"/>', '<w:b w:val="0"/>'));
    const data = await styled(header, ALL, { '01': own });
    const [[a, b], [c]] = map(data, (cell) => cell.blocks[0]) as TableCell['blocks'][];
    expect(a.inlines[0].style).toMatchObject({ bold: true, color: '#FFFFFF' });
    expect(a.style.marginBottom).toBe(4);
    expect(b.inlines[0].style.bold).toBeFalsy();
    expect(b.inlines[0].style.color).toBe('#FFFFFF');
    expect(b.style.marginBottom).toBe(10);
    expect(c.inlines[0].style.bold).toBeFalsy();
  });

  it('lets a cell override the fill, with none too', async () => {
    const data = await styled(part('firstRow', fill('111111')), ALL, {
      '00': tc('<w:shd w:val="clear" w:fill="222222"/>'), '01': tc('<w:shd w:val="clear" w:fill="auto"/>'),
    });
    expect(fills(data)[0]).toBe('222222 - 111111 111111');
  });

  it('takes the parts of the style it is based on', async () => {
    const styles = tableStyle(part('firstRow', fill('111111') ), 'B')
      + tableStyle(part('lastRow', fill('222222')), 'T', '<w:basedOn w:val="B"/>');
    const data = await styled('', '<w:tblLook w:val="0660"/>', {}, styles);
    expect(fills(data)).toEqual(['111111 111111 111111 111111', '- - - -', '- - - -', '222222 222222 222222 222222']);
  });

  it('draws the edge of a part around it and its inside lines within', async () => {
    const line = (name: string, sz: number) => `<w:${name} w:val="single" w:sz="${sz}"/>`;
    const header = part('firstRow', `<w:tcPr><w:tcBorders>${line('top', 8)}${line('bottom', 16)}${line('insideV', 24)}</w:tcBorders></w:tcPr>`);
    const whole = `<w:tblPr><w:tblBorders>${line('insideH', 32)}${line('left', 40)}</w:tblBorders></w:tblPr>`;
    const direct = tc(`<w:tcBorders>${line('bottom', 48)}</w:tcBorders>`);
    const { rows } = await styled(whole + header, ALL, { '03': direct });
    const [a, b, , d] = rows[0].cells.map((cell) => cell.style);
    expect([a.borderTop, a.borderBottom, a.borderLeft, a.borderRight].map((x) => x!.width)).toEqual([1, 2, 5, 3]);
    expect(b.borderLeft!.width).toBe(3);
    expect(d.borderBottom!.width).toBe(6);
    expect(rows[1].cells[0].style.borderBottom!.width).toBe(4);
  });

  it('survives styles that name what every object has, or each other', async () => {
    for (const type of ['__proto__', 'constructor', 'toString']) {
      expect(fills(await styled(part(type, fill('111111')), ALL))[0]).toBe('- - - -');
    }
    const loop = tableStyle(part('firstRow', fill('111111')), 'T', '<w:basedOn w:val="U"/>')
      + tableStyle('', 'U', '<w:basedOn w:val="T"/>');
    expect(fills(await styled('', ALL, {}, loop))[0]).toBe('111111 111111 111111 111111');
  });
});

describe('DOCX import: rows and cells of a table', () => {
  const rowsOf = async (...rows: string[]) => (await load(tbl(rows.join('')))).blocks[0].tableData!;

  it('repeats the leading header rows only', async () => {
    const data = await rowsOf(
      tr(tc(), '<w:tblHeader/>'), tr(tc(), '<w:tblHeader w:val="1"/>'), tr(tc(), '<w:tblHeader w:val="0"/>'), tr(tc(), '<w:tblHeader/>'),
    );
    expect(data.rows.map((row) => row.repeatHeader)).toEqual([true, true, undefined, undefined]);
  });

  it('tells an exact row height from a least one', async () => {
    const data = await rowsOf(
      tr(tc(), '<w:trHeight w:val="300" w:hRule="exact"/>'), tr(tc(), '<w:trHeight w:val="300" w:hRule="atLeast"/>'),
      tr(tc(), '<w:trHeight w:val="300"/>'), tr(tc(), '<w:trHeight w:val="0" w:hRule="exact"/>'), tr(tc()),
    );
    expect(data.rowHeights!.slice(0, 3)).toEqual([20, 20, 20]);
    expect(data.rows.map((row) => row.exactHeight)).toEqual([true, undefined, undefined, undefined, undefined]);
  });

  it('leaves keepNext on the first paragraph of a cell, which speaks for the row', async () => {
    const keep = '<w:keepNext/>';
    const data = await rowsOf(tr(tc('', p(keep) + p(keep))), tr(tc()));
    expect(data.rows[0].cells[0].blocks.map((block) => block.style.keepNext)).toEqual([true, undefined]);
  });

  it('draws no line where a Word file asks for none', async () => {
    const lines = (data: TableData) => {
      const { borderTop, borderBottom, borderLeft, borderRight } = data.rows[0].cells[0].style;
      return [borderTop, borderBottom, borderLeft, borderRight].map((border) => border?.style);
    };
    expect(lines(await rowsOf(tr(tc())))).toEqual(['none', 'none', 'none', 'none']);
    // Without defaults it is an export of ours, which leaves out our own line.
    expect(lines((await load(tbl(tr(tc())), '')).blocks[0].tableData!)).toEqual(Array(4).fill(undefined));
  });

  it('keeps a row as high as its two uneven margins make it', async () => {
    const mar = '<w:tcMar><w:top w:w="30" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/></w:tcMar>';
    expect((await rowsOf(tr(tc(mar)))).rows[0].cells[0].style.paddingY).toBe(4);
  });
});
