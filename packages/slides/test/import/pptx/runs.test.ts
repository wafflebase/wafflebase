// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Inline } from '@wafflebase/docs';
import { textBodyToXml } from '../../../src/export/pptx/text';
import { withElementLink } from '../../../src/export/pptx/link';
import type { HyperlinkRIdResolver } from '../../../src/export/pptx/link';
import type { PptxRel } from '../../../src/import/pptx/rels';
import { ImportReport } from '../../../src/import/pptx/report';
import { readSymbolText } from '../../../src/import/pptx/symbol-fonts';
import { parseTextBody, type TextParseContext } from '../../../src/import/pptx/text';
import { parseThemePart } from '../../../src/import/pptx/theme';
import { parseXml } from '../../../src/import/pptx/xml';

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

const rels = new Map<string, PptxRel>([
  ['rId1', { type: 'slide', target: 'slide3.xml', external: false }],
  ['rId2', { type: 'hyperlink', target: 'https://example.com/', external: true }],
  ['rId3', { type: 'hyperlink', target: 'javascript:alert(1)', external: true }],
  ['rId4', { type: 'hyperlink', target: 'other.pptx', external: true }],
]);

function read(xml: string, extra: Partial<TextParseContext> = {}) {
  const report = new ImportReport();
  const root = parseXml(`<root ${NS}>${xml}</root>`).documentElement;
  const [block] = parseTextBody(root.firstElementChild!, {
    report, rels, partPath: 'ppt/slides/slide1.xml', ...extra,
  });
  return { block, inlines: block.inlines, report };
}
const body = (runs: string) => `<p:txBody><a:bodyPr/><a:p>${runs}</a:p></p:txBody>`;
const run = (text: string, rPr = '', attrs = '') => `<a:r><a:rPr ${attrs}>${rPr}</a:rPr><a:t>${text}</a:t></a:r>`;
const one = (text: string, rPr = '', attrs = '', extra?: Partial<TextParseContext>) => {
  const { inlines, report } = read(body(run(text, rPr, attrs)), extra);
  return { ...inlines[0], report };
};
const resolve: HyperlinkRIdResolver = (href) => (href.includes('slide3') ? 'rId1' : 'rId2');
const again = (inline: Inline) => {
  const xml = textBodyToXml({ blocks: [{ ...read(body(run('x'))).block, inlines: [inline] }] }, 'p:txBody', resolve);
  return { xml, inline: read(xml).inlines[0] };
};

describe('faces per script', () => {
  const theme = parseThemePart(
    `<a:theme ${NS} name="T"><a:themeElements><a:clrScheme name="c"/><a:fontScheme name="f">
      <a:majorFont><a:latin typeface="Head"/><a:ea typeface="HeadEast"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Body"/><a:ea typeface=""/><a:cs typeface=""/>
        <a:font script="Hang" typeface="Malgun"/><a:font script="Jpan" typeface="Yu"/>
        <a:font script="Hans" typeface="Song"/><a:font script="Arab" typeface="Amiri"/></a:minorFont>
    </a:fontScheme><a:fmtScheme name="x"/></a:themeElements></a:theme>`,
    { archive: {} as never, slidePartPath: 'ppt/theme/theme1.xml', rels: new Map(), uploadImage: async () => '', report: new ImportReport() } as never,
  );
  const fonts = { themeFonts: { heading: 'Head', body: 'Body' }, scriptFonts: theme?.scriptFonts };
  const refs = '<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/>';

  it('keeps the East-Asian and complex-script faces a run names', () => {
    const { style } = one('한글', '<a:latin typeface="Arial"/><a:ea typeface="Batang"/><a:cs typeface="Arial"/>');
    expect(style).toMatchObject({ fontFamily: 'Arial', eaFontFamily: 'Batang' });
    expect(style).not.toHaveProperty('csFontFamily');
  });

  it("falls back to the theme's face for the script of the text", () => {
    expect(one('한글', refs, '', fonts).style.eaFontFamily).toBe('Malgun');
    expect(one('かな', refs, 'lang="ko-KR"', fonts).style.eaFontFamily).toBe('Yu');
    expect(one('漢字', refs, 'lang="zh-CN"', fonts).style.eaFontFamily).toBe('Song');
    expect(one('سلام', refs, '', fonts).style.csFontFamily).toBe('Amiri');
    expect(one('x', '<a:ea typeface="+mj-ea"/>', '', fonts).style.eaFontFamily).toBe('HeadEast');
  });

  it('round-trips them, and names the one family for every script we drew in it', () => {
    const own = again({ text: '한글', style: { fontFamily: 'Arial', eaFontFamily: 'Batang' } });
    expect(own.inline.style.eaFontFamily).toBe('Batang');
    const single = again({ text: 'a한글', style: { fontFamily: 'Nanum' } });
    expect(single.xml).toContain('<a:latin typeface="Nanum"/><a:ea typeface="Nanum"/>');
    expect(single.inline.style).not.toHaveProperty('eaFontFamily');
    expect(again({ text: 'abc', style: { fontFamily: 'Arial' } }).xml).not.toContain('<a:ea');
  });
});

