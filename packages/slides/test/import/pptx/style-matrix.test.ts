// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { importPptx } from '../../../src/import/pptx/index';
import { exportPptx } from '../../../src/export/pptx/index';
import type { ShapeElement } from '../../../src/model/element';
import { resolveBackgroundFill, resolveBackgroundImage, type SlidesDocument } from '../../../src/model/presentation';
import type { Fill, GradientFill } from '../../../src/model/theme';
import { buildOfficePptx, sp, xfrm, type OfficeParts } from './__fixtures__/build-office-pptx';

const gs = (pos: number, mods: string): string =>
  `<a:gs pos="${pos}"><a:schemeClr val="phClr">${mods}</a:schemeClr></a:gs>`;
const gradient = (a: string, b: string): string =>
  `<a:gradFill><a:gsLst>${gs(0, a)}${gs(100000, b)}</a:gsLst><a:lin ang="0"/></a:gradFill>`;
const SOLID = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const FMT =
  `<a:fillStyleLst>${SOLID}${gradient('<a:lumMod val="110000"/>', '<a:shade val="80000"/>')}<a:noFill/>` +
  `<a:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>` +
  `<a:blipFill><a:blip r:embed="rImg"/><a:tile/></a:blipFill></a:fillStyleLst>` +
  `<a:bgFillStyleLst>${SOLID}${gradient('<a:tint val="50000"/>', '<a:shade val="50000"/>')}` +
  `<a:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></a:bgFillStyleLst>`;

const load = async (parts: OfficeParts): Promise<SlidesDocument> =>
  (
    await importPptx(await buildOfficePptx({ fmtScheme: FMT, ...parts }), {
      uploadImage: async () => 'cdn://texture.png',
    })
  ).document;

const styled = (idx: number, color = '<a:schemeClr val="accent2"/>', own = ''): string =>
  sp(
    '',
    `${xfrm(0, 0, 3000000, 1000000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${own}`,
    '',
    `<p:style><a:lnRef idx="0"/><a:fillRef idx="${idx}">${color}</a:fillRef><a:effectRef idx="0"/><a:fontRef idx="minor"/></p:style>`,
  );
const fillOf = async (shape: string): Promise<Fill | undefined> =>
  ((await load({ slides: [{ shapes: shape }] })).slides[0].elements[0] as ShapeElement).data.fill;
const bgRef = (idx: number, color = '<a:schemeClr val="accent1"/>'): string =>
  `<p:bg><p:bgRef idx="${idx}">${color}</p:bgRef></p:bg>`;
const colors = (fill: Fill | undefined) => (fill as GradientFill).stops.map((s) => s.color);

// Path gradients and patterns paint on their average color, for clients that
// know neither; averaging needs the colors of the theme the entry lives in.
describe('path gradients and patterns in the theme fill styles', () => {
  const FMT_PAINTS =
    `<a:fillStyleLst>${SOLID}</a:fillStyleLst><a:bgFillStyleLst>` +
    `<a:gradFill><a:gsLst>${gs(0, '<a:lumMod val="50000"/>')}<a:gs pos="100000"><a:srgbClr val="FFFFFF"/></a:gs></a:gsLst>` +
    `<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>` +
    `<a:pattFill prst="pct50"><a:fgClr><a:schemeClr val="phClr"/></a:fgClr><a:bgClr><a:srgbClr val="FFFFFF"/></a:bgClr></a:pattFill>` +
    `</a:bgFillStyleLst>`;
  const background = async (idx: number) => {
    const doc = await load({ fmtScheme: FMT_PAINTS, slides: [{ bg: bgRef(idx), shapes: '' }] });
    return doc.slides[0].background.fill;
  };

  it('keeps a radial background, on an average that is neither of its ends', async () => {
    expect(await background(1001)).toMatchObject({ kind: 'srgb', paint: { kind: 'gradient', type: 'radial' } });
  });

  it('keeps a pattern background, on the blend of its colors', async () => {
    expect(await background(1002)).toMatchObject({
      kind: 'srgb',
      paint: { kind: 'pattern', preset: 'pct50', fg: { kind: 'role', role: 'accent1' } },
    });
  });
});

