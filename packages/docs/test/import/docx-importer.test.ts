// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { DocxImporter } from '../../src/import/docx-importer.js';
import JSZip from 'jszip';
import { MAX_TABLE_NESTING_DEPTH } from '../../src/model/table-nesting.js';
import type { Block } from '../../src/model/types.js';

interface DocxOptions {
  relsXml?: string;
  extraFiles?: Record<string, Uint8Array | string>;
}

/**
 * Helper to create a minimal .docx zip in memory.
 */
async function createMinimalDocx(
  bodyXml: string,
  options: DocxOptions = {},
): Promise<ArrayBuffer> {
  const zip = new JSZip();
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
                xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>${bodyXml}</w:body>
    </w:document>`;
  zip.file('word/document.xml', docXml);
  zip.file(
    'word/_rels/document.xml.rels',
    options.relsXml ??
      `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    </Relationships>`,
  );
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="png" ContentType="image/png"/>
    </Types>`);
  if (options.extraFiles) {
    for (const [path, content] of Object.entries(options.extraFiles)) {
      zip.file(path, content);
    }
  }
  return zip.generateAsync({ type: 'arraybuffer' });
}

describe('DocxImporter', () => {
  it('should import a simple paragraph', async () => {
    const buffer = await createMinimalDocx(`
      <w:p><w:r><w:t>Hello World</w:t></w:r></w:p>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0].type).toBe('paragraph');
    expect(doc.blocks[0].inlines[0].text).toBe('Hello World');
  });

  it('should import multiple paragraphs', async () => {
    const buffer = await createMinimalDocx(`
      <w:p><w:r><w:t>First</w:t></w:r></w:p>
      <w:p><w:r><w:t>Second</w:t></w:r></w:p>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks).toHaveLength(2);
    expect(doc.blocks[0].inlines[0].text).toBe('First');
    expect(doc.blocks[1].inlines[0].text).toBe('Second');
  });

  it('should import paragraphs wrapped in a block-level w:sdt', async () => {
    // Word forms and some Google Docs exports wrap block content in a
    // block-level content control: <w:sdt><w:sdtContent><w:p>…</w:p>. The body
    // walk must descend through w:sdt/w:sdtContent to reach the paragraphs.
    const buffer = await createMinimalDocx(`
      <w:p><w:r><w:t>Before</w:t></w:r></w:p>
      <w:sdt><w:sdtContent>
        <w:p><w:r><w:t>Inside SDT</w:t></w:r></w:p>
        <w:p><w:r><w:t>Also inside</w:t></w:r></w:p>
      </w:sdtContent></w:sdt>
      <w:p><w:r><w:t>After</w:t></w:r></w:p>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks.map((b) => b.inlines.map((i) => i.text).join(''))).toEqual([
      'Before',
      'Inside SDT',
      'Also inside',
      'After',
    ]);
  });

  it('should import a table wrapped in a block-level w:sdt', async () => {
    const buffer = await createMinimalDocx(`
      <w:sdt><w:sdtContent>
        <w:tbl>
          <w:tblGrid><w:gridCol w:w="100"/></w:tblGrid>
          <w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:sdtContent></w:sdt>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0].type).toBe('table');
    expect(
      doc.blocks[0].tableData?.rows[0].cells[0].blocks[0].inlines[0].text,
    ).toBe('Cell');
  });

  it('should import table rows and cells wrapped in a w:sdt', async () => {
    // Repeating-section content controls wrap <w:tr> at table level and <w:tc>
    // at row level in <w:sdt>. The row and cell walks must unwrap them too, or
    // the wrapped rows/cells vanish from the imported table.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="100"/><w:gridCol w:w="100"/></w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
          <w:sdt><w:sdtContent>
            <w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc>
          </w:sdtContent></w:sdt>
        </w:tr>
        <w:sdt><w:sdtContent>
          <w:tr>
            <w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:sdtContent></w:sdt>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const rows = doc.blocks[0].tableData?.rows ?? [];
    const text = (r: number, c: number) =>
      rows[r].cells[c].blocks[0].inlines[0].text;
    expect(rows).toHaveLength(2);
    expect([text(0, 0), text(0, 1)]).toEqual(['A1', 'B1']);
    expect([text(1, 0), text(1, 1)]).toEqual(['A2', 'B2']);
  });

  it('should import styled text runs', async () => {
    const buffer = await createMinimalDocx(`
      <w:p>
        <w:r><w:t>Normal </w:t></w:r>
        <w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r>
      </w:p>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks[0].inlines).toHaveLength(2);
    expect(doc.blocks[0].inlines[1].style.bold).toBe(true);
  });

  it('should import a simple table', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0].type).toBe('table');
    expect(doc.blocks[0].tableData!.rows).toHaveLength(2);
    expect(doc.blocks[0].tableData!.rows[0].cells).toHaveLength(2);
    expect(doc.blocks[0].tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('A1');
  });

  it('should import w:tcMar onto cell.style.padding', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tcPr><w:tcMar>
              <w:top w:w="120" w:type="dxa"/>
              <w:bottom w:w="120" w:type="dxa"/>
              <w:left w:w="120" w:type="dxa"/>
              <w:right w:w="120" w:type="dxa"/>
            </w:tcMar></w:tcPr>
            <w:p><w:r><w:t>x</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    // 120 twips ≈ 8 px.
    expect(doc.blocks[0].tableData!.rows[0].cells[0].style.padding).toBeCloseTo(
      8,
      0,
    );
  });

  it('should import w:vAlign onto cell.style.verticalAlign', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tcPr><w:vAlign w:val="center"/></w:tcPr>
            <w:p><w:r><w:t>x</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(
      doc.blocks[0].tableData!.rows[0].cells[0].style.verticalAlign,
    ).toBe('middle');
  });

  it('should import w:trHeight onto tableData.rowHeights for atLeast', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:trPr><w:trHeight w:val="480" w:hRule="atLeast"/></w:trPr>
          <w:tc><w:p><w:r><w:t>tall row</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>default row</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    expect(td.rowHeights).toBeDefined();
    // 480 twips = 32 px.
    expect(td.rowHeights![0]).toBeCloseTo(32, 0);
    expect(td.rowHeights![1]).toBeUndefined();
  });

  it('reads a w:trHeight without hRule as a minimum, as Word writes it', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:trPr><w:trHeight w:val="960"/></w:trPr>
          <w:tc><w:p><w:r><w:t>tall row</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks[0].tableData!.rowHeights).toEqual([64]);
  });

  it('should import w:cantSplit onto the row', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:p><w:r><w:t>kept</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:trPr><w:cantSplit w:val="0"/></w:trPr>
          <w:tc><w:p><w:r><w:t>off</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>default</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:trPr><x:cantSplit xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main" x:val="0"/></w:trPr>
          <w:tc><w:p><w:r><w:t>off, other prefix</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const rows = doc.blocks[0].tableData!.rows;
    expect(rows.map((r) => r.cantSplit)).toEqual([true, undefined, undefined, undefined]);
  });

  it("should read Word's keep-together pattern as keepTogether", async () => {
    const kept = '<w:pPr><w:keepNext/></w:pPr>';
    const table = (row2Para: string, lastCantSplit = '<w:cantSplit/>') => `
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:p>${kept}<w:r><w:t>a</w:t></w:r></w:p><w:p>${kept}</w:p></w:tc>
          <w:tc><w:p>${kept}<w:r><w:t>b</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:trPr><w:cantSplit/></w:trPr>
          <w:tc>${row2Para}</w:tc>
          <w:tc><w:p>${kept}<w:r><w:t>d</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:trPr>${lastCantSplit}</w:trPr>
          <w:tc><w:p><w:r><w:t>e</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>f</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>`;
    const read = async (xml: string) =>
      (await DocxImporter.import(await createMinimalDocx(xml))).blocks[0].tableData!;

    const together = await read(table(`<w:p>${kept}<w:r><w:t>c</w:t></w:r></w:p>`));
    expect(together.keepTogether).toBe(true);
    expect(together.rows.map((r) => r.cantSplit)).toEqual([undefined, undefined, undefined]);

    // One paragraph without keepNext (or with it switched off) breaks the
    // chain: the rows keep their cantSplit and the table is not kept whole.
    for (const para of [
      '<w:p><w:r><w:t>c</w:t></w:r></w:p>',
      '<w:p><w:pPr><w:keepNext w:val="0"/></w:pPr><w:r><w:t>c</w:t></w:r></w:p>',
    ]) {
      const td = await read(table(para));
      expect(td.keepTogether).toBeUndefined();
      expect(td.rows.map((r) => r.cantSplit)).toEqual([true, true, true]);
    }

    // So does a row that may split.
    const splittable = await read(table(`<w:p>${kept}<w:r><w:t>c</w:t></w:r></w:p>`, ''));
    expect(splittable.keepTogether).toBeUndefined();
    expect(splittable.rows.map((r) => r.cantSplit)).toEqual([true, true, undefined]);
  });

  it('should inherit w:tblBorders onto cell sides without explicit tcBorders', async () => {
    // Outer 4 sides red; insideH/insideV green. A 2×2 grid lets us assert
    // outer cells get red on their grid-edge sides and green on the
    // shared interior sides.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblPr><w:tblBorders>
          <w:top w:sz="8" w:color="FF0000" w:val="single"/>
          <w:bottom w:sz="8" w:color="FF0000" w:val="single"/>
          <w:left w:sz="8" w:color="FF0000" w:val="single"/>
          <w:right w:sz="8" w:color="FF0000" w:val="single"/>
          <w:insideH w:sz="4" w:color="00FF00" w:val="single"/>
          <w:insideV w:sz="4" w:color="00FF00" w:val="single"/>
        </w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const rows = doc.blocks[0].tableData!.rows;
    // Top-left: outer red on top/left, interior green on bottom/right.
    expect(rows[0].cells[0].style.borderTop?.color).toBe('#FF0000');
    expect(rows[0].cells[0].style.borderLeft?.color).toBe('#FF0000');
    expect(rows[0].cells[0].style.borderBottom?.color).toBe('#00FF00');
    expect(rows[0].cells[0].style.borderRight?.color).toBe('#00FF00');
    // Bottom-right: interior green on top/left, outer red on bottom/right.
    expect(rows[1].cells[1].style.borderTop?.color).toBe('#00FF00');
    expect(rows[1].cells[1].style.borderLeft?.color).toBe('#00FF00');
    expect(rows[1].cells[1].style.borderBottom?.color).toBe('#FF0000');
    expect(rows[1].cells[1].style.borderRight?.color).toBe('#FF0000');
  });

  it('should not let w:tblBorders override an explicit w:tcBorders side', async () => {
    // Cell sets only top; tblBorders should fill the remaining sides
    // while leaving the cell's explicit blue top untouched.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblPr><w:tblBorders>
          <w:top w:sz="8" w:color="FF0000" w:val="single"/>
          <w:bottom w:sz="8" w:color="FF0000" w:val="single"/>
          <w:left w:sz="8" w:color="FF0000" w:val="single"/>
          <w:right w:sz="8" w:color="FF0000" w:val="single"/>
        </w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tcPr><w:tcBorders>
              <w:top w:sz="4" w:color="0000FF" w:val="single"/>
            </w:tcBorders></w:tcPr>
            <w:p><w:r><w:t>x</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const cell = doc.blocks[0].tableData!.rows[0].cells[0];
    expect(cell.style.borderTop?.color).toBe('#0000FF');
    expect(cell.style.borderBottom?.color).toBe('#FF0000');
    expect(cell.style.borderLeft?.color).toBe('#FF0000');
    expect(cell.style.borderRight?.color).toBe('#FF0000');
  });

  it('should treat a merged owner reaching the table edge as an edge cell for tblBorders inheritance', async () => {
    // Owner spans both columns of a 2-col table; its right edge is the
    // table's right edge, so the right fallback must be tblBorders.right
    // (red), not insideV (green). The same rule applies to bottom for
    // rowSpan and to left/top by symmetry.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblPr><w:tblBorders>
          <w:top w:sz="8" w:color="FF0000" w:val="single"/>
          <w:bottom w:sz="8" w:color="FF0000" w:val="single"/>
          <w:left w:sz="8" w:color="FF0000" w:val="single"/>
          <w:right w:sz="8" w:color="FF0000" w:val="single"/>
          <w:insideH w:sz="4" w:color="00FF00" w:val="single"/>
          <w:insideV w:sz="4" w:color="00FF00" w:val="single"/>
        </w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tcPr><w:gridSpan w:val="2"/></w:tcPr>
            <w:p><w:r><w:t>wide</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const owner = doc.blocks[0].tableData!.rows[0].cells[0];
    expect(owner.colSpan).toBe(2);
    expect(owner.style.borderRight?.color).toBe('#FF0000');
    expect(owner.style.borderLeft?.color).toBe('#FF0000');
    expect(owner.style.borderTop?.color).toBe('#FF0000');
  });

  it('should ignore w:trHeight with hRule=auto', async () => {
    // hRule=auto means the value is suggestive only; we treat the row as
    // auto-sized so the layout matches Word's behavior on these rows.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:trPr><w:trHeight w:val="480" w:hRule="auto"/></w:trPr>
          <w:tc><w:p><w:r><w:t>auto despite val</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks[0].tableData!.rowHeights).toBeUndefined();
  });

  it('should derive column widths from the outer tblGrid ratios', async () => {
    // Outer table: 3 cols with widths 1000/2000/3000 (1/6, 2/6, 3/6 of total).
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="1000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="3000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    expect(td.columnWidths).toHaveLength(3);
    expect(td.columnWidths[0]).toBeCloseTo(1 / 6, 5);
    expect(td.columnWidths[1]).toBeCloseTo(2 / 6, 5);
    expect(td.columnWidths[2]).toBeCloseTo(3 / 6, 5);
  });

  it('should derive column widths from <w:tcW> when <w:tblGrid> is absent', async () => {
    // No <w:tblGrid> (hand-authored / malformed docx). Column proportions must
    // come from per-cell <w:tcW> dxa widths so the table still renders with the
    // right column ratios (1000/3000 → 1/4, 3/4).
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tr>
          <w:tc><w:tcPr><w:tcW w:w="1000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    expect(td.columnWidths).toHaveLength(2);
    expect(td.columnWidths[0]).toBeCloseTo(1 / 4, 5);
    expect(td.columnWidths[1]).toBeCloseTo(3 / 4, 5);
    // Both cells preserved and aligned to the derived 2-column grid.
    expect(td.rows[0].cells).toHaveLength(2);
  });

  it('falls back to even-share columns when tblGrid and tcW are both absent', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    expect(td.columnWidths).toHaveLength(2);
    expect(td.columnWidths[0]).toBeCloseTo(0.5, 5);
    expect(td.columnWidths[1]).toBeCloseTo(0.5, 5);
  });

  it('does not let a nested table tcW leak into the gridless outer column widths', async () => {
    // Outer table has no <w:tblGrid>. Its first cell has NO direct <w:tcPr>
    // but contains a nested table whose cells declare a huge tcW; the second
    // cell declares tcW=1000. A recursive tcPr lookup would pull the nested
    // 9999 into the outer column-width derivation. Direct-child lookup must
    // treat the first outer cell as a unit weight, so the second cell (1000)
    // dominates the outer ratios.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tr>
          <w:tc>
            <w:tbl>
              <w:tblGrid><w:gridCol w:w="9999"/></w:tblGrid>
              <w:tr>
                <w:tc><w:tcPr><w:tcW w:w="9999" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>inner</w:t></w:r></w:p></w:tc>
              </w:tr>
            </w:tbl>
          </w:tc>
          <w:tc><w:tcPr><w:tcW w:w="1000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const outer = doc.blocks[0].tableData!;
    expect(outer.columnWidths).toHaveLength(2);
    // Outer col 0 = unit weight (1), col 1 = 1000 → col 1 dominates. With the
    // recursive-lookup bug it would be [9999, 1000] → col 1 ≈ 0.09.
    expect(outer.columnWidths[1]).toBeGreaterThan(0.9);
    // The nested table is still imported as a native block in the first cell.
    const nested = outer.rows[0].cells[0].blocks.find((b) => b.type === 'table');
    expect(nested).toBeDefined();
  });

  it('should pad horizontal merge placeholders so cells.length matches numCols', async () => {
    // 5-column row with [A, B(gridSpan=4)]. Downstream layout, rendering,
    // and click handling all index `rows[r].cells[c]` by grid column and
    // treat `colSpan === 0` as "covered". The importer must therefore
    // emit 5 cells per row: the owner plus four placeholders. Without
    // this, clicking the right part of the merged cell returns an
    // undefined data cell and the cursor cannot land inside it.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc>
            <w:tcPr><w:gridSpan w:val="4"/></w:tcPr>
            <w:p><w:r><w:t>B</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    // Five grid columns → five entries in the cells array.
    expect(row.cells).toHaveLength(5);
    // Cell 0 is the unmerged single-column owner "A".
    expect(row.cells[0].colSpan).toBeUndefined();
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('A');
    // Cell 1 is the merged owner "B" spanning 4 grid columns.
    expect(row.cells[1].colSpan).toBe(4);
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('B');
    // Cells 2..4 are placeholders for the covered grid positions.
    expect(row.cells[2].colSpan).toBe(0);
    expect(row.cells[3].colSpan).toBe(0);
    expect(row.cells[4].colSpan).toBe(0);
  });

  it('should pad placeholders for a gridSpan combined with vMerge continue', async () => {
    // Two-row table where row 0 has [A, B(gridSpan=3)] and row 1 has
    // [C, (gridSpan=3 + vMerge continue)]. The vertical merge tc itself
    // has gridSpan=3, so three placeholders must be pushed for that
    // position, not one.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc>
            <w:tcPr><w:gridSpan w:val="3"/><w:vMerge w:val="restart"/></w:tcPr>
            <w:p><w:r><w:t>B</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc>
          <w:tc>
            <w:tcPr><w:gridSpan w:val="3"/><w:vMerge/></w:tcPr>
            <w:p/>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    // Both rows must be 4 cells long.
    expect(td.rows[0].cells).toHaveLength(4);
    expect(td.rows[1].cells).toHaveLength(4);
    // Row 0 owner + 2 covered placeholders for the gridSpan.
    expect(td.rows[0].cells[1].colSpan).toBe(3);
    expect(td.rows[0].cells[2].colSpan).toBe(0);
    expect(td.rows[0].cells[3].colSpan).toBe(0);
    // Row 1: the vMerge continue at col 1 is also gridSpanned across
    // 3 grid positions, so all of cells[1..3] are covered.
    expect(td.rows[1].cells[1].colSpan).toBe(0);
    expect(td.rows[1].cells[2].colSpan).toBe(0);
    expect(td.rows[1].cells[3].colSpan).toBe(0);
  });

  it('should pad a row whose tc count falls short of the tblGrid', async () => {
    // A 3-column grid with a row that only ships 2 tcs and no gridAfter
    // marker. Real docs sometimes ship these when a column is removed
    // from one row but the grid stays wide. The final cells array must
    // still have 3 entries so downstream indexing stays aligned.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    expect(row.cells).toHaveLength(3);
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('B');
    // Trailing grid column is absorbed by a covered placeholder.
    expect(row.cells[2].colSpan).toBe(0);
  });

  it('should truncate a row whose tc count exceeds the tblGrid', async () => {
    // A 2-column grid with a row shipping 3 unmerged tcs. The extra
    // tc has no grid position to land on; drop it so cells.length
    // stays equal to numCols. Layout assumes a rectangular grid.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Extra</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    expect(row.cells).toHaveLength(2);
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('B');
  });

  it('should clamp a gridSpan that overruns the remaining grid columns', async () => {
    // Table has a 2-column tblGrid, but the second tc declares
    // gridSpan=5. A malformed fixture or a docx that lost a gridCol
    // during editing could produce this. The importer must clamp the
    // colSpan to the remaining room so the row stays aligned with
    // numCols — owner + 1 trailing placeholder, not owner + 4.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc>
            <w:tcPr><w:gridSpan w:val="5"/></w:tcPr>
            <w:p><w:r><w:t>B</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    // Row stays the same length as the grid: the out-of-range span is
    // clamped to the one remaining column.
    expect(row.cells).toHaveLength(2);
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('A');
    // The owner keeps its content but its recorded span is clamped
    // to 1 — otherwise downstream code would think the owner covers
    // non-existent grid columns.
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('B');
    expect(row.cells[1].colSpan).toBeUndefined();
  });

  it('should promote an orphan vMerge continue to a standalone owner', async () => {
    // Some DOCX writers emit vMerge="continue" for a column that never
    // opened a restart — typically when an author deletes the anchor row
    // but leaves the continuation behind. Without a tracker entry, the
    // importer would silently push placeholders with no owner, leaving
    // those grid positions unreachable. Treat the first continue as a
    // standalone owner instead.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tcPr><w:vMerge/></w:tcPr>
            <w:p><w:r><w:t>Orphan</w:t></w:r></w:p>
          </w:tc>
          <w:tc><w:p><w:r><w:t>X</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    expect(row.cells).toHaveLength(2);
    // Cell 0 must be a real owner with its content preserved, not a
    // covered placeholder.
    expect(row.cells[0].colSpan).toBeUndefined();
    expect(row.cells[0].rowSpan).toBeUndefined();
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('Orphan');
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('X');
  });

  it('should backfill row shape when vMerge continue has smaller gridSpan than the restart', async () => {
    // Row 0 opens the vertical merge at col 1 with gridSpan=3. Row 1
    // continues the merge but declares gridSpan=1 — a mismatch Word can
    // write when the author edits a merged range without fixing up the
    // inner continuation cells. The importer must still pad the covered
    // positions so row 1 keeps one cell per grid column; otherwise the
    // row would have only 2 entries and downstream indexing breaks.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc>
            <w:tcPr><w:gridSpan w:val="3"/><w:vMerge w:val="restart"/></w:tcPr>
            <w:p><w:r><w:t>B</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc>
          <w:tc>
            <w:tcPr><w:vMerge/></w:tcPr>
            <w:p/>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    expect(td.rows[1].cells).toHaveLength(4);
    // All three grid positions 1..3 must be covered by the merge, not
    // just the leftmost column the continue tc declared.
    expect(td.rows[1].cells[1].colSpan).toBe(0);
    expect(td.rows[1].cells[2].colSpan).toBe(0);
    expect(td.rows[1].cells[3].colSpan).toBe(0);
    // The owner at row 0 col 1 still reports rowSpan=2 for the group.
    expect(td.rows[0].cells[1].rowSpan).toBe(2);
  });

  it('should pad leading placeholders for w:gridBefore', async () => {
    // A 4-column table whose row starts with <w:gridBefore w:val="2"/>.
    // The first real tc belongs to grid column 2, so cells[0..1] must be
    // placeholders and cells[2..3] must be the two real owners "C" and "D".
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:trPr><w:gridBefore w:val="2"/></w:trPr>
          <w:tc><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>D</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    expect(row.cells).toHaveLength(4);
    expect(row.cells[0].colSpan).toBe(0);
    expect(row.cells[1].colSpan).toBe(0);
    expect(row.cells[2].blocks[0].inlines[0].text).toBe('C');
    expect(row.cells[3].blocks[0].inlines[0].text).toBe('D');
  });

  it('should pad trailing placeholders for w:gridAfter', async () => {
    // A 4-column table whose row has two real tcs followed by
    // <w:gridAfter w:val="2"/>. The last two grid positions must be
    // placeholders so cells.length stays at 4.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
          <w:gridCol w:w="2000"/>
        </w:tblGrid>
        <w:tr>
          <w:trPr><w:gridAfter w:val="2"/></w:trPr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    expect(row.cells).toHaveLength(4);
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('B');
    expect(row.cells[2].colSpan).toBe(0);
    expect(row.cells[3].colSpan).toBe(0);
  });

  it('should not inject gridBefore placeholders when the table has no tblGrid', async () => {
    // Without a w:tblGrid we cannot know the true grid width, so the
    // shape-hardening logic (gridSpan clamp, final normalize) is
    // explicitly disabled. gridBefore / gridAfter padding must follow
    // the same gate — otherwise a gridless row picks up synthetic
    // covered cells that change its length relative to every other
    // row in the same table.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tr>
          <w:trPr><w:gridBefore w:val="2"/></w:trPr>
          <w:tc><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>D</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    // Exactly the two tcs from the source, no synthetic placeholders.
    expect(row.cells).toHaveLength(2);
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('C');
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('D');
  });

  it('should not inject gridAfter placeholders when the table has no tblGrid', async () => {
    // Same gate as above, trailing skip edition.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tr>
          <w:trPr><w:gridAfter w:val="2"/></w:trPr>
          <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const row = doc.blocks[0].tableData!.rows[0];
    expect(row.cells).toHaveLength(2);
    expect(row.cells[0].blocks[0].inlines[0].text).toBe('A');
    expect(row.cells[1].blocks[0].inlines[0].text).toBe('B');
  });

  it('should ignore gridCol elements from nested tables when computing outer widths', async () => {
    // Regression for v0.3.2: getElementsByTagNameNS('gridCol') is recursive
    // and would pick up the nested 5-col grid, collapsing the outer 1-col
    // table to ~1/6 of its width. The row walk already uses direct-child
    // traversal so the real-world form.docx "별첨 인적사항" tables became
    // ~8%-wide strips on later pages. The outer columnWidths must come
    // from the outer tblGrid alone.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tbl>
              <w:tblGrid>
                <w:gridCol w:w="1800"/>
                <w:gridCol w:w="1800"/>
                <w:gridCol w:w="1800"/>
                <w:gridCol w:w="1800"/>
                <w:gridCol w:w="1800"/>
              </w:tblGrid>
              <w:tr>
                <w:tc><w:p><w:r><w:t>n1</w:t></w:r></w:p></w:tc>
                <w:tc><w:p><w:r><w:t>n2</w:t></w:r></w:p></w:tc>
                <w:tc><w:p><w:r><w:t>n3</w:t></w:r></w:p></w:tc>
                <w:tc><w:p><w:r><w:t>n4</w:t></w:r></w:p></w:tc>
                <w:tc><w:p><w:r><w:t>n5</w:t></w:r></w:p></w:tc>
              </w:tr>
            </w:tbl>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const td = doc.blocks[0].tableData!;
    // Outer table: a single column, rendered at the full content width.
    expect(td.columnWidths).toEqual([1]);
    // And the outer table still has exactly one row with one cell, because
    // the nested row walk is also direct-child only.
    expect(td.rows).toHaveLength(1);
    expect(td.rows[0].cells).toHaveLength(1);
  });

  it('should import page setup from sectPr', async () => {
    const buffer = await createMinimalDocx(`
      <w:p><w:r><w:t>Content</w:t></w:r></w:p>
      <w:sectPr>
        <w:pgSz w:w="11906" w:h="16838"/>
        <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
      </w:sectPr>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.pageSetup).toBeDefined();
    expect(doc.pageSetup!.paperSize.width).toBeCloseTo(794, 0);
    expect(doc.pageSetup!.margins.top).toBeCloseTo(96, 0);
  });

  it('should import image with dimensions from w:drawing extent', async () => {
    // 1 inch x 0.5 inch in EMU (914400 EMU per inch). At 96 DPI → 96 x 48 CSS px.
    const drawingXml = `
      <w:r>
        <w:drawing>
          <wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
            <wp:extent cx="914400" cy="457200"/>
            <wp:docPr id="1" name="Picture 1"/>
            <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:blipFill>
                    <a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId5"/>
                  </pic:blipFill>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    // Minimal 1x1 PNG bytes (transparent) — content doesn't matter for the test.
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
      0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const buffer = await createMinimalDocx(
      `<w:p>${drawingXml}</w:p>`,
      {
        relsXml,
        extraFiles: { 'word/media/image1.png': pngBytes },
      },
    );
    const doc = await DocxImporter.import(buffer, async () => 'https://example.com/image1.png');
    const inline = doc.blocks[0].inlines.find((i) => !!i.style.image);
    expect(inline).toBeDefined();
    expect(inline!.style.image!.src).toBe('https://example.com/image1.png');
    expect(inline!.style.image!.width).toBe(96);
    expect(inline!.style.image!.height).toBe(48);
  });

  it('should import legacy VML <w:pict> images with pt-based dimensions', async () => {
    // Some real-world .docx files (e.g. Google-Docs / older Word exports)
    // embed images via legacy VML markup instead of DrawingML. The image
    // reference lives in <v:imagedata r:id> and its size in the shape's CSS
    // style (points), not in a <wp:extent> EMU pair. 72pt x 36pt → 96 x 48 px.
    const pictXml = `
      <w:r>
        <w:pict xmlns:v="urn:schemas-microsoft-com:vml">
          <v:shape id="_x0000_i1025" type="#_x0000_t75" style="width:72pt;height:36pt">
            <v:imagedata r:id="rId5" r:href="rId6"/>
          </v:shape>
        </w:pict>
      </w:r>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
      0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const buffer = await createMinimalDocx(
      `<w:p>${pictXml}</w:p>`,
      {
        relsXml,
        extraFiles: { 'word/media/image1.png': pngBytes },
      },
    );
    const doc = await DocxImporter.import(buffer, async () => 'https://example.com/image1.png');
    const inline = doc.blocks[0].inlines.find((i) => !!i.style.image);
    expect(inline).toBeDefined();
    expect(inline!.style.image!.src).toBe('https://example.com/image1.png');
    expect(inline!.style.image!.width).toBe(96);
    expect(inline!.style.image!.height).toBe(48);
  });

  it('should size VML images from non-pt CSS units', async () => {
    // 1in x 0.5in → 96 x 48 px. Verifies parseVmlExtent handles inch units,
    // not just points.
    const pictXml = `
      <w:r>
        <w:pict xmlns:v="urn:schemas-microsoft-com:vml">
          <v:shape style="width:1in;height:0.5in">
            <v:imagedata r:id="rId5"/>
          </v:shape>
        </w:pict>
      </w:r>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const buffer = await createMinimalDocx(`<w:p>${pictXml}</w:p>`, {
      relsXml,
      extraFiles: { 'word/media/image1.png': pngBytes },
    });
    const doc = await DocxImporter.import(buffer, async () => 'https://example.com/image1.png');
    const inline = doc.blocks[0].inlines.find((i) => !!i.style.image);
    expect(inline).toBeDefined();
    expect(inline!.style.image!.width).toBe(96);
    expect(inline!.style.image!.height).toBe(48);
  });

  it('should keep sibling text when a <w:pict> is not an embedded image', async () => {
    // A VML shape with no <v:imagedata> (e.g. a horizontal rule) plus text in
    // the same run: the text must survive rather than be swallowed by the
    // image branch's early continue.
    const pictXml = `
      <w:r>
        <w:pict xmlns:v="urn:schemas-microsoft-com:vml">
          <v:rect style="width:400pt;height:1pt"/>
        </w:pict>
        <w:t>Visible text</w:t>
      </w:r>`;
    const buffer = await createMinimalDocx(`<w:p>${pictXml}</w:p>`);
    const doc = await DocxImporter.import(buffer);
    const text = doc.blocks[0].inlines.map((i) => i.text).join('');
    expect(text).toContain('Visible text');
    expect(doc.blocks[0].inlines.some((i) => !!i.style.image)).toBe(false);
  });

  it('should import floating (position:absolute) VML images inline', async () => {
    // The model has no floating objects; dropping the picture would lose it.
    const pictXml = `
      <w:r>
        <w:pict xmlns:v="urn:schemas-microsoft-com:vml">
          <v:shape style="position:absolute;width:72pt;height:72pt">
            <v:imagedata r:id="rId5"/>
          </v:shape>
        </w:pict>
      </w:r>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const buffer = await createMinimalDocx(`<w:p>${pictXml}</w:p>`, {
      relsXml,
      extraFiles: { 'word/media/image1.png': pngBytes },
    });
    const doc = await DocxImporter.import(buffer, async () => 'https://example.com/image1.png');
    expect(doc.blocks[0].inlines.find((i) => i.style.image)?.style.image)
      .toMatchObject({ width: 96, height: 96 });
  });

  it('should pass a typed image Blob to the uploader', async () => {
    // Regression for DOCX import failing with 400 from /images because the
    // Blob returned by JSZip has an empty `type`, which FormData then sends
    // as application/octet-stream. The importer must repackage the bytes
    // with a MIME derived from the .rels target extension.
    const drawingXml = `
      <w:r>
        <w:drawing>
          <wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
            <wp:extent cx="914400" cy="457200"/>
            <wp:docPr id="1" name="Picture 1"/>
            <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:blipFill>
                    <a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId5"/>
                  </pic:blipFill>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
      0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const buffer = await createMinimalDocx(
      `<w:p>${drawingXml}</w:p>`,
      {
        relsXml,
        extraFiles: { 'word/media/image1.png': pngBytes },
      },
    );

    const seen: Array<{ type: string; filename: string }> = [];
    await DocxImporter.import(buffer, async (blob, filename) => {
      seen.push({ type: blob.type, filename });
      return 'https://example.com/image1.png';
    });

    expect(seen).toHaveLength(1);
    expect(seen[0].type).toBe('image/png');
    expect(seen[0].filename).toBe('rId5.png');
  });

  it('should resolve stacked vMerge groups in the same column', async () => {
    // Column 0: rows 0-1 merged, row 2 standalone, rows 3-4 merged.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
        <w:tr>
          <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Group1Top</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>R0C1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
          <w:tc><w:p><w:r><w:t>R1C1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Standalone</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>R2C1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Group2Top</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>R3C1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
          <w:tc><w:p><w:r><w:t>R4C1</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const table = doc.blocks[0];
    expect(table.type).toBe('table');
    const rows = table.tableData!.rows;
    expect(rows).toHaveLength(5);

    // First group anchor at row 0, col 0 should have rowSpan 2.
    const group1Top = rows[0].cells[0];
    expect(group1Top.rowSpan).toBe(2);
    expect(group1Top.blocks[0].inlines[0].text).toBe('Group1Top');

    // Row 2 col 0 is a normal standalone cell, no rowSpan.
    expect(rows[2].cells[0].rowSpan).toBeUndefined();
    expect(rows[2].cells[0].blocks[0].inlines[0].text).toBe('Standalone');

    // Second group anchor at row 3, col 0 should have rowSpan 2.
    const group2Top = rows[3].cells[0];
    expect(group2Top.rowSpan).toBe(2);
    expect(group2Top.blocks[0].inlines[0].text).toBe('Group2Top');
  });

  it('should import deeply nested tables preserving structure', async () => {
    // Outer table with a nested table that itself contains another nested
    // table. Each level should be a real table block.
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="8000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tbl>
              <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
              <w:tr>
                <w:tc>
                  <w:tbl>
                    <w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>
                    <w:tr><w:tc><w:p><w:r><w:t>DEEP</w:t></w:r></w:p></w:tc></w:tr>
                  </w:tbl>
                </w:tc>
              </w:tr>
            </w:tbl>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    const outerTable = doc.blocks[0];
    expect(outerTable.type).toBe('table');
    // Level 1: nested table inside outer cell
    const level1Blocks = outerTable.tableData!.rows[0].cells[0].blocks;
    const midTable = level1Blocks.find(b => b.type === 'table');
    expect(midTable).toBeDefined();
    // Level 2: nested table inside mid-level cell
    const level2Blocks = midTable!.tableData!.rows[0].cells[0].blocks;
    const innerTable = level2Blocks.find(b => b.type === 'table');
    expect(innerTable).toBeDefined();
    // Innermost cell contains "DEEP"
    const deepText = innerTable!.tableData!.rows[0].cells[0].blocks[0].inlines[0].text;
    expect(deepText).toBe('DEEP');
  });

  it('should drop pending image inlines when no uploader is supplied', async () => {
    // Parser inserts a pending placeholder for every <w:drawing>. Without
    // an uploader, convertParagraph must drop it instead of leaving an
    // `__pending__:*` src in the final document.
    const drawingXml = `
      <w:r>
        <w:drawing>
          <wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
            <wp:extent cx="914400" cy="457200"/>
            <wp:docPr id="1" name="Picture 1"/>
            <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:blipFill>
                    <a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId5"/>
                  </pic:blipFill>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>`;
    const buffer = await createMinimalDocx(
      `<w:p>${drawingXml}<w:r><w:t>Fallback</w:t></w:r></w:p>`,
    );
    // Intentionally omit the imageUploader argument.
    const doc = await DocxImporter.import(buffer);
    for (const inline of doc.blocks[0].inlines) {
      expect(inline.style.image?.src?.startsWith('__pending__')).toBeFalsy();
    }
    const allText = doc.blocks[0].inlines.map((i) => i.text).join('');
    expect(allText).toContain('Fallback');
  });

  it('should pick the default header referenced from sectPr, not first rel', async () => {
    // Two header relationships exist in the rels map; only header2 is
    // referenced from the sectPr as the default. The importer must pick
    // header2 rather than the first rel in iteration order.
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
        <Relationship Id="rId11" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header2.xml"/>
      </Relationships>`;
    const header1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:p><w:r><w:t>First header (unused)</w:t></w:r></w:p>
      </w:hdr>`;
    const header2Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:p><w:r><w:t>Active header</w:t></w:r></w:p>
      </w:hdr>`;
    const buffer = await createMinimalDocx(
      `<w:p><w:r><w:t>Body</w:t></w:r></w:p>
       <w:sectPr xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
         <w:headerReference w:type="default" r:id="rId11"/>
         <w:pgSz w:w="11906" w:h="16838"/>
         <w:pgMar w:top="1440" w:right="1080" w:bottom="1440" w:left="1080"/>
       </w:sectPr>`,
      {
        relsXml,
        extraFiles: {
          'word/header1.xml': header1Xml,
          'word/header2.xml': header2Xml,
        },
      },
    );
    const doc = await DocxImporter.import(buffer);
    expect(doc.header).toBeDefined();
    const headerText = doc.header!.blocks
      .map((b) => b.inlines.map((i) => i.text).join(''))
      .join('');
    expect(headerText).toBe('Active header');
  });

  it('should upload images referenced only from a header .rels file', async () => {
    // Image rId "rId3" belongs to header1.xml.rels and has no counterpart
    // in document.xml.rels. Without per-part rels walking, the header
    // image would resolve to a __pending__:* src. With the fix, the
    // uploader is called with the header-local image.
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
      </Relationships>`;
    const header1Rels = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/header-image.png"/>
      </Relationships>`;
    const header1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
             xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
             xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
             xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
        <w:p>
          <w:r>
            <w:drawing>
              <wp:inline>
                <wp:extent cx="914400" cy="457200"/>
                <wp:docPr id="1" name="Picture 1"/>
                <a:graphic>
                  <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:pic>
                      <pic:blipFill><a:blip r:embed="rId3"/></pic:blipFill>
                    </pic:pic>
                  </a:graphicData>
                </a:graphic>
              </wp:inline>
            </w:drawing>
          </w:r>
        </w:p>
      </w:hdr>`;
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
      0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const buffer = await createMinimalDocx(
      `<w:p><w:r><w:t>Body</w:t></w:r></w:p>
       <w:sectPr xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
         <w:headerReference w:type="default" r:id="rId20"/>
         <w:pgSz w:w="11906" w:h="16838"/>
         <w:pgMar w:top="1440" w:right="1080" w:bottom="1440" w:left="1080"/>
       </w:sectPr>`,
      {
        relsXml,
        extraFiles: {
          'word/header1.xml': header1Xml,
          'word/_rels/header1.xml.rels': header1Rels,
          'word/media/header-image.png': pngBytes,
        },
      },
    );
    const uploaded: string[] = [];
    const doc = await DocxImporter.import(buffer, async (_blob, filename) => {
      uploaded.push(filename);
      return `https://example.com/${filename}`;
    });
    expect(uploaded.length).toBe(1);
    expect(doc.header).toBeDefined();
    const headerBlock = doc.header!.blocks[0];
    const headerInline = headerBlock.inlines.find((i) => !!i.style.image);
    expect(headerInline).toBeDefined();
    expect(headerInline!.style.image!.src).toContain('https://example.com/');
    expect(headerInline!.style.image!.src.startsWith('__pending__')).toBe(false);
  });

  it('should import a table inside a header part', async () => {
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
      </Relationships>`;
    const header1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:tbl>
          <w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Left</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Right</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
        <w:p><w:r><w:t>After</w:t></w:r></w:p>
      </w:hdr>`;
    const buffer = await createMinimalDocx(
      `<w:p><w:r><w:t>Body</w:t></w:r></w:p>
       <w:sectPr xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
         <w:headerReference w:type="default" r:id="rId20"/>
         <w:pgSz w:w="11906" w:h="16838"/>
       </w:sectPr>`,
      { relsXml, extraFiles: { 'word/header1.xml': header1Xml } },
    );
    const doc = await DocxImporter.import(buffer);
    expect(doc.header).toBeDefined();
    const tableBlock = doc.header!.blocks.find((b) => b.type === 'table');
    expect(tableBlock).toBeDefined();
    expect(tableBlock!.tableData!.rows).toHaveLength(1);
    const cells = tableBlock!.tableData!.rows[0].cells;
    expect(cells[0].blocks[0].inlines[0].text).toBe('Left');
    expect(cells[1].blocks[0].inlines[0].text).toBe('Right');
  });

  it('should import nested tables as actual table blocks', async () => {
    const buffer = await createMinimalDocx(`
      <w:tbl>
        <w:tblGrid><w:gridCol w:w="8000"/></w:tblGrid>
        <w:tr>
          <w:tc>
            <w:tbl>
              <w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
              <w:tr><w:tc><w:p><w:r><w:t>Nested</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
          </w:tc>
        </w:tr>
      </w:tbl>
    `);
    const doc = await DocxImporter.import(buffer);
    expect(doc.blocks[0].type).toBe('table');
    // Nested table should be a table block inside the outer cell
    const cellBlocks = doc.blocks[0].tableData!.rows[0].cells[0].blocks;
    const nestedTable = cellBlocks.find(b => b.type === 'table');
    expect(nestedTable).toBeDefined();
    expect(nestedTable!.tableData).toBeDefined();
    expect(nestedTable!.tableData!.rows).toHaveLength(1);
    const innerText = nestedTable!.tableData!.rows[0].cells[0].blocks[0].inlines[0].text;
    expect(innerText).toBe('Nested');
  });

  it('reports image upload progress via onProgress', async () => {
    const drawingXml = `
      <w:r>
        <w:drawing>
          <wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
            <wp:extent cx="914400" cy="457200"/>
            <wp:docPr id="1" name="Picture 1"/>
            <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:blipFill>
                    <a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId5"/>
                  </pic:blipFill>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
      0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const buffer = await createMinimalDocx(`<w:p>${drawingXml}</w:p>`, {
      relsXml,
      extraFiles: { 'word/media/image1.png': pngBytes },
    });
    const calls: Array<[number, number]> = [];
    await DocxImporter.import(
      buffer,
      async () => 'https://example.com/image1.png',
      (done, total) => calls.push([done, total]),
    );
    expect(calls).toEqual([[0, 1], [1, 1]]);
  });

  it('reports (0, 0) for a document with no images', async () => {
    const buffer = await createMinimalDocx(
      `<w:p><w:r><w:t>Hi</w:t></w:r></w:p>`,
    );
    const calls: Array<[number, number]> = [];
    await DocxImporter.import(buffer, undefined, (d, t) => calls.push([d, t]));
    expect(calls).toEqual([[0, 0]]);
  });
});

describe('nested table depth cap', () => {
  /**
   * A `.docx` is untrusted input and `<w:tbl>` nests inside `<w:tc>` with no
   * format limit, so the import walk is capped at the same
   * `MAX_TABLE_NESTING_DEPTH` the CRDT readers use. Uncapped, a crafted file
   * overflows the stack during import — before any layout runs — and a file
   * stopping just short of that would import into a model deeper than any
   * reader will materialize and deeper than the uncapped serializers walk.
   */
  function nestedTableXml(depth: number): string {
    let xml = '<w:p><w:r><w:t>leaf</w:t></w:r></w:p>';
    for (let d = 0; d < depth; d++) {
      xml =
        '<w:tbl><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid>' +
        `<w:tr><w:tc>${xml}</w:tc></w:tr></w:tbl>`;
    }
    return xml;
  }

  /** How many tables deep the imported block actually goes. */
  function importedDepth(block: Block | undefined): number {
    let depth = 0;
    let current = block;
    while (current?.type === 'table' && (current.tableData?.rows.length ?? 0) > 0) {
      depth++;
      current = current.tableData!.rows[0].cells[0].blocks[0];
    }
    return depth;
  }

  it('imports an ordinary nesting depth whole', async () => {
    const buffer = await createMinimalDocx(nestedTableXml(3));
    const doc = await DocxImporter.import(buffer);

    expect(importedDepth(doc.blocks[0])).toBe(3);
  });

  it('stops descending at the cap instead of importing deeper than any reader shows', async () => {
    const buffer = await createMinimalDocx(nestedTableXml(MAX_TABLE_NESTING_DEPTH + 10));
    const doc = await DocxImporter.import(buffer);

    // Exactly as deep as the readers materialize — the deepest table sits at
    // model depth `MAX_TABLE_NESTING_DEPTH - 1`, so the chain holds
    // `MAX_TABLE_NESTING_DEPTH` tables and none of them is one the reader
    // would truncate. The table below that is dropped rather than imported
    // empty: an imported document must never *contain* a table at a depth the
    // readers truncate, or a later full-document write would carry that
    // truncation into the CRDT.
    expect(importedDepth(doc.blocks[0])).toBe(MAX_TABLE_NESTING_DEPTH);
  });
});
