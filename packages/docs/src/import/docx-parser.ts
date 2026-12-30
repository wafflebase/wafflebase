import type { Inline, InlineStyle, BlockStyle, PageSetup, PageMargins, PaperSize } from '../model/types.js';
import {
  DEFAULT_HEADER_MARGIN_FROM_EDGE,
  getEffectiveDimensions,
  inlineStylesEqual,
  isStructuralInline,
  resolvePageSetup,
} from '../model/types.js';
import { mapParagraphProperties } from './docx-style-map.js';
import type { DocxNumbering } from './docx-numbering.js';
import { followsGrid } from './docx-line-grid.js';
import { DEFAULT_GEOMETRY, resolveRelativeLengths, shownMarkSize, type ParagraphGeometry } from './docx-geometry.js';
import { tabStyle } from './docx-tabs.js';
import { DocxStyles, type NumberingRef } from './docx-styles.js';
import { childElements, childNamed, isOn, wAttr } from './docx-xml.js';
import { externalHref, hyperlinkFieldTarget, isPageField } from './docx-links.js';
import { drawingsIn, isInactiveBranch, type ImageRef, type PageSize } from './docx-drawings.js';
import type { DocxNotes } from './docx-notes.js';
import { FOOTNOTE_TEXT } from '../model/footnotes.js';
import { COLUMN_BREAK_CHAR, PAGE_BREAK_CHAR } from './docx-page-breaks.js';
import { mapSymbolChars, symbolTableOf } from './hwp/symbol-chars.js';
import { twipsToPx } from './units.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';

/**
 * Emit a pending image inline plus its extent ref using the shared contract
 * the importer resolves after upload: an OBJECT REPLACEMENT CHARACTER inline
 * carrying a `__pending__:<rId>` src that convertParagraph later swaps for the
 * uploaded URL, sized from the EMU extent. Shared by the DrawingML and VML
 * paths so the placeholder contract lives in one place.
 */
function pushPendingImage(
  inlines: Inline[],
  imageRefs: ImageRef[],
  image: ImageRef,
  style: InlineStyle,
): void {
  imageRefs.push(image);
  inlines.push({
    text: '\uFFFC',
    style: { ...style, image: { src: `__pending__:${image.rId}`, width: 0, height: 0 } },
  });
}

export interface RelEntry {
  target: string;
  type: string;
}

/**
 * Parse a .rels XML file into a Map of relationship ID → target + type.
 */
export function parseRelationships(xml: string): Map<string, RelEntry> {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const rels = new Map<string, RelEntry>();
  const elements = doc.getElementsByTagNameNS(RELS, 'Relationship');
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const id = el.getAttribute('Id') || '';
    const target = el.getAttribute('Target') || '';
    const fullType = el.getAttribute('Type') || '';
    // Extract short type from the full URI
    const type = fullType.split('/').pop() || '';
    rels.set(id, { target, type });
  }
  return rels;
}

/**
 * Return the first direct-child element with the given W-namespace local name,
 * or null. Unlike getElementsByTagNameNS this does not recurse, so a
 * paragraph/run that has no property element of its own does not adopt a
 * nested paragraph's (e.g. a drawing textbox's <w:pPr>/<w:rPr>).
 */
function firstDirectChildNS(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const n = parent.childNodes[i];
    if (n.nodeType === 1) {
      const el = n as Element;
      if (el.namespaceURI === W && el.localName === localName) return el;
    }
  }
  return null;
}

/**
 * W-namespace wrappers whose runs must NOT be imported even though they sit
 * inside the paragraph: tracked deletions (w:del) and the source side of a
 * tracked move (w:moveFrom) are removed content, and the ruby phonetic guide
 * (w:rt) would otherwise inline the reading next to the base text. Their live
 * counterparts (w:ins, w:moveTo, w:rubyBase) are intentionally absent so their
 * runs stay visible.
 */
const EXCLUDED_RUN_ANCESTORS = new Set(['del', 'moveFrom', 'rt']);