describe('symbol fonts', () => {
  it("reads what autocorrect inserts, in the run's own font", () => {
    const { text, style, report } = one('à', '<a:latin typeface="Arial"/><a:sym typeface="Wingdings"/>');
    expect([text, style.fontFamily]).toEqual(['→', 'Arial']);
    expect(report.textApproximated).toBe(0);
  });

  it('drops the family of text set in a symbol font', () => {
    const { text, style } = one('J\uF0FC', '<a:latin typeface="Wingdings"/>');
    expect([text, style.fontFamily]).toEqual(['☺✔', undefined]);
  });

  it('knows the other fonts, and leaves what is not a symbol', () => {
    expect(readSymbolText('fghi', 'Wingdings 3').text).toBe('←→↑↓');
    expect(readSymbolText('P', 'Wingdings 2').text).toBe('✓');
    expect(readSymbolText('a', 'Webdings').text).toBe('✔');
    expect(readSymbolText('a', 'Symbol').text).toBe('α');
    expect(readSymbolText('한 ', 'Wingdings')).toEqual({ text: '한 ', complete: true });
    expect(readSymbolText('\uF0FF', 'Wingdings')).toEqual({ text: '\uF0FF', complete: false });
  });
});

describe('text fill and effects', () => {
  const red = '<a:srgbClr val="FF0000"/>';
  const gradient =
    `<a:gradFill><a:gsLst><a:gs pos="0">${red}</a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>`;

  it('keeps a gradient on its average color, both ways', () => {
    const { text, style } = one('A', gradient);
    expect(style.color).toMatchObject({ kind: 'srgb', value: '#800080', paint: { kind: 'gradient' } });
    expect(again({ text, style }).inline.style.color).toEqual(style.color);
  });

  it('shows outline-only text in the outline color to clients that cannot', () => {
    const { text, style } = one('A', `<a:ln w="25400"><a:solidFill>${red}</a:solidFill></a:ln><a:noFill/>`);
    expect(style.textEffects).toEqual({ hollow: true, outline: { color: { kind: 'srgb', value: '#FF0000' }, width: 2 } });
    expect(style.color).toEqual({ kind: 'srgb', value: '#FF0000' });
    expect(again({ text, style }).inline.style).toEqual(style);
  });

  it('round-trips a shadow and a glow', () => {
    const { text, style } = one(
      'A',
      `<a:effectLst><a:glow rad="63500">${red}</a:glow><a:outerShdw blurRad="25400" dist="38100" dir="5400000">${red}</a:outerShdw></a:effectLst>`,
    );
    expect(style.textEffects?.glow?.radius).toBe(5);
    expect(style.textEffects?.shadow?.dy).toBeCloseTo(3);
    const back = again({ text, style }).inline.style.textEffects!;
    expect(back.glow).toEqual(style.textEffects!.glow);
    expect(back.shadow!.dy).toBeCloseTo(3);
    expect(back.shadow!.dx).toBeCloseTo(0);
  });

  it('counts what it simplifies', () => {
    expect(one('A', '<a:effectLst><a:reflection/></a:effectLst>').report.textApproximated).toBe(1);
    expect(one('A', '<a:blipFill/>').report.textApproximated).toBe(1);
    expect(one('A', '', 'u="dotDash"').report.textApproximated).toBe(1);
    expect(one('A', '', 'baseline="60000"').report.textApproximated).toBe(1);
    expect(one('A', '', 'u="sng" baseline="30000"').report.textApproximated).toBe(0);
  });
});

