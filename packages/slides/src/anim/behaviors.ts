/**
 * What an animation does, behavior by behavior: PowerPoint's timing tree
 * (`<p:set>`, `<p:anim>`, `<p:animEffect>`, `<p:animMotion>`, …) as data.
 *
 * `ObjectAnimation.timing` holds one of these as a JSON string beside the plain
 * `effect`, `direction`, `durationMs` and `easing`. Those stay what older
 * clients play and editors edit, so the string counts only while the effect is
 * still the one it was written for: see {@link animationTiming}.
 */

import type { ObjectAnimation } from '../model/element';
import type { ThemeColor } from '../model/theme';
import { isFormula } from './formula';
import { isMotionPath } from './motion-path';
import { revealRegion } from './reveal';

/** A number, a formula or a keyword such as `visible`. */
export type Value = number | string;

/** When a behavior runs, after the start of its effect; times in ms, shares 0–1. */
export interface Timed {
  delay?: number;
  /** Absent ⇒ no end. */
  dur?: number;
  /** Shares of the time spent speeding up and slowing down. */
  accel?: number;
  decel?: number;
  /** Plays back to where it began. */
  autoRev?: true;
  /** Absent ⇒ once. */
  repeat?: number | 'forever';
  repeatMs?: number;
  /** Keeps its last value. */
  hold?: true;
  /** `tmFilter`: share of the time → share of the way. */
  curve?: Array<[time: number, value: number]>;
  /** Adds to what the object has instead of replacing it. */
  sum?: true;
}

export type Pair = [x: number, y: number];

export type Action =
  | { kind: 'set'; attr: string; to: Value }
  | {
      kind: 'anim';
      attr: string;
      calc?: 'discrete';
      /** `[time, value, formula]`; the formula has the value as `$`. */
      keys?: Array<[time: number, value: Value, formula?: string]>;
      from?: Value;
      to?: Value;
      by?: Value;
    }
  | { kind: 'reveal'; filter: string; out?: true; opacity?: number }
  | { kind: 'motion'; path?: string; from?: Pair; to?: Pair; by?: Pair }
  /** Degrees. */
  | { kind: 'rotate'; from?: number; to?: number; by?: number }
  /** 1 is the object's own size. */
  | { kind: 'scale'; from?: Pair; to?: Pair; by?: Pair }
  | {
      kind: 'color';
      attr: string;
      /** `cw` / `ccw`: around the hue circle; absent ⇒ straight through RGB. */
      hue?: 'cw' | 'ccw';
      from?: ThemeColor;
      to?: ThemeColor;
      /** Added to each channel: RGB, or hue, saturation and luminance (`byHsl`), as shares. */
      by?: [number, number, number];
      byHsl?: true;
    }
  | { kind: 'media'; command: MediaCommand; at?: number };

export type MediaCommand = 'play' | 'pause' | 'resume' | 'toggle' | 'stop';
export type Behavior = Timed & Action;

export interface Timing extends Omit<Timed, 'hold' | 'curve' | 'sum'> {
  /** The plain fields the behaviors were written for. */
  of: Pick<ObjectAnimation, 'effect' | 'direction' | 'durationMs' | 'easing'>;
  behaviors: Behavior[];
  /** The text comes one word or letter after the other, `step` ms apart. */
  iterate?: { by: 'word' | 'letter'; step: number; backwards?: true };
  /** Back to how it was once it is over ("Rewind when done playing"). */
  rewind?: true;
  /** An endless effect that stops at the next click. */
  untilNext?: true;
  /** What happens to the object after the effect: right away, or on the next click. */
  after?: { onNext?: true; behaviors: Behavior[] };
}

export const NUMBER_ATTRS: ReadonlySet<string> = new Set([
  'ppt_x', 'ppt_y', 'ppt_w', 'ppt_h', 'ppt_r', 'r', 'style.rotation', 'style.opacity', 'xshear', 'style.fontSize',
]);
export const KEYWORD_ATTRS: ReadonlySet<string> = new Set([
  'style.visibility', 'style.fontWeight', 'style.fontStyle', 'style.textDecorationUnderline',
  'fill.type', 'fill.on', 'stroke.on',
]);
export const COLOR_ATTRS: ReadonlySet<string> = new Set(['fillcolor', 'stroke.color', 'style.color', 'ppt_c']);
const COMMANDS: ReadonlySet<string> = new Set<MediaCommand>(['play', 'pause', 'resume', 'toggle', 'stop']);