/**
 * True when a <w:r> run is part of the given paragraph's own inline content.
 *
 * Walking up from the run, the first block ancestor we reach must be the
 * paragraph itself. Intermediate inline wrappers (w:hyperlink, w:sdt,
 * w:sdtContent, w:smartTag, w:fldSimple, w:ins…) are transparent — their runs
 * carry visible text that belongs to the paragraph. Two categories stop the
 * walk early and exclude the run:
 *   - a nested block (w:p/w:tbl), which a paragraph legitimately contains via a
 *     drawing textbox (<w:drawing><wps:txbx><w:txbxContent><w:p>); this floor
 *     is load-bearing, not defensive — without it textbox runs would leak into
 *     the enclosing paragraph's inline list.
 *   - a removed/alternate wrapper (EXCLUDED_RUN_ANCESTORS: w:del, w:moveFrom,
 *     w:rt) whose text should not import.
 */
/** Whether a run is the paragraph's own, and if so whether its text imports. */
function runOwnership(r: Element, pEl: Element): 'imported' | 'excluded' | 'foreign' {
  let excluded = false;
  for (let node = r.parentElement; node; node = node.parentElement) {
    if (node === pEl) return excluded ? 'excluded' : 'imported';
    if (isInactiveBranch(node)) return 'foreign';
    if (node.namespaceURI !== W) continue;
    if (node.localName === 'p' || node.localName === 'tbl') return 'foreign';
    if (EXCLUDED_RUN_ANCESTORS.has(node.localName)) excluded = true;
  }
  return 'foreign';
}

/** An open complex field, and the link its result makes. */
export interface OpenField {
  instr: string;
  result: boolean;
  href?: string;
  /** A `PAGE` field: its number is counted live, once, in place of the cached text. */
  page?: 'waiting' | 'placed';
}

/** Follow a complex-field boundary or instruction; other elements do nothing. */
function readFieldMark(el: Element, fields: OpenField[]): void {
  const open = fields[fields.length - 1];
  if (el.localName === 'instrText' && open && !open.result) open.instr += el.textContent ?? '';
  if (el.localName !== 'fldChar') return;
  const type = wAttr(el, 'fldCharType');
  if (type === 'begin') fields.push({ instr: '', result: false });
  else if (type === 'separate' && open) {
    open.result = true;
    open.href = hyperlinkFieldTarget(open.instr);
    if (isPageField(open.instr)) open.page = 'waiting';
  } else if (type === 'end') fields.pop();
}

/** Style of the table a paragraph is in; a text box starts over, as on conversion. */
function tableStyleAround(pEl: Element, styles: DocxStyles): string | undefined {
  for (let node = pEl.parentElement; node; node = node.parentElement) {
    if (node.namespaceURI !== W) continue;
    if (node.localName === 'txbxContent') return undefined;
    if (node.localName === 'tbl') return styles.tableStyleId(childNamed(node, 'tblPr'));
  }
  return undefined;
}

/** Ids of the pictures a part still shows, as `parseParagraph` will read them. */
export function liveImageIds(root: Element, styles: DocxStyles, page?: PageSize): Set<string> {
  const ids = new Set<string>();
  const runs = root.getElementsByTagNameNS(W, 'r');
  for (let i = 0; i < runs.length; i++) {
    let node: Element | null = runs[i];
    /** The run whose paragraph the walk has not reached yet: a box is in a run too. */
    let run: Element | null = null;
    while (node && !isInactiveBranch(node)) {
      if (node.namespaceURI === W) {
        if (EXCLUDED_RUN_ANCESTORS.has(node.localName)) break;
        if (node.localName === 'r') run = node;
        else if (node.localName === 'p' && run) {
          const { runBase } = styles.paragraph(childNamed(node, 'pPr'), tableStyleAround(node, styles));
          if (styles.isHidden(runBase, childNamed(run, 'rPr'))) break;
          run = null;
        }
      }
      node = node.parentElement;
    }
    if (node) continue;
    for (const child of childElements(runs[i])) {
      for (const drawn of drawingsIn(child, page)) if ('image' in drawn) ids.add(drawn.image.rId);
    }
  }
  return ids;
}

