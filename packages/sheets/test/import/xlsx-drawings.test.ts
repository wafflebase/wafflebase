// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  importXlsxWorkbook,
  type XlsxDrawingObjectInput,
} from '../../src/import/xlsx-importer';

const XDR_NS =
  'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const IMAGE_REL_TYPE = `${R_NS}/image`;
const EMU = 9525;

// A minimal PNG: signature + IHDR declaring 3x2. Only the header is read.
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00, 0x02,
  0x08, 0x06, 0x00, 0x00, 0x00,
]);

const THEME_XML = `<?xml version="1.0"?><a:theme xmlns:a="${A_NS}" name="Office Theme"/>`;

function marker(tag: string, col: number, colPx: number, row: number, rowPx: number) {
  return `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>${colPx * EMU}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${rowPx * EMU}</xdr:rowOff></xdr:${tag}>`;
}

function ext(widthPx: number, heightPx: number) {
  return `<xdr:ext cx="${widthPx * EMU}" cy="${heightPx * EMU}"/>`;
}

function sp(id: number, name: string, attrs = '') {
  // The `<a:xfrm>` is deliberately stale: anchors are authoritative.
  return `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name="${name}"${attrs}/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="1" y="1"/><a:ext cx="${999 * EMU}" cy="${999 * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:sp>`;
}

