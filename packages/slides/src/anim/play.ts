import type { Rect } from '@wafflebase/core/geometry';
import type { ThemeColor } from '../model/theme';
import { hslToRgb, parseHex, resolveColor, rgbToHsl, type Rgb, type Theme } from '../model/theme';
import {
  eased,
  isEndless,
  parseFilter,
  progressOf,
  runTime,
  slideSide,
  spanMs,
  timingMs,
  type Behavior,
  type Pair,
  type Timing,
  type Value,
} from './behaviors';
import { evaluateFormula, type Place } from './formula';
import { motionPathPoint } from './motion-path';
import { coverRegion, revealRegion, type Region } from './reveal';
import { IDENTITY, type AnimLook, type AnimState, type Recolor } from './state';

/** Where an effect is, in ms since it began; negative before it has. */
export interface EffectClock {
  elapsedMs: number;
  /** Since the step after its own began; absent until then. */
  sinceNextMs?: number;
}

/** What the behaviors that have run so far leave an object with. */
interface Values extends Place {
  rotation: number;
  shear: number;
  opacity: number;
  fade: number;
  scale: Pair;
  move: Pair;
  visible: boolean;
  window: boolean;
  masks: Region[];
  look: AnimLook & { colors: Recolor[] };
}

/** Where `ppt_x` and the like are kept; the others have a value of their own. */
const PLACES = new Map<string, keyof Place>([
  ['ppt_x', 'x'],
  ['ppt_y', 'y'],
  ['ppt_w', 'w'],
  ['ppt_h', 'h'],
]);
const SCALARS = new Map<string, 'rotation' | 'shear' | 'opacity'>([
  ['ppt_r', 'rotation'],
  ['r', 'rotation'],
  ['style.rotation', 'rotation'],
  ['style.opacity', 'opacity'],
  ['xshear', 'shear'],
]);
const PARTS = new Map<string, Recolor['part']>([
  ['fillcolor', 'fill'],
  ['stroke.color', 'line'],
  ['style.color', 'text'],
  ['ppt_c', 'all'],
]);

const lerp = (a: number, b: number, p: number): number => a + (b - a) * p;
const lerpPair = (a: Pair, b: Pair, p: number): Pair => [lerp(a[0], b[0], p), lerp(a[1], b[1], p)];

function readNumber(values: Values, attr: string): number {
  const place = PLACES.get(attr);
  if (place) return values[place];
  if (attr === 'style.fontSize') return values.look.fontSize ?? 1;
  const scalar = SCALARS.get(attr);
  return scalar ? values[scalar] : 0;
}

function writeNumber(values: Values, attr: string, v: number): void {
  const place = PLACES.get(attr);
  const scalar = SCALARS.get(attr);
  if (place) values[place] = v;
  else if (attr === 'style.fontSize') values.look.fontSize = Math.max(0, Math.min(20, v));
  else if (scalar) values[scalar] = v;
}

function writeKeyword(values: Values, attr: string, word: string): void {
  const on = !['false', 'normal', 'none', 'hidden', '0'].includes(word.toLowerCase());
  switch (attr) {
    case 'style.visibility':
      values.visible = on;
      break;
    case 'style.fontWeight':
      values.look.bold = on;
      break;
    case 'style.fontStyle':
      values.look.italic = on;
      break;
    case 'style.textDecorationUnderline':
      values.look.underline = on;
      break;
    case 'fill.on':
      values.look.fill = on;
      break;
    case 'stroke.on':
      values.look.line = on;
      break;
  }
}

/** The value of an `<p:anim>` after the share `p`. */
function animated(
  b: Extract<Behavior, { kind: 'anim' }>,
  p: number,
  current: number,
  home: Place,
): Value | undefined {
  const number = (v: Value, at = 0): number => (typeof v === 'number' ? v : evaluateFormula(v, home, at) ?? 0);
  if (!b.keys) {
    const from = b.from === undefined ? current : number(b.from);
    const to = b.to === undefined ? from + number(b.by ?? 0) : number(b.to);
    if (b.calc === 'discrete') return p < 0.5 ? from : to;
    return lerp(from, to, p);
  }
  let i = 0;
  while (i < b.keys.length - 1 && b.keys[i + 1][0] <= p) i++;
  const [t0, v0, own] = b.keys[i];
  const next = b.keys[i + 1];
  // A formula holds up to the next key, and at the last one still.
  const formula = own ?? (next ? undefined : b.keys[i - 1]?.[2]);
  if (typeof v0 === 'string' && evaluateFormula(v0, home) === undefined) return v0;
  let value = number(v0);
  if (next && b.calc !== 'discrete' && next[0] > t0) {
    value = lerp(value, number(next[1]), Math.max(0, (p - t0) / (next[0] - t0)));
  }
  return formula === undefined ? value : number(formula, value);
}