/** Target of the `w:hyperlink` or simple field a run sits in, if any. */
function linkAround(
  r: Element,
  pEl: Element,
  rels: ReadonlyMap<string, RelEntry> | undefined,
): string | undefined {
  for (let node = r.parentElement; node && node !== pEl; node = node.parentElement) {
    if (node.namespaceURI !== W) continue;
    if (node.localName === 'fldSimple') {
      const href = hyperlinkFieldTarget(wAttr(node, 'instr') ?? '');
      if (href) return href;
    }
    if (node.localName !== 'hyperlink') continue;
    const rel = rels?.get(node.getAttributeNS(R_NS, 'id') || node.getAttribute('r:id') || '');
    const href = rel?.type === 'hyperlink' && externalHref(rel.target, wAttr(node, 'anchor'));
    if (href) return href;
  }
  return undefined;
}

/** The simple `PAGE` field a run sits in, if any. */
function simplePageField(r: Element, pEl: Element): Element | undefined {
  for (let node = r.parentElement; node && node !== pEl; node = node.parentElement) {
    if (node.namespaceURI === W && node.localName === 'fldSimple' && isPageField(wAttr(node, 'instr') ?? '')) return node;
  }
  return undefined;
}

/** What a paragraph refers to outside its own XML. */
export interface ParagraphContext {
  styles: DocxStyles;
  numbering?: DocxNumbering;
  /** Relationships of the part the paragraph is in. */
  rels?: ReadonlyMap<string, RelEntry>;
  /** Fields still open from earlier paragraphs of the part, innermost last. */
  fields?: OpenField[];
  /**
   * Import `PAGE` fields as live page numbers. Only for headers and footers:
   * the editor counts pages nowhere else, so the body keeps the cached text.
   */
  livePageNumbers?: boolean;
  /** Style of the innermost table around the paragraph. */
  tableStyleId?: string;
  /** Mark page and column breaks with their characters; else they are line breaks. */
  pageBreaks?: boolean;
  notes?: DocxNotes;
  /** Number of the note the paragraph is in. */
  noteLabel?: string;
  /** Size of the page the part is laid out on. */
  page?: PageSize;
  geometry?: ParagraphGeometry;
}

/**
 * The character of a `w:sym`, and the symbol font to draw it in where it has
 * no Unicode counterpart.
 */
function symbolChar(el: Element): { text: string; font?: string } {
  const code = parseInt(wAttr(el, 'char') ?? '', 16);
  if (!(code >= 0x20 && code <= 0xffff) || (code >= 0xd800 && code <= 0xdfff)) return { text: '' };
  const font = wAttr(el, 'font') ?? undefined;
  const table = symbolTableOf(font);
  if (!table) return { text: String.fromCharCode(code) };
  // Symbol fonts keep their characters at U+F000 + code; both spellings occur.
  const stored = String.fromCharCode(code <= 0xff ? 0xf000 + code : code);
  const text = mapSymbolChars(stored, table);
  return text === stored ? { text, font } : { text };
}

function autoSpacingOf(spacing: Element | null): { before: boolean; after: boolean } {
  const on = (side: string) => ['1', 'true', 'on'].includes(wAttr(spacing, `${side}Autospacing`) ?? '');
  return { before: on('before'), after: on('after') };
}

/**
 * Parse a <w:p> element into inlines and block metadata.
 */
