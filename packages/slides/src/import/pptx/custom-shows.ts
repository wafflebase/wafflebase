import type { CustomShow } from '../../model/links';
import { resolveRelsTarget, type PptxRel } from './rels';
import { attr, children, descendant, NS } from './xml';

/** `<p:custShowLst>`: slides are named after their parts, as `parseSlide` does. */
export function parseCustomShows(presentation: Document, rels: ReadonlyMap<string, PptxRel>): CustomShow[] {
  const list = descendant(presentation, 'custShowLst');
  return (list ? children(list, 'custShow') : []).flatMap((show) => {
    const id = attr(show, 'id');
    if (!id) return [];
    const slides = children(show, 'sldLst').flatMap((l) => children(l, 'sld'));
    const slideIds = slides.flatMap((sld) => {
      const rel = rels.get(sld.getAttributeNS(NS.R, 'id') || sld.getAttribute('r:id') || '');
      return rel?.type === 'slide' ? [resolveRelsTarget('ppt/presentation.xml', rel.target)] : [];
    });
    return [{ id, name: attr(show, 'name') ?? '', slideIds }];
  });
}
