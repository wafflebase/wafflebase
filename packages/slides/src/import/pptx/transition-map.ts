import type { SlideTransition } from '../../model/presentation';
import {
  isPlainTransition,
  transitionEffectOf,
  transitionEffectText,
  type TransitionEffect,
} from '../../anim/transition-effects';
import type { ImportReport } from './report';
import { soundOf } from './sounds';
import { attr, attrBool, attrInt, child, children } from './xml';

/** OOXML `spd` attribute → milliseconds. Absent defaults to `med` (500 ms). */
const SPD_MS = new Map<string, number>([
  ['slow', 1000],
  ['med', 500],
  ['fast', 250],
]);

const effectElement = (el: Element): Element | undefined =>
  // `<p:sndAc>` and `<p:extLst>` may stand without an effect.
  children(el).find((c) => c.localName !== 'sndAc' && c.localName !== 'extLst');

function effectOf(el: Element | undefined): TransitionEffect | undefined {
  // Not an OOXML name; our own exports used it.
  const name = el?.localName === 'cube' ? 'prism' : el?.localName;
  return name === undefined ? undefined : transitionEffectOf(name, (key) => attr(el!, key));
}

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
  const known = variants.find((el) => effectOf(effectElement(el)));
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
  const written = effectElement(el);
  const effect = effectOf(written);
  if (written && (!effect || effect.approximate)) report.transitionsApproximated += 1;
  const sound = child(el, 'sndAc');
  const start = sound && child(sound, 'stSnd');
  const played = start ? soundOf(child(start, 'snd') ?? start, report) : sound && child(sound, 'endSnd') ? 'stop' : undefined;

  const result: SlideTransition = {
    type: effect?.type ?? (written ? 'fade' : 'none'),
    durationMs: SPD_MS.get(attr(el, 'spd') ?? 'med') ?? 500,
  };
  if (effect?.direction) result.direction = effect.direction;
  if (effect && !isPlainTransition(effect)) result.effect = transitionEffectText(effect);
  const after = attrInt(el, 'advTm');
  if (after !== undefined && after >= 0) result.advanceAfterMs = after;
  if (played) result.sound = played;
  if (played && start && attrBool(start, 'loop')) result.soundLoop = true;
  if (attrBool(el, 'advClick') === false) result.advanceOnClick = false;
  return result;
}