/** Bounds on what a peer may have stored; PowerPoint's own presets stay far below. */
const MAX_LENGTH = 65_536;
export const MAX_BEHAVIORS = 64;
export const MAX_KEYS = 512;
const MAX_MS = 24 * 3600 * 1000;
const MAX_CACHED = 256;

/** `name(argument)` of an `<p:animEffect>` filter; `;` separates alternatives. */
export function parseFilter(filter: string): { name: string; argument: string } | undefined {
  const m = /^\s*([a-z]+)\s*(?:\(\s*([a-z0-9]*)\s*\))?/i.exec(filter);
  return m ? { name: m[1].toLowerCase(), argument: m[2] ?? '' } : undefined;
}

export function isPlayableFilter(filter: string): boolean {
  const f = parseFilter(filter);
  return !!f && (f.name === 'fade' || f.name === 'image' || !!slideSide(f) || !!revealRegion(f.name, f.argument, 0.5));
}

const SLIDE_SIDES = new Map<string, Pair>([
  ['fromtop', [0, -1]],
  ['frombottom', [0, 1]],
  ['fromleft', [-1, 0]],
  ['fromright', [1, 0]],
]);

/** The side `slide(fromTop)` and the like come from. */
export function slideSide(f: { name: string; argument: string }): Pair | undefined {
  return f.name === 'slide' ? SLIDE_SIDES.get(f.argument.toLowerCase()) : undefined;
}

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isMs = (v: unknown): v is number => isNumber(v) && v >= 0 && v <= MAX_MS;
const isShare = (v: unknown): v is number => isNumber(v) && v >= 0 && v <= 1;
const isPair = (v: unknown): v is Pair => Array.isArray(v) && v.length === 2 && v.every(isNumber);
const isColor = (v: unknown): v is ThemeColor =>
  isRaw(v) && ((v.kind === 'srgb' && typeof v.value === 'string') || (v.kind === 'role' && typeof v.role === 'string'));
const optional = <T>(v: unknown, is: (v: unknown) => v is T): v is T | undefined => v === undefined || is(v);
const list = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max;

function isTimed(b: Raw): boolean {
  return (
    optional(b.delay, isMs) &&
    optional(b.dur, isMs) &&
    optional(b.accel, isShare) &&
    optional(b.decel, isShare) &&
    (b.repeat === undefined || b.repeat === 'forever' || (isNumber(b.repeat) && b.repeat > 0)) &&
    optional(b.repeatMs, isMs) &&
    (b.curve === undefined ||
      (list(b.curve, MAX_KEYS) && b.curve.length > 0 && b.curve.every((k) => isPair(k))))
  );
}

function isValue(attr: string, v: unknown): v is Value {
  if (KEYWORD_ATTRS.has(attr)) return typeof v === 'string' && v.length < 40;
  return isNumber(v) || (typeof v === 'string' && isFormula(v));
}