export function parseParagraph(
  pEl: Element,
  ctx: ParagraphContext = { styles: new DocxStyles({}) },
): {
  inlines: Inline[];
  styleId?: string;
  contextualSpacing: boolean;
  /** Sides whose space Word sets itself (`w:beforeAutospacing`). */
  autoSpacing: { before: boolean; after: boolean };
  numberingRef?: NumberingRef;
  blockStyle: BlockStyle;
  blockType: string;
  headingLevel?: number;
  imageRefs: ImageRef[];
  /** Nothing of the paragraph shows, its mark included. */
  hidden: boolean;
  pageBreakBefore: boolean;
  followsGrid: boolean;
  /** `w:txbxContent` of the text boxes anchored in the paragraph. */
  textBoxes: Element[];
} {
  const imageRefs: ImageRef[] = [];
  const textBoxes: Element[] = [];
  const { styles, numbering, rels } = ctx;
  const pPr = firstDirectChildNS(pEl, 'pPr');
  const resolved = styles.paragraph(pPr, ctx.tableStyleId, (ref) => numbering?.levelProperties(ref) ?? null);
  const mapped = mapParagraphProperties(resolved.pPr);
  const blockType = resolved.kind?.type ?? mapped.blockType ?? 'paragraph';
  const headingLevel = resolved.kind ? resolved.kind.headingLevel : mapped.headingLevel;
  /** Named styles bring their own weight and slant; Word's answer replaces it. */
  const runStyle = (rPr: Element | null, text: string): InlineStyle => {
    const style = styles.run(resolved.runBase, rPr, text);
    if (resolved.kind && blockType !== 'paragraph') {
      style.bold ??= false;
      style.italic ??= false;
    }
    return style;
  };
  const fields = ctx.fields ?? [];
  const simplePages = new Map<Element, OpenField>();

  const inlines: Inline[] = [];
  const alignmentTabs: Element[] = [];
  if (ctx.livePageNumbers) {
    // A simple field may hold no run at all; its number still needs a place.
    for (const simple of Array.from(pEl.getElementsByTagNameNS(W, 'fldSimple'))) {
      if (!simple.getElementsByTagNameNS(W, 'r')[0]) simple.appendChild(simple.ownerDocument.createElementNS(W, 'w:r'));
    }
  }
  const runs = pEl.getElementsByTagNameNS(W, 'r');
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    // Include only runs that belong directly to this paragraph — descending
    // through inline wrappers (w:hyperlink, w:sdt/w:sdtContent, w:smartTag,
    // fields) but never through a nested block (w:p/w:tbl). getElementsByTagNameNS
    // returns descendants in document order, so a run inside an inline content
    // control keeps its position relative to the paragraph's direct-child runs.
    // Google Docs wraps most exported body text in <w:sdt>, so the earlier
    // "direct child or hyperlink only" guard dropped the majority of the text.
    const ownership = runOwnership(r, pEl);
    if (ownership === 'foreign') continue;
    const rPr = firstDirectChildNS(r, 'rPr');
    if (ownership === 'excluded' || styles.isHidden(resolved.runBase, rPr)) {
      // A deleted or hidden run can still open or close a field around text
      // that stays.
      for (const child of childElements(r)) readFieldMark(child, fields);
      continue;
    }

    // Its own text only: a text box in the run is in a script of its own.
    const ownText = childElements(r).filter((el) => el.localName === 't').map((el) => el.textContent).join('');
    const unlinked = runStyle(rPr, ownText);
    const linkedBy = linkAround(r, pEl, rels);
    /** The run's style at this point in it: a field may end halfway through. */
    const styleHere = (): InlineStyle => {
      const href = linkedBy ?? fields.reduce<string | undefined>((h, f) => (f.result ? f.href ?? h : h), undefined);
      return href ? { ...unlinked, href } : unlinked;
    };

    const simple = ctx.livePageNumbers ? simplePageField(r, pEl) : undefined;
    if (simple && !simplePages.has(simple)) simplePages.set(simple, { instr: '', result: true, page: 'waiting' });
    /** The page number field whose cached result this point of the run is. */
    const pageField = () =>
      ctx.livePageNumbers ? fields.find((f) => f.page) ?? (simple && simplePages.get(simple)) : undefined;
    const placePageNumber = (field: OpenField) => {
      // Inside the instruction of another field it is an operand, not text.
      if (field.page === 'waiting' && fields.every((f) => f.result)) {
        inlines.push({ text: '#', style: { ...styleHere(), pageNumber: true } });
      }
      field.page = 'placed';
    };

    // Walk direct children in document order so that a run like
    // "A<w:tab/>B<w:br/>C" produces "A\tB\nC" rather than collapsing all
    // text into "ABC\t\n".
    let text = '';
    const flush = (own?: InlineStyle) => {
      if (!text) return;
      const style = { ...styleHere(), ...own };
      // Word splits runs at every edit; one style is one inline here.
      const prev = inlines[inlines.length - 1];
      if (prev && !isStructuralInline(prev) && inlineStylesEqual(prev.style, style)) prev.text += text;
      else inlines.push({ text, style });
      text = '';
    };
    for (let j = 0; j < r.childNodes.length; j++) {
      const child = r.childNodes[j];
      if (child.nodeType !== 1) continue;
      const childEl = child as Element;
      if (['drawing', 'pict', 'object', 'AlternateContent'].includes(childEl.localName)) {
        for (const drawn of drawingsIn(childEl, ctx.page)) {
          if ('textBox' in drawn) {
            textBoxes.push(drawn.textBox);
            continue;
          }
          flush();
          pushPendingImage(inlines, imageRefs, drawn.image, styleHere());
        }
        continue;
      }
      if (childEl.namespaceURI !== W) continue;
      const local = childEl.localName;
      const page = pageField();
      if (page && ['t', 'tab', 'ptab', 'br', 'cr', 'noBreakHyphen', 'sym'].includes(local)) {
        flush();
        placePageNumber(page);
      } else if (local === 't') {
        text += childEl.textContent || '';
      } else if (local === 'tab') {
        text += '\t';
      } else if (local === 'ptab') {
        text += '\t';
        alignmentTabs.push(childEl);
      } else if (local === 'br') {
        const type = ctx.pageBreaks ? wAttr(childEl, 'type') : null;
        text += type === 'page' ? PAGE_BREAK_CHAR : type === 'column' ? COLUMN_BREAK_CHAR : '\n';
      } else if (local === 'cr') {
        text += '\n';
      } else if (local === 'noBreakHyphen') {
        text += '\u2011';
      } else if (local === 'sym') {
        const { text: char, font } = symbolChar(childEl);
        if (font) flush();
        text += char;
        if (font) flush({ fontFamily: font });
      } else if (local === 'footnoteReference' || local === 'endnoteReference') {
        flush();
        const note = ctx.notes?.refer(childEl, ctx.noteLabel !== undefined) ?? '';
        text = typeof note === 'string' ? note : FOOTNOTE_TEXT;
        flush({ superscript: true, subscript: undefined, ...(typeof note !== 'string' && note) });
      } else if (local === 'footnoteRef' || local === 'endnoteRef') {
        flush();
        text = ctx.noteLabel ?? '';
        flush({ superscript: true, subscript: undefined });
      } else if (local === 'fldChar' || local === 'instrText') {
        flush();
        const open = fields[fields.length - 1];
        readFieldMark(childEl, fields);
        // A field that ends without a cached result shows its number all the same.
        if (ctx.livePageNumbers && open && !fields.includes(open) && open.page !== 'placed' && isPageField(open.instr)) {
          placePageNumber({ ...open, page: 'waiting' });
        }
      }
    }
    flush();
    if (simple) {
      const inside = simple.getElementsByTagNameNS(W, 'r');
      if (inside[inside.length - 1] === r) placePageNumber(simplePages.get(simple)!);
    }
  }

  // Ensure at least one inline (empty paragraphs)
  const mark = pPr && firstDirectChildNS(pPr, 'rPr');
  const hidden = inlines.length === 0 && styles.isHidden(resolved.runBase, mark);
  const markStyle = runStyle(mark, '');
  // The paragraph mark sizes an empty line.
  if (inlines.length === 0) inlines.push({ text: '', style: markStyle });

  const geometry = ctx.geometry ?? DEFAULT_GEOMETRY;
  resolveRelativeLengths(resolved.pPr, geometry, inlines[0].style, styles);
  const { blockStyle } = mapParagraphProperties(resolved.pPr);
  Object.assign(blockStyle, tabStyle(resolved.pPr, inlines, alignmentTabs, geometry, resolved.numbering !== undefined));
  const markFontSize = styles.isHidden(resolved.runBase, mark) ? undefined : shownMarkSize(inlines, markStyle);
  if (markFontSize !== undefined) blockStyle.markFontSize = markFontSize;

  return {
    inlines,
    blockStyle,
    blockType,
    headingLevel,
    imageRefs,
    hidden,
    pageBreakBefore: isOn(childNamed(resolved.pPr, 'pageBreakBefore')),
    followsGrid: followsGrid(resolved.pPr),
    textBoxes,
    styleId: resolved.styleId,
    contextualSpacing: isOn(childNamed(resolved.pPr, 'contextualSpacing')),
    autoSpacing: autoSpacingOf(childNamed(resolved.pPr, 'spacing')),
    numberingRef: resolved.numbering,
  };
}

