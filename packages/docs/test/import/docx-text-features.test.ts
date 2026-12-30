// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { createBlock, type Block, type Document } from '../../src/model/types.js';
import { footnoteIds } from '../../src/model/footnotes.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relsXml = (inner = '') =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;

/** Import a document with this body; `parts` are other files, by path. */
async function loadDocument(body: string, parts: Record<string, string> = {}): Promise<Document> {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels', relsXml());
  for (const [path, xml] of Object.entries(parts)) zip.file(path, xml);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
}

const load = async (body: string, parts?: Record<string, string>): Promise<Block[]> => (await loadDocument(body, parts)).blocks;

const t = (s: string) => `<w:t xml:space="preserve">${s}</w:t>`;
const r = (inner: string, rPr = '') => `<w:r><w:rPr>${rPr}</w:rPr>${inner}</w:r>`;
const p = (runs: string, pPr = '') => `<w:p><w:pPr>${pPr}</w:pPr>${runs}</w:p>`;
const styles = (inner: string) => ({ 'word/styles.xml': `<w:styles ${NS}>${inner}</w:styles>` });
const BREAK = '<w:br w:type="page"/>';
const cell = (inner: string) => `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${inner}</w:tc></w:tr></w:tbl>`;

const text = (b: Block) => b.inlines.map((i) => i.text).join('');
/** One line per block: its text, or its type when it has none to show. */
const outline = (blocks: Block[]) => blocks.map((b) =>
  b.type === 'page-break' || b.type === 'horizontal-rule' || b.type === 'table' ? `<${b.type}>` : text(b));

describe('DOCX import: page breaks', () => {
  it('splits a paragraph at a page break, the rest going on without its first-line format', async () => {
    const blocks = await load(p(
      r(t('a') + BREAK + t('b'), '<w:b/>') + r(t('c')),
      '<w:ind w:firstLine="300"/><w:spacing w:before="150"/>',
    ));
    expect(outline(blocks)).toEqual(['a', '<page-break>', 'bc']);
    expect(blocks[0].style).toMatchObject({ textIndent: 20, marginTop: 10 });
    expect(blocks[2].style).toMatchObject({ textIndent: 0, marginTop: 0, authoredMarginTop: true });
    expect(blocks[2].inlines.map((i) => !!i.style.bold)).toEqual([true, false]);
    expect(new Set(blocks.map((b) => b.id)).size).toBe(3);
  });

  it('adds no empty line for a break at either end of a paragraph', async () => {
    expect(outline(await load(p(r(BREAK)) + p(r(BREAK + t('x'))) + p(r(t('y') + BREAK)) + p(r(t('z'))))))
      .toEqual(['<page-break>', '<page-break>', 'x', 'y', '<page-break>', 'z']);
  });

  it('leaves an empty paragraph after a break that ends the document', async () => {
    expect(outline(await load(p(r(t('x') + BREAK))))).toEqual(['x', '<page-break>', '']);
  });

  it('keeps the list label on the part that is shown first', async () => {
    const numbering = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/>`
      + '<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="600" w:hanging="300"/></w:pPr></w:lvl></w:abstractNum>'
      + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
    const num = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const blocks = await load(p(r(t('a') + BREAK + t('b')), num) + p(r(BREAK + t('c')), num), { 'word/numbering.xml': numbering });
    expect(outline(blocks)).toEqual(['a', '<page-break>', 'b', '<page-break>', 'c']);
    expect(blocks.map((b) => b.type)).toEqual(['list-item', 'page-break', 'paragraph', 'page-break', 'list-item']);
    expect(blocks[2].style).toMatchObject({ marginLeft: 40, textIndent: 0 });
    expect(blocks[4].marker?.startAt).toBe(2);
  });

  it('keeps a page break in a table cell a line break: a cell cannot hold one', async () => {
    const [table] = await load(cell(p(r(t('a') + BREAK + t('b')))));
    expect(outline(table.tableData!.rows[0].cells[0].blocks)).toEqual(['a\nb']);
  });

  it('honours pageBreakBefore, from the style too, but not where a page starts anyway', async () => {
    const on = '<w:pageBreakBefore/>';
    const blocks = await load(
      p(r(t('a')), on) + p(r(t('b')), on) + p(r(t('c')), '<w:pStyle w:val="S"/>')
        + p(r(t('d')), '<w:pStyle w:val="S"/><w:pageBreakBefore w:val="0"/>') + p(r(t('e') + BREAK)) + p(r(t('f')), on),
      styles(`<w:style w:type="paragraph" w:styleId="S"><w:name w:val="S"/><w:pPr>${on}</w:pPr></w:style>`),
    );
    expect(outline(blocks)).toEqual(['a', '<page-break>', 'b', '<page-break>', 'c', 'd', 'e', '<page-break>', 'f']);
  });

  it('keeps the number of a paragraph that is only a page break', async () => {
    const numbering = { 'word/numbering.xml': `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1)"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>` };
    const item = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const blocks = await load(p(r(BREAK), item) + p(r(t('b')), item), numbering);
    expect(blocks.map((b) => b.type)).toEqual(['list-item', 'page-break', 'list-item']);
  });

  it('adds one page break, not two, around a hidden paragraph', async () => {
    const hidden = p('', '<w:rPr><w:vanish/></w:rPr>');
    const blocks = await load(p(`<w:r>${t('a')}<w:br w:type="page"/></w:r>`) + hidden + p(`<w:r>${t('b')}</w:r>`, '<w:pageBreakBefore/>'));
    expect(blocks.filter((b) => b.type === 'page-break')).toHaveLength(1);
  });

  it('starts a page for a section break unless the next section is continuous', async () => {
    const sect = (type: string) => `<w:sectPr>${type && `<w:type w:val="${type}"/>`}</w:sectPr>`;
    // The type belongs to the section that follows, not to the one it ends.
    const blocks = await load(
      p(r(t('a')), sect('continuous')) + p(r(t('b')), sect('')) + p(r(t('c')), sect('continuous')) + p(r(t('d'))) + sect('oddPage'),
    );
    expect(outline(blocks)).toEqual(['a', '<page-break>', 'b', 'c', '<page-break>', 'd']);
  });

  it('returns the page breaks this package exports', async () => {
    const para = (s: string) => ({ ...createBlock(), inlines: [{ text: s, style: {} }] });
    const blob = await DocxExporter.export({ blocks: [para('a'), createBlock('page-break'), para('b')] });
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      // jsdom's Blob has no arrayBuffer().
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    const { blocks } = await DocxImporter.import(buffer);
    expect(outline(blocks)).toEqual(['a', '<page-break>', 'b']);
  });
});

