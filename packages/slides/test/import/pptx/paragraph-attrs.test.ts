// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Block } from '@wafflebase/docs';
import { textBodyToXml } from '../../../src/export/pptx/text';
import { importPptx } from '../../../src/import/pptx/index';
import { scaleBlocks } from '../../../src/model/autofit';
import type { TextElement } from '../../../src/model/element';
import { buildOfficePptx, para, sp, tx, xfrm } from './__fixtures__/build-office-pptx';

const FRAME = xfrm(0, 0, 3000000, 1000000);

async function box(body: string): Promise<Block[]> {
  const pptx = await buildOfficePptx({ slides: [{ shapes: sp('', FRAME, body) }] });
  const { document } = await importPptx(pptx, { uploadImage: async () => 'cdn://x.png' });
  return (document.slides[0].elements[0] as TextElement).data.blocks;
}

const paragraphs = (blocks: Block[]): string =>
  textBodyToXml({ blocks } as never, 'p:txBody').replace(/^.*?<\/a:bodyPr>|<\/p:txBody>$/g, '');

/** Imports `p`, and again what the export makes of it. */
async function roundTrip(p: string, list = ''): Promise<[Block, Block]> {
  const first = await box(tx(p, undefined, list));
  return [first[0], (await box(tx(paragraphs(first))))[0]];
}

const korean = (text: string, pPr = '') => para(text, pPr).replace('lang="en-US"', 'lang="ko-KR"');

describe('latinLnBrk', () => {
  const keep = async (p: string, list?: string) => (await roundTrip(p, list)).map((b) => b.style.keepWords);

  it('keeps Korean words whole at 0 only', async () => {
    expect(await keep(korean('가', '<a:pPr latinLnBrk="0"/>'))).toEqual([true, true]);
    expect(await keep(korean('가', '<a:pPr latinLnBrk="1"/>'))).toEqual([undefined, undefined]);
    expect(await keep(korean('가'))).toEqual([undefined, undefined]);
  });

  it('is inherited', async () => {
    const list = '<a:lvl1pPr latinLnBrk="0"/>';
    expect(await keep(korean('가'), list)).toEqual([true, true]);
    expect(await keep(korean('가', '<a:pPr latinLnBrk="1"/>'), list)).toEqual([undefined, undefined]);
  });
});

describe('hangingPunct', () => {
  const hang = async (p: string) => (await roundTrip(p)).map((b) => b.style.hangPunct);

  it('is kept where a mark can hang', async () => {
    expect(await hang(korean('x.', '<a:pPr hangingPunct="1"/>'))).toEqual([true, true]);
    expect(await hang(korean('x.', '<a:pPr hangingPunct="0"/>'))).toEqual([undefined, undefined]);
    expect(await hang(korean('x', '<a:pPr hangingPunct="1"/>'))).toEqual([undefined, undefined]);
    expect(await hang(korean('x.'))).toEqual([undefined, undefined]);
  });
});

describe('the language of the text', () => {
  const both = '<a:pPr latinLnBrk="0" hangingPunct="1"/>';
  const read = async (...langs: string[]) => {
    const runs = langs.map((l) => `<a:r><a:rPr ${l}/><a:t>가.</a:t></a:r>`).join('');
    return (await roundTrip(`<a:p>${both}${runs}</a:p>`)).map(({ style }) => [style.keepWords, style.hangPunct]);
  };

  it('has to be Korean for either', async () => {
    const on = [[true, true], [true, true]];
    const off = [[undefined, undefined], [undefined, undefined]];
    expect(await read('lang="ko-KR"')).toEqual(on);
    expect(await read('lang="en-US" altLang="ko-KR"')).toEqual(on);
    expect(await read('lang="en-US"', 'lang="ko-KR" altLang="en-US"')).toEqual(on);
    expect(await read('lang="en-US"')).toEqual(off);
  });

  it('is written, as PowerPoint asks for it', async () => {
    expect(paragraphs(await box(tx(korean('가', both))))).toContain('lang="ko-KR"');
    expect(paragraphs(await box(tx(korean('가'))))).not.toContain('lang=');
  });
});

describe('kern', () => {
  const run = (attrs: string) => `<a:p><a:r><a:rPr ${attrs}/><a:t>x</a:t></a:r></a:p>`;
  const kerning = async (p: string, list?: string) => (await roundTrip(p, list)).map((b) => b.inlines[0].style.kerning);

  it('is a font size, or none where nothing asks for it', async () => {
    expect(await kerning(run('kern="1200"'))).toEqual([12, 12]);
    expect(await kerning(run('kern="0"'))).toEqual([0, 0]);
    expect(await kerning(para('x'))).toEqual(['none', 'none']);
  });

  it('is inherited', async () => {
    const list = '<a:lvl1pPr><a:defRPr kern="1200"/></a:lvl1pPr>';
    expect(await kerning(para('x'), list)).toEqual([12, 12]);
    expect(await kerning(run('kern="0"'), list)).toEqual([0, 0]);
  });

  it('keeps to the same text when the deck is painted larger', async () => {
    const [block] = scaleBlocks(await box(tx(run('sz="1000" kern="1200"'))), 2);
    expect(block.inlines[0].style).toMatchObject({ fontSize: 20, kerning: 24 });
  });

  it('asks for the kerning that text of our own is painted with', () => {
    const own = { id: 'b', type: 'paragraph', inlines: [{ text: 'x', style: {} }], style: { alignment: 'left' } } as Block;
    expect(paragraphs([own])).toContain('kern="0"');
  });
});

describe('a trailing break', () => {
  const run = '<a:r><a:rPr sz="3200"/><a:t>x</a:t></a:r><a:br><a:rPr sz="1800"/></a:br>';
  const mark = async (p: string) => (await roundTrip(p)).map((b) => b.style.markFontSize);

  it('leaves a line the size of the paragraph mark', async () => {
    expect(await mark(`<a:p>${run}<a:endParaRPr sz="6000"/></a:p>`)).toEqual([60, 60]);
    // What the mark inherits, not the size of the break.
    expect(await mark(`<a:p>${run}</a:p>`)).toEqual([18, 18]);
    expect(await mark(`<a:p>${run}<a:r><a:t>y</a:t></a:r><a:endParaRPr sz="6000"/></a:p>`)).toEqual([undefined, undefined]);
  });
});

describe('an exact line pitch', () => {
  const pitch = async (spc: string) =>
    (await roundTrip(para('x', `<a:pPr><a:lnSpc><a:spcPts val="${spc}"/></a:lnSpc></a:pPr>`))).map((b) => b.style.lineHeightPt);

  it('may be nothing at all', async () => {
    expect(await pitch('0')).toEqual([0.01, 0.01]);
    expect(await pitch('1800')).toEqual([18, 18]);
    expect(await pitch('-5')).toEqual([undefined, undefined]);
  });
});
