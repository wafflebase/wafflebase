// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readHwpx } from '../../../src/import/hwp/hwpx/index.js';
import { createHwpReadContext } from '../../../src/import/hwp/index.js';
import { DEFAULT_FONTFACES, createHwpx, DEFAULT_CHAR_PR, DEFAULT_PARA_PR, para } from './helpers/hwpx-builder.js';

async function read(opts: Parameters<typeof createHwpx>[0]) {
  return readHwpx(await createHwpx(opts), createHwpReadContext());
}

describe('readHwpx header: fonts and char shapes', () => {
  it('reads font faces per language with substitutes', async () => {
    const doc = await read({});
    expect(doc.format).toBe('hwpx');
    expect(doc.version).toBe('1.5');
    expect(doc.fontFaces).toHaveLength(7);
    expect(doc.fontFaces[0][0]).toEqual({ name: '함초롬바탕' });
    expect(doc.fontFaces[1][1]).toEqual({ name: 'LATIN-Font', altName: 'Alt-LATIN' });
    expect(doc.fontFaces[6][1].name).toBe('USER-Font');
  });

  it('tells Hangul\'s own outline fonts from the others', async () => {
    const doc = await read({ header: { fontfaces: DEFAULT_FONTFACES.replace('face="함초롬바탕" type="TTF"', 'face="명조" type="HFT"') } });
    expect(doc.fontFaces[0][0]).toEqual({ name: '명조', hft: true });
    expect(doc.fontFaces[1][0].hft).toBeUndefined();
  });

  it('reads char shape attributes and child flags', async () => {
    const charPrs = `${DEFAULT_CHAR_PR}
      <hh:charPr id="1" height="1400" textColor="#FF0000" shadeColor="#00FF00" useFontSpace="1" borderFillIDRef="2">
        <hh:fontRef hangul="1" latin="0" hanja="1" japanese="0" other="1" symbol="0" user="1"/>
        <hh:ratio hangul="90" latin="80" hanja="100" japanese="100" other="100" symbol="100" user="100"/>
        <hh:spacing hangul="-5" latin="3" hanja="0" japanese="0" other="0" symbol="0" user="0"/>
        <hh:relSz hangul="110" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>
        <hh:bold/><hh:italic/>
        <hh:underline type="BOTTOM" shape="DOUBLE_SLIM" color="#0000FF"/>
        <hh:strikeout shape="SOLID" color="#000000"/>
        <hh:outline type="SOLID"/>
        <hh:shadow type="DROP" color="#C0C0C0"/>
        <hh:emboss/><hh:engrave/><hh:supscript/>
      </hh:charPr>
      <hh:charPr id="2" height="900"><hh:subscript/><hh:underline type="TOP" shape="WAVE"/></hh:charPr>`;
    const borderFills = `<hh:borderFill id="1"/><hh:borderFill id="2"/>`;
    const doc = await read({ header: { charPrs, borderFills } });
    expect(doc.charShapes).toHaveLength(3);
    const cs = doc.charShapes[1];
    expect(cs.height).toBe(1400);
    expect(cs.color).toBe('#ff0000');
    expect(cs.shadeColor).toBe('#00ff00');
    expect(cs.borderFillId).toBe(1);
    expect(cs.fontIds).toEqual([1, 0, 1, 0, 1, 0, 1]);
    expect(cs.ratios.slice(0, 2)).toEqual([90, 80]);
    expect(cs.spacings.slice(0, 2)).toEqual([-5, 3]);
    expect(cs.relSizes[0]).toBe(110);
    expect(cs).toMatchObject({
      bold: true,
      italic: true,
      underline: 'bottom',
      underlineShape: 'double',
      underlineColor: '#0000ff',
      strike: true,
      strikeShape: 'solid',
      outline: true,
      shadow: true,
      emboss: true,
      useFontSpace: true,
      engrave: true,
      superscript: true,
      subscript: false,
    });
    const plain = doc.charShapes[0];
    expect(plain).toMatchObject({ bold: false, underline: 'none', strike: false, outline: false, shadow: false });
    expect(plain.shadeColor).toBeUndefined();
    expect(plain.borderFillId).toBe(0);
    expect(doc.charShapes[2]).toMatchObject({ subscript: true, underline: 'top', underlineShape: 'wave' });
  });
});