describe('DOCX import: characters written as elements', () => {
  it('keeps non-breaking hyphens and carriage returns', async () => {
    const [b] = await load(p(r(`${t('a')}<w:noBreakHyphen/>${t('b')}<w:cr/>${t('c')}`)));
    expect(text(b)).toBe('a\u2011b\nc');
  });

  it('maps symbol-font characters, and leaves an unknown one in its own font', async () => {
    const sym = (font: string, char: string) => `<w:sym w:font="${font}" w:char="${char}"/>`;
    const [b] = await load(p(r(
      sym('Wingdings', 'F0FE') + sym('Symbol', 'F0B3') + sym('Wingdings', '6C') + sym('Webdings', 'F061') + sym('Arial', '00E9') + sym('Symbol', 'zz'),
      '<w:rFonts w:ascii="Calibri"/>',
    )));
    expect(b.inlines.map((i) => [i.text, i.style.fontFamily])).toEqual([
      ['\u2611\u2265\u25cf', 'Calibri'], ['\uf061', 'Webdings'], ['\u00e9', 'Calibri'],
    ]);
  });
});

describe('DOCX import: hidden text', () => {
  it('leaves out hidden runs, by direct formatting or style, but follows their fields', async () => {
    const [b] = await load(
      p(r(t('a')) + r(t('x'), '<w:vanish/>') + r(t('y'), '<w:rStyle w:val="H"/>') + r(t('b'), '<w:rStyle w:val="H"/><w:vanish w:val="0"/>')
        + r('<w:fldChar w:fldCharType="begin"/><w:instrText>HYPERLINK "https://example.com/"</w:instrText><w:fldChar w:fldCharType="separate"/>', '<w:vanish/>')
        + r(t('link')) + r('<w:fldChar w:fldCharType="end"/>', '<w:vanish/>') + r(t('c'))),
      styles('<w:style w:type="character" w:styleId="H"><w:name w:val="H"/><w:rPr><w:vanish/></w:rPr></w:style>'),
    );
    expect(b.inlines.map((i) => [i.text, i.style.href])).toEqual([['ab', undefined], ['link', 'https://example.com/'], ['c', undefined]]);
  });

  it('shows text both its paragraph and its character style hide', async () => {
    // Between the two levels the property is a toggle (ECMA-376 17.7.3); along
    // one basedOn chain it is not.
    const hide = '<w:rPr><w:vanish/></w:rPr>';
    const parts = styles(`<w:style w:type="paragraph" w:styleId="P">${hide}</w:style><w:style w:type="character" w:styleId="A">${hide}</w:style>`
      + `<w:style w:type="character" w:styleId="B"><w:basedOn w:val="A"/>${hide}</w:style>`);
    const run = r(t('x'), '<w:rStyle w:val="B"/>');
    expect(outline(await load(p(run + r(t('y')), '<w:pStyle w:val="P"/>') + p(run + r(t('z'))), parts))).toEqual(['x', 'z']);
  });

  it('drops a paragraph whose mark is hidden too, and keeps one whose mark is not', async () => {
    const hidden = '<w:rPr><w:vanish/></w:rPr>';
    const blocks = await load(
      p(r(t('a'))) + p(r(t('x'), '<w:vanish/>'), hidden) + p(r(t('y'), '<w:vanish/>')) + p(r(t('b')), hidden)
        + cell(p(r(t('z'), '<w:vanish/>'), hidden)),
    );
    expect(outline(blocks)).toEqual(['a', '', 'b', '<table>']);
    expect(outline(blocks[3].tableData!.rows[0].cells[0].blocks)).toEqual(['']);
  });
});

