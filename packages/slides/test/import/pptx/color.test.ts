// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseXml } from '../../../src/import/pptx/xml';
import { colorChildXml } from '../../../src/export/pptx/color';
import { resolveColor } from '../../../src/model/theme';
import { defaultLight } from '../../../src/themes/default-light';
import { parseColorElement, parseColorFromContainer, parseHexInContainer } from '../../../src/import/pptx/color';

function colorEl(xml: string): Element {
  return parseXml(`<root xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${xml}</root>`).documentElement.firstElementChild!;
}

describe('parseColorElement', () => {
  it('maps srgbClr to a normalized hex sRGB', () => {
    expect(parseColorElement(colorEl(`<a:srgbClr val="058dc7"/>`))).toEqual({
      kind: 'srgb',
      value: '#058DC7',
    });
  });

  it('maps schemeClr aliases to ColorRole keys', () => {
    expect(parseColorElement(colorEl(`<a:schemeClr val="accent1"/>`))).toEqual({
      kind: 'role',
      role: 'accent1',
    });
    expect(parseColorElement(colorEl(`<a:schemeClr val="bg1"/>`))).toEqual({
      kind: 'role',
      role: 'background',
    });
    expect(parseColorElement(colorEl(`<a:schemeClr val="tx2"/>`))).toEqual({
      kind: 'role',
      role: 'textSecondary',
    });
    expect(parseColorElement(colorEl(`<a:schemeClr val="folHlink"/>`))).toEqual({
      kind: 'role',
      role: 'visitedHyperlink',
    });
  });

  it('keeps tint and shade as transforms on a role', () => {
    expect(
      parseColorElement(colorEl(`<a:schemeClr val="accent2"><a:tint val="50000"/></a:schemeClr>`)),
    ).toEqual({ kind: 'role', role: 'accent2', mods: 'tint 50000' });
    expect(
      parseColorElement(colorEl(`<a:schemeClr val="accent2"><a:shade val="25000"/></a:schemeClr>`)),
    ).toEqual({ kind: 'role', role: 'accent2', mods: 'shade 25000' });
  });

  it('captures lumMod and lumOff modifiers on role colors as 0..1 ratios', () => {
    // PPTX produces `<a:lumMod val="95000"/>` on a `bg1` schemeClr to
    // express "95% luminance" — a light gray derived from white. The
    // importer normalizes OOXML thousandths to 0..1 so the renderer
    // can apply the HSL shift directly without re-scaling at every
    // paint. Matches `resolveColor`'s 0..1 expectation for tint/shade.
    expect(
      parseColorElement(
        colorEl(`<a:schemeClr val="bg1"><a:lumMod val="95000"/></a:schemeClr>`),
      ),
    ).toEqual({ kind: 'role', role: 'background', lumMod: 0.95 });
    expect(
      parseColorElement(
        colorEl(`<a:schemeClr val="bg1"><a:lumMod val="75000"/></a:schemeClr>`),
      ),
    ).toEqual({ kind: 'role', role: 'background', lumMod: 0.75 });
    expect(
      parseColorElement(
        colorEl(`<a:schemeClr val="dk1"><a:lumOff val="10000"/></a:schemeClr>`),
      ),
    ).toEqual({ kind: 'role', role: 'text', lumOff: 0.1 });
    // lumMod and lumOff frequently appear together (HSL luminance shift).
    expect(
      parseColorElement(
        colorEl(
          `<a:schemeClr val="accent1"><a:lumMod val="75000"/><a:lumOff val="25000"/></a:schemeClr>`,
        ),
      ),
    ).toEqual({ kind: 'role', role: 'accent1', lumMod: 0.75, lumOff: 0.25 });
  });

  it('falls back through sysClr.lastClr and prstClr', () => {
    expect(parseColorElement(colorEl(`<a:sysClr val="windowText" lastClr="2B2B2B"/>`))).toEqual({
      kind: 'srgb',
      value: '#2B2B2B',
    });
    expect(parseColorElement(colorEl(`<a:prstClr val="red"/>`))).toEqual({
      kind: 'srgb',
      value: '#FF0000',
    });
    expect(parseColorElement(colorEl(`<a:prstClr val="someUnknownColor"/>`))).toEqual({
      kind: 'srgb',
      value: '#000000',
    });
  });

  it('returns undefined for unknown scheme tokens', () => {
    // phClr is a placeholder-color reference that has no fixed mapping.
    expect(parseColorElement(colorEl(`<a:schemeClr val="phClr"/>`))).toBeUndefined();
  });

  it('captures `<a:alpha>` on srgbClr as a normalized 0..1 value', () => {
    expect(
      parseColorElement(
        colorEl(`<a:srgbClr val="9E9E9E"><a:alpha val="0"/></a:srgbClr>`),
      ),
    ).toEqual({ kind: 'srgb', value: '#9E9E9E', alpha: 0 });
    expect(
      parseColorElement(
        colorEl(`<a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr>`),
      ),
    ).toEqual({ kind: 'srgb', value: '#FF0000', alpha: 0.5 });
  });

  it('captures `<a:alpha>` on schemeClr alongside tint/shade', () => {
    expect(
      parseColorElement(
        colorEl(
          `<a:schemeClr val="accent3"><a:tint val="50000"/><a:alpha val="25000"/></a:schemeClr>`,
        ),
      ),
    ).toEqual({ kind: 'role', role: 'accent3', mods: 'tint 50000', alpha: 0.25 });
  });

  it('captures `<a:alpha>` on sysClr (resolved via lastClr) and prstClr', () => {
    expect(
      parseColorElement(
        colorEl(
          `<a:sysClr val="windowText" lastClr="2B2B2B"><a:alpha val="0"/></a:sysClr>`,
        ),
      ),
    ).toEqual({ kind: 'srgb', value: '#2B2B2B', alpha: 0 });
    expect(
      parseColorElement(
        colorEl(`<a:prstClr val="red"><a:alpha val="80000"/></a:prstClr>`),
      ),
    ).toEqual({ kind: 'srgb', value: '#FF0000', alpha: 0.8 });
  });

  it('omits the alpha key entirely when no `<a:alpha>` is present', () => {
    expect(
      parseColorElement(colorEl(`<a:srgbClr val="123456"/>`)),
    ).toEqual({ kind: 'srgb', value: '#123456' });
  });

  it('omits the alpha key when other modifiers are present but `<a:alpha>` is not', () => {
    // Regression guard: an earlier draft spread `alpha: undefined` into
    // the result, which broke `toEqual` shape checks and serialized as
    // `null` through some JSON pipelines.
    const out = parseColorElement(
      colorEl(`<a:schemeClr val="accent3"><a:tint val="50000"/></a:schemeClr>`),
    );
    expect(out).toEqual({ kind: 'role', role: 'accent3', mods: 'tint 50000' });
    expect(Object.prototype.hasOwnProperty.call(out, 'alpha')).toBe(false);
  });

  it('routes schemeClr through clrMap (benchmark bg2/tx2 swap)', () => {
    const clrMap = new Map<string, string>([['bg2', 'dk2'], ['tx2', 'lt2']]);
    // With the swap, slide-level `bg2` resolves to dk2 = textSecondary.
    expect(parseColorElement(colorEl(`<a:schemeClr val="bg2"/>`), clrMap)).toEqual({
      kind: 'role',
      role: 'textSecondary',
    });
    // And `tx2` resolves to lt2 = backgroundAlt.
    expect(parseColorElement(colorEl(`<a:schemeClr val="tx2"/>`), clrMap)).toEqual({
      kind: 'role',
      role: 'backgroundAlt',
    });
    // Identity entries fall through unchanged.
    expect(parseColorElement(colorEl(`<a:schemeClr val="accent1"/>`), clrMap)).toEqual({
      kind: 'role',
      role: 'accent1',
    });
  });
});

