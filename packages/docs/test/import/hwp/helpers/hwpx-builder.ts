/**
 * Build synthetic HWPX packages in memory for reader tests. Every part has
 * a sensible default; tests override only what they exercise.
 */
import JSZip from 'jszip';

export const HWPX_NS = [
  'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app"',
  'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"',
  'xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph"',
  'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"',
  'xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"',
  'xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"',
  'xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar"',
  'xmlns:opf="http://www.idpf.org/2007/opf/"',
].join(' ');

export const DEFAULT_FONTFACES = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER']
  .map(
    (lang) =>
      `<hh:fontface lang="${lang}" fontCnt="2"><hh:font id="0" face="함초롬바탕" type="TTF"/><hh:font id="1" face="${lang}-Font" type="TTF"><hh:substFont face="Alt-${lang}" type="TTF"/></hh:font></hh:fontface>`,
  )
  .join('');

export const DEFAULT_CHAR_PR = `<hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none" borderFillIDRef="1">
  <hh:fontRef hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>
  <hh:ratio hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>
  <hh:spacing hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>
  <hh:relSz hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>
  <hh:underline type="NONE" shape="SOLID" color="#000000"/>
  <hh:strikeout shape="NONE" color="#000000"/>
  <hh:outline type="NONE"/>
  <hh:shadow type="NONE" color="#C0C0C0"/>
</hh:charPr>`;

export const DEFAULT_PARA_PR = `<hh:paraPr id="0" tabPrIDRef="0">
  <hh:align horizontal="JUSTIFY" vertical="BASELINE"/>
  <hh:heading type="NONE" idRef="0" level="0"/>
  <hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin>
  <hh:lineSpacing type="PERCENT" value="160" unit="HWPUNIT"/>
</hh:paraPr>`;

export const DEFAULT_BORDER_FILL = `<hh:borderFill id="1" threeD="0" shadow="0">
  <hh:leftBorder type="NONE" width="0.1 mm" color="#000000"/>
  <hh:rightBorder type="NONE" width="0.1 mm" color="#000000"/>
  <hh:topBorder type="NONE" width="0.1 mm" color="#000000"/>
  <hh:bottomBorder type="NONE" width="0.1 mm" color="#000000"/>
</hh:borderFill>`;

export const DEFAULT_STYLE = `<hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0"/>`;

export interface HeaderParts {
  fontfaces?: string;
  borderFills?: string;
  charPrs?: string;
  tabPrs?: string;
  paraPrs?: string;
  styles?: string;
  numberings?: string;
  bullets?: string;
}

export function headerXml(parts: HeaderParts = {}): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hh:head ${HWPX_NS} version="1.5" secCnt="1"><hh:refList>
<hh:fontfaces itemCnt="7">${parts.fontfaces ?? DEFAULT_FONTFACES}</hh:fontfaces>
<hh:borderFills>${parts.borderFills ?? DEFAULT_BORDER_FILL}</hh:borderFills>
<hh:charProperties>${parts.charPrs ?? DEFAULT_CHAR_PR}</hh:charProperties>
<hh:tabProperties>${parts.tabPrs ?? ''}</hh:tabProperties>
<hh:numberings>${parts.numberings ?? ''}</hh:numberings>
<hh:bullets>${parts.bullets ?? ''}</hh:bullets>
<hh:paraProperties>${parts.paraPrs ?? DEFAULT_PARA_PR}</hh:paraProperties>
<hh:styles>${parts.styles ?? DEFAULT_STYLE}</hh:styles>
</hh:refList></hh:head>`;
}

/** A section part wrapping raw `hp:p` markup. */
export function sectionXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hs:sec ${HWPX_NS}>${body}</hs:sec>`;
}

/** A `masterpageN.xml` part of the given `type` holding raw `hp:p` markup. */
export function masterPageXml(id: string, type: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><masterPage ${HWPX_NS} id="${id}" type="${type}" pageNumber="0" pageDuplicate="0" pageFront="0"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP">${body}</hp:subList></masterPage>`;
}

