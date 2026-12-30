/** The paper and margins of each section; a section starts at a block that asks for them. */
import { getEffectiveDimensions, type Block, type PageMargins, type PageSetup } from '../model/types.js';

/** Share of the page a header and footer together, or the side margins, must leave the text. */
export const MIN_BODY_SHARE = 0.25;

type PageStyle = Pick<Block['style'], 'pageTop' | 'pageBottom' | 'pageOrientation' | 'pageLeft' | 'pageRight'>;

/** Page margins a block asks for. */
export type OwnMargins = Pick<PageMargins, 'top' | 'bottom'>;

/** Two margins of a page this long, if it could have them. */
function usable(a: number | undefined, b: number | undefined, size: number): [number, number] | undefined {
  const valid = (px: number | undefined): px is number => px !== undefined && Number.isFinite(px) && px >= 0;
  return valid(a) && valid(b) && a + b <= size * (1 - MIN_BODY_SHARE) ? [a, b] : undefined;
}

/** The page margins that start with `block`; `undefined` for none, or none a page could have. */
export function ownMargins({ style }: { style: Pick<PageStyle, 'pageTop' | 'pageBottom'> }, pageHeight: number): OwnMargins | undefined {
  const own = usable(style.pageTop, style.pageBottom, pageHeight);
  return own && { top: own[0], bottom: own[1] };
}

/**
 * The page setup of the section `block` starts, which is on a page of its own;
 * `undefined` when it starts none, or one whose paper has no room for text.
 */
export function sectionSetup({ style }: { style: PageStyle }, document: PageSetup): PageSetup | undefined {
  if (!style?.pageOrientation) return undefined;
  const { paperSize, margins } = document;
  // Of the page as it lies, whatever way round the size is stored.
  const turned = (paperSize.width > paperSize.height) !== (style.pageOrientation === 'landscape');
  const setup: PageSetup = { ...document, orientation: turned ? 'landscape' : 'portrait' };
  const { width, height } = getEffectiveDimensions(setup);
  const sides = usable(style.pageLeft, style.pageRight, width) ?? usable(margins.left, margins.right, width);
  const ends = usable(style.pageTop, style.pageBottom, height) ?? usable(margins.top, margins.bottom, height);
  if (!sides || !ends) return undefined;
  return { ...setup, margins: { left: sides[0], right: sides[1], top: ends[0], bottom: ends[1] } };
}

/** The page setup from `block` on, after a section with `current`: that same object when nothing changes. */
export function nextSetup(block: { style: PageStyle }, document: PageSetup, current: PageSetup): PageSetup {
  const section = sectionSetup(block, document);
  if (section) return section;
  const own = block.style && ownMargins(block, getEffectiveDimensions(current).height);
  return own ? { ...current, margins: { ...current.margins, ...own } } : current;
}

/** Width between the side margins. */
export function textWidth(setup: PageSetup): number {
  return getEffectiveDimensions(setup).width - setup.margins.left - setup.margins.right;
}

/** The width to lay the blocks of the body out in: one, or one for each when sections turn the paper. */
export function contentWidths(blocks: readonly Block[], setup: PageSetup): number | number[] {
  let width = textWidth(setup);
  if (!blocks.some((block) => sectionSetup(block, setup))) return width;
  return blocks.map((block) => {
    const section = sectionSetup(block, setup);
    if (section) width = textWidth(section);
    return width;
  });
}