describe('readHwpx header: inactive strikeout', () => {
  it('treats non-line strikeout shapes such as 3D as no strikeout', async () => {
    // Hangul writes `shape="3D"` on every charPr whose strikeout is off.
    const charPrs = `${DEFAULT_CHAR_PR}
      <hh:charPr id="1" height="1000"><hh:strikeout shape="3D" color="#000000"/></hh:charPr>
      <hh:charPr id="2" height="1000"><hh:strikeout shape="DOT" color="#000000"/></hh:charPr>`;
    const doc = await read({ header: { charPrs } });
    expect(doc.charShapes[1].strike).toBe(false);
    expect(doc.charShapes[2]).toMatchObject({ strike: true, strikeShape: 'dash' });
  });
});

describe('readHwpx header: para shapes', () => {
  it('reads KEEP_WORD as breaking between syllables, as Hangul writes it', async () => {
    const paraPrs = ['KEEP_WORD', 'BREAK_WORD'].map((unit, i) =>
      `<hh:paraPr id="${i}"><hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="${unit}"/></hh:paraPr>`).join('');
    const doc = await read({ header: { paraPrs } });
    expect(doc.paraShapes.map((ps) => ps.breakHangul)).toEqual([true, undefined]);
  });

  it('reads the Latin break unit, whose names are the right way round', async () => {
    const paraPrs = ['BREAK_WORD', 'KEEP_WORD', 'HYPHENATION'].map((unit, i) =>
      `<hh:paraPr id="${i}"><hh:breakSetting breakLatinWord="${unit}" breakNonLatinWord="BREAK_WORD"/></hh:paraPr>`).join('');
    const doc = await read({ header: { paraPrs } });
    expect(doc.paraShapes.map((ps) => ps.breakLatin)).toEqual([true, undefined, undefined]);
  });

  it('reads which paragraphs are kept on one line', async () => {
    const paraPrs = ['SQUEEZE', 'BREAK', 'KEEP'].map((wrap, i) =>
      `<hh:paraPr id="${i}"><hh:breakSetting lineWrap="${wrap}"/></hh:paraPr>`).join('');
    const doc = await read({ header: { paraPrs } });
    expect(doc.paraShapes.map((ps) => ps.oneLine)).toEqual([true, undefined, undefined]);
  });

  it('reads the minimum space', async () => {
    const paraPrs = '<hh:paraPr id="0" condense="25" fontLineHeight="1"/><hh:paraPr id="1" condense="0"/><hh:paraPr id="2"/>';
    const doc = await read({ header: { paraPrs } });
    expect(doc.paraShapes.map((ps) => ps.condense)).toEqual([25, undefined, undefined]);
    expect(doc.paraShapes.map((ps) => ps.fontLineHeight)).toEqual([true, undefined, undefined]);
  });

  it('reads tab stops, of the unit case when there is one', async () => {
    const item = (pos: number, type: string, leader: string) => `<hh:tabItem pos="${pos}" type="${type}" leader="${leader}"/>`;
    const tabPrs = `<hh:tabPr id="0" autoTabLeft="0"/><hh:tabPr id="4">
        <hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">${item(5000, 'CENTER', 'DASH')}</hp:case>
        <hp:default>${item(10000, 'CENTER', 'DASH')}</hp:default></hp:switch></hh:tabPr>
      <hh:tabPr id="5" autoTabRight="1">${item(10000, 'DECIMAL', 'NONE')}</hh:tabPr>`;
    const paraPrs = `<hh:paraPr id="0" tabPrIDRef="4"/><hh:paraPr id="1" tabPrIDRef="0"/><hh:paraPr id="2" tabPrIDRef="5"/>`;
    const doc = await read({ header: { tabPrs, paraPrs } });
    expect(doc.paraShapes.map((ps) => ps.tabStops)).toEqual([
      [{ pos: 5000, align: 'center', leader: 'dot' }], undefined, [{ pos: 5000, align: 'decimal' }],
    ]);
    expect(doc.paraShapes.map((ps) => ps.autoTabRight)).toEqual([undefined, undefined, true]);
  });

  it('prefers the HwpUnitChar case (physical HWPUNIT) over default (2× scale)', async () => {
    const paraPrs = `${DEFAULT_PARA_PR}
      <hh:paraPr id="1">
        <hh:align horizontal="CENTER"/>
        <hh:breakSetting widowOrphan="1" keepWithNext="1" keepLines="1" pageBreakBefore="1"/>
        <hp:switch>
          <hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">
            <hh:margin><hc:intent value="-1000" unit="HWPUNIT"/><hc:left value="1500" unit="HWPUNIT"/><hc:right value="200" unit="HWPUNIT"/><hc:prev value="300" unit="HWPUNIT"/><hc:next value="400" unit="HWPUNIT"/></hh:margin>
            <hh:lineSpacing type="FIXED" value="2000" unit="HWPUNIT"/>
          </hp:case>
          <hp:default>
            <hh:margin><hc:intent value="-2000" unit="HWPUNIT"/><hc:left value="3000" unit="HWPUNIT"/><hc:right value="400" unit="HWPUNIT"/><hc:prev value="600" unit="HWPUNIT"/><hc:next value="800" unit="HWPUNIT"/></hh:margin>
            <hh:lineSpacing type="FIXED" value="4000" unit="HWPUNIT"/>
          </hp:default>
        </hp:switch>
        <hh:border borderFillIDRef="1"/>
      </hh:paraPr>
      <hh:paraPr id="2">
        <hh:align horizontal="DISTRIBUTE_SPACE"/>
        <hp:switch><hp:default>
          <hh:margin><hc:left value="3000" unit="HWPUNIT"/></hh:margin>
          <hh:lineSpacing type="PERCENT" value="130"/>
        </hp:default></hp:switch>
      </hh:paraPr>
      <hh:paraPr id="3"><hh:align horizontal="RIGHT"/><hh:lineSpacing type="AT_LEAST" value="1000" unit="HWPUNIT"/></hh:paraPr>`;
    const doc = await read({ header: { paraPrs } });
    const ps = doc.paraShapes[1];
    expect(ps).toMatchObject({
      align: 'center',
      indent: -1000,
      marginLeft: 1500,
      marginRight: 200,
      spacingBefore: 300,
      spacingAfter: 400,
      lineSpacingType: 'fixed',
      lineSpacing: 2000,
      widowOrphan: true,
      keepWithNext: true,
      keepLines: true,
      pageBreakBefore: true,
      borderFillId: 0,
    });
    // Default-only switch: binary scale, halved.
    expect(doc.paraShapes[2]).toMatchObject({ align: 'divide', marginLeft: 1500, lineSpacingType: 'percent', lineSpacing: 130 });
    // Plain lineSpacing in a 1.5 package is physical.
    expect(doc.paraShapes[3]).toMatchObject({ align: 'right', lineSpacingType: 'atLeast', lineSpacing: 1000 });
  });

  it('treats plain margins of pre-1.4 packages as binary scale', async () => {
    const paraPrs = `<hh:paraPr id="0"><hh:margin><hc:left value="3000" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="FIXED" value="4000"/></hh:paraPr>`;
    const doc = await read({ header: { paraPrs }, xmlVersion: '1.2' });
    expect(doc.paraShapes[0]).toMatchObject({ marginLeft: 1500, lineSpacing: 2000 });
  });

  it('converts unit="CHAR" margins to HWPUNIT via the base style char height', async () => {
    // styles[0] → charPr 1 (12 pt): one CHAR unit = 1200 / 200 = 6 HWPUNIT.
    const charPrs = `${DEFAULT_CHAR_PR}<hh:charPr id="1" height="1200"/>`;
    const styles = `<hh:style id="0" type="PARA" name="바탕글" paraPrIDRef="0" charPrIDRef="1" nextStyleIDRef="0"/>`;
    const paraPrs = `
      <hh:paraPr id="0">
        <hp:switch>
          <hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">
            <hh:margin><hc:intent value="-200" unit="CHAR"/><hc:left value="1000" unit="CHAR"/><hc:right value="300" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin>
          </hp:case>
          <hp:default>
            <hh:margin><hc:intent value="-399" unit="HWPUNIT"/><hc:left value="2001" unit="HWPUNIT"/><hc:right value="600" unit="HWPUNIT"/></hh:margin>
          </hp:default>
        </hp:switch>
      </hh:paraPr>
      <hh:paraPr id="1">
        <hp:switch><hp:default>
          <hh:margin><hc:intent value="-399" unit="HWPUNIT"/><hc:left value="2001" unit="HWPUNIT"/><hc:right value="600" unit="HWPUNIT"/></hh:margin>
        </hp:default></hp:switch>
      </hh:paraPr>
      <hh:paraPr id="2"><hh:margin><hc:left value="20" unit="CHAR"/></hh:margin></hh:paraPr>`;
    const doc = await read({ header: { charPrs, styles, paraPrs } });
    expect(doc.paraShapes[0]).toMatchObject({ indent: -1200, marginLeft: 6000, marginRight: 300 });
    // Default branch (2× scale): odd stored values flag CHAR units, (v − 1) / 2 units.
    expect(doc.paraShapes[1]).toMatchObject({ indent: -1200, marginLeft: 6000, marginRight: 300 });
    expect(doc.paraShapes[2].marginLeft).toBe(120);
  });

  it('maps headings to numberings and bullets (1-based source ids)', async () => {
    const numberings = `<hh:numbering id="1" start="0">
        <hh:paraHead start="1" level="1" numFormat="DIGIT" charPrIDRef="4294967295">^1.</hh:paraHead>
        <hh:paraHead start="3" level="2" numFormat="HANGUL_SYLLABLE" charPrIDRef="0">^2)</hh:paraHead>
        <hh:paraHead start="1" level="3" numFormat="CIRCLE_DIGIT">^3</hh:paraHead>
        <hh:paraHead start="1" level="4" numFormat="ROMAN_SMALL" text="(^4)"/>
      </hh:numbering>
      <hh:numbering id="2"><hh:paraHead level="1" numFormat="LATIN_CAPITAL">^1</hh:paraHead></hh:numbering>`;
    const bullets = `<hh:bullet id="1" char="●" useImage="0"><hh:paraHead level="0" charPrIDRef="0"/></hh:bullet>`;
    const paraPrs = `${DEFAULT_PARA_PR}
      <hh:paraPr id="1"><hh:heading type="NUMBER" idRef="2" level="0"/></hh:paraPr>
      <hh:paraPr id="2"><hh:heading type="BULLET" idRef="1" level="1"/></hh:paraPr>
      <hh:paraPr id="3"><hh:heading type="OUTLINE" idRef="0" level="2"/></hh:paraPr>`;
    const doc = await read({
      header: { numberings, bullets, paraPrs },
      sections: [`<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:secPr outlineShapeIDRef="1"/><hp:t>x</hp:t></hp:run></hp:p>`],
    });
    expect(doc.numberings).toHaveLength(2);
    const levels = doc.numberings[0].levels;
    expect(levels[0]).toEqual({ format: '^1.', numberFormat: 'digit', start: 1 });
    expect(levels[1]).toEqual({ format: '^2)', numberFormat: 'hangulSyllable', start: 3, charShapeId: 0 });
    expect(levels[2].numberFormat).toBe('circledDigit');
    expect(levels[3]).toMatchObject({ format: '(^4)', numberFormat: 'romanLower' });
    expect(doc.bullets).toEqual([{ char: '●', charShapeId: 0 }]);
    expect(doc.paraShapes[1]).toMatchObject({ headingType: 'number', headingRefId: 1, headingLevel: 0 });
    expect(doc.paraShapes[2]).toMatchObject({ headingType: 'bullet', headingRefId: 0, headingLevel: 1 });
    // Outline numbering comes from the section's outlineShapeIDRef.
    expect(doc.paraShapes[3]).toMatchObject({ headingType: 'outline', headingRefId: 0, headingLevel: 2 });
  });
});

