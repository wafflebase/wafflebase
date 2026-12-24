import type { SlidesDocument } from '../../model/presentation.js';
import { sectionSpans } from '../../model/sections.js';
import { guidFor } from './guid.js';
import { escapeXmlAttr, xmlChars } from './xml.js';

/** The extension of `<p:presentation>` that holds sections ([MS-PPTX] 2.2.5). */
const SECTION_EXT = '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}';

/**
 * `<p:ext>` with the deck's sections, or '' without any. `sldId` gives the id a
 * slide has in `<p:sldIdLst>`.
 */
export function sectionsExtXml(deck: SlidesDocument, sldId: (index: number) => number): string {
  const spans = sectionSpans(deck);
  if (spans.length === 0) return '';
  const sections = spans.map((s) => {
    const ids = Array.from({ length: s.count }, (_, i) => `<p14:sldId id="${sldId(s.start + i)}"/>`).join('');
    return (
      `<p14:section name="${escapeXmlAttr(xmlChars(s.name))}" id="${guidFor(s.id)}">` +
      `<p14:sldIdLst>${ids}</p14:sldIdLst></p14:section>`
    );
  });
  return (
    `<p:ext uri="${SECTION_EXT}">` +
    `<p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">${sections.join('')}</p14:sectionLst>` +
    `</p:ext>`
  );
}
