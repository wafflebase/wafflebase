/**
 * Page breaks for the DOCX import. Word breaks a page inside a paragraph;
 * here a page break is a block of its own, so the paragraph is split around it.
 */
import { DEFAULT_BLOCK_STYLE, generateBlockId, type Block, type Inline } from '../model/types.js';
import { childNamed, childVal, W } from './docx-xml.js';

/**
 * Stands for `w:br w:type="page"` in the text of a parsed paragraph until it
 * is split. XML 1.0 does not allow the character, so no file can contain it.
 */
export const PAGE_BREAK_CHAR = '\f';

/** The same for `w:br w:type="column"`. */
export const COLUMN_BREAK_CHAR = '\v';

const columnBreaks = new WeakSet<Block>();

/** Stands for a column break until its section is laid out. */
export function columnBreakBlock(): Block {
  const block = pageBreakBlock();
  columnBreaks.add(block);
  return block;
}

export function isColumnBreak(block: Block): boolean {
  return columnBreaks.has(block);
}

export function pageBreakBlock(): Block {
  return { id: generateBlockId(), type: 'page-break', inlines: [], style: { ...DEFAULT_BLOCK_STYLE } };
}

/** Where in `inlines` what follows the first `count` page breaks goes; splits an inline there. */
export function indexAfterBreaks(inlines: Inline[], count: number): number {
  let left = count;
  for (let i = 0; left > 0 && i < inlines.length; i++) {
    const { text, style } = inlines[i];
    for (let at = text.indexOf(PAGE_BREAK_CHAR); at >= 0; at = text.indexOf(PAGE_BREAK_CHAR, at + 1)) {
      if (--left > 0) continue;
      if (at + 1 < text.length) {
        inlines.splice(i, 1, { text: text.slice(0, at + 1), style }, { text: text.slice(at + 1), style: { ...style } });
      }
      return i + 1;
    }
  }
  // With no break to go before, it follows what is there.
  return count === 0 && inlines.some(({ text }) => text.includes(PAGE_BREAK_CHAR)) ? 0 : inlines.length;
}

const BREAKS = new RegExp(`([${PAGE_BREAK_CHAR}${COLUMN_BREAK_CHAR}])`);

/**
 * `block` split at its page and column breaks. An end left empty gives no
 * block: Word ends the paragraph on the page the break is on. The first part
 * with text (or else with anything) stays `block` itself, so what is recorded
 * about it (its list label) holds.
 * With no text at all, a label still shows, on the line of the first break.
 */
export function splitAtPageBreaks(block: Block, labelled: boolean): Block[] {
  const parts: Inline[][] = [[]];
  const breaks: string[] = [];
  for (const inline of block.inlines) {
    inline.text.split(BREAKS).forEach((text) => {
      if (text === PAGE_BREAK_CHAR || text === COLUMN_BREAK_CHAR) {
        breaks.push(text);
        parts.push([]);
        return;
      }
      if (text) parts[parts.length - 1].push({ text, style: { ...inline.style } });
    });
  }
  if (parts.length === 1) return [block];
  if (labelled && parts.every((part) => part.length === 0)) parts[0].push({ ...block.inlines[0], text: '' });

  const { headingLevel } = block;
  const type = block.type;
  const style = { ...block.style };
  const out: Block[] = [];
  const withText = parts.findIndex((part) => part.some((inline) => !inline.style.image));
  const own = withText >= 0 ? withText : parts.findIndex((part) => part.length > 0);
  parts.forEach((inlines, i) => {
    if (i > 0) out.push(breaks[i - 1] === PAGE_BREAK_CHAR ? pageBreakBlock() : columnBreakBlock());
    if (inlines.length === 0) return;
    const part: Block = i === own
      ? Object.assign(block, { inlines })
      : { id: generateBlockId(), type, inlines, style: { ...style }, ...(headingLevel && { headingLevel }) };
    if (i > 0) {
      // Not a new paragraph, only its next line.
      part.style.marginTop = 0;
      part.style.authoredMarginTop = true;
      if (i !== own || !labelled) part.style.textIndent = 0;
    }
    // The mark is at the end of the last piece.
    if (i < parts.length - 1) delete part.style.markFontSize;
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
    // `nextColumn` starts a column, which `docx-columns.ts` sees to.
    return next && !['continuous', 'nextColumn'].includes(childVal(next, 'type') ?? '');
  }));
}

/** `w:sectPr` of the section a paragraph ends, if it ends one. */
export function sectionEndedBy(pEl: Element): Element | null {
  return childNamed(childNamed(pEl, 'pPr'), 'sectPr');
}

/**
 * Whether Word stored that a page starts with this paragraph, which has only
 * the background of the page: a picture behind the text over half of it or
 * more. Where a few pixels of text are missing above, it would show on the
 * page before.
 */
export function startsWithBackground(pEl: Element, { inlines }: Block, page: { width: number; height: number }): boolean {
  return inlines.every(({ text, style: { image } }) => image || text.trim() === '')
    && inlines.some(({ style: { image } }) => image?.float?.behind && image.width >= page.width / 2 && image.height >= page.height / 2)
    && pEl.getElementsByTagNameNS(W, 'lastRenderedPageBreak').length > 0;
}

/** Whether a paragraph shows nothing at all, a list label or a drawing beside the text included. */
export function isBlank(pEl: Element, { type, inlines }: Block): boolean {
  return type === 'paragraph' && inlines.every(({ text }) => text === '')
    && ['drawing', 'pict', 'object', 'pBdr'].every((name) => pEl.getElementsByTagNameNS(W, name).length === 0);
}
