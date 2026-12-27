// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const STYLES = '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Batang"/><w:sz w:val="20"/></w:rPr></w:rPrDefault></w:docDefaults>';
const LINES = '<w:docGrid w:type="lines" w:linePitch="360"/>';

async function load(body: string, grid = LINES, compat = '') {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}<w:sectPr>${grid}</w:sectPr></w:body></w:document>`);
  zip.file('word/styles.xml', `<w:styles ${NS}>${STYLES}</w:styles>`);
  zip.file('word/settings.xml', `<w:settings ${NS}><w:compat>${compat}</w:compat></w:settings>`);
  return (await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }))).blocks;
}
const p = (pPr = '', size = 20) =>
  `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr><w:sz w:val="${size}"/></w:rPr><w:t>Text</w:t></w:r></w:p>`;

describe('DOCX import: lines of the named font', () => {
  it('marks only paragraphs whose font has a line of its own', async () => {
    const run = (font: string) => `<w:p><w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>Text</w:t></w:r></w:p>`;
    const [calibri, arial] = await load(run('Calibri') + run('Arial'), '');
    expect(calibri.style.namedFontLines).toBe(true);
    expect(arial.style).not.toHaveProperty('namedFontLines');
  });
});

describe('DOCX import: document grid', () => {
  it('gives each line whole steps of the pitch, times the line spacing', async () => {
    const [single, half, tall] = await load(
      p() + p('<w:spacing w:line="360" w:lineRule="auto"/>') + p('', 40),
    );
    expect(single.style.minLineHeightPt).toBe(18);
    expect(half.style.minLineHeightPt).toBe(27);
    // 20 pt Arial is 23 pt tall, more than one step.
    expect(tall.style.minLineHeightPt).toBe(36);
  });

  it('leaves alone what Word does not snap', async () => {
    const [off, exact, least, zero] = await load(
      p('<w:snapToGrid w:val="0"/>') + p('<w:spacing w:line="240" w:lineRule="exact"/>')
      + p('<w:spacing w:line="100" w:lineRule="atLeast"/>') + p('<w:spacing w:line="0" w:lineRule="atLeast"/>'),
    );
    expect(off.style.minLineHeightPt).toBeUndefined();
    expect(exact.style.minLineHeightPt).toBeUndefined();
    expect(least.style.minLineHeightPt).toBe(5);
    expect(zero.style.minLineHeightPt ?? 0).toBe(0);
    // Word writes the pitch even where the grid is off.
    const [none] = await load(p(), '<w:docGrid w:linePitch="360"/>');
    expect(none.style.minLineHeightPt).toBeUndefined();
  });

  it('snaps lines in tables only under adjustLineHeightInTable', async () => {
    const table = `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${p()}</w:tc></w:tr></w:tbl>`;
    const pitch = async (compat: string) =>
      (await load(table, LINES, compat))[0].tableData!.rows[0].cells[0].blocks[0].style.minLineHeightPt;
    expect(await pitch('')).toBeUndefined();
    expect(await pitch('<w:adjustLineHeightInTable/>')).toBe(18);
  });
});

describe('DOCX import: w:wordWrap', () => {
  it('lets lines break inside Korean words when it is off', async () => {
    const [off, on] = await load(p('<w:wordWrap w:val="0"/>') + p());
    expect(off.style.breakCjk).toBe(true);
    expect(on.style.breakCjk).toBeUndefined();
  });
});
