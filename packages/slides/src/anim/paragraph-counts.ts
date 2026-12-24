import type { Block } from '@wafflebase/docs';
import type { Element } from '../model/element';
import type { Slide } from '../model/presentation';
import { flattenElements } from '../model/group';
import { paragraphText, textUnits, type TextUnit } from '../model/text-units';

const blocksOf = (el: Element): Block[] | undefined =>
  el.type === 'text' ? el.data.blocks : el.type === 'shape' ? el.data.text?.blocks : undefined;

/**
 * Map each text-bearing element id to its paragraph (block) count.
 * Flattens group children so nested text elements are included.
 *
 * - TextElement: counts `data.blocks.length`
 * - ShapeElement with `data.text`: counts `data.text.blocks.length`
 * - Other element types: not text-bearing, skipped (not added to map)
 *
 * A max(1, count) guard ensures an empty text box yields at least 1.
 */
export function buildParagraphCounts(slide: Slide): Map<string, number> {
  const result = new Map<string, number>();
  for (const el of flattenElements(slide.elements)) {
    const blocks = blocksOf(el);
    if (blocks) result.set(el.id, Math.max(1, blocks.length));
  }
  return result;
}

/** How many words or letters each paragraph of an element has. */
export type UnitCounter = (elementId: string, by: TextUnit) => readonly number[] | undefined;

export function buildUnitCounter(slide: Slide): UnitCounter {
  const elements = new Map(flattenElements(slide.elements).map((el) => [el.id, el]));
  return (id, by) => {
    const el = elements.get(id);
    return el && blocksOf(el)?.map((b) => textUnits(paragraphText(b), by).length);
  };
}
