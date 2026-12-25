import type { Inline, InlineStyle, BlockStyle, PageSetup, PageMargins, PaperSize } from '../model/types.js';
import { inlineStylesEqual, isStructuralInline, resolvePageSetup } from '../model/types.js';
import { mapParagraphProperties } from './docx-style-map.js';
import type { DocxNumbering } from './docx-numbering.js';
import { DocxStyles, type NumberingRef } from './docx-styles.js';
import { childElements, childNamed, isOn, wAttr } from './docx-xml.js';
import { externalHref, hyperlinkFieldTarget } from './docx-links.js';
import { twipsToPx, pointsToEmus, pxToEmus } from './units.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const V = 'urn:schemas-microsoft-com:vml';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** An image placement parsed from a run: rId + EMU extent (0 = natural size). */
type ImageRef = { rId: string; cx: number; cy: number };

/**
 * Convert a VML CSS length (e.g. "108pt", "2in", "3cm", "96px") to EMUs.
 * A bare number defaults to points, matching VML's implicit unit. Unknown
 * or unparseable values yield 0 so the natural image size is used instead.
 */
function vmlLengthToEmus(raw: string | undefined): number {
  if (!raw) return 0;
  const m = /^([0-9.]+)\s*(pt|in|cm|mm|px)?$/i.exec(raw.trim());
  if (!m) return 0;
  const value = parseFloat(m[1]);
  switch ((m[2] || 'pt').toLowerCase()) {
    case 'in':
      return Math.round(value * 914400);
    case 'cm':
      return Math.round(value * 360000);
    case 'mm':
      return Math.round(value * 36000);
    case 'px':
      return pxToEmus(value);
    default:
      return pointsToEmus(value);
  }
}

/**
 * Parse a legacy VML shape's CSS `style` attribute into an EMU extent so it
 * shares the DrawingML `<wp:extent>` contract downstream (e.g.
 * "width:108pt;height:155.25pt").
 */
function parseVmlExtent(styleAttr: string | null): { cx: number; cy: number } {
  if (!styleAttr) return { cx: 0, cy: 0 };
  const w = /(?:^|;)\s*width:\s*([^;]+)/i.exec(styleAttr);
  const h = /(?:^|;)\s*height:\s*([^;]+)/i.exec(styleAttr);
  return { cx: vmlLengthToEmus(w?.[1]), cy: vmlLengthToEmus(h?.[1]) };
}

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
  rId: string,
  cx: number,
  cy: number,
  style: InlineStyle,
): void {
  imageRefs.push({ rId, cx, cy });
  inlines.push({
    text: '\uFFFC',
    style: { ...style, image: { src: `__pending__:${rId}`, width: 0, height: 0 } },
  });
}

/**
 * Import a legacy VML inline image from a `<w:pict>`. Returns true when an
 * image inline was emitted (so the caller may skip the run's text). Returns
 * false when the pict is not an embedded inline image — no `<v:imagedata>`,
 * an empty rId, or a floating/absolutely-positioned shape (watermark,
 * behind-text). This mirrors the DrawingML path, which imports only
 * `<wp:inline>` and skips floating `<wp:anchor>` shapes; returning false lets
 * the caller preserve any sibling text such non-image picts may carry.
 */
function tryImportVmlImage(
  pict: Element,
  styleAt: (el: Element) => InlineStyle,
  inlines: Inline[],
  imageRefs: ImageRef[],
): boolean {
  const imagedata = pict.getElementsByTagNameNS(V, 'imagedata')[0];
  if (!imagedata) return false;
  const rId = imagedata.getAttributeNS(R_NS, 'id') || imagedata.getAttribute('r:id') || '';
  if (!rId) return false;
  const styleAttr = imagedata.parentElement?.getAttribute('style') ?? null;
  // Skip floating shapes to match the DrawingML inline-only behavior.
  if (styleAttr && /position:\s*absolute/i.test(styleAttr)) return false;
  const { cx, cy } = parseVmlExtent(styleAttr);
  pushPendingImage(inlines, imageRefs, rId, cx, cy, styleAt(pict));
  return true;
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
  } else if (type === 'end') fields.pop();
}

