// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { importPptx } from '../../../src/import/pptx/index';
import { extractFont } from '../../../src/import/pptx/embedded-fonts';
import { wrapEot } from '../../../src/export/pptx/embedded-fonts';
import { inspectSfnt, isEmbeddableFsType } from '../../../src/model/sfnt';
import { buildMinimalPptx } from './__fixtures__/build-minimal-pptx';
import { buildCompactFont, packMtx } from './__fixtures__/build-mtx';
import { buildEot, buildSfnt } from './__fixtures__/synthetic-font';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface Face { family: string; slots: Record<string, Uint8Array> }

/** The minimal deck, using `used` families in one text box and embedding `faces`. */
async function deckWith(used: string[], faces: Face[]): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(await buildMinimalPptx());
  let list = '';
  let rels = '';
  let n = 0;
  for (const { family, slots } of faces) {
    let refs = '';
    for (const [slot, bytes] of Object.entries(slots)) {
      n++;
      zip.file(`ppt/fonts/font${n}.fntdata`, bytes);
      rels += `<Relationship Id="rFont${n}" Type="${REL}/font" Target="fonts/font${n}.fntdata"/>`;
      refs += `<p:${slot} r:id="rFont${n}"/>`;
    }
    list += `<p:embeddedFont><p:font typeface="${family}"/>${refs}</p:embeddedFont>`;
  }
  const edit = async (path: string, from: string, to: string) =>
    zip.file(path, (await zip.file(path)!.async('string')).replace(from, to + from));
  await edit('ppt/presentation.xml', '</p:presentation>', `<p:embeddedFontLst>${list}</p:embeddedFontLst>`);
  await edit('ppt/_rels/presentation.xml.rels', '</Relationships>', rels);
  const runs = used
    .map((f) => `<a:r><a:rPr><a:latin typeface="${f}"/></a:rPr><a:t>Hi</a:t></a:r>`)
    .join('');
  await edit('ppt/slides/slide1.xml', '</p:spTree>', `<p:sp>
    <p:nvSpPr><p:cNvPr id="9" name="t"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="900000" cy="900000"/></a:xfrm></p:spPr>
    <p:txBody><a:bodyPr/><a:p>${runs}</a:p></p:txBody></p:sp>`);
  return zip.generateAsync({ type: 'arraybuffer' });
}

const uploader = () => {
  let n = 0;
  return vi.fn(async (_bytes: Uint8Array, _mime: string) => `/fonts/${++n}`);
};

describe('inspectSfnt', () => {
  it('reads format, weight, italic and fsType', () => {
    expect(inspectSfnt(buildSfnt({ weight: 700, italic: true, fsType: 8 }))).toEqual({
      mime: 'font/ttf', weight: 700, italic: true, fsType: 8,
    });
    expect(inspectSfnt(buildSfnt({ otf: true }))?.mime).toBe('font/otf');
  });

  it('rejects anything malformed instead of reading out of bounds', () => {
    const font = buildSfnt();
    for (let n = 0; n < font.length; n++) expect(inspectSfnt(font.slice(0, n))).toBeNull();
    expect(inspectSfnt(buildSfnt({ noOs2: true }))).toBeNull();
    expect(inspectSfnt(new TextEncoder().encode('<html>'.repeat(40)))).toBeNull();
    const huge = buildSfnt();
    new DataView(huge.buffer).setUint32(20, 0xffffffff);
    expect(inspectSfnt(huge)).toBeNull();
  });

  // Readers that look tables up by name could take either record, so a second
  // one may hide a forbidding `fsType` or send a reader out of the file.
  it.each([['a short', 4], ['a full', 96]])('rejects %s second OS/2 record', (_, length) => {
    const font = buildSfnt();
    const out = new Uint8Array(font.length + 16);
    out.set(font.subarray(0, 12));
    out.set(font.subarray(12, 28), 12);
    out.set(font.subarray(12, 28), 28);
    out.set(font.subarray(28), 44);
    const v = new DataView(out.buffer);
    v.setUint16(4, 2);
    v.setUint32(20, out.length - length);
    v.setUint32(24, length);
    v.setUint32(36, 44);
    expect(inspectSfnt(out)).toBeNull();
    expect(wrapEot(out, 'X', 'Regular')).toBeNull();
  });

  it('allows installable, editable and no-subsetting fonts only', () => {
    expect([0, 0x0008, 0x0100].map(isEmbeddableFsType)).toEqual([true, true, true]);
    expect([0x0002, 0x0004, 0x0200, 0x000c].map(isEmbeddableFsType)).toEqual([
      false, false, false, false,
    ]);
  });
});

