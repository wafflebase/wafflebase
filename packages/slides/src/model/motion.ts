import { slideTriggers, type Slide, type SlideAnimation, type SlideTrigger } from './presentation';

/** What of a slide names its elements by id: kept in step when those change. */
export interface SlideMotion {
  animations?: SlideAnimation[];
  triggers?: SlideTrigger[];
}

/** The motion of `slide` as told by `rename`, without what that returns nothing for. */
function mapMotion(slide: SlideMotion, rename: (elementId: string) => string | undefined): SlideMotion {
  const map = (list: readonly SlideAnimation[]): SlideAnimation[] =>
    list.flatMap((a) => {
      const elementId = rename(a.elementId);
      return elementId === undefined ? [] : [{ ...a, elementId }];
    });
  const animations = map(Array.isArray(slide.animations) ? slide.animations : []);
  const triggers = slideTriggers(slide as Pick<Slide, 'triggers'>).flatMap((t) => {
    const elementId = rename(t.elementId);
    const own = map(t.animations);
    return elementId === undefined || own.length === 0 ? [] : [{ elementId, animations: own }];
  });
  return { ...(animations.length > 0 && { animations }), ...(triggers.length > 0 && { triggers }) };
}

/** For a copy whose elements have the ids of `idMap`. */
export const remapMotion = (slide: SlideMotion, idMap: ReadonlyMap<string, string>): SlideMotion =>
  mapMotion(slide, (id) => idMap.get(id) ?? id);

/** For a slide that has lost the elements `removed` tells of. */
export const pruneMotion = (slide: SlideMotion, removed: (elementId: string) => boolean): SlideMotion =>
  mapMotion(slide, (id) => (removed(id) ? undefined : id));
