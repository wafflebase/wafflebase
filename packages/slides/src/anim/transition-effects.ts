/**
 * The slide transitions PowerPoint writes: `<p:transition>` (ECMA-376 19.5),
 * its `p14:` and `p15:` additions and Morph ([MS-PPTX] 2.2, 2.6 and 2.17).
 *
 * `SlideTransition.type` is a closed list older clients switch over. What it
 * has no word for goes into `SlideTransition.effect`, as `name;attribute=value`,
 * beside the nearest type. It counts only while that is still the type, so that
 * a transition picked by a client that knows nothing of it is what plays.
 */

import type { SlideTransition } from '../model/presentation';
import type { AnimDirection } from '../model/element';

export type TransitionNamespace = 'p' | 'p14' | 'p15' | 'p159';

interface Definition {
  ns: TransitionNamespace;
  type: SlideTransition['type'];
  /** Each attribute with the values it takes, its default first; `[]` ⇒ a number from 1 to 8. */
  attrs?: Readonly<Record<string, readonly string[]>>;
  /** We play something of the kind: how PowerPoint moves it is written down nowhere. */
  approximate?: true;
}

const SIDES = ['l', 'u', 'r', 'd'];
const CORNERS = ['lu', 'ru', 'ld', 'rd'];
const LEFT_RIGHT = ['l', 'r'];
const LINES = ['horz', 'vert'];
const OUT_IN = ['out', 'in'];
const FLAG = ['0', '1'];

const define = (
  ns: TransitionNamespace,
  type: SlideTransition['type'],
  attrs?: Definition['attrs'],
  approximate?: true,
): Definition => ({ ns, type, ...(attrs && { attrs }), ...(approximate && { approximate }) });

/** `<p15:prstTrans prst>`. */
const PRESETS = [
  'fallOver', 'drape', 'curtains', 'wind', 'prestige', 'fracture', 'crush', 'peelOff',
  'pageCurlDouble', 'pageCurlSingle', 'airplane', 'origami',
];

const EFFECTS = new Map<string, Definition>([
  ['blinds', define('p', 'fade', { dir: LINES })],
  ['checker', define('p', 'fade', { dir: LINES })],
  ['circle', define('p', 'fade')],
  ['comb', define('p', 'fade', { dir: LINES })],
  ['cover', define('p', 'push', { dir: [...SIDES, ...CORNERS] })],
  ['cut', define('p', 'none', { thruBlk: FLAG })],
  ['diamond', define('p', 'fade')],
  ['dissolve', define('p', 'dissolve')],
  ['fade', define('p', 'fade', { thruBlk: FLAG })],
  ['newsflash', define('p', 'fade')],
  ['plus', define('p', 'fade')],
  ['pull', define('p', 'push', { dir: [...SIDES, ...CORNERS] })],
  ['push', define('p', 'push', { dir: SIDES })],
  ['random', define('p', 'fade')],
  ['randomBar', define('p', 'fade', { dir: LINES })],
  ['split', define('p', 'fade', { orient: LINES, dir: OUT_IN })],
  ['strips', define('p', 'fade', { dir: CORNERS })],
  ['wedge', define('p', 'fade')],
  ['wheel', define('p', 'fade', { spokes: [] })],
  ['wipe', define('p', 'wipe', { dir: SIDES })],
  ['zoom', define('p', 'fade', { dir: OUT_IN })],

  ['conveyor', define('p14', 'push', { dir: LEFT_RIGHT })],
  ['doors', define('p14', 'fade', { dir: LINES })],
  ['ferris', define('p14', 'push', { dir: LEFT_RIGHT })],
  ['flash', define('p14', 'fade')],
  ['flip', define('p14', 'flip', { dir: LEFT_RIGHT })],
  ['flythrough', define('p14', 'fade', { dir: ['in', 'out'], hasBounce: FLAG })],
  ['gallery', define('p14', 'push', { dir: LEFT_RIGHT })],
  ['glitter', define('p14', 'fade', { dir: SIDES, pattern: ['diamond', 'hexagon'] }, true)],
  ['honeycomb', define('p14', 'fade', undefined, true)],
  ['pan', define('p14', 'push', { dir: SIDES })],
  ['prism', define('p14', 'cube', { dir: SIDES, isContent: FLAG, isInverted: FLAG })],
  ['reveal', define('p14', 'fade', { dir: LEFT_RIGHT, thruBlk: FLAG })],
  ['ripple', define('p14', 'fade', { dir: ['center', ...CORNERS] }, true)],
  ['shred', define('p14', 'fade', { dir: ['in', 'out'], pattern: ['strip', 'rectangle'] }, true)],
  ['switch', define('p14', 'push', { dir: LEFT_RIGHT })],
  ['vortex', define('p14', 'fade', { dir: SIDES }, true)],
  ['warp', define('p14', 'fade', { dir: ['out', 'in'] })],
  ['wheelReverse', define('p14', 'fade', { spokes: [] })],
  ['window', define('p14', 'fade', { dir: LINES })],

  ['prstTrans', define('p15', 'fade', { prst: PRESETS, invX: FLAG, invY: FLAG }, true)],
  ['morph', define('p159', 'fade', { option: ['byObject', 'byWord', 'byChar'] })],
]);