describe('extractFont', () => {
  const sfnt = buildSfnt();

  it('unwraps an EOT and accepts a bare sfnt', () => {
    expect(extractFont(buildEot(sfnt))?.bytes).toEqual(sfnt);
    expect(extractFont(sfnt)?.bytes).toEqual(sfnt);
  });

  it('undoes the encryption', () => {
    expect(extractFont(buildEot(sfnt.map((v) => v ^ 0x50), { flags: 0x10000000 }))?.bytes).toEqual(sfnt);
  });

  it('unpacks what PowerPoint writes: compressed, then encrypted', () => {
    const packed = packMtx(buildCompactFont().tables, [1, 2], [0x2e]).map((v) => v ^ 0x50);
    const font = extractFont(buildEot(packed, { flags: 0x10000004 }));
    expect(font?.info).toMatchObject({ mime: 'font/ttf', fsType: 0 });
  });

  it.each([
    ['marked compressed but is not', buildEot(sfnt, { flags: 0x4 })],
    ['marked encrypted but is not', buildEot(sfnt, { flags: 0x10000000 })],
    ['bad magic', buildEot(sfnt, { magic: 0 })],
    ['unknown version', buildEot(sfnt, { version: 7 })],
    ['oversized payload', buildEot(sfnt, { fontDataSize: 0xfffffff0 })],
    ['payload over the header', buildEot(sfnt, { fontDataSize: sfnt.length + 100 })],
    ['empty payload', buildEot(sfnt, { fontDataSize: 0 })],
    ['restricted in the header', buildEot(sfnt, { fsType: 2 })],
    ['restricted in OS/2', buildEot(buildSfnt({ fsType: 4 }))],
    ['truncated', buildEot(sfnt).slice(0, 60)],
  ])('refuses a font that is %s', (_name, bytes) => {
    expect(extractFont(bytes)).toBeNull();
  });
});

describe('importPptx embedded fonts', () => {
  it('uploads used typefaces and records them on meta.fonts', async () => {
    const uploadFont = uploader();
    const { document, report } = await importPptx(
      await deckWith(['Brand', 'Brand Bold'], [
        { family: 'Brand', slots: { regular: buildEot(buildSfnt()) } },
        { family: 'Brand Bold', slots: { regular: buildEot(buildSfnt({ weight: 700, otf: true })) } },
        { family: 'Unused', slots: { regular: buildEot(buildSfnt()) } },
      ]),
      { uploadFont },
    );
    expect(uploadFont.mock.calls.map((c) => c[1])).toEqual(['font/ttf', 'font/otf']);
    expect(document.meta.fonts).toEqual([
      { family: 'Brand', src: '/fonts/1' },
      // One range covers `b="true"`, so no browser synthesizes a second bold.
      { family: 'Brand Bold', src: '/fonts/2', weight: '1 1000' },
    ]);
    expect(report.hasNotices()).toBe(false);
  });

  it('trusts the face name when OS/2 claims a regular weight', async () => {
    const { document } = await importPptx(
      await deckWith(['Brand Semi-Bold'], [
        { family: 'Brand Semi-Bold', slots: { regular: buildEot(buildSfnt()) } },
      ]),
      { uploadFont: uploader() },
    );
    expect(document.meta.fonts?.[0].weight).toBe('1 1000');
  });

  it('lets bold text in a light or medium face be emboldened', async () => {
    const { document } = await importPptx(
      await deckWith(['Brand Light', 'Brand Medium', 'Plain'], [
        { family: 'Brand Light', slots: { regular: buildEot(buildSfnt({ weight: 300 })) } },
        { family: 'Brand Medium', slots: { regular: buildEot(buildSfnt()) } },
        { family: 'Plain', slots: { regular: buildEot(buildSfnt({ weight: 500 })) } },
      ]),
      { uploadFont: uploader() },
    );
    expect(document.meta.fonts?.map((f) => f.weight)).toEqual([undefined, undefined, undefined]);
  });

  it('marks an italic face in the regular slot as italic', async () => {
    const { document } = await importPptx(
      await deckWith(['Brand Italics'], [
        { family: 'Brand Italics', slots: { regular: buildEot(buildSfnt({ italic: true })) } },
      ]),
      { uploadFont: uploader() },
    );
    expect(document.meta.fonts?.[0].style).toBe('italic');
  });

  it('maps the four style slots to descriptors', async () => {
    const [f, b] = [400, 700].map((weight) => buildEot(buildSfnt({ weight })));
    const { document } = await importPptx(
      await deckWith(['Brand'], [
        { family: 'Brand', slots: { regular: f, bold: b, italic: f, boldItalic: b } },
      ]),
      { uploadFont: uploader() },
    );
    expect(document.meta.fonts?.map(({ weight, style }) => [weight, style])).toEqual([
      [undefined, undefined], ['700', undefined], [undefined, 'italic'], ['700', 'italic'],
    ]);
  });

  it('leaves out a bold part that is the regular font again, so that bold is drawn bold', async () => {
    const plain = buildSfnt();
    const buf = await deckWith(['Twice'], [{ family: 'Twice', slots: { regular: plain, bold: plain } }]);
    const { document, report } = await importPptx(buf, { uploadFont: uploader() });
    expect(document.meta.fonts).toEqual([{ family: 'Twice', src: '/fonts/1' }]);
    expect(report.skippedFonts).toBe(0);
  });

  it('reports skipped and failed fonts without aborting', async () => {
    const faces = [
      { family: 'Locked', slots: { regular: buildEot(buildSfnt({ fsType: 2 })) } },
      { family: 'Brand', slots: { regular: buildEot(buildSfnt()) } },
    ];
    const { document, report } = await importPptx(await deckWith(['Locked', 'Brand'], faces), {
      uploadFont: async () => { throw new Error('offline'); },
    });
    expect(document.slides).toHaveLength(1);
    expect(document.meta.fonts).toBeUndefined();
    expect(report.notices()).toEqual([{ kind: 'skippedFonts', count: 2 }]);
  });

  it('counts used fonts a host cannot store', async () => {
    const { report } = await importPptx(
      await deckWith(['Brand'], [{ family: 'Brand', slots: { regular: buildEot(buildSfnt()) } }]),
    );
    expect(report.skippedFonts).toBe(1);
  });
});
