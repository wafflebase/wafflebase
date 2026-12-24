import type { AnimCategory, AnimDirection, AnimEffect, ObjectAnimation } from '../model/element';

/**
 * PowerPoint's animation presets (`<p:cTn presetClass presetID presetSubtype>`)
 * and what the engine does with each.
 *
 * `ObjectAnimation.effect` is a closed list older clients switch over, so a
 * preset the list has no word for is stored as the nearest effect *plus* its
 * `pptxPreset`. A client that knows the preset plays it; an older one plays the
 * nearest effect.
 */
export type PresetRef = NonNullable<ObjectAnimation['pptxPreset']>;

/** How a preset moves. `'effect'` ⇒ as the plain effect does. */
export type PresetMotion = 'effect' | 'fly' | 'wipe' | 'split' | 'float' | 'spin' | 'path' | 'none';

export interface PresetInfo {
  category: AnimCategory;
  /** The nearest effect of the closed list. */
  effect: AnimEffect;
  direction?: AnimDirection;
  motion: PresetMotion;
  /** The effect only stands in for what PowerPoint plays. */
  approximate?: true;
  /** No idea what it does; it shows, hides or leaves its target alone. */
  unknown?: true;
}

/** The sides a subtype names: an effect may come from a corner. */
export const SIDE = { top: 1, right: 2, bottom: 4, left: 8 } as const;

const SIDE_TO_DIRECTION = new Map<number, AnimDirection>([
  [SIDE.top, 'up'],
  [SIDE.right, 'right'],
  [SIDE.bottom, 'down'],
  [SIDE.left, 'left'],
]);

/** `AnimDirection` names the side an effect comes from, as a subtype does. */
const DIRECTION_TO_SIDE = new Map<string, number>(
  [...SIDE_TO_DIRECTION].map(([side, direction]) => [direction, side]),
);

type InOut = [entrance: AnimEffect, exit: AnimEffect];
const FADE: InOut = ['fadeIn', 'fadeOut'];

/** Entrance and exit presets share their numbers. */
const IN_OUT = new Map<number, { effect: InOut; motion?: PresetMotion; approximate?: true }>([
  [1, { effect: ['appear', 'disappear'] }],
  [2, { effect: ['flyIn', 'flyOut'], motion: 'fly' }],
  [7, { effect: ['flyIn', 'flyOut'], motion: 'fly' }], // crawl: a slow fly
  [10, { effect: FADE }],
  [16, { effect: FADE, motion: 'split' }],
  [22, { effect: FADE, motion: 'wipe' }],
  [23, { effect: ['zoomIn', 'zoomOut'] }],
  [42, { effect: FADE, motion: 'float' }], // from / to below
  [47, { effect: FADE, motion: 'float' }], // from / to above
  [53, { effect: ['zoomIn', 'zoomOut'] }],
  // Blinds, box, checkerboard, circle, diamond, dissolve, peek, plus, random
  // bars, strips, wedge, wheel, grow & turn, rise up, swivel, expand.
  ...[3, 4, 5, 6, 8, 9, 12, 13, 14, 18, 20, 21, 31, 37, 45, 55].map(
    (id) => [id, { effect: FADE, approximate: true }] as [number, { effect: InOut; approximate: true }],
  ),
]);

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

export function presetInfo({ class: cls, id, subtype }: PresetRef): PresetInfo {
  if (cls === 'entr' || cls === 'exit') {
    const category = cls === 'entr' ? 'entrance' : 'exit';
    const pick = (effects: InOut): AnimEffect => effects[cls === 'entr' ? 0 : 1];
    if (cls === 'entr' && id === 49) return { category, effect: 'spin', motion: 'effect' };
    const known = IN_OUT.get(id);
    if (!known) return { category, effect: pick(['appear', 'disappear']), motion: 'effect', unknown: true };
    const { effect, motion = 'effect', approximate } = known;
    const sides = isIndex(subtype) ? subtype : SIDE.left;
    return {
      category,
      effect: pick(effect),
      motion,
      ...(motion === 'fly' && {
        // A corner is stored as its upper or lower side.
        direction:
          SIDE_TO_DIRECTION.get(sides) ??
          SIDE_TO_DIRECTION.get(sides & (SIDE.top | SIDE.bottom)) ??
          ('left' as const),
      }),
      ...(approximate && { approximate }),
    };
  }
  const category = 'emphasis';
  if (cls === 'path') return { category, effect: 'pulse', motion: 'path' };
  if (cls === 'emph' && id === 6) return { category, effect: 'grow', motion: 'effect' };
  if (cls === 'emph' && id === 8) return { category, effect: 'pulse', motion: 'spin' };
  if (cls === 'emph' && id === 26) return { category, effect: 'pulse', motion: 'effect' };
  return { category, effect: 'pulse', motion: 'none', unknown: true };
}

