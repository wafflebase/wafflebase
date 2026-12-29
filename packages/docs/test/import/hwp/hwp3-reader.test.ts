import { describe, it, expect } from 'vitest';
import { readHwp3 } from '../../../src/import/hwp/hwp3/index.js';
import { createHwpReadContext, HwpImportError, sniffHwpFormat } from '../../../src/import/hwp/index.js';
import type { HwpControl, HwpDocument, HwpNote, HwpParagraph, HwpPicture, HwpTable } from '../../../src/import/hwp/ir.js';
import { buildHwp3, type Hwp3Spec } from './helpers/hwp3-builder.js';

async function read(spec: Hwp3Spec): Promise<HwpDocument> {
  return readHwp3(buildHwp3(spec), createHwpReadContext());
}

function text(p: HwpParagraph): string {
  return p.inlines.map((i) => (i.kind === 'text' ? i.text : i.kind === 'tab' ? '\t' : '')).join('');
}

describe('readHwp3', () => {
  it('is sniffed as hwp3', () => {
    expect(sniffHwpFormat(buildHwp3({ paragraphs: [] }))).toBe('hwp3');
  });

  it('decodes page setup in HWPUNIT (hunit × 4)', async () => {
    const doc = await read({
      paper: { width: 14880, height: 21040, landscape: true },
      margins: { left: 7200, right: 5400, top: 3600, bottom: 1800, header: 900, footer: 450, gutter: 100 },
      paragraphs: [],
    });
    expect(doc.format).toBe('hwp3');
    expect(doc.sections).toHaveLength(1);
    expect(doc.sections[0].pageDef).toEqual({
      width: 59520,
      height: 84160,
      landscape: true,
      marginLeft: 28800,
      marginRight: 21600,
      marginTop: 14400,
      marginBottom: 7200,
      marginHeader: 3600,
      marginFooter: 1800,
      marginGutter: 400,
    });
  });

  it('reads font faces per language and renames legacy faces', async () => {
    const doc = await read({
      fonts: [['신명조', '고딕'], ['Courier'], [], [], [], [], ['궁서']],
      paragraphs: [],
    });
    expect(doc.fontFaces[0]).toEqual([{ name: '한양신명조', altName: '신명조' }, { name: '고딕' }]);
    expect(doc.fontFaces[1]).toEqual([{ name: 'Courier' }]);
    expect(doc.fontFaces[2]).toEqual([]);
    expect(doc.fontFaces[6]).toEqual([{ name: '한양궁서', altName: '궁서' }]);
  });

  it('keeps a face named after an Object.prototype key as is', async () => {
    const doc = await read({ fonts: [['constructor', 'toString'], [], [], [], [], [], []], paragraphs: [] });
    expect(doc.fontFaces[0]).toEqual([{ name: 'constructor' }, { name: 'toString' }]);
  });

  for (const compressed of [false, true]) {
    it(`decodes mixed Hangul/ASCII text with char shape runs (compressed=${compressed})`, async () => {
      const doc = await read({
        compressed,
        fonts: [['명조', '고딕'], ['Times', 'Arial'], ['명조'], ['명조'], ['명조'], ['명조'], ['명조']],
        paragraphs: [
          {
            para: { left: 500, indent: 250, lineSpacing: 180, before: 100, after: 50, align: 3 },
            items: ['한글 ', { shape: { bold: true, size: 300, font: 1 } }, 'Bold', { shape: {} }, ' 끝', { tab: true }, 'X'],
          },
          { followPrev: true, items: ['둘째'] },
        ],
      });
      const paras = doc.sections[0].paragraphs;
      expect(paras.map(text)).toEqual(['한글 Bold 끝\tX', '둘째']);

      const runs = paras[0].inlines;
      expect(runs.map((r) => r.kind)).toEqual(['text', 'text', 'text', 'tab', 'text']);
      const [a, b, c] = runs as { kind: 'text'; charShapeId: number; text: string }[];
      expect(a.text).toBe('한글 ');
      expect(b.text).toBe('Bold');
      expect(c.text).toBe(' 끝');
      // "Flag 1" keeps the current shape; the explicit change back restores it.
      expect(a.charShapeId).toBe(c.charShapeId);
      const bold = doc.charShapes[b.charShapeId];
      expect(bold.bold).toBe(true);
      expect(bold.height).toBe(1200);
      expect(bold.fontIds).toEqual([1, 1, 0, 0, 0, 0, 0]);
      expect(doc.charShapes[a.charShapeId]).toMatchObject({ bold: false, height: 1000 });

      const ps = doc.paraShapes[paras[0].paraShapeId];
      expect(ps).toMatchObject({
        align: 'center',
        marginLeft: 2000,
        indent: 1000,
        spacingBefore: 400,
        spacingAfter: 200,
        lineSpacingType: 'percent',
        lineSpacing: 180,
      });
      // "Follow previous" reuses the same para shape.
      expect(paras[1].paraShapeId).toBe(paras[0].paraShapeId);
    });
  }

  it('dedupes shapes by structural equality', async () => {
    const doc = await read({
      paragraphs: [
        { items: ['가'], rep: { bold: true } },
        { items: ['나'], rep: { bold: true } },
        { items: ['다'], rep: { italic: true } },
      ],
    });
    const ids = doc.sections[0].paragraphs.map((p) => (p.inlines[0] as { charShapeId: number }).charShapeId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(new Set(doc.paraShapes.map((p) => JSON.stringify(p))).size).toBe(doc.paraShapes.length);
  });

  it('breaks Hangul between syllables in justified paragraphs, as Hangul converts them', async () => {
    const aligns = [0, 1, 2, 3, 4, 5, 6, 7];
    const doc = await read({ paragraphs: aligns.map((align) => ({ items: ['x'], para: { align } })) });
    const broken = doc.sections[0].paragraphs.map((p) => doc.paraShapes[p.paraShapeId].breakHangul === true);
    expect(aligns.filter((_, i) => broken[i])).toEqual([0, 6, 7]);
  });

  it('normalises a hanging indent and fixed line spacing', async () => {
    const doc = await read({
      paragraphs: [{ items: ['x'], para: { left: 1000, indent: -400 & 0xffff, lineSpacing: 0x8000 | 300 } }],
    });
    const ps = doc.paraShapes[doc.sections[0].paragraphs[0].paraShapeId];
    expect(ps.marginLeft).toBe(2400);
    expect(ps.indent).toBe(-1600);
    expect(ps.lineSpacingType).toBe('fixed');
    expect(ps.lineSpacing).toBe(1200);
  });

  it('reads styles and paragraph style ids', async () => {
    const doc = await read({
      styles: [{ name: '바탕글' }, { name: '개요 1', char: { bold: true } }],
      paragraphs: [{ items: ['a'], style: 1 }, { items: ['b'], style: 9 }],
    });
    expect(doc.styles.map((s) => s.name)).toEqual(['바탕글', '개요 1']);
    expect(doc.charShapes[doc.styles[1].charShapeId].bold).toBe(true);
    expect(doc.sections[0].paragraphs.map((p) => p.styleId)).toEqual([1, 0]);
  });

  it('decodes a table with a merged cell and nested paragraphs', async () => {
    const doc = await read({
      paragraphs: [
        {
          items: [
            '표:',
            {
              table: {
                cols: [1000, 2000],
                rows: [500, 500],
                cells: [
                  { row: 0, col: 0, colSpan: 2, paras: [{ items: ['제목'] }] },
                  { row: 1, col: 0, paras: [{ items: ['A'] }] },
                  { row: 1, col: 1, paras: [{ items: ['B'] }, { items: ['C'] }], border: 0 },
                ],
              },
            },
          ],
        },
      ],
    });
    const p = doc.sections[0].paragraphs[0];
    expect(text(p)).toBe('표:');
    const ctl = p.inlines[1];
    expect(ctl.kind).toBe('control');
    const t = (ctl as { control: HwpTable }).control;
    expect(t.kind).toBe('table');
    expect([t.rowCount, t.colCount]).toEqual([2, 2]);
    expect(t.placement).toBe('inline');
    expect(t.width).toBe(12000);
    expect(t.cells.map((c) => [c.row, c.col, c.rowSpan, c.colSpan])).toEqual([
      [0, 0, 1, 2],
      [1, 0, 1, 1],
      [1, 1, 1, 1],
    ]);
    expect(t.cells[0].width).toBe(12000);
    expect(t.cells[0].verticalAlign).toBe('middle');
    expect(t.cells[2].paragraphs.map(text)).toEqual(['B', 'C']);
    expect(doc.borderFills[t.cells[0].borderFillId!].left).toEqual({ type: 'solid', widthMm: 0.12 });
    expect(doc.borderFills[t.cells[2].borderFillId!].left.type).toBe('none');
  });

  it('reads cell diagonals', async () => {
    const doc = await read({
      paragraphs: [{ items: [{ table: {
        cols: [1000, 1000, 1000, 1000],
        rows: [500],
        cells: [0, 1, 2, 3].map((diagonal) => ({ row: 0, col: diagonal, paras: [{ items: ['x'] }], diagonal })),
      } }] }],
    });
    const { control } = doc.sections[0].paragraphs[0].inlines[0] as { control: HwpTable };
    const line = { type: 'solid', widthMm: 0.12 };
    expect(control.cells.map((c) => doc.borderFills[c.borderFillId!].diagonal)).toEqual([
      undefined,
      { line, slash: false, backSlash: true },
      { line, slash: true, backSlash: false },
      { line, slash: true, backSlash: true },
    ]);
  });

  it('maps footnotes, headers/footers, page numbers and embedded pictures', async () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
    const doc = await read({
      compressed: true,
      paragraphs: [
        {
          items: [
            { header: [{ items: ['머리말'] }] },
            { header: [{ items: ['쪽 ', { pageNumber: true }] }], footer: true },
            '본문',
            { footnote: [{ items: ['각주'] }] },
            { picture: { name: 'IMG.PNG', width: 1000, height: 500 } },
            { picture: { name: 'C:\\LINK.BMP', width: 10, height: 10 } },
          ],
        },
      ],
      images: [{ name: 'IMG.PNG', bytes: png }],
    });
    const s = doc.sections[0];
    expect(s.headers.map((h) => [h.apply, h.paragraphs.map(text)])).toEqual([['both', ['머리말']]]);
    expect(s.footers[0].paragraphs[0].inlines[1].kind).toBe('pageNumber');

    const inl = s.paragraphs[0].inlines;
    expect(text(s.paragraphs[0])).toBe('본문');
    const controls: HwpControl[] = inl.flatMap((i) => (i.kind === 'control' ? [i.control] : []));
    expect(controls.map((c) => c.kind)).toEqual(['footnote', 'picture', 'picture']);
    const note = controls[0] as HwpNote;
    expect(note.paragraphs.map(text)).toEqual(['각주']);
    const pic = controls[1] as HwpPicture;
    expect(pic).toMatchObject({ width: 4000, height: 2000, placement: 'inline' });
    const bin = doc.binData.get(pic.binDataId)!;
    expect(bin.kind).toBe('embedding');
    expect(bin.ext).toBe('png');
    expect(Array.from(await bin.load())).toEqual(png);
    const link = doc.binData.get((controls[2] as HwpPicture).binDataId)!;
    expect(link.kind).toBe('link');
    await expect(link.load()).rejects.toBeInstanceOf(HwpImportError);
  });

  it('maps special spaces and drops unsupported fields with a report count', async () => {
    const ctx = createHwpReadContext();
    const doc = await readHwp3(
      buildHwp3({
        paragraphs: [
          {
            items: [
              'a',
              { rawCode: 30, data: [0, 0], slots: 2 }, // bundle blank
              'b',
              { rawCode: 22, data: new Array(22).fill(0), slots: 12 }, // mail merge
              { rawCode: 5, data: [4, 0, 0, 0, 5, 0, 1, 2, 3, 4], slots: 4 }, // field code + 4 data bytes
              'c',
              { rawCode: 3, data: [0, 0, 0, 0, 3, 0], slots: 4 }, // reserved code
              'd',
            ],
          },
        ],
      }),
      ctx,
    );
    expect(text(doc.sections[0].paragraphs[0])).toBe('a\u00a0bcd');
    expect(ctx.report.fieldsDropped).toBe(2);
  });

  it('reads the page-number position and its dashed formats', async () => {
    const pos = (format: number) =>
      read({ paragraphs: [{ items: ['a', { rawCode: 20, data: [5, 0, format, 0, 0, 0], slots: 4 }] }] });
    const dashed = (await pos(3)).sections[0];
    expect(dashed.pageNumberPosition).toBe('bottom');
    expect(dashed.pageNumberAlign).toBe('center');
    expect(dashed.pageNumberDecoration).toEqual({ dash: '-' });
    expect((await pos(0)).sections[0].pageNumberDecoration).toBeUndefined();
  });

  it('decodes Hanja and symbols stored as private KS X 1001 codes', async () => {
    const doc = await read({
      paragraphs: [
        {
          items: [
            { rawCode: 0x4f5d, data: [], slots: 1 }, // 債
            { rawCode: 0x4222, data: [], slots: 1 }, // 權
            { rawCode: 0x3438, data: [], slots: 1 }, // ※
          ],
        },
      ],
    });
    expect(text(doc.sections[0].paragraphs[0])).toBe('債權※');
  });

  it('rejects a bad signature and a truncated header as invalid', async () => {
    const good = new Uint8Array(buildHwp3({ paragraphs: [] }));
    const bad = good.slice();
    bad[0] = 0x58;
    await expect(readHwp3(bad.buffer, createHwpReadContext())).rejects.toMatchObject({ code: 'invalid' });
    await expect(readHwp3(good.slice(0, 500).buffer, createHwpReadContext())).rejects.toMatchObject({
      code: 'invalid',
    });
  });

  it('rejects password-protected documents as encrypted', async () => {
    await expect(read({ encrypted: true, paragraphs: [] })).rejects.toMatchObject({ code: 'encrypted' });
  });

  it('keeps paragraphs decoded before a truncation', async () => {
    const full = new Uint8Array(
      buildHwp3({ paragraphs: [{ items: ['첫째 문단'] }, { items: ['둘째 문단이 길다'] }] }),
    );
    // Drop the list terminator, the end block and the last 4 hchars of paragraph 2.
    const cut = full.slice(0, full.length - 43 - 4 - 8);
    const doc = await readHwp3(cut.buffer, createHwpReadContext());
    expect(doc.sections[0].paragraphs.map(text)).toEqual(['첫째 문단']);
  });

  it("keeps an empty paragraph's char shape (spacer lines are sized by it)", async () => {
    const doc = await read({ paragraphs: [{ items: [], rep: { size: 100 } }, { items: ['x'], rep: { size: 100 } }] });
    const [empty, full] = doc.sections[0].paragraphs;
    expect(empty.inlines).toEqual([]);
    expect(doc.charShapes[empty.charShapeId!].height).toBe(400); // hunit × 4
    expect(full.charShapeId).toBeUndefined();
  });

  it('marks a page break requested by the previous paragraph', async () => {
    const doc = await read({ paragraphs: [{ items: ['a'], flags: 0x02 }, { items: ['b'] }, { items: ['c'] }] });
    expect(doc.sections[0].paragraphs.map((p) => p.breakBefore)).toEqual([undefined, 'page', undefined]);
  });

  it('enforces the nesting cap', async () => {
    let inner = [{ items: ['x'] }] as Hwp3Spec['paragraphs'];
    for (let k = 0; k < 6; k++) inner = [{ items: [{ footnote: inner }] }];
    await expect(
      readHwp3(buildHwp3({ paragraphs: inner }), createHwpReadContext({ maxNestingDepth: 3 })),
    ).rejects.toMatchObject({ code: 'limit' });
  });
});
