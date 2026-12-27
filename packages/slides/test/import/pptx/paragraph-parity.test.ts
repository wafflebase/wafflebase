// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Block } from '@wafflebase/docs';
import { textBodyToXml } from '../../../src/export/pptx/text';
import { textElementToXml } from '../../../src/export/pptx/shape';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSlide } from '../../../src/import/pptx/slide';
import { parseTable } from '../../../src/import/pptx/table';
import { parseTextBody } from '../../../src/import/pptx/text';
import { detectTextPlacement, parseTextWarp } from '../../../src/import/pptx/text-flow';
import { parseXml } from '../../../src/import/pptx/xml';
import { picturesOf } from '../../../src/model/picture';
import type { TableElement, TextElement } from '../../../src/model/element';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const el = (xml: string): Element =>
  parseXml(`<root ${NS}>${xml}</root>`).documentElement.firstElementChild!;
const parse = (xml: string, report = new ImportReport()): Block[] => parseTextBody(el(xml), { report });
const para = (pPr: string, text = 'Hi', bodyPr = '<a:bodyPr/>'): Block =>
  parse(`<p:txBody>${bodyPr}<a:p>${pPr}<a:r><a:t>${text}</a:t></a:r></a:p></p:txBody>`)[0];
const xmlOf = (block: Block): string => textBodyToXml({ blocks: [block] });
const again = (block: Block): Block => parse(xmlOf(block))[0];

describe('numbering', () => {
  it('keeps the scheme and the start, there and back', () => {
    const block = para('<a:pPr><a:buAutoNum type="alphaUcParenR" startAt="3"/></a:pPr>');
    expect(block.listKind).toBe('ordered');
    expect(block.marker).toEqual({ numbering: 'alphaUcParenR', startAt: 3 });
    expect(xmlOf(block)).toContain('<a:buAutoNum type="alphaUcParenR" startAt="3"/>');
    expect(again(block).marker).toMatchObject(block.marker!);
  });

  it('never writes a scheme it does not know', () => {
    const block = para('<a:pPr><a:buAutoNum type="nope"/></a:pPr>');
    expect(block.marker?.numbering).toBe('arabicPeriod');
    block.marker = { numbering: '"/><x' as never, startAt: NaN };
    expect(xmlOf(block)).toContain('<a:buAutoNum type="arabicPeriod"/>');
  });

  it('keeps the level of a paragraph without a bullet', () => {
    const block = para('<a:pPr lvl="2"/>');
    expect(block.type).toBe('paragraph');
    expect(block.listLevel).toBe(2);
    expect(xmlOf(block)).toContain('lvl="2"');
  });
});

describe('tabs', () => {
  const pPr = '<a:pPr defTabSz="457200"><a:tabLst><a:tab pos="1905000" algn="r"/><a:tab pos="952500" algn="ctr"/></a:tabLst></a:pPr>';

  it('keeps stops and the default distance, there and back', () => {
    const block = para(pPr, 'a\tb');
    expect(block.style.tabStops).toEqual([{ pos: 100, align: 'center' }, { pos: 200, align: 'right' }]);
    expect(block.style.defaultTab).toBe(48);
    const xml = xmlOf(block);
    expect(xml).toContain('defTabSz="457200"');
    expect(xml).toContain('<a:tabLst><a:tab pos="952500" algn="ctr"/><a:tab pos="1905000" algn="r"/></a:tabLst></a:pPr>');
    expect(again(block).style).toEqual(block.style);
  });

  it('defaults to an inch, and leaves text without a tab alone', () => {
    expect(para('', 'a\tb').style.defaultTab).toBe(96);
    expect(para('<a:pPr defTabSz="457200"/>').style).not.toHaveProperty('defaultTab');
  });
});

describe('bullet size', () => {
  it('keeps a share of the text size, and lets the text size win over it', () => {
    const block = para('<a:pPr><a:buSzPct val="50000"/><a:buChar char="x"/></a:pPr>');
    expect(block.marker?.sizeShare).toBe(0.5);
    expect(xmlOf(block)).toContain('<a:buSzPct val="50000"/><a:buChar');
    expect(para('<a:pPr><a:buSzTx/><a:buChar char="x"/></a:pPr>').marker).toEqual({ char: 'x' });
  });
});

