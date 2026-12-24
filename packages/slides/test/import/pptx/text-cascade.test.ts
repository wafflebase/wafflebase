// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { textBodyToXml } from '../../../src/export/pptx/text';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseTextBody, type TextParseContext } from '../../../src/import/pptx/text';
import { parseXml } from '../../../src/import/pptx/xml';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const el = (xml: string) => parseXml(xml.replace('>', ` ${NS}>`)).documentElement;

const parse = (p: string, ctx: Partial<TextParseContext> = {}) =>
  parseTextBody(el(`<p:txBody><a:bodyPr/><a:p>${p}</a:p></p:txBody>`), {
    rels: new Map(),
    report: new ImportReport(),
    ...ctx,
  })[0];

describe('table style text in the cascade', () => {
  // PowerPoint writes these defaults into every file.
  const listStyles = [
    el(
      '<p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800" b="0"><a:solidFill>' +
        '<a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:defaultTextStyle>',
    ),
  ];
  const white = { kind: 'role', role: 'background' } as const;
  const tableText = { color: white, bold: true };

  it('outranks the presentation defaults', () => {
    const { style } = parse('<a:r><a:rPr/><a:t>Head</a:t></a:r>', { listStyles, tableText }).inlines[0];
    expect(style).toMatchObject({ color: white, bold: true, fontSize: 18 });
  });

  it('yields to what the run says itself', () => {
    const run =
      '<a:r><a:rPr b="0"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>x</a:t></a:r>';
    const { style } = parse(run, { listStyles, tableText }).inlines[0];
    expect(style.color).toEqual({ kind: 'srgb', value: '#FF0000' });
    expect(style.bold).toBeUndefined();
  });
});

describe('percentage line spacing', () => {
  it('is a multiple of the 1.2 em single line, both ways', () => {
    const block = parse(
      '<a:pPr><a:lnSpc><a:spcPct val="90000"/></a:lnSpc></a:pPr><a:r><a:t>x</a:t></a:r>',
    );
    expect(block.style.lineHeight).toBeCloseTo(1.08, 9);
    expect(textBodyToXml({ blocks: [block] }, 'p:txBody')).toContain('<a:spcPct val="90000"/>');
  });
});

describe('a run color that cannot be read', () => {
  it('leaves the inherited one alone', () => {
    const run = '<a:r><a:rPr><a:solidFill><a:mystery/></a:solidFill></a:rPr><a:t>x</a:t></a:r>';
    const defaultColor = { kind: 'role', role: 'background' } as const;
    expect(parse(run, { defaultColor }).inlines[0].style.color).toEqual(defaultColor);
  });
});

describe('capitals', () => {
  const listStyles = [el('<p:titleStyle><a:lvl1pPr><a:defRPr cap="all"/></a:lvl1pPr></p:titleStyle>')];
  const run = (rPr: string) => `<a:r><a:rPr${rPr}/><a:t>straße</a:t></a:r>`;

  it('reads the run\'s own and the inherited setting, keeping the typed text', () => {
    expect(parse(run(' cap="small"')).inlines[0]).toMatchObject({ text: 'straße', style: { caps: 'small' } });
    expect(parse(run(''), { listStyles }).inlines[0]).toMatchObject({ text: 'straße', style: { caps: 'all' } });
    expect(parse(run(' cap="none"'), { listStyles }).inlines[0].style).not.toHaveProperty('caps');
  });

  it('writes it back', () => {
    for (const cap of ['all', 'small'] as const) {
      const block = parse(run(` cap="${cap}"`));
      const xml = textBodyToXml({ blocks: [block] }, 'p:txBody');
      expect(xml).toContain(`cap="${cap}"`);
      expect(xml).toContain('<a:t>straße</a:t>');
    }
    const bad = parse(run(''));
    bad.inlines[0].style.caps = '"/><x' as never;
    expect(textBodyToXml({ blocks: [bad] }, 'p:txBody')).not.toContain('<x');
  });
});