/**
 * Parse <w:sectPr> into PageSetup.
 */
/**
 * A `<w:sectPr>` measurement, in px, or `undefined` when the attribute is
 * absent or is not a usable length.
 *
 * A `.docx` is an untrusted file: `parseInt` answers `NaN` for anything
 * non-numeric and returns negatives verbatim, and the setup parsed here goes
 * straight into `setDocument`, which writes `root.pageSetup` for every
 * collaborator. `NaN` or a negative page size makes a content box no layout
 * pass can consume, so a value that is not a finite length is dropped in
 * favour of the caller's default rather than carried into the document.
 *
 * `allowZero` separates the two kinds: a page dimension of 0 is as broken as
 * a negative one, while a margin of 0 is a legitimate edge-to-edge layout.
 */
function sectPrLengthPx(
  el: Element,
  name: string,
  allowZero: boolean,
): number | undefined {
  const raw = el.getAttributeNS(W, name) || el.getAttribute(`w:${name}`);
  if (!raw) return undefined;
  const twips = parseInt(raw, 10);
  if (!Number.isFinite(twips)) return undefined;
  const px = Math.round(twipsToPx(twips));
  if (!Number.isFinite(px)) return undefined;
  return allowZero ? (px >= 0 ? px : undefined) : px > 0 ? px : undefined;
}