describe('alignment and direction', () => {
  it('keeps the kinds of justification', () => {
    for (const algn of ['dist', 'thaiDist', 'justLow']) {
      const block = para(`<a:pPr algn="${algn}"/>`);
      expect(block.style.alignment).toBe('justify');
      expect(xmlOf(block)).toContain(`algn="${algn}"`);
    }
    const plain = para('<a:pPr algn="just"/>');
    expect(plain.style).not.toHaveProperty('justifyKind');
    expect(xmlOf(plain)).toContain('algn="just"');
  });

  it('starts a right-to-left paragraph on the right unless it says otherwise', () => {
    const block = para('<a:pPr rtl="1"/>');
    expect(block.style).toMatchObject({ rtl: true, alignment: 'right' });
    expect(xmlOf(block)).toContain('algn="r" rtl="1"');
    expect(para('<a:pPr rtl="1" algn="l"/>').style.alignment).toBe('left');
  });
});

it('takes lnSpcReduction off the line spacing', () => {
  const fit = '<a:bodyPr><a:normAutofit fontScale="92500" lnSpcReduction="20000"/></a:bodyPr>';
  const single = para('').style.lineHeight;
  expect(para('', 'Hi', fit).style.lineHeight).toBeCloseTo(single * 0.8);
  expect(para('<a:pPr><a:lnSpc><a:spcPct val="150000"/></a:lnSpc></a:pPr>', 'Hi', fit).style.lineHeight)
    .toBeCloseTo(single * 1.3);
  expect(para('<a:pPr><a:lnSpc><a:spcPts val="2000"/></a:lnSpc></a:pPr>', 'Hi', fit).style.lineHeightPt).toBe(20);
});

describe('line spacing under the font size', () => {
  const spaced = (pct: number, bodyPr?: string) =>
    para(`<a:pPr><a:lnSpc><a:spcPct val="${pct * 1000}"/></a:lnSpc></a:pPr>`, 'Hi', bodyPr);
  const fit = '<a:bodyPr><a:normAutofit fontScale="92500" lnSpcReduction="20000"/></a:bodyPr>';

  it('marks a line shorter than the font, and only that one', () => {
    expect(spaced(80).style.lineHeight).toBeCloseTo(0.96);
    expect(spaced(80).style.tightLines).toBe(true);
    expect(spaced(90).style).not.toHaveProperty('tightLines');
    // Office's 90% body text after PowerPoint shrank it to fit.
    expect(spaced(90, fit).style.lineHeight).toBeCloseTo(0.84);
    expect(spaced(90, fit).style.tightLines).toBe(true);
    // Single spacing that PowerPoint shrank, with no spacing of its own.
    expect(para('', 'Hi', fit).style.lineHeight).toBeCloseTo(0.96);
    expect(para('', 'Hi', fit).style.tightLines).toBe(true);
    expect(para('').style).not.toHaveProperty('tightLines');
    // The reduction alone is tight; the paragraph's own spacing is not.
    expect(spaced(150, fit).style).not.toHaveProperty('tightLines');
  });

  it('keeps a usable line when the reduction takes everything', () => {
    expect(spaced(10, fit).style).toMatchObject({ lineHeight: 0.1, tightLines: true });
  });

  it.each([70, 80, 90, 100, 150])('exports %i%% as it came', (pct) => {
    expect(xmlOf(spaced(pct))).toContain(`<a:spcPct val="${pct * 1000}"/>`);
  });

  it('exports what an unmarked value under 1 is drawn as', () => {
    const old = para('');
    old.style = { ...old.style, lineHeight: 0.9 };
    expect(xmlOf(old)).toContain('<a:spcPct val="83333"/>');
  });
});

