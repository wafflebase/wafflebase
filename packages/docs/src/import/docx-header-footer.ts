/** Which header and footer part of a DOCX the document's single pair comes from. */
import { childElements, childNamed, isOn, wAttr, W } from './docx-xml.js';

const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Kinds of part, most wanted first. */
const TYPES = ['default', 'first', 'even'];

/**
 * Relationship ids of the header and footer to import.
 *
 * Word has up to three of each per section; the model has one for the whole
 * document. The default part wins, the one the most text of the body is laid
 * out under if sections differ. A first-page or even-page part stands in only
 * where there is no default one and Word would show it. A section inherits
 * each reference it leaves out from the section before it.
 */
export function activeHeaderFooterIds(
  blocks: Iterable<Element>,
  evenAndOdd: boolean,
): { header?: string; footer?: string } {
  /** Reference in effect, and text seen under each id, per kind such as `headerReference first`. */
  const current = new Map<string, string>();
  const seen = new Map<string, Map<string, number>>();
  let text = 0;
  const endSection = (sectPr: Element | null) => {
    for (const el of childElements(sectPr)) {
      if (el.localName !== 'headerReference' && el.localName !== 'footerReference') continue;
      const id = el.getAttributeNS(R_NS, 'id') || el.getAttribute('r:id');
      if (id) current.set(`${el.localName} ${wAttr(el, 'type') ?? 'default'}`, id);
    }
    const titlePage = isOn(childNamed(sectPr, 'titlePg'));
    for (const [kind, id] of current) {
      if ((kind.endsWith(' first') && !titlePage) || (kind.endsWith(' even') && !evenAndOdd)) continue;
      const counts = seen.get(kind) ?? new Map<string, number>();
      counts.set(id, (counts.get(id) ?? 0) + text);
      seen.set(kind, counts);
    }
    text = 0;
  };

  for (const el of blocks) {
    if (el.localName === 'sectPr') {
      endSection(el);
      continue;
    }
    const texts = el.getElementsByTagNameNS(W, 't');
    for (let i = 0; i < texts.length; i++) text += texts[i].textContent?.length ?? 0;
    // A paragraph holding section properties is the last one of its section.
    const own = el.localName === 'p' ? childNamed(childNamed(el, 'pPr'), 'sectPr') : null;
    if (own) endSection(own);
  }

  const pick = (reference: string): string | undefined => {
    const counts = TYPES.map((type) => seen.get(`${reference} ${type}`)).find(Boolean);
    let best: [string, number] | undefined;
    for (const entry of counts ?? []) if (!best || entry[1] >= best[1]) best = entry;
    return best?.[0];
  };
  return { header: pick('headerReference'), footer: pick('footerReference') };
}

/** Zip path of a relationship target: absolute, or relative to the owning part's directory. */
export function wordPartPath(target: string, baseDir = 'word/'): string {
  const path: string[] = [];
  for (const step of (target.startsWith('/') ? target : baseDir + target).split('/')) {
    if (step === '..') path.pop();
    else if (step && step !== '.') path.push(step);
  }
  return path.join('/');
}