function pic(id: number, name: string, embed: string) {
  return `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="${name}" descr="A logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
}

function twoCell(obj: string) {
  // B2 +10/+5 px → D4 +20/+0 px.
  return `<xdr:twoCellAnchor>${marker('from', 1, 10, 1, 5)}${marker('to', 3, 20, 3, 0)}${obj}<xdr:clientData/></xdr:twoCellAnchor>`;
}

type FixtureOptions = {
  drawing?: string;
  /** Bytes stored at `xl/media/image1.png` (default: a 3x2 PNG). */
  mediaBytes?: Uint8Array;
  withTheme?: boolean;
  sheetXml?: string;
};

async function buildWorkbook(options: FixtureOptions = {}): Promise<Uint8Array> {
  const { drawing, withTheme = true } = options;
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R_NS}">
      <sheets><sheet name="Shapes" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="${R_NS}/worksheet" Target="worksheets/sheet1.xml"/>
      ${withTheme ? `<Relationship Id="rId2" Type="${R_NS}/theme" Target="theme/theme7.xml"/>` : ''}
    </Relationships>`,
  );
  if (withTheme) {
    zip.file('xl/theme/theme7.xml', THEME_XML);
  }
  // Column B is 20 chars (145px); row 3 is 30pt (40px); others default
  // (64px x 20px).
  zip.file(
    'xl/worksheets/sheet1.xml',
    options.sheetXml ??
      `<?xml version="1.0"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R_NS}">
      <cols><col min="2" max="2" width="20" customWidth="1"/></cols>
      <sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>Hi</t></is></c></row>
        <row r="3" ht="30" customHeight="1"/>
      </sheetData>
      ${drawing !== undefined ? '<drawing r:id="rId7"/>' : ''}
    </worksheet>`,
  );
  if (drawing !== undefined) {
    zip.file(
      'xl/worksheets/_rels/sheet1.xml.rels',
      `<?xml version="1.0"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId7" Type="${R_NS}/drawing" Target="../drawings/drawing1.xml"/>
      </Relationships>`,
    );
    zip.file(
      'xl/drawings/drawing1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <xdr:wsDr xmlns:xdr="${XDR_NS}" xmlns:a="${A_NS}" xmlns:r="${R_NS}"
        xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">${drawing}</xdr:wsDr>`,
    );
    zip.file(
      'xl/drawings/_rels/drawing1.xml.rels',
      `<?xml version="1.0"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdImg" Type="${IMAGE_REL_TYPE}" Target="../media/image1.png"/>
      </Relationships>`,
    );
    zip.file('xl/media/image1.png', options.mediaBytes ?? PNG_BYTES);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

function recordingParser(result: (input: XlsxDrawingObjectInput) => unknown = () => ({ type: 'shape' })) {
  const calls: XlsxDrawingObjectInput[] = [];
  const parser = vi.fn(async (input: XlsxDrawingObjectInput) => {
    calls.push(input);
    return result(input) as { type: string } | null;
  });
  return { calls, parser };
}

describe('importXlsxWorkbook drawings', () => {
  it('places a two-cell anchor from Excel column widths and row heights', async () => {
    const { calls, parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: twoCell(sp(2, 'Rectangle 1')) }),
      { parseDrawingObject: parser },
    );

    const shapes = Object.values(sheet.worksheet.shapes ?? {});
    expect(shapes).toHaveLength(1);
    const [shape] = shapes;
    expect(shape).toMatchObject({
      anchor: 'B2',
      offsetX: 10,
      offsetY: 5,
      // x: (64 + 10) → (64 + 145 + 64 + 20); y: (20 + 5) → (20 + 20 + 40).
      width: 219,
      height: 55,
      element: { type: 'shape' },
      name: 'Rectangle 1',
    });
    expect(sheet.worksheet.shapes?.[shape.id]).toBe(shape);
    // The stale `<a:xfrm>` (999px) never reaches the parser.
    expect(calls[0].width).toBe(219);
    expect(calls[0].height).toBe(55);
  });

  it('un-swaps the anchor box of shapes turned 45°–135° like Excel', async () => {
    // Excel stores a shape turned near 90° by its rotated bounding box, so
    // the anchor holds the box with width and height swapped. Each shape sits
    // at C5 (x 209, y 100) as a 100x40 box.
    const rotated = (id: number, name: string, rot: number) =>
      `<xdr:oneCellAnchor>${marker('from', 2, 0, 4, 0)}${ext(100, 40)}<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name="${name}"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm rot="${rot}"><a:off x="0" y="0"/><a:ext cx="${40 * EMU}" cy="${100 * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:sp><xdr:clientData/></xdr:oneCellAnchor>`;
    const { calls, parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({
        drawing:
          rotated(2, 'Turn90', 5_400_000) +
          rotated(3, 'Turn270', 16_200_000) +
          rotated(4, 'Turn30', 1_800_000) +
          rotated(5, 'Turn180', 10_800_000),
      }),
      { parseDrawingObject: parser },
    );

    const byName = new Map(
      Object.values(sheet.worksheet.shapes ?? {}).map((s) => [s.name, s]),
    );
    // Same centre (259, 120), unrotated 40x100 box: top-left (239, 70) is
    // 30px into column C and 30px into the 40px-tall row 3.
    const unswapped = { anchor: 'C3', offsetX: 30, offsetY: 30, width: 40, height: 100 };
    expect(byName.get('Turn90')).toMatchObject(unswapped);
    expect(byName.get('Turn270')).toMatchObject(unswapped);
    const kept = { anchor: 'C5', offsetX: 0, offsetY: 0, width: 100, height: 40 };
    expect(byName.get('Turn30')).toMatchObject(kept);
    expect(byName.get('Turn180')).toMatchObject(kept);
    expect(calls[0]).toMatchObject({ width: 40, height: 100 });
  });

  it('places one-cell and absolute anchors', async () => {
    const oneCell = `<xdr:oneCellAnchor>${marker('from', 2, 0, 0, 0)}${ext(100, 50)}${sp(3, 'One')}<xdr:clientData/></xdr:oneCellAnchor>`;
    // x = 64 + 145 + 30 lands 30px into C; y = 20 + 20 + 10 lands 10px into
    // the 40px-tall row 3.
    const absolute = `<xdr:absoluteAnchor><xdr:pos x="${239 * EMU}" y="${50 * EMU}"/>${ext(80, 40)}${sp(4, 'Abs')}<xdr:clientData/></xdr:absoluteAnchor>`;
    const { parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: oneCell + absolute }),
      { parseDrawingObject: parser },
    );

    const byName = new Map(
      Object.values(sheet.worksheet.shapes ?? {}).map((s) => [s.name, s]),
    );
    expect(byName.get('One')).toMatchObject({
      anchor: 'C1',
      offsetX: 0,
      offsetY: 0,
      width: 100,
      height: 50,
    });
    expect(byName.get('Abs')).toMatchObject({
      anchor: 'C3',
      offsetX: 30,
      offsetY: 10,
      width: 80,
      height: 40,
    });
  });

  it('counts hidden columns and rows as zero-sized in the Excel layout', async () => {
    const sheetXml = `<?xml version="1.0"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R_NS}">
      <sheetFormatPr defaultRowHeight="15" defaultColWidth="10"/>
      <cols><col min="1" max="1" width="10" hidden="1"/></cols>
      <sheetData><row r="1" hidden="1"/></sheetData>
      <drawing r:id="rId7"/>
    </worksheet>`;
    const absolute = `<xdr:absoluteAnchor><xdr:pos x="${5 * EMU}" y="${3 * EMU}"/>${ext(10, 10)}${sp(4, 'Abs')}<xdr:clientData/></xdr:absoluteAnchor>`;
    const { parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: absolute + twoCell(sp(2, 'Two')), sheetXml }),
      { parseDrawingObject: parser },
    );

    const byName = new Map(
      Object.values(sheet.worksheet.shapes ?? {}).map((s) => [s.name, s]),
    );
    // Hidden A and row 1 take no space, so (5, 3) falls inside B2.
    expect(byName.get('Abs')).toMatchObject({ anchor: 'B2', offsetX: 5, offsetY: 3 });
    // Default col 10 chars = 75px, default row 15pt = 20px.
    // x: (0 + 10) → (75 + 75 + 20); y: (0 + 5) → (20 + 20 + 0).
    expect(byName.get('Two')).toMatchObject({ width: 160, height: 35 });
  });

  it('measures positions inside a multi-column width span', async () => {
    const sheetXml = `<?xml version="1.0"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R_NS}">
      <cols><col min="1" max="3" width="20" customWidth="1"/></cols>
      <sheetData/>
      <drawing r:id="rId7"/>
    </worksheet>`;
    // 145 * 2 + 10 lands 10px into C; 145 * 3 + 64 + 1 lands 1px into E.
    const inC = `<xdr:absoluteAnchor><xdr:pos x="${300 * EMU}" y="0"/>${ext(10, 10)}${sp(3, 'InC')}<xdr:clientData/></xdr:absoluteAnchor>`;
    const inE = `<xdr:absoluteAnchor><xdr:pos x="${500 * EMU}" y="0"/>${ext(10, 10)}${sp(4, 'InE')}<xdr:clientData/></xdr:absoluteAnchor>`;
    const { parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: inC + inE + twoCell(sp(2, 'Two')), sheetXml }),
      { parseDrawingObject: parser },
    );

    const byName = new Map(
      Object.values(sheet.worksheet.shapes ?? {}).map((s) => [s.name, s]),
    );
    expect(byName.get('InC')).toMatchObject({ anchor: 'C1', offsetX: 10 });
    expect(byName.get('InE')).toMatchObject({ anchor: 'E1', offsetX: 1 });
    // x: (145 + 10) → (145 * 3 + 20).
    expect(byName.get('Two')).toMatchObject({ width: 300 });
  });

  it('hands the parser a self-contained object XML and drawing context', async () => {
    const { calls, parser } = recordingParser();
    await importXlsxWorkbook(
      await buildWorkbook({ drawing: twoCell(sp(2, 'Rectangle 1')) }),
      { parseDrawingObject: parser },
    );

    expect(calls).toHaveLength(1);
    const [input] = calls;
    expect(input.drawingPartPath).toBe('xl/drawings/drawing1.xml');
    expect(input.themeXml).toBe(THEME_XML);
    expect(input.rels.get('rIdImg')).toEqual({
      type: IMAGE_REL_TYPE,
      target: '../media/image1.png',
      external: false,
    });
    expect(await input.readBytes('xl/media/image1.png')).toEqual(PNG_BYTES);
    expect(await input.readBytes('xl/media/missing.png')).toBeUndefined();

    const doc = new DOMParser().parseFromString(input.objectXml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const root = doc.documentElement;
    expect(root.namespaceURI).toBe(XDR_NS);
    expect(root.localName).toBe('sp');
    expect(root.getAttribute('xmlns:xdr')).toBe(XDR_NS);
    expect(root.getAttribute('xmlns:a')).toBe(A_NS);
    expect(root.getAttribute('xmlns:r')).toBe(R_NS);
    expect(root.getElementsByTagNameNS(A_NS, 'prstGeom')).toHaveLength(1);
  });

  it('omits themeXml when the workbook has no theme part', async () => {
    const { calls, parser } = recordingParser();
    await importXlsxWorkbook(
      await buildWorkbook({ drawing: twoCell(sp(2, 'R')), withTheme: false }),
      { parseDrawingObject: parser },
    );
    expect(calls[0].themeXml).toBeUndefined();
  });

  it('skips objects the parser rejects or fails on', async () => {
    const { parser } = recordingParser((input) => {
      if (input.objectXml.includes('name="Null"')) return null;
      if (input.objectXml.includes('name="Boom"')) throw new Error('boom');
      return { type: 'shape' };
    });
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({
        drawing:
          twoCell(sp(2, 'Null')) + twoCell(sp(3, 'Boom')) + twoCell(sp(4, 'Ok')),
      }),
      { parseDrawingObject: parser },
    );

    expect(parser).toHaveBeenCalledTimes(3);
    expect(
      Object.values(sheet.worksheet.shapes ?? {}).map((s) => s.name),
    ).toEqual(['Ok']);
  });

  it('skips hidden objects, graphic frames and content parts', async () => {
    const frame = `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="9" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic/></xdr:graphicFrame>`;
    const { parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({
        drawing:
          twoCell(sp(2, 'Hidden', ' hidden="1"')) +
          twoCell(frame) +
          twoCell('<xdr:contentPart r:id="rIdImg"/>'),
      }),
      { parseDrawingObject: parser },
    );

    expect(parser).not.toHaveBeenCalled();
    expect(sheet.worksheet.shapes).toEqual({});
  });

  it('reads mc:AlternateContent inside and around anchors', async () => {
    const inner = `<xdr:twoCellAnchor>${marker('from', 0, 0, 0, 0)}${marker('to', 1, 0, 1, 0)}<mc:AlternateContent><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">${sp(2, 'Choice')}</mc:Choice><mc:Fallback>${sp(3, 'Fallback')}</mc:Fallback></mc:AlternateContent><xdr:clientData/></xdr:twoCellAnchor>`;
    const outer = `<mc:AlternateContent><mc:Choice Requires="x15">${twoCell(sp(4, 'Wrapped'))}</mc:Choice></mc:AlternateContent>`;
    const fallbackOnly = `<xdr:oneCellAnchor>${marker('from', 0, 0, 0, 0)}${ext(10, 10)}<mc:AlternateContent><mc:Fallback>${sp(5, 'OnlyFallback')}</mc:Fallback></mc:AlternateContent><xdr:clientData/></xdr:oneCellAnchor>`;
    const { calls, parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: inner + outer + fallbackOnly }),
      { parseDrawingObject: parser },
    );

    expect(
      Object.values(sheet.worksheet.shapes ?? {}).map((s) => s.name),
    ).toEqual(['Choice', 'Wrapped', 'OnlyFallback']);
    // The Choice's own namespace declarations travel with the object.
    const doc = new DOMParser().parseFromString(calls[0].objectXml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.namespaceURI).toBe(XDR_NS);
  });

  it('uploads pictures as sheet images', async () => {
    const uploadImage = vi.fn(async () => 'https://cdn.example/logo.png');
    const { parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: twoCell(pic(5, 'Picture 1', 'rIdImg')) }),
      { uploadImage, parseDrawingObject: parser },
    );

    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(uploadImage).toHaveBeenCalledWith(PNG_BYTES, 'image/png');
    expect(parser).not.toHaveBeenCalled();
    const images = Object.values(sheet.worksheet.images ?? {});
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({
      src: 'https://cdn.example/logo.png',
      anchor: 'B2',
      offsetX: 10,
      offsetY: 5,
      width: 219,
      height: 55,
      originalWidth: 3,
      originalHeight: 2,
      alt: 'A logo',
    });
    expect(sheet.worksheet.images?.[images[0].id]).toBe(images[0]);
    expect(sheet.worksheet.shapes).toEqual({});
  });

  it('stores only the SheetImage and SheetShape fields', async () => {
    const { parser } = recordingParser();
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({
        drawing: twoCell(pic(5, 'Picture 1', 'rIdImg')) + twoCell(sp(6, 'Box')),
      }),
      { uploadImage: async () => 'u', parseDrawingObject: parser },
    );

    const [image] = Object.values(sheet.worksheet.images ?? {});
    expect(Object.keys(image).sort()).toEqual([
      'alt', 'anchor', 'height', 'id', 'offsetX', 'offsetY',
      'originalHeight', 'originalWidth', 'src', 'width',
    ]);
    const [shape] = Object.values(sheet.worksheet.shapes ?? {});
    expect(Object.keys(shape).sort()).toEqual([
      'anchor', 'element', 'height', 'id', 'name', 'offsetX', 'offsetY', 'width',
    ]);
  });

  it('types pictures by their bytes, not their file name', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const asJpeg = vi.fn(async () => 'u');
    await importXlsxWorkbook(
      await buildWorkbook({ drawing: twoCell(pic(5, 'P', 'rIdImg')), mediaBytes: jpeg }),
      { uploadImage: asJpeg },
    );
    expect(asJpeg).toHaveBeenCalledWith(jpeg, 'image/jpeg');

    // Markup named `.png` is not an image: never uploaded.
    const html = new Uint8Array(
      [...'<html><script>x</script></html>'].map((c) => c.charCodeAt(0)),
    );
    const notImage = vi.fn(async () => 'u');
    const [sheet] = await importXlsxWorkbook(
      await buildWorkbook({ drawing: twoCell(pic(5, 'P', 'rIdImg')), mediaBytes: html }),
      { uploadImage: notImage },
    );
    expect(notImage).not.toHaveBeenCalled();
    expect(sheet.worksheet.images).toEqual({});
  });

  it('skips pictures without an uploader, a failing upload or missing media', async () => {
    const drawing =
      twoCell(pic(5, 'Picture 1', 'rIdImg')) +
      twoCell(pic(6, 'Picture 2', 'rIdMissing'));

    const [withoutUploader] = await importXlsxWorkbook(
      await buildWorkbook({ drawing }),
    );
    expect(withoutUploader.worksheet.images).toEqual({});

    const failing = vi.fn(async () => {
      throw new Error('quota');
    });
    const [withFailure] = await importXlsxWorkbook(
      await buildWorkbook({ drawing }),
      { uploadImage: failing },
    );
    expect(failing).toHaveBeenCalledTimes(1);
    expect(withFailure.worksheet.images).toEqual({});
  });

  it('leaves sheets without drawings unchanged', async () => {
    const { parser } = recordingParser();
    const uploadImage = vi.fn(async () => 'x');
    const [sheet] = await importXlsxWorkbook(await buildWorkbook(), {
      parseDrawingObject: parser,
      uploadImage,
    });
    expect(parser).not.toHaveBeenCalled();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(sheet.worksheet.shapes).toEqual({});
    expect(sheet.worksheet.images).toEqual({});
    expect(sheet.cellCount).toBe(1);
  });
});