const isKeyword = (attr: string): boolean => !PLACES.has(attr) && !SCALARS.has(attr) && attr !== 'style.fontSize';

/** Between two colors: straight, or around the hue circle. */
function mixColor(from: Rgb, to: Rgb, p: number, hue: 'cw' | 'ccw' | undefined): Rgb {
  if (!hue) return [0, 1, 2].map((i) => lerp(from[i], to[i], p)) as Rgb;
  const [a, b] = [rgbToHsl(...from), rgbToHsl(...to)];
  let turn = b[0] - a[0];
  if (hue === 'cw' && turn < 0) turn += 1;
  if (hue === 'ccw' && turn > 0) turn -= 1;
  const h = a[0] + turn * p;
  return hslToRgb(h - Math.floor(h), lerp(a[1], b[1], p), lerp(a[2], b[2], p));
}

function recolor(b: Extract<Behavior, { kind: 'color' }>, p: number): Recolor['mix'] {
  const rgb = (c: ThemeColor, theme: Theme): Rgb => parseHex(resolveColor({ ...c, alpha: undefined }, theme));
  return (base, theme) => {
    const from = b.from ? rgb(b.from, theme) : base;
    if (b.to) return mixColor(from, rgb(b.to, theme), p, b.hue);
    const by = b.by ?? [0, 0, 0];
    if (!b.byHsl) return from.map((v, i) => Math.max(0, Math.min(255, v + 255 * by[i] * p))) as Rgb;
    const [h, s, l] = rgbToHsl(...from);
    const hue = h + by[0] * p;
    const unit = (v: number): number => Math.max(0, Math.min(1, v));
    return hslToRgb(hue - Math.floor(hue), unit(s + by[1] * p), unit(l + by[2] * p));
  };
}

function apply(b: Behavior, p: number, values: Values, home: Place): void {
  switch (b.kind) {
    case 'set':
      if (isKeyword(b.attr)) writeKeyword(values, b.attr, String(b.to));
      else writeNumber(values, b.attr, typeof b.to === 'number' ? b.to : evaluateFormula(b.to, home) ?? 0);
      return;
    case 'anim': {
      const current = readNumber(values, b.attr);
      const v = animated(b, p, current, home);
      if (typeof v === 'string') writeKeyword(values, b.attr, v);
      else if (v !== undefined && !isKeyword(b.attr)) writeNumber(values, b.attr, b.sum ? current + v : v);
      return;
    }
    case 'reveal': {
      const filter = parseFilter(b.filter)!;
      if (filter.name === 'image') values.opacity = b.opacity ?? 1;
      else if (filter.name === 'fade') values.fade *= b.out ? 1 - p : p;
      else {
        const side = slideSide(filter);
        const away = b.out ? p : 1 - p;
        if (side) {
          values.move = [values.move[0] + side[0] * home.w * away, values.move[1] + side[1] * home.h * away];
          values.window = true;
          return;
        }
        if (away === 0) return;
        const region = revealRegion(filter.name, filter.argument, p);
        if (region) values.masks.push(b.out ? coverRegion(region) : region);
      }
      return;
    }
    case 'motion': {
      const start: Pair = b.from ?? [0, 0];
      const at: Pair = b.path !== undefined
        ? (({ x, y }) => [x, y] as Pair)(motionPathPoint(b.path, p) ?? { x: 0, y: 0 })
        : lerpPair(start, b.to ?? [start[0] + (b.by?.[0] ?? 0), start[1] + (b.by?.[1] ?? 0)], p);
      values.move = [values.move[0] + at[0], values.move[1] + at[1]];
      return;
    }
    case 'rotate': {
      const from = b.from ?? values.rotation;
      values.rotation = lerp(from, b.to ?? from + (b.by ?? 0), p);
      return;
    }
    case 'scale': {
      const from = b.from ?? values.scale;
      const by = b.by ?? [1, 1];
      values.scale = lerpPair(from, b.to ?? [from[0] * by[0], from[1] * by[1]], p);
      return;
    }
    case 'color': {
      const part = PARTS.get(b.attr);
      if (part) values.look.colors.push({ part, mix: recolor(b, p) });
      return;
    }
    case 'media':
      // The presenter's to play.
      return;
  }
}