describe('DOCX import: patterned shading', () => {
  it('mixes the pattern color into the fill', async () => {
    const shd = (val: string, color: string, fill: string) => `<w:shd w:val="${val}" w:color="${color}" w:fill="${fill}"/>`;
    const blocks = await load(
      p(r(t('a'), shd('pct20', 'auto', 'FFFFFF')) + r(t('b'), shd('solid', 'FF0000', 'auto')) + r(t('c'), shd('clear', 'FF0000', '00FF00')) + r(t('d'), shd('nil', 'auto', 'auto')))
        + cell(`<w:tcPr>${shd('pct50', '000000', 'auto')}</w:tcPr>${p('')}`),
    );
    expect(blocks[0].inlines.map((i) => i.style.backgroundColor)).toEqual(['#CCCCCC', '#FF0000', '#00FF00', undefined]);
    expect(blocks[1].tableData!.rows[0].cells[0].style.backgroundColor).toBe('#808080');
  });
});

describe('DOCX import: footnotes and endnotes', () => {
  const ref = (kind: string, id: string, extra = '') => r(`<w:${kind}Reference w:id="${id}" ${extra}/>`);
  const note = (kind: string, id: string, body: string) =>
    `<w:${kind} w:id="${id}">${p(r(`<w:${kind}Ref/>`) + r(t(` ${body}`)))}</w:${kind}>`;
  const part = (kind: string, inner: string) => ({
    [`word/${kind}s.xml`]: `<w:${kind}s ${NS}><w:${kind} w:type="separator" w:id="0">${p(r('<w:separator/>'))}</w:${kind}>${inner}</w:${kind}s>`,
  });

  it('keeps footnotes in the order of their references, and lists endnotes at the end', async () => {
    const { blocks, footnotes } = await loadDocument(
      p(r(t('a')) + ref('footnote', '7') + r(t('b')) + ref('endnote', '1')) + cell(p(r(t('c')) + ref('footnote', '3'))),
      { ...part('footnote', note('footnote', '3', 'three') + note('footnote', '7', 'seven') + note('footnote', '9', 'unused')),
        ...part('endnote', note('endnote', '1', 'end')) },
    );
    expect(outline(blocks)).toEqual(['a*bi', '<table>', '<horizontal-rule>', 'i end']);
    // The number and the space after it are drawn, not stored.
    expect(footnotes!.notes.map((n) => outline(n.blocks))).toEqual([['seven'], ['three']]);
    expect(footnoteIds(blocks)).toEqual(footnotes!.notes.map(({ id }) => id));
    expect(blocks[0].inlines.map((i) => !!i.style.superscript)).toEqual([false, true, false, true]);
    expect(blocks[3].inlines.map((i) => !!i.style.superscript)).toEqual([true, false]);
    expect(outline(blocks[1].tableData!.rows[0].cells[0].blocks)).toEqual(['c*']);
  });

  it('takes the number format from the settings, and a custom mark as written', async () => {
    const blocks = await load(
      p(ref('footnote', '1') + r('<w:footnoteReference w:id="2" w:customMarkFollows="1"/>' + t('*')) + ref('footnote', '3')),
      { ...part('footnote', note('footnote', '1', 'x') + `<w:footnote w:id="2">${p(r(t('* y')))}</w:footnote>` + note('footnote', '3', 'z')),
        'word/settings.xml': `<w:settings ${NS}><w:footnotePr><w:numFmt w:val="upperRoman"/></w:footnotePr></w:settings>` },
    );
    // A custom mark does not use up a number.
    expect(outline(blocks)).toEqual(['I*II', '<horizontal-rule>', 'I x', '* y', 'II z']);
  });

  it('ignores references that are deleted, hidden or lead nowhere', async () => {
    const blocks = await load(
      p(`<w:del>${ref('footnote', '1')}</w:del>` + r('<w:footnoteReference w:id="1"/>', '<w:vanish/>') + ref('footnote', '5') + ref('footnote', '0') + r(t('a'))),
      part('footnote', note('footnote', '1', 'x')),
    );
    expect(outline(blocks)).toEqual(['a']);
  });

  it("resolves a note's links in its own part, and a note that refers to itself", async () => {
    const link = `<w:footnote w:id="1">${p(r('<w:footnoteRef/>') + `<w:hyperlink r:id="rId1">${r(t('site'))}</w:hyperlink>` + ref('footnote', '1'))}</w:footnote>`;
    const { footnotes } = await loadDocument(p(ref('footnote', '1')), {
      ...part('footnote', link),
      'word/_rels/footnotes.xml.rels': relsXml(`<Relationship Id="rId1" Type="${REL}/hyperlink" Target="https://example.com/" TargetMode="External"/>`),
    });
    const [{ blocks }] = footnotes!.notes;
    expect(outline(blocks)).toEqual(['site1']);
    expect(blocks[0].inlines[0].style.href).toBe('https://example.com/');
  });
});