/** Ids of the pictures a part still shows, leaving out tracked deletions. */
export function liveImageIds(root: Element): Set<string> {
  const ids = new Set<string>();
  const collect = (els: HTMLCollectionOf<Element>, attr: string) => {
    for (let i = 0; i < els.length; i++) {
      let node: Element | null = els[i];
      while (node && !(node.namespaceURI === W && EXCLUDED_RUN_ANCESTORS.has(node.localName))) node = node.parentElement;
      const id = els[i].getAttributeNS(R_NS, attr) || els[i].getAttribute(`r:${attr}`);
      if (!node && id) ids.add(id);
    }
  };
  collect(root.getElementsByTagNameNS(A, 'blip'), 'embed');
  collect(root.getElementsByTagNameNS(V, 'imagedata'), 'id');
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

/** What a paragraph refers to outside its own XML. */
export interface ParagraphContext {
  styles: DocxStyles;
  numbering?: DocxNumbering;
  /** Relationships of the part the paragraph is in. */
  rels?: ReadonlyMap<string, RelEntry>;
  /** Fields still open from earlier paragraphs of the part, innermost last. */
  fields?: OpenField[];
  /** Style of the innermost table around the paragraph. */
  tableStyleId?: string;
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
  numberingRef?: NumberingRef;
  blockStyle: BlockStyle;
  blockType: string;
  headingLevel?: number;
  imageRefs: ImageRef[];
} {
  const imageRefs: ImageRef[] = [];
  const { styles, numbering, rels } = ctx;
  const pPr = firstDirectChildNS(pEl, 'pPr');
  const resolved = styles.paragraph(pPr, ctx.tableStyleId, (ref) => numbering?.levelProperties(ref) ?? null);
  const mapped = mapParagraphProperties(resolved.pPr);
  const blockStyle: BlockStyle = mapped.blockStyle;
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

  const inlines: Inline[] = [];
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
    const children = childElements(r);
    let read = 0;
    /** Follow the run's field marks up to its child holding `end`, or all of them. */
    const followFields = (end?: Element) => {
      let stop: Element | null | undefined = end;
      while (stop && stop.parentNode !== r) stop = stop.parentElement;
      while (read < children.length && children[read] !== stop) readFieldMark(children[read++], fields);
    };
    if (ownership === 'excluded') {
      // A deleted run can still open or close a field around text that stays.
      followFields();
      continue;
    }

    const rPr = firstDirectChildNS(r, 'rPr');
    const unlinked = runStyle(rPr, r.textContent ?? '');
    const linkedBy = linkAround(r, pEl, rels);
    /** The run's style at this point in it: a field may end halfway through. */
    const styleHere = (): InlineStyle => {
      const href = linkedBy ?? fields.reduce<string | undefined>((h, f) => (f.result ? f.href ?? h : h), undefined);
      return href ? { ...unlinked, href } : unlinked;
    };

    const styleAt = (el: Element): InlineStyle => {
      followFields(el);
      return styleHere();
    };

    // Check for DrawingML image (<w:drawing> → <wp:inline> → <a:blip>).
    const drawing = r.getElementsByTagNameNS(W, 'drawing')[0];
    if (drawing) {
      const inlineDrawing = drawing.getElementsByTagNameNS(WP, 'inline')[0];
      if (inlineDrawing) {
        const extent = inlineDrawing.getElementsByTagNameNS(WP, 'extent')[0];
        const cx = extent ? parseInt(extent.getAttribute('cx') || '0', 10) : 0;
        const cy = extent ? parseInt(extent.getAttribute('cy') || '0', 10) : 0;

        const blip = inlineDrawing.getElementsByTagNameNS(A, 'blip')[0];
        const rId = blip?.getAttributeNS(R_NS, 'embed') || blip?.getAttribute('r:embed') || '';

        if (rId) pushPendingImage(inlines, imageRefs, rId, cx, cy, styleAt(drawing));
      }
      followFields();
      // A <w:drawing> run carries no sibling text, so always skip it.
      continue;
    }

    // Check for legacy VML image (<w:pict> → <v:shape> → <v:imagedata>).
    // Older Word / Google-Docs exports embed pictures this way instead of
    // DrawingML. Only skip the run's text when an inline image was actually
    // emitted — a <w:pict> can also be a non-image VML shape (rule, watermark)
    // that carries sibling text which must survive.
    const pict = r.getElementsByTagNameNS(W, 'pict')[0];
    if (pict && tryImportVmlImage(pict, styleAt, inlines, imageRefs)) {
      followFields();
      continue;
    }

    // Walk direct children in document order so that a run like
    // "A<w:tab/>B<w:br/>C" produces "A\tB\nC" rather than collapsing all
    // text into "ABC\t\n".
    let text = '';
    const flush = () => {
      if (!text) return;
      const style = styleHere();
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
      if (childEl.namespaceURI !== W) continue;
      const local = childEl.localName;
      if (local === 't') {
        text += childEl.textContent || '';
      } else if (local === 'tab') {
        text += '\t';
      } else if (local === 'br') {
        text += '\n';
      } else if (local === 'fldChar' || local === 'instrText') {
        flush();
        readFieldMark(childEl, fields);
      }
    }
    flush();
  }

  // Ensure at least one inline (empty paragraphs)
  if (inlines.length === 0) {
    // The paragraph mark sizes an empty line.
    inlines.push({ text: '', style: runStyle(pPr && firstDirectChildNS(pPr, 'rPr'), '') });
  }

  return {
    inlines,
    blockStyle,
    blockType,
    headingLevel,
    imageRefs,
    styleId: resolved.styleId,
    contextualSpacing: isOn(childNamed(resolved.pPr, 'contextualSpacing')),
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

  const paperSize: PaperSize = { name: 'Custom', width, height };

  // Word permits margins that exceed the page (they simply produce an empty
  // document); the layout engine does not. Route the parsed geometry through
  // the shared resolver so an import can never plant a closed content box —
  // the same clamp a hostile CRDT write meets on read.
  return resolvePageSetup({ paperSize, orientation, margins });
}