describe('body placement', () => {
  const sx = emuScale(DEFAULT_WIDESCREEN_EMU).sx;

  it('keeps columns, anchorCtr, rot and upright, there and back', () => {
    const read = (bodyPr: string) => detectTextPlacement(el(`<p:txBody>${bodyPr}</p:txBody>`), sx);
    const placement = read('<a:bodyPr rot="5400000" numCol="3" spcCol="360000" rtlCol="1" anchorCtr="1" upright="1"/>');
    expect(placement).toEqual({
      columns: { count: 3, gap: 360000 * sx, rtl: true },
      anchorCenter: true,
      rotation: Math.PI / 2,
      upright: true,
    });
    const data = { blocks: [], direction: 'vert', wrap: 'none', ...placement } as TextElement['data'];
    const xml = textElementToXml({ id: 't', type: 'text', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data });
    expect(xml).toContain('<a:bodyPr rot="5400000" vert="vert" wrap="none" numCol="3" spcCol="360000" rtlCol="1" anchorCtr="1" upright="1">');
    expect(read('<a:bodyPr rot="0" numCol="1" rtlCol="0" anchorCtr="0" upright="0"/>')).toEqual({});
  });
});

describe('WordArt warps', () => {
  const read = (xml: string) => {
    const report = new ImportReport();
    return { warp: parseTextWarp(el(`<a:bodyPr>${xml}</a:bodyPr>`), report), count: report.textApproximated };
  };

  it('keeps preset and adjustments, there and back', () => {
    const xml = '<a:prstTxWarp prst="textWave1"><a:avLst><a:gd name="adj2" fmla="val 5000"/></a:avLst></a:prstTxWarp>';
    const { warp, count } = read(xml);
    expect(warp).toEqual({ preset: 'textWave1', adjustments: [12500, 5000] });
    expect(count).toBe(0);
    const out = textBodyToXml({ blocks: [], autofit: 'none', warp });
    // Ahead of the autofit, as the schema has it.
    expect(out).toContain(
      '<a:prstTxWarp prst="textWave1"><a:avLst><a:gd name="adj1" fmla="val 12500"/>'
      + '<a:gd name="adj2" fmla="val 5000"/></a:avLst></a:prstTxWarp><a:noAutofit/></a:bodyPr>',
    );
    expect(textBodyToXml({ blocks: [], warp: { preset: '"/><x' } })).not.toContain('prstTxWarp');
  });

  it('takes `textNoShape` for none, and counts one it does not know', () => {
    expect(read('<a:prstTxWarp prst="textNoShape"/>')).toEqual({ warp: undefined, count: 0 });
    expect(read('<a:prstTxWarp prst="textStar"/>')).toEqual({ warp: undefined, count: 1 });
  });
});