describe('readHwpx header: border fills and styles', () => {
  it('reads borders, widths, colors and fill', async () => {
    const borderFills = `
      <hh:borderFill id="1">
        <hh:leftBorder type="SOLID" width="0.12 mm" color="#000000"/>
        <hh:rightBorder type="DASH" width="0.4 mm" color="#FF0000"/>
        <hh:topBorder type="NONE" width="0.1 mm" color="none"/>
        <hh:bottomBorder type="DOUBLE_SLIM" width="0.5 mm" color="#00FF00"/>
        <hc:fillBrush><hc:winBrush faceColor="#FFFF00" hatchColor="#000000" alpha="0"/></hc:fillBrush>
      </hh:borderFill>
      <hh:borderFill id="2"><hc:fillBrush><hc:winBrush faceColor="none"/></hc:fillBrush></hh:borderFill>`;
    const doc = await read({ header: { borderFills } });
    const bf = doc.borderFills[0];
    expect(bf.left).toEqual({ type: 'solid', widthMm: 0.12, color: '#000000' });
    expect(bf.right).toEqual({ type: 'dot', widthMm: 0.4, color: '#ff0000' });
    expect(bf.top).toEqual({ type: 'none', widthMm: 0.1 });
    expect(bf.bottom.type).toBe('double');
    expect(bf.fillColor).toBe('#ffff00');
    // Omitted edges default to a thin black solid line; "none" fill → undefined.
    expect(doc.borderFills[1].left).toEqual({ type: 'solid', widthMm: 0.12, color: '#000000' });
    expect(doc.borderFills[1].fillColor).toBeUndefined();
  });

  it('reads the picture stretched over a cell', async () => {
    const fill = (id: number, mode: string) =>
      `<hh:borderFill id="${id}"><hc:fillBrush><hc:imgBrush mode="${mode}"><hc:img binaryItemIDRef="image1"/></hc:imgBrush></hc:fillBrush></hh:borderFill>`;
    const doc = await read({ header: { borderFills: fill(1, 'TOTAL') + fill(2, 'TILE') } });
    expect(doc.borderFills.map((bf) => bf.fillPicture)).toEqual(['image1', undefined]);
  });

  it('reads diagonals only where both a shape and a line are given', async () => {
    const fill = (id: number, slash: string, backSlash: string, line: string, attrs = '') => `
      <hh:borderFill id="${id}" ${attrs}>
        <hh:slash type="${slash}" Crooked="0" isCounter="0"/>
        <hh:backSlash type="${backSlash}" Crooked="0" isCounter="0"/>
        ${line}
      </hh:borderFill>`;
    const solid = '<hh:diagonal type="SOLID" width="0.3 mm" color="#B2B2B2"/>';
    const { borderFills } = await read({ header: { borderFills: [
      fill(1, 'CENTER', 'NONE', solid),
      fill(2, 'NONE', 'CENTER_BELOW', solid),
      fill(3, 'ALL', 'CENTER', solid),
      fill(4, 'NONE', 'NONE', solid),
      fill(5, 'CENTER', 'CENTER', ''),
      fill(6, 'CENTER', 'NONE', '<hh:diagonal type="NONE" width="0.1 mm" color="#000000"/>'),
      fill(7, 'NONE', 'NONE', solid, 'centerLine="VERTICAL"'),
      fill(8, 'NONE', 'NONE', solid, 'centerLine="NONE"'),
    ].join('') } });
    const line = { type: 'solid', widthMm: 0.3, color: '#b2b2b2' };
    expect(borderFills.map((bf) => bf.diagonal)).toEqual([
      { line, slash: true, backSlash: false },
      { line, slash: false, backSlash: true },
      { line, slash: true, backSlash: true },
      undefined, undefined, undefined, undefined, undefined,
    ]);
    expect(borderFills.map((bf) => bf.centerLine ?? false)).toEqual([false, false, false, false, false, false, true, false]);
  });

  it('reads styles with para/char refs and next style', async () => {
    const styles = `
      <hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="1"/>
      <hh:style id="1" type="CHAR" name="쪽 번호" engName="Page Number" paraPrIDRef="0" charPrIDRef="1" nextStyleIDRef="0"/>`;
    const charPrs = `${DEFAULT_CHAR_PR}<hh:charPr id="1" height="800"/>`;
    const doc = await read({ header: { styles, charPrs }, sections: [para('x', { style: 1, charPr: 1 })] });
    expect(doc.styles).toEqual([
      { name: '바탕글', engName: 'Normal', kind: 'para', paraShapeId: 0, charShapeId: 0, nextStyleId: 1 },
      { name: '쪽 번호', engName: 'Page Number', kind: 'char', paraShapeId: 0, charShapeId: 1, nextStyleId: 0 },
    ]);
    expect(doc.sections[0].paragraphs[0].styleId).toBe(1);
  });

  it('falls back to default shapes when the header tables are empty', async () => {
    const doc = await read({ header: { charPrs: '', paraPrs: '', styles: '' } });
    expect(doc.charShapes).toHaveLength(1);
    expect(doc.charShapes[0].height).toBe(1000);
    expect(doc.paraShapes).toHaveLength(1);
    expect(doc.styles).toHaveLength(1);
    expect(doc.sections[0].paragraphs[0].paraShapeId).toBe(0);
  });
});