/** The behaviors in the order they begin; `ms` since their effect did. */
function run(behaviors: readonly Behavior[], ms: number, values: Values, home: Place): void {
  const inOrder = [...behaviors].sort((a, b) => (a.delay ?? 0) - (b.delay ?? 0));
  for (const b of inOrder) {
    const at = progressOf(b, ms);
    if (at.phase === 'before' || (at.phase === 'after' && !b.hold)) continue;
    apply(b, at.p, values, home);
  }
}

const NOWHERE: Place = { x: 0, y: 0, w: 0, h: 0 };

/**
 * The state `timing` gives its object. `entrance` hides it until a behavior
 * shows it. `units` is how many words or letters come before it and in all.
 */
export function playTiming(
  timing: Timing,
  { elapsedMs, sinceNextMs }: EffectClock,
  slide: { w: number; h: number },
  entrance: boolean,
  unit = 0,
): AnimState {
  const t = elapsedMs - (timing.iterate ? timing.iterate.step * unit : 0);
  const waiting = { ...IDENTITY, hidden: entrance };
  if (t < 0) return waiting;
  const whole = timingMs(timing);
  const stopped = isEndless(timing) && timing.untilNext && sinceNextMs !== undefined;
  const over = stopped || (!isEndless(timing) && t >= whole);
  if (over && timing.rewind) return waiting;
  const span = spanMs(timing);
  const into = span > 0 ? eased(runTime(timing, span, stopped ? span : t) / span, timing.accel, timing.decel) * span : 0;

  const values = (home: Place): Values => {
    const out: Values = {
      ...home,
      rotation: 0,
      shear: 0,
      opacity: 1,
      fade: 1,
      scale: [1, 1],
      move: [0, 0],
      visible: !entrance,
      window: false,
      masks: [],
      look: { colors: [] },
    };
    // Past its end every behavior is over, those that take no time too.
    run(timing.behaviors, over && into >= span ? Math.max(t, span) : into, out, home);
    const { after } = timing;
    const since = after?.onNext ? sinceNextMs : t - whole;
    if (after && since !== undefined && since >= 0) run(after.behaviors, since, out, home);
    return out;
  };

  const still = values(NOWHERE);
  if (!still.visible) return { ...IDENTITY, hidden: true };
  const { colors, ...look } = still.look;
  const state: AnimState = {
    ...IDENTITY,
    opacity: Math.max(0, Math.min(1, still.opacity * still.fade)),
    ...(colors.length > 0 && { look: { ...look, colors } }),
    ...(colors.length === 0 && Object.keys(look).length > 0 && { look }),
    ...(still.masks.length > 0 && { masks: still.masks }),
    ...(still.window && { window: true as const }),
  };
  if (!timing.behaviors.some(movesObject) && !timing.after?.behaviors.some(movesObject)) return state;
  return {
    ...state,
    atBox: [
      (box: Rect) => {
        const [w, h] = [box.w / slide.w, box.h / slide.h];
        const home = { x: box.x / slide.w + w / 2, y: box.y / slide.h + h / 2, w, h };
        const v = values(home);
        return {
          ...IDENTITY,
          dx: (v.x - home.x + v.move[0]) * slide.w,
          dy: (v.y - home.y + v.move[1]) * slide.h,
          rotation: (v.rotation * Math.PI) / 180,
          stretch: [(w ? v.w / w : 1) * v.scale[0], (h ? v.h / h : 1) * v.scale[1]] as const,
          ...(v.shear !== 0 && { shear: v.shear }),
        };
      },
    ],
  };
}

function movesObject(b: Behavior): boolean {
  switch (b.kind) {
    case 'motion':
    case 'rotate':
    case 'scale':
      return true;
    case 'reveal':
      return parseFilter(b.filter)?.name === 'slide';
    case 'set':
    case 'anim':
      return PLACES.has(b.attr) || ['rotation', 'shear'].includes(SCALARS.get(b.attr) ?? '');
    default:
      return false;
  }
}