describe('links', () => {
  const link = (attrs: string) => one('go', `<a:hlinkClick ${attrs}/>`);

  it('reads links to a slide and to the next, previous, first and last', () => {
    const { text, style } = link('r:id="rId1" action="ppaction://hlinksldjump"');
    expect(style.href).toBe('#slide=ppt%2Fslides%2Fslide3.xml');
    expect(style.color).toEqual({ kind: 'role', role: 'hyperlink' });
    expect(again({ text, style }).inline.style.href).toBe(style.href);
    for (const jump of ['next', 'previous', 'first', 'last']) {
      const { style } = link(`r:id="" action="ppaction://hlinkshowjump?jump=${jump}slide"`);
      expect(style.href).toBe(`#slide:${jump}`);
      expect(again({ text: 'x', style }).inline.style.href).toBe(style.href);
    }
  });

  it('counts the ones it cannot follow, but not a switched-off one', () => {
    for (const attrs of ['r:id="rId3"', 'r:id="rId4" action="ppaction://hlinkfile"', 'r:id="" action="ppaction://hlinkshowjump?jump=endshow"']) {
      const { style, report } = link(attrs);
      expect(style.href).toBeUndefined();
      expect(report.linksDropped).toBe(1);
    }
    expect(link('r:id="" action="ppaction://noaction"').report.linksDropped).toBe(0);
  });

  it('writes the link of an element, and nothing unsafe', () => {
    const xml = '<p:sp><p:cNvPr id="0" name="a &gt; b"/><p:x/></p:sp>';
    expect(withElementLink(xml, 'https://example.com/', () => 'rId9')).toBe(
      '<p:sp><p:cNvPr id="0" name="a &gt; b"><a:hlinkClick r:id="rId9"/></p:cNvPr><p:x/></p:sp>',
    );
    expect(withElementLink(xml, 'javascript:alert(1)', () => 'rId9')).toBe(xml);
    expect(withElementLink(xml, '#slide=gone', () => null)).toBe(xml);
    expect(withElementLink(xml, 7, () => 'rId9')).toBe(xml);
  });
});

describe('fields', () => {
  const fld = (type: string) => read(body(`<a:fld id="{x}" type="${type}"><a:rPr lang="ko-KR"/><a:t>3</a:t></a:fld>`)).inlines[0];

  it('keeps slide numbers and dates live, and other fields as text', () => {
    expect(fld('slidenum')).toMatchObject({ text: '3', style: { field: { type: 'slidenum', lang: 'ko-KR' } } });
    expect(fld('datetime4').style.field?.type).toBe('datetime4');
    expect(fld('datetime14').style.field).toBeUndefined();
    expect(fld('footer')).toMatchObject({ text: '3', style: {} });
  });

  it('round-trips one', () => {
    const inline = fld('slidenum');
    const back = again(inline);
    expect(back.xml).toMatch(/<a:fld id="\{[0-9A-F-]{36}\}" type="slidenum"><a:rPr lang="ko-KR"/);
    expect(back.inline).toEqual(inline);
  });
});