describe('parseColorFromContainer', () => {
  it('finds the first color child of a fill container', () => {
    const fill = parseXml(
      `<a:solidFill xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:srgbClr val="ABCDEF"/></a:solidFill>`,
    ).documentElement;
    expect(parseColorFromContainer(fill)).toEqual({ kind: 'srgb', value: '#ABCDEF' });
  });

  it('returns undefined when no color child is present', () => {
    const fill = parseXml(
      `<a:noFill xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>`,
    ).documentElement;
    expect(parseColorFromContainer(fill)).toBeUndefined();
  });
});

describe('parseHexInContainer', () => {
  it('returns just the hex string for ColorScheme slot population', () => {
    const slot = parseXml(
      `<a:accent1 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:srgbClr val="058dc7"/></a:accent1>`,
    ).documentElement;
    expect(parseHexInContainer(slot)).toBe('#058DC7');
  });

  it('falls through sysClr.lastClr then prstClr', () => {
    const a = parseXml(
      `<a:dk1 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:sysClr val="windowText" lastClr="222222"/></a:dk1>`,
    ).documentElement;
    expect(parseHexInContainer(a)).toBe('#222222');
  });
});

describe('color transforms', () => {
  const srgb = (mods: string, hex = '4472C4') =>
    parseColorElement(colorEl(`<a:srgbClr val="${hex}">${mods}</a:srgbClr>`));
  const t = (name: string, val?: number | string) =>
    `<a:${name}${val === undefined ? '' : ` val="${val}"`}/>`;

  it('matches the shades PowerPoint shows for the Office accent', () => {
    expect(srgb(t('shade', 50000))).toEqual({ kind: 'srgb', value: '#2F528F' });
    expect(srgb(t('tint', 40000))).toEqual({ kind: 'srgb', value: '#CFD5EA' });
    expect(srgb(t('tint', '40%'))).toEqual({ kind: 'srgb', value: '#CFD5EA' });
    expect(srgb(t('lumMod', 75000))).toEqual({ kind: 'srgb', value: '#2F5597' });
  });

  it.each([
    ['lum', 50000, '#FF0000'],
    ['lumOff', 25000, '#FF8080'],
    ['sat', 0, '#808080'],
    ['satMod', 50000, '#BF4040'],
    ['satOff', -50000, '#BF4040'],
    ['hue', 7200000, '#00FF00'],
    ['hueOff', 14400000, '#0000FF'],
    ['comp', undefined, '#00FFFF'],
    ['inv', undefined, '#00FFFF'],
    ['gray', undefined, '#363636'],
  ])('applies %s to red', (name, val, want) => {
    expect(srgb(t(name, val), 'FF0000')).toEqual({ kind: 'srgb', value: want });
  });

  it('applies them in document order', () => {
    const a = srgb(t('lumOff', 25000) + t('lumMod', 50000));
    const b = srgb(t('lumMod', 50000) + t('lumOff', 25000));
    expect(a).not.toEqual(b);
  });

  it('gives a role the same color as the literal, whatever the transforms', () => {
    const mods = t('tint', 67000) + t('satMod', 105000) + t('lumMod', 110000);
    const role = parseColorElement(colorEl(`<a:schemeClr val="accent1">${mods}</a:schemeClr>`))!;
    expect(role).toMatchObject({ kind: 'role', mods: 'tint 67000;satMod 105000;lumMod 110000' });
    const theme = { ...defaultLight, colors: { ...defaultLight.colors, accent1: '#4472C4' } };
    expect(resolveColor(role, theme)).toBe((srgb(mods) as { value: string }).value);
    // And it survives the way out and back.
    const back = parseColorElement(
      colorEl(colorChildXml(role)),
    );
    expect(back).toEqual(role);
  });

  it.each([
    // The example of ECMA-376: full red on top of pure green.
    ['00FF00', '<a:red val="100000"/>', '#FFFF00'],
    ['FFFFFF', '<a:green val="0"/><a:blue val="0"/>', '#FF0000'],
    // Percentages are of linear light, as in `scrgbClr`: half of it is #BC.
    ['FF8040', '<a:redMod val="50000"/>', '#BC8040'],
    ['008040', '<a:redOff val="50000"/>', '#BC8040'],
    ['FFFFFF', '<a:greenOff val="-50000"/><a:blueMod val="0"/>', '#FFBC00'],
    ['808080', '<a:blueOff val="100000"/><a:blueOff val="-50000"/>', '#8080BC'],
    // sRGB's own transfer curve, each the inverse of the other.
    ['808080', '<a:gamma/>', '#BCBCBC'],
    ['808080', '<a:invGamma/>', '#373737'],
    ['336699', '<a:gamma/><a:invGamma/>', '#336699'],
    // How Office writes the shade of a PowerPoint 97 file: a plain multiple.
    ['808080', '<a:gamma/><a:shade val="50000"/><a:invGamma/>', '#404040'],
  ])('changes channels: %s %s', (hex, xml, expected) => {
    expect(parseColorElement(colorEl(`<a:srgbClr val="${hex}">${xml}</a:srgbClr>`))).toEqual({ kind: 'srgb', value: expected });
  });

  it('keeps channel and gamma transforms on a role through an export', () => {
    const xml = '<a:schemeClr val="accent1"><a:gamma/><a:redMod val="50000"/><a:blue val="0"/><a:invGamma/></a:schemeClr>';
    const color = parseColorElement(colorEl(xml))!;
    expect(color).toEqual({ kind: 'role', role: 'accent1', mods: 'gamma;redMod 50000;blue;invGamma' });
    expect(colorChildXml(color)).toBe(xml);
  });

  it('combines the alpha transforms', () => {
    expect(srgb(t('alpha', 80000) + t('alphaMod', 50000) + t('alphaOff', 10000))).toMatchObject({
      alpha: 0.5,
    });
  });

  it('reads preset, HSL and linear RGB colors', () => {
    const value = (xml: string) => (parseColorElement(colorEl(xml)) as { value: string }).value;
    expect(value('<a:prstClr val="dkBlue"/>')).toBe('#00008B');
    expect(value('<a:prstClr val="medOrchid"/>')).toBe('#BA55D3');
    expect(value('<a:hslClr hue="7200000" sat="100000" lum="50000"/>')).toBe('#00FF00');
    expect(value('<a:scrgbClr r="50000" g="0" b="100000"/>')).toBe('#BC00FF');
  });

  it('ignores malformed stored transforms', () => {
    const color = (mods: unknown) =>
      resolveColor({ kind: 'role', role: 'accent1', mods } as never, defaultLight);
    const plain = defaultLight.colors.accent1;
    for (const mods of [5, {}, '', 'constructor 1', 'lumMod x', ';;']) expect(color(mods)).toBe(plain);
    expect(colorChildXml({ kind: 'role', role: 'accent1', mods: 'lumMod "/><x' } as never)).not.toContain('<x');
  });
});
