/** The mark a block carries when it starts a section (`BlockStyle.pageOrientation`). */
import type { BlockStyle } from './types.js';

export const SECTION_MARK_FIELDS = ['pageOrientation', 'pageTop', 'pageBottom', 'pageLeft', 'pageRight'] as const;

/** The fields of the mark, to spread into another style; nothing for a block that starts no section. */
export function sectionMark(style: Partial<BlockStyle>): Pick<BlockStyle, (typeof SECTION_MARK_FIELDS)[number]> {
  if (!style.pageOrientation) return {};
  return Object.fromEntries(SECTION_MARK_FIELDS.filter((field) => style[field] !== undefined).map((field) => [field, style[field]]));
}

/** `style` without the mark: one that is copied to a new block would start the section again. */
export function withoutSectionMark(style: BlockStyle): BlockStyle {
  if (!style.pageOrientation) return style;
  const rest = { ...style };
  for (const field of SECTION_MARK_FIELDS) delete rest[field];
  return rest;
}
