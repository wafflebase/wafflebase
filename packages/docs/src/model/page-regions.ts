/** Headers and footers: which one a page shows, and where the stored tree holds each. */
import type { Document, HeaderFooter } from './types.js';

/**
 * Every header and footer a document can have. The first page and the even
 * pages show their own one where it is set, and `header` / `footer` otherwise.
 */
export const REGION_KEYS = [
  'header', 'footer', 'firstHeader', 'firstFooter', 'evenHeader', 'evenFooter',
] as const;
export type RegionKey = (typeof REGION_KEYS)[number];
export type RegionSide = 'header' | 'footer';

type Regions = Pick<Document, RegionKey>;

/**
 * The regions stored behind the body, in tree order. The added ones come last,
 * so the paths of the body and the footer are those of a tree without them.
 */
const AFTER_BODY = REGION_KEYS.slice(1);

export function isRegionKey(value: unknown): value is RegionKey {
  return REGION_KEYS.includes(value as RegionKey);
}

/** The headers and footers `doc` has. */
export function regionsOf(doc: Regions): [RegionKey, HeaderFooter][] {
  return REGION_KEYS.flatMap((key): [RegionKey, HeaderFooter][] => {
    const region = doc[key];
    return region ? [[key, region]] : [];
  });
}

export function regionSide(key: RegionKey): RegionSide {
  return key.toLowerCase().endsWith('header') ? 'header' : 'footer';
}

/** Which header or footer the page at `pageIndex` (0-based) shows, set or not. */
export function regionKeyAt(doc: Regions, side: RegionSide, pageIndex: number): RegionKey {
  const [first, even] = side === 'header'
    ? ['firstHeader', 'evenHeader'] as const
    : ['firstFooter', 'evenFooter'] as const;
  if (pageIndex === 0 && doc[first]) return first;
  return pageIndex % 2 === 1 && doc[even] ? even : side;
}

/**
 * Child index of region `key` in the stored tree, whose children are the
 * header, the body blocks, then the others. For a region the document does not
 * have, the place to insert it at.
 */
export function regionTreeIndex(doc: Regions & Pick<Document, 'blocks'>, key: RegionKey): number {
  if (key === 'header') return 0;
  const before = AFTER_BODY.slice(0, AFTER_BODY.indexOf(key)).filter((k) => doc[k]).length;
  return (doc.header ? 1 : 0) + doc.blocks.length + before;
}