/** The preset an effect without a `pptxPreset` is. */
const EFFECT_PRESETS = new Map<string, PresetRef>([
  ['appear', { class: 'entr', id: 1 }],
  ['flyIn', { class: 'entr', id: 2 }],
  ['spin', { class: 'entr', id: 49 }],
  ['fadeIn', { class: 'entr', id: 10 }],
  ['zoomIn', { class: 'entr', id: 23 }],
  ['disappear', { class: 'exit', id: 1 }],
  ['flyOut', { class: 'exit', id: 2 }],
  ['fadeOut', { class: 'exit', id: 10 }],
  ['zoomOut', { class: 'exit', id: 23 }],
  ['grow', { class: 'emph', id: 6 }],
  ['pulse', { class: 'emph', id: 26 }],
]);

export function effectPreset(
  effect: string,
  direction: string | undefined,
): (PresetInfo & { ref: PresetRef }) | undefined {
  const preset = EFFECT_PRESETS.get(effect);
  if (!preset) return undefined;
  const fly = preset.id === 2;
  const ref = fly
    ? { ...preset, subtype: DIRECTION_TO_SIDE.get(direction ?? 'left') ?? SIDE.left }
    : preset;
  return { ...presetInfo(ref), ref };
}

/**
 * The preset `anim` still is, checked. `undefined` when it has none, or when a
 * client that knows nothing of presets has since picked another effect or
 * direction. Importers used to store every preset they could not play as
 * `appear`, so that effect does not contradict one.
 */
export function animationPreset(
  anim: Pick<ObjectAnimation, 'effect' | 'direction' | 'pptxPreset'>,
): (PresetInfo & { ref: PresetRef }) | undefined {
  const raw = anim.pptxPreset as unknown as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw.class !== 'string' || !isIndex(raw.id)) return undefined;
  const ref: PresetRef = {
    class: raw.class,
    id: raw.id,
    ...(isIndex(raw.subtype) && { subtype: raw.subtype }),
    ...(typeof raw.filter === 'string' && { filter: raw.filter }),
  };
  const info = presetInfo(ref);
  if (anim.effect === 'appear') return { ...info, ref };
  if (anim.effect !== info.effect) return undefined;
  if (info.direction && anim.direction && anim.direction !== info.direction) return undefined;
  return { ...info, ref };
}

/** Wipe direction by the side it starts at (`presetSubtype`). */
const WIPE_FILTERS = new Map<number | undefined, string>([
  [SIDE.top, 'wipe(up)'],
  [SIDE.right, 'wipe(right)'],
  [SIDE.bottom, 'wipe(down)'],
  [SIDE.left, 'wipe(left)'],
]);
const SPLIT_FILTERS = new Map<number | undefined, string>([
  [21, 'barn(inVertical)'],
  [26, 'barn(inHorizontal)'],
  [37, 'barn(outVertical)'],
  [42, 'barn(outHorizontal)'],
]);

/** The `<p:animEffect>` filter of an entrance or exit the engine plays by itself. */
export function presetFilter({ id, subtype }: PresetRef): string | undefined {
  if (id === 10) return 'fade';
  if (id === 22) return WIPE_FILTERS.get(subtype) ?? 'wipe(left)';
  return id === 16 ? (SPLIT_FILTERS.get(subtype) ?? 'barn(inVertical)') : undefined;
}
