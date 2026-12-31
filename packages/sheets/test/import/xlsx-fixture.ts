import JSZip from 'jszip';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** A one-sheet workbook from the parts a test cares about. */
export async function xlsxFixture(parts: {
  /** `<c>` elements by row number. */
  rows?: Record<number, string>;
  /** Whatever follows `<sheetData>`. */
  tail?: string;
  /** `<dxf>` elements. */
  dxfs?: string;
  /** `<Relationship>` elements of the sheet. */
  rels?: string;
  /** Other parts, by path. */
  parts?: Record<string, string>;
  date1904?: boolean;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${parts.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  );
  // Style 1 is a date, and style 2 a percent.
  zip.file(
    'xl/styles.xml',
    `<styleSheet xmlns="${MAIN}"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs><dxfs>${parts.dxfs ?? ''}</dxfs></styleSheet>`,
  );
  if (parts.rels) {
    zip.file(
      'xl/worksheets/_rels/sheet1.xml.rels',
      `<Relationships xmlns="${PKG}">${parts.rels}</Relationships>`,
    );
  }
  for (const [path, xml] of Object.entries(parts.parts ?? {})) zip.file(path, xml);
  const rows = Object.entries(parts.rows ?? {})
    .map(([r, cells]) => `<row r="${r}">${cells}</row>`)
    .join('');
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>${rows}</sheetData>${parts.tail ?? ''}</worksheet>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

/** A text cell. */
export const text = (ref: string, value: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
