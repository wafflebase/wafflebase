/**
 * Page breaks for the DOCX import. Word breaks a page inside a paragraph;
 * here a page break is a block of its own, so the paragraph is split around it.
 */
import { DEFAULT_BLOCK_STYLE, generateBlockId, type Block, type Inline } from '../model/types.js';
import { childNamed, childVal } from './docx-xml.js';

/**
 * Stands for `w:br w:type="page"` in the text of a parsed paragraph until it
 * is split. XML 1.0 does not allow the character, so no file can contain it.
 */
export const PAGE_BREAK_CHAR = '\f';

export function pageBreakBlock(): Block {
  return { id: generateBlockId(), type: 'page-break', inlines: [], style: { ...DEFAULT_BLOCK_STYLE } };
}

/**
 * `block` split at its page breaks. An end left empty gives no block: Word
 * ends the paragraph on the page the break is on. The first part with text
 * stays `block` itself, so what is recorded about it (its list label) holds.
 * With no text at all, a label still shows, on the line of the first break.
 */
export function splitAtPageBreaks(block: Block, labelled: boolean): Block[] {
  const parts: Inline[][] = [[]];
  for (const inline of block.inlines) {
    inline.text.split(PAGE_BREAK_CHAR).forEach((text, i) => {
      if (i > 0) parts.push([]);
      if (text) parts[parts.length - 1].push({ text, style: { ...inline.style } });
    });
  }
  if (parts.length === 1) return [block];
  if (labelled && parts.every((part) => part.length === 0)) parts[0].push({ ...block.inlines[0], text: '' });

  const { headingLevel } = block;
  const type = block.type;
  const style = { ...block.style };
  const out: Block[] = [];
  let own = false;
  parts.forEach((inlines, i) => {
    if (i > 0) out.push(pageBreakBlock());
    if (inlines.length === 0) return;
    const part: Block = own
      ? { id: generateBlockId(), type, inlines, style: { ...style }, ...(headingLevel && { headingLevel }) }
      : Object.assign(block, { inlines });
    if (i > 0) {
      // Not a new paragraph, only its next line.
      part.style.marginTop = 0;
      part.style.authoredMarginTop = true;
      if (own || !labelled) part.style.textIndent = 0;
    }
    own = true;
    out.push(part);
  });
  return out;
}

/**
 * The paragraphs' `w:sectPr` after which a new page starts. How a section
 * starts is a property of that section, so it is read from the next `w:sectPr`.
 */
export function sectionsEndingPage(body: Element): Set<Element> {
  const all = body.getElementsByTagNameNS(body.namespaceURI, 'sectPr');
  const sections: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    // A tracked change keeps the old properties in a `w:sectPr` of its own.
    if (all[i].parentNode === body || (all[i].parentNode as Element).localName === 'pPr') sections.push(all[i]);
  }
  return new Set(sections.filter((_, i) => {
    const next = sections[i + 1];
    // `nextColumn` stays in place: columns are flattened into one.
    return next && !['continuous', 'nextColumn'].includes(childVal(next, 'type') ?? '');
  }));
}

/** `w:sectPr` of the section a paragraph ends, if it ends one. */
export function sectionEndedBy(pEl: Element): Element | null {
  return childNamed(childNamed(pEl, 'pPr'), 'sectPr');
}
