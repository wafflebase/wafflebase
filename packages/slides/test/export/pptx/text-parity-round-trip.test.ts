// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Block } from '@wafflebase/docs';
import { textBodyToXml } from '../../../src/export/pptx/text.js';
import { parseTextBody } from '../../../src/import/pptx/text.js';
import { ImportReport } from '../../../src/import/pptx/report.js';
import { parseXml } from '../../../src/import/pptx/xml.js';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

function parse(xml: string): Block[] {
  const root = parseXml(`<root ${NS}>${xml}</root>`).documentElement;
  return parseTextBody(root.firstElementChild!, { report: new ImportReport() });
}
const importPara = (pPr: string): Block =>
  parse(`<p:txBody><a:bodyPr/><a:p>${pPr}<a:r><a:t>Hi</a:t></a:r></a:p></p:txBody>`)[0];
const toXml = (block: Block): string => textBodyToXml({ blocks: [block] });

describe('exact line spacing', () => {
  it('imports spcPts as points and exports it again', () => {
    const block = importPara('<a:pPr><a:lnSpc><a:spcPts val="3520"/></a:lnSpc></a:pPr>');
    expect(block.style.lineHeightPt).toBe(35.2);
    const xml = toXml(block);
    expect(xml).toContain('<a:lnSpc><a:spcPts val="3520"/></a:lnSpc>');
    expect(xml).not.toContain('spcPct');
    expect(parse(xml)[0].style.lineHeightPt).toBe(35.2);
  });

  it('exports the multiple once the exact value was cleared', () => {
    const block = importPara('<a:pPr><a:lnSpc><a:spcPts val="3520"/></a:lnSpc></a:pPr>');
    block.style = { ...block.style, lineHeight: 2, lineHeightPt: 0 };
    expect(toXml(block)).toContain('<a:lnSpc><a:spcPct val="166667"/></a:lnSpc>');
  });
});

describe('bullets', () => {
  const pPr = '<a:pPr marL="518160" indent="-259080" lvl="1"><a:buChar char="&amp;"/></a:pPr>';

  it('round-trips the character, escaped, and the authored margins', () => {
    const block = importPara(pPr);
    expect(block.marker).toEqual({ char: '&', marginLevel: 1 });
    const xml = toXml(block);
    expect(xml).toContain('<a:buChar char="&amp;"/>');
    const again = parse(xml)[0];
    expect(again.marker).toEqual(block.marker);
    expect(again.style).toEqual(block.style);
  });

  it('marks autonumbered lists too, and only when margins were authored', () => {
    expect(importPara('<a:pPr marL="0" indent="0"><a:buAutoNum type="arabicPeriod"/></a:pPr>').marker)
      .toEqual({ marginLevel: 0, numbering: 'arabicPeriod' });
    expect(importPara('<a:pPr><a:buChar char="–"/></a:pPr>').marker).toEqual({ char: '–' });
    expect(importPara('<a:pPr marL="9525"/>').marker).toBeUndefined();
  });

  it('exports the margin of an item indented after import', () => {
    const block = { ...importPara(pPr), listLevel: 2 };
    expect(toXml(block)).toContain(`marL="${Math.round((54 + 36) * 9525)}"`);
  });
});