function isBehavior(b: unknown): b is Behavior {
  if (!isRaw(b) || !isTimed(b)) return false;
  switch (b.kind) {
    case 'set':
      return typeof b.attr === 'string' && (NUMBER_ATTRS.has(b.attr) || KEYWORD_ATTRS.has(b.attr)) && isValue(b.attr, b.to);
    case 'anim': {
      const { attr, keys } = b;
      if (typeof attr !== 'string' || !(NUMBER_ATTRS.has(attr) || KEYWORD_ATTRS.has(attr))) return false;
      const valid = (v: unknown): v is Value => isValue(attr, v);
      if (![b.from, b.to, b.by].every((v) => optional(v, valid))) return false;
      if (keys === undefined) return b.to !== undefined || b.by !== undefined;
      return (
        list(keys, MAX_KEYS) && keys.length > 0 &&
        keys.every((k) => Array.isArray(k) && isNumber(k[0]) && valid(k[1]) &&
          (k[2] === undefined || (typeof k[2] === 'string' && isFormula(k[2]))))
      );
    }
    case 'reveal':
      return typeof b.filter === 'string' && isPlayableFilter(b.filter) && optional(b.opacity, isShare);
    case 'motion':
      return (
        [b.from, b.to, b.by].every((v) => optional(v, isPair)) &&
        (b.path === undefined ? b.to !== undefined || b.by !== undefined : isMotionPath(b.path))
      );
    case 'rotate':
      return [b.from, b.to, b.by].every((v) => optional(v, isNumber)) && (b.to !== undefined || b.by !== undefined);
    case 'scale':
      return [b.from, b.to, b.by].every((v) => optional(v, isPair)) && (b.to !== undefined || b.by !== undefined);
    case 'color':
      return (
        typeof b.attr === 'string' && COLOR_ATTRS.has(b.attr) && optional(b.from, isColor) && optional(b.to, isColor) &&
        (b.by === undefined ? b.to !== undefined : list(b.by, 3) && b.by.length === 3 && b.by.every(isNumber))
      );
    case 'media':
      return typeof b.command === 'string' && COMMANDS.has(b.command) && optional(b.at, isMs);
    default:
      return false;
  }
}

const areBehaviors = (v: unknown): v is Behavior[] => list(v, MAX_BEHAVIORS) && v.every(isBehavior);

/** Read what is stored; `undefined` unless every part of it can be played. */
function read(json: string): Timing | undefined {
  if (json.length > MAX_LENGTH) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!isRaw(raw) || !isTimed(raw) || !isRaw(raw.of) || !areBehaviors(raw.behaviors)) return undefined;
  const { iterate, after } = raw;
  if (iterate !== undefined) {
    if (!isRaw(iterate) || !(iterate.by === 'word' || iterate.by === 'letter') || !isMs(iterate.step)) return undefined;
  }
  if (after !== undefined && !(isRaw(after) && areBehaviors(after.behaviors))) return undefined;
  return raw as unknown as Timing;
}

const cache = new Map<string, Timing | undefined>();

/** The stored behaviors, checked; whether they still apply is {@link animationTiming}'s question. */
export function readTiming(json: unknown): Timing | undefined {
  if (typeof json !== 'string') return undefined;
  if (cache.has(json)) return cache.get(json);
  if (cache.size >= MAX_CACHED) cache.clear();
  const timing = read(json);
  cache.set(json, timing);
  return timing;
}

/**
 * The behaviors `anim` plays. `undefined` when it has none we can play, or when
 * a client that knows nothing of them has since picked another effect.
 */
export function animationTiming(
  anim: Pick<ObjectAnimation, 'effect' | 'direction' | 'timing'>,
): Timing | undefined {
  const timing = readTiming(anim.timing);
  if (!timing) return undefined;
  const { of } = timing;
  return of.effect === anim.effect && of.direction === anim.direction ? timing : undefined;
}

const ACCELERATIONS = { linear: [0, 0], easeIn: [1, 0], easeOut: [0, 1], easeInOut: [0.5, 0.5] } as const;
const reEased = new WeakMap<Timing, Map<string, Timing>>();

/** `timing` sped up and slowed down as someone has chosen since. */
export function withEasing(timing: Timing, easing: ObjectAnimation['easing']): Timing {
  const name = easing ?? 'easeInOut';
  if (name === (timing.of.easing ?? 'easeInOut') || !Object.hasOwn(ACCELERATIONS, name)) return timing;
  const known = reEased.get(timing) ?? new Map<string, Timing>();
  reEased.set(timing, known);
  const made = known.get(name);
  if (made) return made;
  const [accel, decel] = ACCELERATIONS[name];
  const behaviors = timing.behaviors.map((b): Behavior => ({ ...b, accel, decel, curve: undefined }));
  const out: Timing = { ...timing, accel: 0, decel: 0, behaviors };
  known.set(name, out);
  return out;
}

/** How long one run of a behavior or an effect takes, back again included. */
const iteration = (t: Pick<Timed, 'autoRev'>, dur: number): number => dur * (t.autoRev ? 2 : 1);

