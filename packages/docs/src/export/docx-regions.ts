/** How a DOCX says which page shows which header and footer. */
import { regionKeyAt, REGION_KEYS, type RegionKey } from '../model/page-regions.js';
import type { Document } from '../model/types.js';

/** `w:type` of a reference, and a page (0-based) that shows it. */
const KINDS = [['default', 2], ['first', 0], ['even', 1]] as const;

const differs = (doc: Document, kind: 'first' | 'even') =>
  REGION_KEYS.some((key) => key.startsWith(kind) && doc[key]);

/** Whether the settings have to say that even pages differ. */
export function hasEvenPageRegions(doc: Document): boolean {
  return differs(doc, 'even');
}

/**
 * What the section properties say about headers and footers. Word turns the
 * first page on for header and footer at once, and the even pages too, and
 * leaves the place without a reference empty: the one the document has no
 * special version of refers to its usual part again.
 */
export function regionReferencesXml(
  doc: Document,
  rIds: Partial<Record<RegionKey, string>>,
): { references: string; titlePage: string } {
  let references = '';
  for (const [type, page] of KINDS) {
    if (type !== 'default' && !differs(doc, type)) continue;
    for (const side of ['header', 'footer'] as const) {
      const rId = rIds[regionKeyAt(doc, side, page)];
      if (rId) references += `<w:${side}Reference w:type="${type}" r:id="${rId}"/>`;
    }
  }
  return { references, titlePage: differs(doc, 'first') ? '<w:titlePg/>' : '' };
}