describe('<a:fillRef> into the theme fill styles', () => {
  it('keeps a plain phClr entry as the reference color', async () => {
    expect(await fillOf(styled(1))).toEqual({ kind: 'role', role: 'accent2' });
  });

  it('puts the reference color into a gradient entry, with the modifiers of both', async () => {
    expect(await fillOf(styled(2))).toMatchObject({ kind: 'gradient', angle: 0 });
    expect(colors(await fillOf(styled(2)))).toEqual([
      { kind: 'role', role: 'accent2', lumMod: 1.1 },
      { kind: 'role', role: 'accent2', mods: 'shade 80000' },
    ]);
    const [first, second] = colors(
      await fillOf(styled(2, '<a:schemeClr val="accent2"><a:lumMod val="50000"/><a:shade val="50000"/></a:schemeClr>')),
    );
    expect(first).toMatchObject({ mods: 'lumMod 50000;shade 50000;lumMod 110000' });
    expect(second).toMatchObject({ mods: 'lumMod 50000;shade 50000;shade 80000' });
  });

  it('reads 1001+ from the background fill styles', async () => {
    expect(colors(await fillOf(styled(1002)))).toHaveLength(2);
  });

  it('honours an empty entry, and lets the shape override the style', async () => {
    expect(await fillOf(styled(3))).toBeUndefined();
    expect(await fillOf(styled(2, undefined, '<a:noFill/>'))).toBeUndefined();
  });

  it('imports a picture entry as a picture, through the rels of the theme', async () => {
    const doc = await load({ slides: [{ shapes: styled(4) }] });
    expect(doc.slides[0].elements).toMatchObject([
      { type: 'image', data: { src: 'cdn://texture.png' } },
    ]);
  });

  it('keeps the reference color for a picture the model cannot hold, and reports it', async () => {
    const { document, report } = await importPptx(
      await buildOfficePptx({ fmtScheme: FMT, slides: [{ shapes: styled(5) }] }),
      { uploadImage: async () => 'cdn://texture.png' },
    );
    expect((document.slides[0].elements[0] as ShapeElement).data.fill).toEqual({
      kind: 'role',
      role: 'accent2',
    });
    expect(report.notices()).toContainEqual({ kind: 'themePicturesApproximated', count: 1 });
  });

  it('falls back to the reference color for an entry the theme lacks', async () => {
    expect(await fillOf(styled(9))).toEqual({ kind: 'role', role: 'accent2' });
  });
});

describe('<p:bgRef> into the theme background styles', () => {
  const bg = (doc: SlidesDocument): Fill => resolveBackgroundFill(doc.slides[0], doc);

  it('resolves on the slide, the layout and the master', async () => {
    const want = [
      { kind: 'role', role: 'accent1', mods: 'tint 50000' },
      { kind: 'role', role: 'accent1', mods: 'shade 50000' },
    ];
    expect(colors(bg(await load({ slides: [{ shapes: '', bg: bgRef(1002) }] })))).toEqual(want);
    expect(colors(bg(await load({ layoutBg: bgRef(1002) })))).toEqual(want);
    expect(colors(bg(await load({ masterBg: bgRef(1002) })))).toEqual(want);
  });

  it('keeps a plain entry inheriting', async () => {
    const doc = await load({ masterBg: bgRef(1001) });
    expect(bg(doc)).toEqual({ kind: 'role', role: 'accent1' });
  });

  it('loads a picture entry through the rels of the theme', async () => {
    const doc = await load({ masterBg: bgRef(1003) });
    expect(resolveBackgroundImage(doc.slides[0], doc)?.src).toBe('cdn://texture.png');
  });

  it('survives export and re-import', async () => {
    const doc = await load({ masterBg: bgRef(1002), slides: [{ shapes: styled(2) }] });
    const bytes = await exportPptx(doc);
    const back = (await importPptx(bytes.slice().buffer as ArrayBuffer)).document;
    expect(bg(back)).toMatchObject(bg(doc));
    expect((back.masters[0].background.fill as GradientFill).stops).toEqual(
      (doc.masters[0].background.fill as GradientFill).stops,
    );
    expect((back.slides[0].elements[0] as ShapeElement).data.fill).toMatchObject(
      (doc.slides[0].elements[0] as ShapeElement).data.fill!,
    );
  });
});