/** What a number says when it is left out (`ST_…` defaults of `spokes`). */
const DEFAULT_SPOKES = '4';

/** `dir` says which way the slide moves, `AnimDirection` where it comes from. */
const DIR_FROM = new Map<string, AnimDirection>([
  ['l', 'right'],
  ['r', 'left'],
  ['u', 'down'],
  ['d', 'up'],
]);

export interface TransitionEffect {
  name: string;
  ns: TransitionNamespace;
  /** Every attribute the effect has. */
  attrs: ReadonlyMap<string, string>;
  type: SlideTransition['type'];
  direction?: AnimDirection;
  approximate: boolean;
}

/** The effect `name` with the attributes `get` finds; what those cannot be is left at the default. */
export function transitionEffectOf(
  name: string,
  get: (attribute: string) => string | undefined,
): TransitionEffect | undefined {
  const known = EFFECTS.get(name);
  if (!known) return undefined;
  const attrs = new Map<string, string>();
  for (const [key, values] of Object.entries(known.attrs ?? {})) {
    const given = get(key);
    const value = values === FLAG && given === 'true' ? '1' : given;
    if (values.length === 0) attrs.set(key, value && /^[1-8]$/.test(value) ? value : DEFAULT_SPOKES);
    else attrs.set(key, value !== undefined && values.includes(value) ? value : values[0]);
  }
  const dir = known.type === 'push' || known.type === 'wipe' ? attrs.get('dir') : undefined;
  // A corner is stored as its left or right side.
  const direction = dir && DIR_FROM.get(dir[0]);
  return {
    name,
    ns: known.ns,
    attrs,
    type: known.type,
    ...(direction && { direction }),
    // Text that turns into other text letter by letter fades for now.
    approximate: !!known.approximate || (name === 'morph' && attrs.get('option') !== 'byObject'),
  };
}

/** Whether type and direction say all there is to the effect. */
export function isPlainTransition({ name, attrs }: TransitionEffect): boolean {
  if (name === 'push' || name === 'wipe') return true;
  return (name === 'fade' || name === 'cut') && attrs.get('thruBlk') === '0';
}

export function transitionEffectText({ name, attrs }: TransitionEffect): string {
  return [name, ...[...attrs].map(([key, value]) => `${key}=${value}`)].join(';');
}

/** The stored effect, checked; `undefined` when another type was picked since. */
export function transitionEffect(t: SlideTransition | undefined): TransitionEffect | undefined {
  const stored: unknown = t?.effect;
  if (!t || typeof stored !== 'string' || stored.length > 200) return undefined;
  const [name, ...pairs] = stored.split(';');
  const given = new Map(pairs.map((pair) => pair.split('=', 2) as [string, string]));
  const effect = transitionEffectOf(name, (key) => given.get(key));
  return effect && effect.type === t.type && effect.direction === t.direction ? effect : undefined;
}

/** Whether going to a slide with `t` takes any time. */
export function isPlayedTransition(t: SlideTransition | undefined): t is SlideTransition {
  return !!t && t.durationMs > 0 && (t.type !== 'none' || !!transitionEffect(t));
}

/** Whether the objects of the two slides are to be matched. */
export function isMorph(t: SlideTransition | undefined): boolean {
  return transitionEffect(t)?.name === 'morph';
}
