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

  it('leaves the letters of a run that only names a symbol face for its symbols', () => {
    const sym = '<a:latin typeface="Arial"/><a:sym typeface="Wingdings"/>';
    expect(['the', ',', '(', '1 = Yes', '다수'].map((t) => one(t, sym).text)).toEqual(['the', ',', '(', '1 = Yes', '다수']);
    expect(one('\uF0E0 Dummy', sym).text).toBe('→ Dummy');
    expect(['J', 'à '].map((t) => one(t, sym).text)).toEqual(['☺', '→ ']);
    expect(one('nl', '<a:latin typeface="Wingdings"/><a:sym typeface="Wingdings"/>').text).toBe('■●');
  });

  it("draws a bullet of Google Slides' symbol font in the one that has it", () => {
    const { marker } = read(
      `<p:txBody><a:bodyPr/><a:p><a:pPr><a:buFont typeface="Noto Sans Symbols"/><a:buChar char="⮚"/></a:pPr>${run('x')}</a:p></p:txBody>`,
    ).block;
    expect(marker).toMatchObject({ char: '⮚', fontFamily: 'Noto Sans Symbols 2' });
  });

  it('writes an automatic number in the font of the text, not in a symbol font', () => {
    const marker = (props: string) =>
      read(`<p:txBody><a:bodyPr/><a:p><a:pPr>${props}</a:pPr>${run('x')}</a:p></p:txBody>`).block.marker;
    expect(marker('<a:buFont typeface="Wingdings"/><a:buAutoNum type="arabicPeriod"/>')).not.toHaveProperty('fontFamily');
    expect(marker('<a:buFont typeface="Arial"/><a:buAutoNum type="arabicPeriod"/>')).toHaveProperty('fontFamily', 'Arial');
  });

  it('drops the family of text set in a symbol font, or names one that has it', () => {
    const { text, style } = one('nl', '<a:latin typeface="Wingdings"/>');
    expect([text, style.fontFamily]).toEqual(['■●', undefined]);
    const rare = one('J\uF0FC', '<a:latin typeface="Wingdings"/>');
    expect([rare.text, rare.style.fontFamily]).toEqual(['☺✔', 'Noto Sans Symbols 2']);
  });

  it('knows the other fonts, and leaves what is not a symbol', () => {
    expect(readSymbolText('fghi', 'Wingdings 3').text).toBe('←→↑↓');
    expect(readSymbolText('P', 'Wingdings 2').text).toBe('✓');
    expect(readSymbolText('a', 'Webdings').text).toBe('✔');
    expect(readSymbolText('a', 'Symbol').text).toBe('α');
    // Pieces of tall brackets, and the euro.
    expect(readSymbolText('\uF0E6\uF0FC\uF0A0', 'Symbol')).toEqual({ text: '\u239B\u23AB\u20AC', complete: true, rare: true });
    expect(readSymbolText('\uF0E9', 'Wingdings 3').complete).toBe(true);
    expect(readSymbolText('한 ', 'Wingdings')).toEqual({ text: '한 ', complete: true, rare: false });
    expect(readSymbolText('\uF0FF', 'Wingdings')).toEqual({ text: '\uF0FF', complete: false, rare: false });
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

  it('round-trips an inner shadow and a reflection', () => {
    const { text, style, report } = one(
      'A',
      `<a:effectLst><a:innerShdw blurRad="63500" dist="50800" dir="10800000">${red}</a:innerShdw>` +
        '<a:reflection blurRad="6350" stA="55000" endPos="45500" dist="12700" dir="5400000" sy="-100000"/></a:effectLst>',
    );
    expect(report.textApproximated).toBe(0);
    expect(style.textEffects).toMatchObject({
      innerShadow: { blur: 5, dx: -4 },
      reflection: { opacity: 0.55, size: 0.455, distance: 1 },
    });
    const back = again({ text, style });
    // The order `CT_EffectList` has them in.
    expect(back.xml).toMatch(/<a:innerShdw.*<a:reflection/);
    expect(back.inline.style.textEffects!.reflection).toEqual(style.textEffects!.reflection);
    expect(back.inline.style.textEffects!.innerShadow!.dx).toBeCloseTo(-4);
  });

  it('round-trips every kind of underline, on a line older clients know', () => {
    const coarse = {
      sng: undefined, words: undefined, dbl: 'double', heavy: 'heavy', dotted: 'dotted', dottedHeavy: 'dotted',
      dash: 'dashed', dashHeavy: 'dashed', dashLong: 'dashed', dashLongHeavy: 'dashed', dotDash: 'dashed',
      dotDashHeavy: 'dashed', dotDotDash: 'dashed', dotDotDashHeavy: 'dashed', wavy: 'wavy', wavyHeavy: 'wavy', wavyDbl: 'wavy',
    };
    for (const [u, underlineStyle] of Object.entries(coarse)) {
      const { text, style, report } = one('A', '', `u="${u}"`);
      expect(style.underlineStyle, u).toBe(underlineStyle);
      expect(report.textApproximated, u).toBe(0);
      const back = again({ text, style });
      expect(back.xml).toContain(` u="${u}"`);
      expect(back.inline.style).toEqual(style);
    }
  });

  it('keeps the color and width of an underline', () => {
    const { text, style } = one('A', `<a:uLn w="38100"><a:solidFill>${red}</a:solidFill></a:uLn>`, 'u="wavy"');
    expect(style).toMatchObject({ underlineWidth: 3, underlineColor: { kind: 'srgb', value: '#FF0000' } });
    expect(again({ text, style }).inline.style).toEqual(style);
    // `uFill` is the one that says what fills the line.
    const both = one('A', `<a:uLn><a:solidFill>${red}</a:solidFill></a:uLn><a:uFill><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:uFill>`, 'u="sng"');
    expect(both.style.underlineColor).toEqual({ kind: 'srgb', value: '#00FF00' });
  });

  it('round-trips any raised or lowered position', () => {
    for (const [baseline, shift] of [[30000, 0.3], [60000, 0.6], [-10000, -0.1]]) {
      const { text, style, report } = one('A', '', `baseline="${baseline}"`);
      expect(style.baselineShift).toBe(shift);
      expect(style.superscript).toBe(shift > 0 || undefined);
      expect(report.textApproximated).toBe(0);
      expect(again({ text, style }).xml).toContain(`baseline="${baseline}"`);
    }
    // Changed by a client that knows only two positions.
    const { style } = one('A', '', 'baseline="60000"');
    expect(again({ text: 'A', style: { ...style, superscript: undefined, subscript: true } }).xml).toContain('baseline="-25000"');
  });

  it('round-trips a soft edge, a slanted reflection and painted lines', () => {
    const { text, style, report } = one('A', `<a:ln w="25400">${gradient}</a:ln><a:effectDag><a:cont>
      <a:softEdge rad="12700"/>
      <a:reflection blurRad="25400" stA="60000" stPos="10000" endA="5000" endPos="90000" dist="12700" dir="0" fadeDir="10800000"
        sx="50000" sy="-70000" kx="1200000" ky="600000" algn="ctr" rotWithShape="0"/></a:cont></a:effectDag>
      <a:uFill>${gradient}</a:uFill>`, 'u="sng"');
    expect(report.textApproximated).toBe(0);
    const { outline, softEdge, reflection } = style.textEffects!;
    expect(outline).toMatchObject({ width: 2, color: { paint: { kind: 'gradient' } } });
    expect(style.underlineColor).toMatchObject({ paint: { kind: 'gradient' } });
    expect(softEdge).toEqual({ radius: 1 });
    expect(reflection).toEqual({
      opacity: 0.6, start: 0.1, endOpacity: 0.05, size: 0.9, distance: 1, blur: 2, angle: 0, fadeAngle: Math.PI,
      scaleX: 0.5, scaleY: -0.7, skewX: Math.PI / 9, skewY: Math.PI / 18, align: 'ctr',
    });
    const back = again({ text, style }).inline.style;
    expect(back.textEffects!.outline).toEqual(outline);
    expect(back.underlineColor).toEqual(style.underlineColor);
    expect(back.textEffects!.softEdge).toEqual(softEdge);
    for (const [key, v] of Object.entries(reflection!)) {
      const now = back.textEffects!.reflection![key as 'opacity'];
      if (typeof v === 'number') expect(now, key).toBeCloseTo(v);
      else expect(now, key).toBe(v);
    }
  });

  it('counts what it simplifies', () => {
    expect(one('A', '<a:effectLst><a:blur rad="12700"/></a:effectLst>').report.textApproximated).toBe(1);
    expect(one('A', '<a:uLn><a:prstDash val="dash"/></a:uLn>', 'u="sng"').report.textApproximated).toBe(1);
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

  it("paints a link in the theme's link color unless the file says to keep the text's", () => {
    const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
    const keep = '<a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}">'
      + '<ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst>';
    const plain = one('go', `${red}<a:hlinkClick r:id="rId2"/>`);
    expect(plain.style.color).toEqual({ kind: 'role', role: 'hyperlink' });
    expect(again(plain).xml).not.toContain('hlinkClr');

    const kept = one('go', `${red}<a:hlinkClick r:id="rId2">${keep}</a:hlinkClick>`);
    expect(kept.style.color).toEqual({ kind: 'srgb', value: '#FF0000' });
    expect(again(kept).xml).toContain('<ahyp:hlinkClr');
    expect(again(kept).inline.style.color).toEqual(kept.style.color);

    // The text color has to be spelled out: a link without one is painted blue.
    const inherited = one('go', `<a:hlinkClick r:id="rId2">${keep}</a:hlinkClick>`);
    expect(inherited.style.color).toEqual({ kind: 'role', role: 'text' });
  });

  it('counts the ones it cannot follow, but not a switched-off one', () => {
    const dropped = ['hlinkfile', 'program', 'macro?name=Run', 'customshow?id=9', 'ole?verb=0'];
    for (const attrs of ['r:id="rId3"', ...dropped.map((a) => `r:id="rId4" action="ppaction://${a}"`)]) {
      const { style, report } = link(attrs);
      expect(style.href).toBeUndefined();
      expect(report.linksDropped).toBe(1);
    }
    expect(link('r:id="" action="ppaction://noaction"').report.linksDropped).toBe(0);
  });

  it('reads the end of the show and the slide seen last', () => {
    for (const [name, jump] of [['endshow', 'end'], ['lastslideviewed', 'viewed']]) {
      const { style } = link(`r:id="" action="ppaction://hlinkshowjump?jump=${name}"`);
      expect(style.href).toBe(`#slide:${jump}`);
      expect(again({ text: 'x', style }).inline.style.href).toBe(style.href);
    }
  });

  it('reads what is followed when the pointer comes over it', () => {
    const { text, style, report } = one('go', '<a:hlinkMouseOver r:id="" action="ppaction://hlinkshowjump?jump=nextslide"/>');
    expect(style).toMatchObject({ hoverHref: '#slide:next' });
    expect(style.href).toBeUndefined();
    expect(report.linksDropped).toBe(0);
    expect(again({ text, style }).inline.style.hoverHref).toBe('#slide:next');
  });

  it('writes the link of an element, and nothing unsafe', () => {
    const xml = '<p:sp><p:cNvPr id="0" name="a &gt; b"/><p:x/></p:sp>';
    expect(withElementLink(xml, { link: 'https://example.com/' }, () => 'rId9')).toBe(
      '<p:sp><p:cNvPr id="0" name="a &gt; b"><a:hlinkClick r:id="rId9"/></p:cNvPr><p:x/></p:sp>',
    );
    expect(withElementLink(xml, { link: 'javascript:alert(1)' }, () => 'rId9')).toBe(xml);
    expect(withElementLink(xml, { link: '#slide=gone' }, () => null)).toBe(xml);
    expect(withElementLink(xml, { link: 7 }, () => 'rId9')).toBe(xml);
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