describe('pictures in text', () => {
  const PNG = new Uint8Array([137, 80, 78, 71]);
  const slide = (id: string, run = '<a:r><a:t>x</a:t></a:r>') => `<p:sld ${NS}><p:cSld><p:spTree><p:sp>
    <p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr>
    <p:txBody><a:bodyPr/><a:p><a:pPr><a:buBlip><a:blip r:embed="${id}"/></a:buBlip></a:pPr>${run}</a:p></p:txBody>
  </p:sp></p:spTree></p:cSld></p:sld>`;
  const load = async (id: string, run?: string) => {
    const report = new ImportReport();
    const files: Record<string, string> = {
      'ppt/slides/slide1.xml': slide(id, run),
      'ppt/slides/_rels/slide1.xml.rels':
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/dot.png"/></Relationships>',
    };
    const parsed = await parseSlide({
      archive: { readText: async (path) => files[path], readBytes: async () => PNG, list: () => [] },
      partPath: 'ppt/slides/slide1.xml',
      layoutMap: new Map(),
      scale: emuScale(DEFAULT_WIDESCREEN_EMU),
      report,
      clrMap: new Map(),
      uploadImage: async () => 'https://cdn/dot.png',
    });
    return { report, slide: parsed as unknown as { elements: TextElement[] } };
  };

  it('uploads the picture and lists it for preloading', async () => {
    const { slide: s, report } = await load('rId5');
    const block = s.elements[0].data.blocks[0];
    expect(block).toMatchObject({ type: 'list-item', listKind: 'unordered', marker: { image: { src: 'https://cdn/dot.png' } } });
    expect(report.skippedImages).toBe(0);
    expect(picturesOf(s.elements).map((p) => p.src)).toEqual(['https://cdn/dot.png']);
  });

  it('fills a run with its picture, cropped, there and back', async () => {
    const { slide: s, report } = await load(
      'rId5',
      '<a:r><a:rPr><a:blipFill><a:blip r:embed="rId5"/><a:srcRect l="25000"/><a:stretch/></a:blipFill></a:rPr><a:t>x</a:t></a:r>',
    );
    const [inline] = s.elements[0].data.blocks[0].inlines;
    expect(inline.style.color).toMatchObject({
      kind: 'srgb', paint: { kind: 'picture', src: 'https://cdn/dot.png', crop: { x: 0.25, y: 0, w: 0.75, h: 1 } },
    });
    expect([report.textApproximated, report.skippedImages]).toEqual([0, 0]);
    expect(picturesOf(s.elements)).toHaveLength(2);
    const xml = textBodyToXml(s.elements[0].data, 'p:txBody', undefined, () => ({ rId: 'rId7', size: null }));
    expect(xml).toMatch(/<a:rPr[^>]*><a:blipFill [^>]*><a:blip r:embed="rId7"><\/a:blip><a:srcRect l="25000"/);
  });

  it('counts one it cannot load and keeps the list', async () => {
    const { slide: s, report } = await load('rId9');
    expect(s.elements[0].data.blocks[0].listKind).toBe('unordered');
    expect(s.elements[0].data.blocks[0].marker?.image).toBeUndefined();
    expect(report.skippedImages).toBe(1);
  });

  it('exports through the picture resolver, or as a character', () => {
    const block = { ...para('<a:pPr><a:buChar char="x"/></a:pPr>'), marker: { image: { src: 's' } } };
    const xml = textBodyToXml({ blocks: [block] }, 'p:txBody', undefined, () => ({ rId: 'rId7' }) as never);
    expect(xml).toContain('<a:buBlip><a:blip r:embed="rId7"/></a:buBlip>');
    expect(xmlOf(block)).toContain('<a:buChar char="\u2022"/>');
  });
});

it('stores a right-to-left table as the mirrored one', async () => {
  const cell = (text: string, attrs = '', tcPr = '') =>
    `<a:tc ${attrs}><a:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody><a:tcPr>${tcPr}</a:tcPr></a:tc>`;
  const line = '<a:lnL w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:lnL>';
  const [table] = (await parseTable(
    el(`<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tblPr rtl="1"><a:tableStyleId>{2D5ABB26-0587-4C30-8999-92F81FD0307C}</a:tableStyleId></a:tblPr>
      <a:tblGrid><a:gridCol w="100"/><a:gridCol w="200"/><a:gridCol w="300"/></a:tblGrid>
      <a:tr h="100">${cell('A', '', line)}${cell('B')}${cell('C')}</a:tr>
      <a:tr h="100">${cell('AB', 'gridSpan="2"')}${cell('', 'hMerge="1"')}${cell('C')}</a:tr>
    </a:tbl></a:graphicData></a:graphic></p:graphicFrame>`),
    {
      archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
      slidePartPath: 's', rels: new Map(), scale: { sx: 1, sy: 1 }, report: new ImportReport(),
      clrMap: new Map(),
    } as never,
  )) as TableElement[];
  const { columnWidths, rows } = table.data;
  expect(columnWidths).toEqual([300, 200, 100]);
  const texts = rows.map((r) => r.cells.map((c) => c.body.blocks[0]?.inlines[0]?.text ?? ''));
  expect(texts).toEqual([['C', 'B', 'A'], ['C', 'AB', '']]);
  expect(rows[1].cells.map((c) => c.gridSpan)).toEqual([undefined, 2, 0]);
  expect(rows[0].cells[2].style.border).toHaveProperty('right');
  expect(rows[0].cells[2].style.border).not.toHaveProperty('left');
});
