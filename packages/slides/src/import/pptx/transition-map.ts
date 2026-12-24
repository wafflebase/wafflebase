import type { AnimDirection } from '../../model/element';
import type { SlideTransition } from '../../model/presentation';
import type { ImportReport } from './report';
import { attr, attrBool, attrInt, child, children } from './xml';

/** OOXML `spd` attribute → milliseconds. Absent defaults to `med` (500 ms). */
const SPD_MS = new Map<string, number>([
  ['slow', 1000],
  ['med', 500],
  ['fast', 250],
]);

/** Effect tag → type. Any other is approximated by a fade. */
const TAG_TO_TYPE = new Map<string, SlideTransition['type']>([
  ['fade', 'fade'],
  ['dissolve', 'dissolve'],
  ['push', 'push'],
  ['pull', 'push'],
  ['cover', 'push'],
  ['wipe', 'wipe'],
  ['cut', 'none'],
  ['flip', 'flip'],
  ['prism', 'cube'],
  // Not an OOXML name; our own exports used it.
  ['cube', 'cube'],
]);
/** Only near what PowerPoint plays: the old slide, or the new one, stays put. */
const APPROXIMATE = new Set(['pull', 'cover']);

/** `dir` says which way the slide moves, `AnimDirection` where it comes from. */
const DIR_FROM = new Map<string, AnimDirection>([
  ['l', 'right'],
  ['r', 'left'],
  ['u', 'down'],
  ['d', 'up'],
]);

/**
 * A slide's transition. PowerPoint 2010+ wraps one that uses anything newer
 * than 2007, down to an exact duration, in `<mc:AlternateContent>`: the first
 * variant whose effect we know wins, so a fallback is used where it says more
 * than our own approximation would.
 */
export function slideTransition(slideEl: Element, report: ImportReport): SlideTransition | undefined {
  const plain = child(slideEl, 'transition');
  if (plain) return parseTransition(plain, report);
  const variants = children(slideEl, 'AlternateContent')
    .flatMap((alt) => children(alt))
    .flatMap((branch) => child(branch, 'transition') ?? []);
  if (variants.length === 0) return undefined;
  const known = variants.find((el) => TAG_TO_TYPE.has(children(el)[0]?.localName));
  const parsed = parseTransition(known ?? variants[0], report);
  if (!parsed) return undefined;
  if (known && known !== variants[0]) report.transitionsApproximated += 1;
  const exact = variants.map((el) => attrInt(el, 'p14:dur')).find((ms) => ms !== undefined && ms >= 0);
  return exact === undefined ? parsed : { ...parsed, durationMs: exact };
}

/**
 * Parse a `<p:transition>` into a `SlideTransition`. `undefined` when absent,
 * which the player treats as a cut.
 */
export function parseTransition(
  el: Element | undefined,
  report: ImportReport,
): SlideTransition | undefined {
  if (!el) return undefined;
  // `<p:sndAc>` and `<p:extLst>` may stand without an effect.
  const effect = children(el).find((c) => c.localName !== 'sndAc' && c.localName !== 'extLst');
  const type = effect ? TAG_TO_TYPE.get(effect.localName) : 'none';
  if (!type || APPROXIMATE.has(effect?.localName ?? '')) report.transitionsApproximated += 1;

  const result: SlideTransition = {
    type: type ?? 'fade',
    durationMs: SPD_MS.get(attr(el, 'spd') ?? 'med') ?? 500,
  };
  if (effect && (type === 'push' || type === 'wipe')) {
    // A corner is stored as its left or right side.
    const dir = attr(effect, 'dir') ?? 'l';
    const direction = DIR_FROM.get(dir) ?? DIR_FROM.get(dir[0]);
    if (direction) result.direction = direction;
    if (dir.length > 1 && !APPROXIMATE.has(effect.localName)) report.transitionsApproximated += 1;
  }
  const after = attrInt(el, 'advTm');
  if (after !== undefined && after >= 0) result.advanceAfterMs = after;
  if (attrBool(el, 'advClick') === false) result.advanceOnClick = false;
  return result;
}
