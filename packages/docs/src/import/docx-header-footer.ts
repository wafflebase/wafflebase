/** Which header and footer parts of a DOCX the document gets, and frames in them. */
import { REGION_KEYS, type RegionKey, type RegionSide } from '../model/page-regions.js';
import type { Block } from '../model/types.js';
import { MIRRORED_ALIGN } from '../view/layout.js';
import { childElements, childNamed, isOn, wAttr, W } from './docx-xml.js';

const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Relationship id per region; `null` where Word shows an empty one. */
export type ActiveRegionIds = Partial<Record<RegionKey, string | null>>;

/**
 * Relationship ids of the headers and footers to import.
 *
 * Word has up to three of each per section; the model has one set for the
 * whole document. The default and even parts are the ones the most text of the
 * body is laid out under if sections differ. The first page gets what the first
 * section shows there, if that is something else. A section inherits each
 * reference it leaves out from the section before it. A first-page part of a
 * later section stands in where nothing else would be shown.
 */
export function activeHeaderFooterIds(blocks: Iterable<Element>, evenAndOdd: boolean): ActiveRegionIds {
  /** Reference in effect, and text seen under each id, per kind such as `headerReference first`. */
  const current = new Map<string, string>();
  const seen = new Map<string, Map<string, number>>();
  /** What page one shows; unset until the first section is over. */
  let pageOne: { titlePage: boolean; header: string | null; footer: string | null } | undefined;
  let text = 0;
  const endSection = (sectPr: Element | null) => {
    for (const el of childElements(sectPr)) {
      if (el.localName !== 'headerReference' && el.localName !== 'footerReference') continue;
      const id = el.getAttributeNS(R_NS, 'id') || el.getAttribute('r:id');
      if (id) current.set(`${el.localName} ${wAttr(el, 'type') ?? 'default'}`, id);
    }
    const titlePage = isOn(childNamed(sectPr, 'titlePg'));
    const shown = (side: RegionSide) => current.get(`${side}Reference ${titlePage ? 'first' : 'default'}`) ?? null;
    pageOne ??= { titlePage, header: shown('header'), footer: shown('footer') };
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

  const pick = (kind: string): string | null => {
    let best: [string, number] | undefined;
    for (const entry of seen.get(kind) ?? []) if (!best || entry[1] >= best[1]) best = entry;
    return best?.[0] ?? null;
  };
  const ids: ActiveRegionIds = {};
  const [defaults, firsts, evens] = [0, 2, 4].map((i) => REGION_KEYS.slice(i, i + 2));
  (['header', 'footer'] as const).forEach((side, i) => {
    const usual = pick(`${side}Reference default`)
      ?? (pageOne?.titlePage ? null : pick(`${side}Reference first`));
    const first = pageOne?.[side] ?? null;
    const even = evenAndOdd ? pick(`${side}Reference even`) : usual;
    if (usual) ids[defaults[i]] = usual;
    if (first !== usual) ids[firsts[i]] = first;
    if (even !== usual) ids[evens[i]] = even;
  });
  return ids;
}

/**
 * Where a paragraph in a frame (`w:framePr`) of a header or footer stands,
 * `undefined` if it is in none or in one placed by its distance.
 */
export function frameAlignment(p: Element, evenPages: boolean): 'left' | 'center' | 'right' | undefined {
  const frame = childNamed(childNamed(p, 'pPr'), 'framePr');
  switch (frame && wAttr(frame, 'xAlign')) {
    case 'left': return 'left';
    case 'center': return 'center';
    case 'right': return 'right';
    case 'inside': return evenPages ? 'right' : 'left';
    case 'outside': return evenPages ? 'left' : 'right';
    default: return undefined;
  }
}

/**
 * Align the framed blocks, and give each the line of the paragraph it stands
 * beside: in Word a frame has no line of its own. Only where that paragraph is
 * empty, as it is around most page numbers; next to text the frame keeps a line.
 */
export function placeFrames(blocks: Block[], frames: ReadonlyMap<Block, 'left' | 'center' | 'right'>): Block[] {
  if (frames.size === 0) return blocks;
  return blocks.filter((block, i) => {
    const alignment = frames.get(block);
    if (alignment) {
      block.style.alignment = block.style.rtl ? MIRRORED_ALIGN[alignment] : alignment;
      return true;
    }
    const empty = block.type === 'paragraph' && block.inlines.every((inline) => inline.text === '');
    return !(empty && i > 0 && frames.has(blocks[i - 1]));
  });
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
