import JSZip from 'jszip';

/**
 * A deck shaped like one saved by Office: the slide says almost nothing, and
 * position, size, color and bullets live on the layout and master. Every part
 * can be replaced through {@link OfficeParts}; frames are in EMU on a
 * 12192000 × 6858000 page, so 1 canvas px = 6350 EMU.
 */
export interface OfficeParts {
  /** `<p:sp>`s after the master's own placeholders. */
  masterShapes?: string;
  masterBg?: string;
  clrMap?: string;
  masterBodyPr?: string;
  layoutShapes?: string;
  layoutBg?: string;
  layoutAttrs?: string;
  /** Goes after the layout's `<p:cSld>`. */
  layoutTail?: string;
  layoutPlaceholders?: string;
  /** One entry per slide: its shapes, plus attributes on `<p:sld>`. */
  slides?: Array<{ shapes: string; attrs?: string; tail?: string }>;
  titleStyle?: string;
  bodyStyle?: string;
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const rels = (list: Array<[id: string, type: string, target: string]>): string =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('') +
  '</Relationships>';

let nextId = 10;

/** A `<p:sp>`: `ph` is its `<p:ph …/>`, `tx` its `<p:txBody>`. */
export const sp = (ph: string, spPr = '', tx = '', style = ''): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${++nextId}" name="sp"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
  `<p:spPr>${spPr}</p:spPr>${style}${tx}</p:sp>`;

export const tx = (paragraphs: string, bodyPr = '<a:bodyPr/>', lstStyle = ''): string =>
  `<p:txBody>${bodyPr}<a:lstStyle>${lstStyle}</a:lstStyle>${paragraphs}</p:txBody>`;

export const para = (text: string, pPr = '', rPr = ''): string =>
  `<a:p>${pPr}<a:r><a:rPr lang="en-US">${rPr}</a:rPr><a:t>${text}</a:t></a:r></a:p>`;

export const xfrm = (x: number, y: number, cx: number, cy: number): string =>
  `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;

export const rect = (x: number, y: number, cx: number, cy: number, color: string): string =>
  sp(
    '',
    `${xfrm(x, y, cx, cy)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
      `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`,
  );

export const picture = (rId: string, x: number, y: number, cx: number, cy: number): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${++nextId}" name="logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
  `<p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
  `<p:spPr>${xfrm(x, y, cx, cy)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

const PNG_1X1 = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HBwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

const scheme = (tag: string, hex: string): string => `<a:${tag}><a:srgbClr val="${hex}"/></a:${tag}>`;

export async function buildOfficePptx(parts: OfficeParts = {}): Promise<ArrayBuffer> {
  const zip = new JSZip();
  const slides = parts.slides ?? [{ shapes: DEFAULT_SLIDE }];
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file(
    'ppt/presentation.xml',
    `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId r:id="rM"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rS${i}"/>`).join('')}</p:sldIdLst>` +
      `<p:sldSz cx="12192000" cy="6858000"/>` +
      `<p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    rels([
      ['rM', 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ['rT', 'theme', 'theme/theme1.xml'],
      ...slides.map((_, i): [string, string, string] => [`rS${i}`, 'slide', `slides/slide${i + 1}.xml`]),
    ]),
  );
  zip.file(
    'ppt/theme/theme1.xml',
    `<a:theme ${NS} name="Office"><a:themeElements><a:clrScheme name="Office">` +
      scheme('dk1', '101010') +
      scheme('lt1', 'FFFFFF') +
      scheme('dk2', '44546A') +
      scheme('lt2', 'E7E6E6') +
      ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47']
        .map((c, i) => scheme(`accent${i + 1}`, c))
        .join('') +
      scheme('hlink', '0563C1') +
      scheme('folHlink', '954F72') +
      `</a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont>` +
      `<a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`,
  );
  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<p:sldMaster ${NS}><p:cSld>` +
      (parts.masterBg ?? '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>') +
      `<p:spTree>` +
      (parts.masterShapes ?? '') +
      sp(
        '<p:ph type="title"/>',
        xfrm(838200, 365125, 10515600, 1325563),
        tx(
          para('Click to edit the title'),
          parts.masterBodyPr ??
            '<a:bodyPr lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="ctr"><a:normAutofit/></a:bodyPr>',
        ),
      ) +
      sp(
        '<p:ph type="body" idx="1"/>',
        xfrm(838200, 1825625, 10515600, 4351338),
        tx(para('Click to edit text'), '<a:bodyPr><a:normAutofit/></a:bodyPr>'),
      ) +
      `</p:spTree></p:cSld>` +
      (parts.clrMap ?? '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"/>') +
      `<p:txStyles><p:titleStyle>${parts.titleStyle ?? TITLE_STYLE}</p:titleStyle>` +
      `<p:bodyStyle>${parts.bodyStyle ?? BODY_STYLE}</p:bodyStyle>` +
      `<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`,
  );
  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      ['rL', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rImg', 'image', '../media/logo.png'],
    ]),
  );
  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<p:sldLayout ${NS} type="obj" ${parts.layoutAttrs ?? ''}><p:cSld name="Title and Content">` +
      (parts.layoutBg ?? '') +
      `<p:spTree>` +
      (parts.layoutShapes ?? '') +
      (parts.layoutPlaceholders ??
        sp('<p:ph type="title"/>', '', tx(para('Click to edit the title'))) +
          sp('<p:ph idx="1"/>', '', tx(para('Click to edit text')))) +
      `</p:spTree></p:cSld>${parts.layoutTail ?? ''}</p:sldLayout>`,
  );
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    rels([['rM', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
  );
  zip.file('ppt/media/logo.png', PNG_1X1);
  slides.forEach((s, i) => {
    zip.file(
      `ppt/slides/slide${i + 1}.xml`,
      `<p:sld ${NS} ${s.attrs ?? ''}><p:cSld><p:spTree>${s.shapes}</p:spTree></p:cSld>${s.tail ?? ''}</p:sld>`,
    );
    zip.file(
      `ppt/slides/_rels/slide${i + 1}.xml.rels`,
      rels([['rL', 'slideLayout', '../slideLayouts/slideLayout1.xml']]),
    );
  });
  return zip.generateAsync({ type: 'arraybuffer' });
}

const TITLE_STYLE =
  '<a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>' +
  '<a:defRPr sz="4400" b="1"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr>';

const BODY_STYLE =
  '<a:lvl1pPr marL="228600" indent="-228600"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="1000"/></a:spcBef>' +
  '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>' +
  '<a:lvl2pPr marL="685800" indent="-228600"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="500"/></a:spcBef>' +
  '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/><a:defRPr sz="2400" i="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl2pPr>';

/** Title and a two-level outline, with nothing but text on the slide. */
export const DEFAULT_SLIDE =
  sp('<p:ph type="title"/>', '', tx(para('Quarterly review'))) +
  sp(
    '<p:ph idx="1"/>',
    '',
    tx(para('First point') + para('Second point') + para('Detail', '<a:pPr lvl="1"/>')),
  );