/** From the start of a timed node to its end; endless ones count one run. */
function length(t: Timed, dur: number): number {
  const once = iteration(t, dur);
  if (t.repeatMs !== undefined) return t.repeatMs;
  return t.repeat === undefined || t.repeat === 'forever' ? once : once * t.repeat;
}

/** Most runs told apart where each has to be started. */
const MAX_RUNS = 256;

/** When each run of a node of length `dur` begins; the first only of an endless one. */
export function runStarts(t: Timed, dur: number): number[] {
  const once = iteration(t, dur);
  const whole = t.repeat === 'forever' && t.repeatMs === undefined ? once : length(t, dur);
  const runs = once > 0 ? Math.min(MAX_RUNS, Math.ceil(whole / once - 1e-6)) : 1;
  return Array.from({ length: Math.max(1, runs) }, (_, i) => i * once);
}

/** One pass of an effect's behaviors, in ms. */
export function spanMs(timing: Pick<Timing, 'behaviors' | 'dur'>): number {
  if (timing.dur !== undefined) return timing.dur;
  return timing.behaviors.reduce((end, b) => {
    // A value that is set at the start takes no time of its own.
    const dur = b.dur === undefined || (b.kind === 'set' && !b.delay && b.dur <= 1) ? 0 : length(b, b.dur);
    return Math.max(end, (b.delay ?? 0) + dur);
  }, 0);
}

/** How long the whole effect takes on text of `units` words or letters. */
export function timingMs(timing: Timing, units = 1): number {
  return length(timing, spanMs(timing)) + (timing.iterate ? timing.iterate.step * Math.max(0, units - 1) : 0);
}

/** Whether the effect goes on until something stops it. */
export function isEndless(timing: Timing): boolean {
  const endless = (t: Timed): boolean => t.repeat === 'forever' && t.repeatMs === undefined;
  return endless(timing) || timing.behaviors.some(endless);
}

/** `accel` and `decel` as SMIL defines them. */
export function eased(p: number, accel = 0, decel = 0): number {
  const total = accel + decel;
  const [a, d] = total > 1 ? [accel / total, decel / total] : [accel, decel];
  if (!a && !d) return p;
  const rate = 1 / (1 - a / 2 - d / 2);
  if (p < a) return (rate * p * p) / (2 * a);
  if (p <= 1 - d) return rate * (p - a / 2);
  const left = 1 - p;
  return 1 - (rate * left * left) / (2 * d);
}

function curved(p: number, keys: Timed['curve']): number {
  if (!keys?.length) return p;
  if (p <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [[t0, v0], [t1, v1]] = [keys[i - 1], keys[i]];
    if (p <= t1) return t1 > t0 ? v0 + ((v1 - v0) * (p - t0)) / (t1 - t0) : v1;
  }
  return keys[keys.length - 1][1];
}

/** Where a node of length `dur` is `t` ms after its start: ms into a run, from its first to its last state. */
export function runTime(node: Timed, dur: number, t: number): number {
  const once = iteration(node, dur);
  if (once <= 0 || t <= 0) return 0;
  const endless = node.repeat === 'forever' && node.repeatMs === undefined;
  const whole = endless ? Infinity : length(node, dur);
  const at = Math.min(t, whole);
  // The end of a run belongs to it, not to the start of the next.
  const into = at >= whole ? at - once * (Math.ceil(at / once) - 1) : at % once;
  return into > dur ? 2 * dur - into : into;
}

export type Progress = { phase: 'before' } | { phase: 'active' | 'after'; p: number };

/** How far a behavior is `t` ms into its effect. */
export function progressOf(b: Timed, t: number): Progress {
  const since = t - (b.delay ?? 0);
  if (since < 0) return { phase: 'before' };
  if (b.dur === undefined) return { phase: 'active', p: 1 };
  const over = !(b.repeat === 'forever' && b.repeatMs === undefined) && since >= length(b, b.dur);
  const share = b.dur > 0 ? runTime(b, b.dur, since) / b.dur : 1;
  return { phase: over ? 'after' : 'active', p: curved(eased(share, b.accel, b.decel), b.curve) };
}