/** One paragraph with one run of plain text. */
export function para(text: string, opts: { charPr?: number; paraPr?: number; style?: number; extra?: string } = {}): string {
  return `<hp:p paraPrIDRef="${opts.paraPr ?? 0}" styleIDRef="${opts.style ?? 0}" pageBreak="0" columnBreak="0"${opts.extra ?? ''}><hp:run charPrIDRef="${opts.charPr ?? 0}"><hp:t>${text}</hp:t></hp:run></hp:p>`;
}

export interface HwpxOptions {
  header?: HeaderParts;
  /** Raw header.xml (overrides `header`). */
  headerXml?: string;
  /** Section bodies (inner `hp:p` markup); one entry per section. */
  sections?: string[];
  /** `xmlVersion` written to version.xml (default 1.5); `null` omits version.xml. */
  xmlVersion?: string | null;
  /** mimetype content; `null` omits the entry. */
  mimetype?: string | null;
  /** BinData files: manifest id → { path, bytes, embedded }. */
  binData?: Record<string, { path: string; bytes?: Uint8Array; mediaType?: string; embedded?: boolean }>;
  /** Raw META-INF/manifest.xml. */
  manifestXml?: string;
  /** Spine order of section ids (default natural order). */
  spine?: string[];
  /** Omit Contents/content.hpf. */
  noContentHpf?: boolean;
  /** Extra raw entries. */
  extraFiles?: Record<string, string | Uint8Array>;
  /** Master page parts: manifest id → full XML, written to `Contents/<id>.xml`. */
  masterPages?: Record<string, string>;
}

export async function createHwpx(opts: HwpxOptions = {}): Promise<ArrayBuffer> {
  const zip = new JSZip();
  if (opts.mimetype !== null) zip.file('mimetype', opts.mimetype ?? 'application/hwp+zip');
  if (opts.xmlVersion !== null) {
    zip.file(
      'version.xml',
      `<?xml version="1.0" encoding="UTF-8"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" xmlVersion="${opts.xmlVersion ?? '1.5'}"/>`,
    );
  }
  zip.file('Contents/header.xml', opts.headerXml ?? headerXml(opts.header));
  const sections = opts.sections ?? [para('Hello')];
  const items: string[] = ['<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>'];
  sections.forEach((body, i) => {
    zip.file(`Contents/section${i}.xml`, sectionXml(body));
    items.push(`<opf:item id="section${i}" href="Contents/section${i}.xml" media-type="application/xml"/>`);
  });
  for (const [id, xml] of Object.entries(opts.masterPages ?? {})) {
    zip.file(`Contents/${id}.xml`, xml);
    items.push(`<opf:item id="${id}" href="Contents/${id}.xml" media-type="application/xml"/>`);
  }
  for (const [id, bin] of Object.entries(opts.binData ?? {})) {
    if (bin.bytes) zip.file(bin.path, bin.bytes);
    items.push(
      `<opf:item id="${id}" href="${bin.path}" media-type="${bin.mediaType ?? 'image/png'}" isEmbeded="${bin.embedded === false ? 0 : 1}"/>`,
    );
  }
  const spine = (opts.spine ?? sections.map((_, i) => `section${i}`))
    .map((id) => `<opf:itemref idref="${id}" linear="yes"/>`)
    .join('');
  if (!opts.noContentHpf) {
    zip.file(
      'Contents/content.hpf',
      `<?xml version="1.0" encoding="UTF-8"?><opf:package ${HWPX_NS}><opf:manifest>${items.join('')}</opf:manifest><opf:spine><opf:itemref idref="header" linear="yes"/>${spine}</opf:spine></opf:package>`,
    );
  }
  zip.file(
    'META-INF/manifest.xml',
    opts.manifestXml ??
      '<?xml version="1.0" encoding="UTF-8"?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>',
  );
  for (const [path, content] of Object.entries(opts.extraFiles ?? {})) zip.file(path, content);
  return zip.generateAsync({ type: 'arraybuffer' });
}
