import type { Slide } from '../../model/presentation';
import type { Section } from '../../model/sections';
import { generateId } from '../../model/element';
import { attr, children, descendant } from './xml';

/**
 * The sections of `<p14:sectionLst>`, in the extension list of the presentation,
 * with their slides tagged. A section names its slides by the `id` of their
 * `<p:sldId>`; `slideBySldId` finds them.
 */
export function importSections(presentation: Document, slideBySldId: ReadonlyMap<string, Slide>): Section[] {
  const list = descendant(presentation, 'sectionLst');
  if (!list) return [];
  const taken = new Set<string>();
  return children(list, 'section').map((el) => {
    let id = attr(el, 'id') || generateId();
    while (taken.has(id)) id = generateId();
    taken.add(id);
    const slides = descendant(el, 'sldIdLst');
    for (const sldId of slides ? children(slides, 'sldId') : []) {
      const slide = slideBySldId.get(attr(sldId, 'id') ?? '');
      // [MS-PPTX]: a slide is in one section only; the first one keeps it.
      if (slide && slide.sectionId === undefined) slide.sectionId = id;
    }
    return { id, name: attr(el, 'name') ?? '' };
  });
}
