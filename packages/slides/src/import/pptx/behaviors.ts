/**
 * Read what an effect of `<p:timing>` does, behavior by behavior, into a
 * `Timing` (`anim/behaviors.ts`), and say whether anything was left out.
 */

import type { ThemeColor } from '../../model/theme';
import {
  COLOR_ATTRS,
  KEYWORD_ATTRS,
  MAX_BEHAVIORS,
  MAX_KEYS,
  NUMBER_ATTRS,
  isPlayableFilter,
  spanMs,
  type Behavior,
  type MediaCommand,
  type Pair,
  type Timed,
  type Timing,
  type Value,
} from '../../anim/behaviors';
import { isFormula } from '../../anim/formula';
import { isMotionPath } from '../../anim/motion-path';
import { presetFilter, type PresetRef } from '../../anim/presets';
import { parseColorFromContainer, type ClrMap } from './color';
import { attr, attrInt, child, children } from './xml';

/** Shares and percentages are in 1/1000 percent. */
const WHOLE = 100_000;
const DEGREE = 60_000;

export interface ParsedBehaviors {
  timing: Omit<Timing, 'of'>;
  /** Something in the tree is not played, or not quite. */
  incomplete: boolean;
}

const ms = (v: string | undefined): number | undefined => {
  const n = Number(v ?? NaN);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

const conditions = (cTn: Element, list: string): Element[] => {
  const el = child(cTn, list);
  return el ? children(el, 'cond') : [];
};

/** The time a node waits, in ms; 0 for one that waits for an event. */
export function startDelay(cTn: Element): number {
  return conditions(cTn, 'stCondLst').map((c) => ms(attr(c, 'delay'))).find((v) => v !== undefined) ?? 0;
}

/** `<p:cmd>` that ends the sounds that play. */
export const isStopSound = (el: Element): boolean =>
  el.localName === 'cmd' && attr(el, 'type') === 'evt' && attr(el, 'cmd')?.toLowerCase() === 'onstopaudio';

/** What an effect and a behavior have in common. */
function parseTimed(cTn: Element): Pick<Timed, 'dur' | 'accel' | 'decel' | 'autoRev' | 'repeat' | 'repeatMs'> {
  const dur = ms(attr(cTn, 'dur'));
  const [accel, decel] = ['accel', 'decel'].map((n) => Math.max(0, Math.min(1, (attrInt(cTn, n) ?? 0) / WHOLE)));
  const count = attr(cTn, 'repeatCount');
  const times = Number(count ?? NaN) / 1000;
  const repeatMs = ms(attr(cTn, 'repeatDur'));
  return {
    ...(dur !== undefined && { dur }),
    ...(accel > 0 && { accel }),
    ...(decel > 0 && { decel }),
    ...(['1', 'true'].includes(attr(cTn, 'autoRev') ?? '') && { autoRev: true as const }),
    ...(count === 'indefinite' || attr(cTn, 'repeatDur') === 'indefinite'
      ? { repeat: 'forever' as const }
      : times > 0 && times !== 1 && { repeat: times }),
    ...(repeatMs !== undefined && { repeatMs }),
  };
}

/** `tmFilter="0,0; .5,1; 1,1"`. */
function parseCurve(text: string | undefined): Timed['curve'] {
  const keys = (text ?? '').split(';').slice(0, MAX_KEYS).flatMap((pair): Pair[] => {
    const [t, v] = pair.split(',').map(Number);
    return pair.trim() && Number.isFinite(t) && Number.isFinite(v) ? [[t, v]] : [];
  });
  return keys.length > 0 ? keys : undefined;
}

const COMMANDS = new Map<string, MediaCommand>([
  ['togglepause', 'toggle'],
  ['pause', 'pause'],
  ['resume', 'resume'],
  ['stop', 'stop'],
]);

function pairOf(el: Element | undefined): Pair | undefined {
  const [x, y] = el ? [Number(attr(el, 'x') ?? NaN), Number(attr(el, 'y') ?? NaN)] : [NaN, NaN];
  return Number.isFinite(x) && Number.isFinite(y) ? [x / WHOLE, y / WHOLE] : undefined;
}

export function parseBehaviors(cTn: Element, preset: PresetRef, clrMap: ClrMap | undefined): ParsedBehaviors {
  let incomplete = false;
  const skip = (): undefined => {
    incomplete = true;
    return undefined;
  };
  const none = (): Behavior[] => {
    skip();
    return [];
  };

  const valueOf = (name: string, text: string | undefined): Value | undefined => {
    if (text === undefined) return undefined;
    if (KEYWORD_ATTRS.has(name)) return text;
    const number = Number(text);
    if (text.trim() && Number.isFinite(number)) return number;
    return isFormula(text) ? text : skip();
  };
  /** `<p:val>` and `<p:to>` hold one typed value. */
  const typedValue = (name: string, el: Element | undefined): Value | undefined => {
    const v = el && children(el).find((c) => c.localName.endsWith('Val'));
    if (!v) return undefined;
    const text = attr(v, 'val');
    return v.localName === 'boolVal' && KEYWORD_ATTRS.has(name)
      ? String(text === '1' || text === 'true')
      : valueOf(name, text);
  };
  const colorOf = (el: Element | undefined): ThemeColor | undefined => el && parseColorFromContainer(el, clrMap);

  const actionsOf = (el: Element, cBhvr: Element): Behavior[] => {
    const list = child(cBhvr, 'attrNameLst');
    const names = (list ? children(list, 'attrName') : []).map((n) => (n.textContent ?? '').trim());
    switch (el.localName) {
      case 'set':
        return names.flatMap((name): Behavior[] => {
          const to = child(el, 'to');
          if (COLOR_ATTRS.has(name)) {
            const color = to && colorOf(child(to, 'clrVal'));
            return color ? [{ kind: 'color', attr: name, to: color }] : none();
          }
          if (!NUMBER_ATTRS.has(name) && !KEYWORD_ATTRS.has(name)) return none();
          const value = typedValue(name, to);
          // A solid fill is what a new color gives it anyway.
          return value === undefined ? none() : [{ kind: 'set', attr: name, to: value }];
        });
      case 'anim':
        return names.flatMap((name): Behavior[] => {
          if (!NUMBER_ATTRS.has(name) && !KEYWORD_ATTRS.has(name)) return none();
          const keyList = child(el, 'tavLst');
          const keys = (keyList ? children(keyList, 'tav') : []).slice(0, MAX_KEYS).flatMap((tav) => {
            const value = typedValue(name, child(tav, 'val'));
            const time = Number(attr(tav, 'tm') ?? NaN) / WHOLE;
            const formula = attr(tav, 'fmla') || undefined;
            if (formula !== undefined && !isFormula(formula)) skip();
            if (value === undefined || !Number.isFinite(time)) return [];
            return [formula !== undefined && isFormula(formula)
              ? ([time, value, formula] as [number, Value, string])
              : ([time, value] as [number, Value])];
          });
          const [from, to, by] = ['from', 'to', 'by'].map((n) => valueOf(name, attr(el, n)));
          if (keys.length === 0 && to === undefined && by === undefined) return none();
          return [{
            kind: 'anim',
            attr: name,
            ...(attr(el, 'calcmode') === 'discrete' && { calc: 'discrete' as const }),
            ...(keys.length > 0 ? { keys } : {
              ...(from !== undefined && { from }),
              ...(to !== undefined && { to }),
              ...(by !== undefined && { by }),
            }),
          }];
        });
      case 'animEffect': {
        // Alternatives, the best first.
        const filter = (attr(el, 'filter') ?? '').split(';').map((f) => f.trim()).find(isPlayableFilter);
        const opacity = /opacity\s*:\s*([\d.]+)/i.exec(attr(el, 'prLst') ?? '');
        const share = opacity ? Number(opacity[1]) : NaN;
        if (!filter) return none();
        return [{
          kind: 'reveal',
          filter,
          ...(attr(el, 'transition') === 'out' && { out: true as const }),
          ...(share >= 0 && share <= 1 && { opacity: share }),
        }];
      }
      case 'animMotion': {
        const path = attr(el, 'path');
        const [from, to, by] = ['from', 'to', 'by'].map((n) => pairOf(child(el, n)));
        if (path ? !isMotionPath(path) : !to && !by) return none();
        return [{ kind: 'motion', ...(path ? { path } : { ...(from && { from }), ...(to && { to }), ...(by && { by }) }) }];
      }
      case 'animRot': {
        const [from, to, by] = ['from', 'to', 'by'].map((n) => attrInt(el, n));
        if (to === undefined && by === undefined) return none();
        return [{
          kind: 'rotate',
          ...(from !== undefined && { from: from / DEGREE }),
          ...(to !== undefined && { to: to / DEGREE }),
          ...(by !== undefined && { by: by / DEGREE }),
        }];
      }
      case 'animScale': {
        const [from, to, by] = ['from', 'to', 'by'].map((n) => pairOf(child(el, n)));
        if (!to && !by) return none();
        return [{ kind: 'scale', ...(from && { from }), ...(to && { to }), ...(by && { by }) }];
      }
      case 'animClr': {
        const [from, to] = ['from', 'to'].map((n) => colorOf(child(el, n)));
        const byEl = child(el, 'by');
        const amount = byEl && (child(byEl, 'rgb') ?? child(byEl, 'hsl'));
        const hsl = amount?.localName === 'hsl';
        const by = amount && (hsl ? ['h', 's', 'l'] : ['r', 'g', 'b']).map(
          (n, i) => (attrInt(amount, n) ?? 0) / (hsl && i === 0 ? 360 * DEGREE : WHOLE),
        ) as [number, number, number] | undefined;
        if (!to && !by) return none();
        const hue = attr(el, 'clrSpc') === 'hsl' ? (attr(el, 'dir') === 'ccw' ? 'ccw' as const : 'cw' as const) : undefined;
        return names.flatMap((name): Behavior[] => COLOR_ATTRS.has(name)
          ? [{
              kind: 'color',
              attr: name,
              ...(hue && { hue }),
              ...(from && { from }),
              ...(to && { to }),
              ...(!to && by && { by }),
              ...(!to && hsl && { byHsl: true as const }),
            }]
          : none());
      }
      case 'cmd': {
        const text = (attr(el, 'cmd') ?? '').trim().toLowerCase();
        const play = /^playfrom\(\s*([\d.]+)\s*\)$/.exec(text) ?? (text === 'play' ? ['', '0'] : null);
        const command = play ? 'play' as const : COMMANDS.get(text);
        if (attr(el, 'type') !== 'call' || !command) return none();
        const at = play ? Math.round(Number(play[1]) * 1000) : 0;
        return [{ kind: 'media', command, ...(at > 0 && { at }) }];
      }
      default:
        return none();
    }
  };

  const behaviorsIn = (list: Element | undefined): Behavior[] =>
    (list ? children(list) : []).flatMap((el): Behavior[] => {
      // The sound of the effect is read, or counted, with it.
      if (el.localName === 'audio' || el.localName === 'video' || isStopSound(el)) return [];
      const cBhvr = child(el, 'cBhvr');
      const node = cBhvr && child(cBhvr, 'cTn');
      if (!cBhvr || !node) return none();
      const delay = startDelay(node);
      const curve = parseCurve(attr(node, 'tmFilter'));
      const hold = ['hold', 'freeze', 'transition'].includes(attr(node, 'fill') ?? '');
      const timed: Timed = {
        ...(delay > 0 && { delay }),
        ...parseTimed(node),
        ...(hold && { hold: true as const }),
        ...(curve && { curve }),
        ...(attr(cBhvr, 'additive') === 'sum' && el.localName === 'anim' && { sum: true as const }),
      };
      return actionsOf(el, cBhvr).map((action) => ({ ...timed, ...action }));
    });

  const behaviors = behaviorsIn(child(cTn, 'childTnLst'));
  const rest = behaviorsIn(child(cTn, 'subTnLst'));
  if (behaviors.length > MAX_BEHAVIORS || rest.length > MAX_BEHAVIORS) skip();
  const kept = behaviors.slice(0, MAX_BEHAVIORS);
  const sub = child(cTn, 'subTnLst');
  const onNext = !!sub && Array.from(sub.getElementsByTagName('*')).some((el) => attr(el, 'masterRel') === 'nextClick');

  const whole = { ...parseTimed(cTn), behaviors: kept };
  const iterate = child(cTn, 'iterate');
  const by = iterate && { wd: 'word' as const, lt: 'letter' as const }[attr(iterate, 'type') ?? ''];
  const [abs, pct] = ['tmAbs', 'tmPct'].map((n) => {
    const el = iterate && child(iterate, n);
    return el ? ms(attr(el, 'val')) : undefined;
  });
  const step = abs ?? ((pct ?? 0) / WHOLE) * spanMs(whole);
  // The style of single letters is not animated, only their color.
  if (by && kept.some((b) => (b.kind === 'set' || b.kind === 'anim') && b.attr !== 'style.visibility' && KEYWORD_ATTRS.has(b.attr))) skip();
  // A medium that starts over without an end says so itself.
  if (kept.some((b) => b.kind === 'media' && [b, whole].some((t) => t.repeat === 'forever'))) skip();
  if (preset.class !== 'mediacall' && kept.some((b) => b.kind === 'media')) skip();

  return {
    incomplete,
    timing: {
      ...whole,
      ...(by && {
        iterate: { by, step, ...(attr(iterate!, 'backwards') === '1' && { backwards: true as const }) },
      }),
      ...(attr(cTn, 'fill') === 'remove' && { rewind: true as const }),
      ...(conditions(cTn, 'endCondLst').some((c) => attr(c, 'evt') === 'onNext') && { untilNext: true as const }),
      ...(rest.length > 0 && {
        after: { ...(onNext && { onNext: true as const }), behaviors: rest.slice(0, MAX_BEHAVIORS) },
      }),
    },
  };
}

/** An easing our own `AnimEasing` has a name for. */
function isNamedEasing({ accel = 0, decel = 0 }: Timed): boolean {
  return [[0, 0], [1, 0], [0, 1], [0.5, 0.5]].some(([a, d]) => a === accel && d === decel);
}

/**
 * Whether the plain fields of the animation already say all of this: an
 * appearance, a fade, a wipe, a split, a path, a full turn or the growth the
 * app has itself, played once by the element or the paragraph as a whole.
 */
export function isPlainTiming(timing: Omit<Timing, 'of'>, ref: PresetRef): boolean {
  const { behaviors, ...effect } = timing;
  if (Object.keys(effect).length > 0) return false;
  const [moving, sets] = [behaviors.filter((b) => b.kind !== 'set'), behaviors.filter((b) => b.kind === 'set')];
  const span = moving[0]?.dur ?? 0;
  const setsPlainly = sets.every((b) => {
    if (b.kind !== 'set' || b.attr !== 'style.visibility') return false;
    if (b.dur !== undefined && !b.hold) return false;
    const [value, at] = ref.class === 'exit' ? ['hidden', Math.max(0, span - 1)] : ['visible', 0];
    return b.to === value && Math.abs((b.delay ?? 0) - at) <= 1;
  });
  if (!setsPlainly) return false;
  if (ref.class === 'entr' || ref.class === 'exit' ? sets.length !== 1 : sets.length > 0) return false;
  if (ref.id === 1 && (ref.class === 'entr' || ref.class === 'exit')) return moving.length === 0;
  if (moving.length !== 1) return false;
  const [b] = moving;
  if (b.delay || b.autoRev || b.repeat || b.repeatMs !== undefined || b.curve || b.dur === undefined || !isNamedEasing(b)) return false;
  switch (b.kind) {
    case 'reveal':
      return b.opacity === undefined && !!b.out === (ref.class === 'exit') && b.filter === presetFilter(ref);
    case 'motion':
      return ref.class === 'path' && b.path !== undefined && !!b.hold;
    case 'rotate':
      return ref.class === 'emph' && ref.id === 8 && b.by === 360;
    case 'scale':
      return ref.class === 'emph' && ref.id === 6 && !!b.hold && b.by?.[0] === 1.3 && b.by[1] === 1.3;
    default:
      return false;
  }
}