export function parsePageSetup(sectPr: Element): PageSetup {
  const pgSz = sectPr.getElementsByTagNameNS(W, 'pgSz')[0];
  const pgMar = sectPr.getElementsByTagNameNS(W, 'pgMar')[0];

  let width = 816; // Letter default
  let height = 1056;
  let orientation: 'portrait' | 'landscape' = 'portrait';

  if (pgSz) {
    const w = sectPrLengthPx(pgSz, 'w', false);
    const h = sectPrLengthPx(pgSz, 'h', false);
    const orient = pgSz.getAttributeNS(W, 'orient') || pgSz.getAttribute('w:orient');
    if (w !== undefined) width = w;
    if (h !== undefined) height = h;
    if (orient === 'landscape') orientation = 'landscape';
  }

  const margins: PageMargins = { top: 96, bottom: 96, left: 96, right: 96 };
  if (pgMar) {
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      const value = sectPrLengthPx(pgMar, side, true);
      if (value !== undefined) margins[side] = value;
    }
  }

  // Word stores the size of the page as turned, the model that of the paper.
  const paperSize: PaperSize = orientation === 'landscape'
    ? { name: 'Custom', width: height, height: width }
    : { name: 'Custom', width, height };

  // Word permits margins that exceed the page (they simply produce an empty
  // document); the layout engine does not. Route the parsed geometry through
  // the shared resolver so an import can never plant a closed content box —
  // the same clamp a hostile CRDT write meets on read.
  return resolvePageSetup({ paperSize, orientation, margins });
}

/**
 * Distance of the header and footer from the page edge, in px. A missing or
 * unusable value, or one that is off the page, gives the default.
 */
export function parseHeaderFooterDistance(
  sectPr: Element | undefined,
  setup: PageSetup | undefined,
): { header: number; footer: number } {
  const pgMar = childNamed(sectPr, 'pgMar');
  const { height } = getEffectiveDimensions(resolvePageSetup(setup));
  const distance = (name: string) => {
    const px = pgMar ? sectPrLengthPx(pgMar, name, true) : undefined;
    return px !== undefined && px < height ? px : DEFAULT_HEADER_MARGIN_FROM_EDGE;
  };
  return { header: distance('header'), footer: distance('footer') };
}
