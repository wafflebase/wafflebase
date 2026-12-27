// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Block } from '@wafflebase/docs';
import { textBodyToXml } from '../../../src/export/pptx/text';
import { importPptx } from '../../../src/import/pptx/index';
import type { TableElement, TextElement } from '../../../src/model/element';
import { buildOfficePptx, para, sp, tx, xfrm } from './__fixtures__/build-office-pptx';

const PX_PER_PT = 96 / 72;
const LINE = 1.2 * PX_PER_PT;

async function firstElement(shape: string): Promise<unknown> {
  const { document } = await importPptx(await buildOfficePptx({ slides: [{ shapes: shape }] }), {
    uploadImage: async () => 'cdn://x.png',
  });
  return document.slides[0].elements[0];
}

const box = async (body: string): Promise<Block[]> =>
  ((await firstElement(sp('', xfrm(0, 0, 3000000, 1000000), body))) as TextElement).data.blocks;

const tableOf = async (txBody: string): Promise<TableElement> =>
  (await firstElement(
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
      <p:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="400000"/></p:xfrm>
      <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/>
        <a:tblGrid><a:gridCol w="1000000"/></a:tblGrid><a:tr h="400000"><a:tc>${txBody}<a:tcPr/></a:tc></a:tr>
      </a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
  )) as TableElement;
const cell = async (txBody: string): Promise<Block[]> =>
  (await tableOf(txBody)).data.rows[0].cells[0].body.blocks;
const cellTx = (paragraphs: string, bodyPr = '<a:bodyPr/>'): string =>
  `<a:txBody>${bodyPr}${paragraphs}</a:txBody>`;

const margins = (blocks: Block[]): number[][] =>
  blocks.map((b) => [b.style.marginTop, b.style.marginBottom].map((px) => Math.round((px / PX_PER_PT) * 100) / 100));

const HALF = '<a:pPr><a:spcBef><a:spcPct val="50000"/></a:spcBef></a:pPr>';
const PTS = '<a:pPr><a:spcBef><a:spcPts val="600"/></a:spcBef><a:spcAft><a:spcPts val="1200"/></a:spcAft></a:pPr>';
const FLAG = '<a:bodyPr spcFirstLastPara="1"/>';

describe('percent paragraph spacing', () => {
  const run = (sz: number): string => `<a:r><a:rPr sz="${sz}"/><a:t>x</a:t></a:r>`;
  const small = `<a:p>${HALF}${run(1400)}</a:p>`;
  const LEVEL = '<a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr>';
  const second = async (p: string, bodyPr?: string): Promise<number> =>
    (await box(tx(para('first') + p, bodyPr, LEVEL)))[1].style.marginTop;

  it("is a share of the line of the paragraph's own text", async () => {
    expect(await second(small)).toBeCloseTo(7 * LINE, 5);
    expect(await second(para('x', HALF))).toBeCloseTo(12 * LINE, 5);
  });

  it('takes the largest run, and the paragraph mark of an empty one', async () => {
    expect(await second(`<a:p>${HALF}${run(1000)}${run(2000)}${run(1400)}</a:p>`)).toBeCloseTo(10 * LINE, 5);
    expect(await second(`<a:p>${HALF}<a:endParaRPr sz="1400"/></a:p>`)).toBeCloseTo(7 * LINE, 5);
  });

  it('shrinks with the text', async () => {
    const fit = '<a:bodyPr><a:normAutofit fontScale="50000"/></a:bodyPr>';
    expect(await second(small, fit)).toBeCloseTo(3.5 * LINE, 5);
  });
});

describe('space at the edges of a body', () => {
  const two = para('a', PTS) + para('b', PTS);

  it('is left out of a shape and of a table cell', async () => {
    expect(margins(await box(tx(two)))).toEqual([[0, 12], [6, 0]]);
    expect(margins(await cell(cellTx(two)))).toEqual([[0, 12], [6, 0]]);
  });

  it('shows where spcFirstLastPara says so', async () => {
    expect(margins(await box(tx(two, FLAG)))).toEqual([[6, 12], [6, 12]]);
    expect(margins(await cell(cellTx(two, FLAG)))).toEqual([[6, 12], [6, 0]]);
  });

  it('is exported with that flag, and only when there is some', async () => {
    const blocks = await box(tx(two, FLAG));
    const xml = textBodyToXml({ blocks }, 'p:txBody');
    expect(xml).toContain('spcFirstLastPara="1"');
    expect(margins(await box(xml))).toEqual(margins(blocks));
    expect(textBodyToXml({ blocks: await box(tx(two)) })).not.toContain('spcFirstLastPara');
  });
});

it('marks text boxes and cells to stand on PowerPoint baselines', async () => {
  const shape = sp('', xfrm(0, 0, 3000000, 1000000), tx(para('a')));
  expect(((await firstElement(shape)) as TextElement).data.fontBaseline).toBe(true);
  expect((await tableOf(cellTx(para('a')))).data.rows[0].cells[0].body.fontBaseline).toBe(true);
});
