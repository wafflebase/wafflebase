/**
 * Parse a slide's `<p:timing>` into a flat `SlideAnimation[]`.
 *
 * `<p:timing>` holds a SMIL-like tree of time nodes. The main sequence has one
 * `<p:par>` per click; PowerPoint nests two more levels in it:
 *
 *   p:seq > p:cTn nodeType="mainSeq"
 *     > p:par (click)                        starts at delay="indefinite"
 *       > p:par (with / after group)         starts at the time so far
 *         > p:par > p:cTn presetClass … nodeType="clickEffect"   the effect
 *           > p:set | p:anim | p:animEffect | …   its behaviors
 *
 * Our own exporter left the middle level out until it wrote real ones, so an
 * effect is found by what it is, not by its depth. The level's delay is the end
 * of what ran before, which `AnimStart` already says; only the effect's own
 * delay is read.
 *
 * Effects map through `presetInfo`. Where the plain fields do not say all that
 * the effect does, its behaviors go along (`behaviors.ts`); only what they leave
 * out is counted. An `interactiveSeq` has the same tree and becomes a trigger.
 */

import type { AnimEasing, AnimStart } from '../../model/element';
import { MAX_TRIGGERS, type SlideAnimation, type SlideTrigger } from '../../model/presentation';
import { generateId } from '../../model/element';
import { MAX_MEDIA_SLIDES, type MediaPlayback } from '../../model/media';
import { spanMs } from '../../anim/behaviors';
import { effectPreset, presetInfo, type PresetInfo, type PresetRef } from '../../anim/presets';
import { motionPathPoint } from '../../anim/motion-path';
import { isPlainTiming, isStopSound, parseBehaviors, startDelay } from './behaviors';
import type { ClrMap } from './color';
import type { ImportReport } from './report';
import { soundOf } from './sounds';
import { attr, attrBool, attrInt, child, children, descendant } from './xml';

export interface TimingContext {
  spidToElementId: Map<string, string>;
  report: ImportReport;
  clrMap?: ClrMap;
  /** Elements whose video or sound came along. */
  mediaElementIds?: ReadonlySet<string>;
  /** Pictures that may have lost theirs, which `parsePic` has counted. */
  pictureIds?: ReadonlySet<string>;
}

export interface ParsedTiming {
  animations: SlideAnimation[];
  triggers: SlideTrigger[];
  /** How the video or sound of each element plays. */
  media: Map<string, MediaPlayback>;
}

/** Real trees are three deep. */
const MAX_DEPTH = 16;
/** Paragraph builds listed per slide; a `<p:pRg>` may claim any range. */
const MAX_PARAGRAPHS = 10_000;
/** The engine's own growth, in 1/1000 percent. */
export const GROW_SCALE = 130_000;
/** A full turn, in 1/60000 degree. */
export const FULL_TURN = 21_600_000;

export function parseTiming(timingEl: Element | undefined, ctx: TimingContext): ParsedTiming {
  const out: ParsedTiming = { animations: [], triggers: [], media: new Map() };
  if (!timingEl) return out;
  const root = path(timingEl, 'tnLst', 'par', 'cTn', 'childTnLst');
  parseMediaNodes(timingEl, root, ctx, out.media);
  const budget = { paragraphs: MAX_PARAGRAPHS };
  for (const seq of root ? children(root, 'seq') : []) {
    const cTn = child(seq, 'cTn');
    if (!cTn) continue;
    if (attr(cTn, 'nodeType') === 'mainSeq') {
      if (out.animations.length === 0) out.animations = parseSequence(cTn, ctx, budget);
    } else if (attr(cTn, 'nodeType') === 'interactiveSeq') {
      const elementId = triggerElement(cTn, ctx);
      if (!elementId || out.triggers.length >= MAX_TRIGGERS) {
        ctx.report.animationTriggersDropped += 1;
        continue;
      }
      const animations = parseSequence(cTn, ctx, budget);
      if (animations.length > 0) out.triggers.push({ elementId, animations });
    }
  }
  return out;
}

/** The element whose click starts a sequence. */
function triggerElement(cTn: Element, ctx: TimingContext): string | undefined {
  const list = child(cTn, 'stCondLst');
  const click = (list ? children(list, 'cond') : []).find((c) => attr(c, 'evt') === 'onClick');
  const target = click && path(click, 'tgtEl', 'spTgt');
  return target && ctx.spidToElementId.get(attr(target, 'spid') ?? '');
}

/**
 * `<p:video>` and `<p:audio>`: how loud a medium is and whether it starts over.
 * The sound of an effect hangs below that effect, which reads it.
 */
function parseMediaNodes(
  timingEl: Element,
  root: Element | undefined,
  { spidToElementId, mediaElementIds, pictureIds, report }: TimingContext,
  out: Map<string, MediaPlayback>,
): void {
  for (const node of descendants(timingEl, 'audio', 'video')) {
    if (descendant(node, 'sndTgt') && isEffect(node.parentNode?.parentNode as Element | null)) continue;
    const media = child(node, 'cMediaNode');
    const target = media && path(media, 'tgtEl', 'spTgt');
    const elementId = target && spidToElementId.get(attr(target, 'spid') ?? '');
    if (!media || !elementId || node.parentNode !== root || !mediaElementIds?.has(elementId)) {
      if (!elementId || !pictureIds?.has(elementId)) report.animationMediaDropped += 1;
      continue;
    }
    const cTn = child(media, 'cTn');
    const volume = attrInt(media, 'vol');
    const slides = attrInt(media, 'numSld') ?? 1;
    out.set(elementId, {
      ...(volume !== undefined && { volume: Math.max(0, Math.min(1, volume / 100_000)) }),
      ...(slides > 1 && { slides: Math.min(slides, MAX_MEDIA_SLIDES) }),
      ...(attrBool(media, 'mute') && { muted: true as const }),
      ...(cTn && repeats(cTn)),
      ...(attrBool(media, 'showWhenStopped') === false && { hideStopped: true as const }),
      ...(attrBool(node, 'fullScrn') && { fullScreen: true as const }),
    });
  }
}

/** How often and for how long a medium plays; `repeatCount` is in thousandths. */
function repeats(cTn: Element): Pick<MediaPlayback, 'loop' | 'repeat' | 'repeatMs'> {
  const [count, dur] = [attr(cTn, 'repeatCount'), attr(cTn, 'repeatDur')];
  const [times, ms] = [Number(count ?? NaN) / 1000, Number(dur ?? NaN)];
  return {
    ...((count === 'indefinite' || dur === 'indefinite') && { loop: true as const }),
    ...(Number.isFinite(times) && times > 0 && times !== 1 && { repeat: times }),
    ...(Number.isFinite(ms) && ms > 0 && { repeatMs: ms }),
  };
}

/** What is heard as an effect starts, `<p:audio>` in its `<p:subTnLst>`. */
function effectSound(cTn: Element, report: ImportReport): Pick<SlideAnimation, 'sound' | 'soundVolume'> {
  for (const list of ['subTnLst', 'childTnLst'].flatMap((name) => child(cTn, name) ?? [])) {
    if (children(list, 'cmd').some(isStopSound)) return { sound: 'stop' };
    const media = children(list, 'audio').flatMap((el) => child(el, 'cMediaNode') ?? [])[0];
    const target = media && path(media, 'tgtEl', 'sndTgt');
    const sound = target && soundOf(target, report);
    if (!sound) continue;
    const volume = attrBool(media, 'mute') ? 0 : attrInt(media, 'vol');
    return { sound, ...(volume !== undefined && { soundVolume: Math.max(0, Math.min(1, volume / 100_000)) }) };
  }
  return {};
}

function parseSequence(cTn: Element, ctx: TimingContext, budget: { paragraphs: number }): SlideAnimation[] {
  const out: SlideAnimation[] = [];
  for (const click of parsOf(cTn)) {
    let lostClick = false;
    effectsOf(click).forEach((effect, i) => {
      const anim = parseEffect(effect, resolveStart(effect, i === 0), ctx, budget);
      if (!anim) {
        lostClick ||= resolveStart(effect, i === 0) === 'onClick';
        return;
      }
      // What ran with a dropped effect still waits for its click.
      if (lostClick) anim.start = 'onClick';
      lostClick = false;
      if (!joinParagraphs(out[out.length - 1], anim)) out.push(anim);
    });
  }
  return out;
}

function path(el: Element, ...names: string[]): Element | undefined {
  return names.reduce<Element | undefined>((at, name) => at && child(at, name), el);
}

function descendants(el: Element, ...names: string[]): Element[] {
  const all = el.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) if (names.includes(all[i].localName)) out.push(all[i]);
  return out;
}

/** The `<p:cTn>` of each `<p:par>` in a time node. */
function parsOf(cTn: Element): Element[] {
  const list = child(cTn, 'childTnLst');
  return (list ? children(list, 'par') : []).flatMap((par) => child(par, 'cTn') ?? []);
}

const isEffect = (el: Element | null): boolean =>
  el?.localName === 'cTn' && !!(attr(el, 'presetClass') || attr(el, 'nodeType')?.endsWith('Effect'));

/** The effects at or under a time node, in order. */
function effectsOf(cTn: Element, depth = 0): Element[] {
  const found = isEffect(cTn);
  const nested = found || depth >= MAX_DEPTH ? [] : parsOf(cTn);
  if (nested.length > 0) return nested.flatMap((el) => effectsOf(el, depth + 1));
  // A click without anything in it is no effect.
  return found || depth > 0 ? [cTn] : [];
}

/**
 * Files we exported before we wrote PowerPoint's own tree start every effect
 * on `evt="onNext"`, which PowerPoint only has on the sequence. They also have
 * some of the presets wrong; read back what they meant.
 */
function isOwnOldExport(cTn: Element): boolean {
  return conditions(cTn).some((cond) => attr(cond, 'evt') === 'onNext');
}

const OLD_FLY_SUBTYPES = new Map<number | undefined, string>([
  [1, 'right'],
  [2, 'left'],
  [4, 'up'],
  [8, 'down'],
]);

function oldExportPreset({ class: cls, id, subtype }: PresetRef): ReturnType<typeof effectPreset> {
  if (cls === 'entr' && id === 8) return effectPreset('spin', undefined);
  if (cls === 'emph' && id === 18) return effectPreset('pulse', undefined);
  if (id !== 2 || (cls !== 'entr' && cls !== 'exit')) return undefined;
  return effectPreset(cls === 'entr' ? 'flyIn' : 'flyOut', OLD_FLY_SUBTYPES.get(subtype));
}

function parseEffect(
  cTn: Element,
  start: AnimStart,
  ctx: TimingContext,
  budget: { paragraphs: number },
): SlideAnimation | undefined {
  const { report } = ctx;
  const old = isOwnOldExport(cTn);
  const written: PresetRef = {
    class: attr(cTn, 'presetClass') ?? '',
    id: attrInt(cTn, 'presetID') ?? 0,
    ...(attrInt(cTn, 'presetSubtype') !== undefined && { subtype: attrInt(cTn, 'presetSubtype') }),
  };
  const target = descendant(cTn, 'spTgt');
  const elementId = target && ctx.spidToElementId.get(attr(target, 'spid') ?? '');
  if (!elementId) {
    report.animationTargetsMissing += 1;
    return undefined;
  }
  // Running an embedded object, or playing a medium that did not come along,
  // leaves the element itself as it is.
  if (written.class === 'verb' || (written.class === 'mediacall' && !ctx.mediaElementIds?.has(elementId))) {
    if (written.class === 'verb' || !ctx.pictureIds?.has(elementId)) report.animationMediaDropped += 1;
    return undefined;
  }

  const preset = (old ? oldExportPreset(written) : undefined) ?? {
    ...presetInfo(written),
    ref: written,
  };
  const motionPath = descendant(cTn, 'animMotion')?.getAttribute('path') ?? undefined;
  const paragraphs = paragraphRange(target, budget);
  const read = old ? undefined : parseBehaviors(cTn, written, ctx.clrMap);
  const parsed = read && read.timing.behaviors.length > 0 ? read : undefined;
  const unknown = preset.unknown || (preset.motion === 'path' && !motionPathPoint(motionPath, 1));
  if (unknown && !parsed) report.animationPresetsUnmapped += 1;
  else if (parsed ? parsed.incomplete || targetsPart(target) : preset.approximate) report.animationsApproximated += 1;

  const behaviors = behaviorsOf(cTn);
  const easing = easingOf([cTn, ...behaviors]);
  const delayMs = startDelay(cTn);
  const precise = parsed && !isPlainTiming(parsed.timing, preset.ref) ? parsed.timing : undefined;
  const anim: SlideAnimation = {
    id: generateId(),
    elementId,
    category: preset.category,
    effect: preset.unknown && preset.category === 'emphasis' ? 'pulse' : preset.effect,
    start,
    durationMs: precise ? spanMs(precise) : durationOf(cTn, behaviors),
    easing,
  };
  if (preset.direction) anim.direction = preset.direction;
  if (delayMs > 0) anim.delayMs = delayMs;
  if (paragraphs) anim.byParagraph = true;
  if (paragraphs?.length) {
    anim.paragraphs = paragraphs.map((index, i) => ({ index, start: i === 0 ? start : 'withPrev' }));
  }
  Object.assign(anim, effectSound(cTn, report));
  if (motionPath !== undefined) anim.motionPath = motionPath;
  if (!isPlain(preset)) {
    const filter = preset.approximate && descendant(cTn, 'animEffect')?.getAttribute('filter');
    anim.pptxPreset = { ...preset.ref, ...(filter && { filter }) };
  }
  if (precise) {
    const { effect, direction, durationMs } = anim;
    anim.timing = JSON.stringify({ of: { effect, ...(direction && { direction }), durationMs, easing }, ...precise });
  }
  return anim;
}

/** Whether the effect and direction alone say which preset this is. */
function isPlain({ effect, direction, ref }: PresetInfo & { ref: PresetRef }): boolean {
  const plain = effectPreset(effect, direction)?.ref;
  return (
    plain?.class === ref.class &&
    plain.id === ref.id &&
    (plain.subtype ?? 0) === (direction ? ref.subtype : 0)
  );
}

/** Whether the effect is for a part of its shape that we can only move whole. */
function targetsPart(target: Element): boolean {
  if (children(target).some((el) => !['txEl', 'bg'].includes(el.localName))) return true;
  return !!descendant(target, 'charRg');
}

function resolveStart(cTn: Element, first: boolean): AnimStart {
  switch (attr(cTn, 'nodeType')) {
    case 'clickEffect':
      return 'onClick';
    case 'withEffect':
      return 'withPrev';
    case 'afterEffect':
      return 'afterPrev';
  }
  for (const cond of conditions(cTn)) {
    if (attr(cond, 'evt') === 'onNext' || attr(cond, 'delay') === 'indefinite') return 'onClick';
    if (attr(cond, 'evt') === 'onEnd') return 'afterPrev';
  }
  return first ? 'onClick' : 'withPrev';
}

function conditions(cTn: Element): Element[] {
  const list = child(cTn, 'stCondLst');
  return list ? children(list, 'cond') : [];
}

const isMs = (v: number): boolean => Number.isFinite(v) && v >= 0;

/** The `<p:cTn>` of what changes the element over time, so not of a `<p:set>`. */
function behaviorsOf(cTn: Element): Element[] {
  const list = child(cTn, 'childTnLst');
  return (list ? children(list) : [])
    .filter((el) => el.localName !== 'set')
    .flatMap((el) => path(el, 'cBhvr', 'cTn') ?? []);
}

/**
 * PowerPoint puts the time on the behaviors, not on the effect: it ends with
 * the last of them. One that only sets a value takes none.
 */
function durationOf(cTn: Element, behaviors: Element[]): number {
  const own = Number(attr(cTn, 'dur') ?? NaN);
  if (isMs(own)) return own;
  const ends = behaviors.flatMap((el) => {
    const dur = Number(attr(el, 'dur') ?? NaN);
    return isMs(dur) ? startDelay(el) + dur * (attr(el, 'autoRev') === '1' ? 2 : 1) : [];
  });
  if (ends.length > 0) return ends.reduce((a, b) => Math.max(a, b), 0);
  const list = child(cTn, 'childTnLst');
  return list && children(list).some((el) => el.localName !== 'set') ? 500 : 0;
}

/** `accel` / `decel` are the shares of the time spent on either; none is linear. */
function easingOf(nodes: Element[]): AnimEasing {
  const has = (name: string): boolean => nodes.some((el) => (attrInt(el, name) ?? 0) > 0);
  if (has('accel')) return has('decel') ? 'easeInOut' : 'easeIn';
  return has('decel') ? 'easeOut' : 'linear';
}

/**
 * The paragraphs `<p:txEl><p:pRg>` names: `undefined` for a target that is not
 * a range of them, empty for one that covers the whole text.
 */
function paragraphRange(target: Element, budget: { paragraphs: number }): number[] | undefined {
  const range = path(target, 'txEl', 'pRg');
  if (!range) return undefined;
  const [st, end] = [attrInt(range, 'st') ?? 0, attrInt(range, 'end') ?? 0];
  // 0–9999 is how our old exports wrote "every paragraph".
  if (!Number.isInteger(st) || st < 0 || !(end >= st) || end - st >= Math.min(9999, budget.paragraphs)) {
    return [];
  }
  const count = Math.floor(end - st) + 1;
  budget.paragraphs -= count;
  return Array.from({ length: count }, (_, i) => st + i);
}

/**
 * PowerPoint writes "by paragraph" as one effect for each. Put `next` into
 * `anim` when it is the same effect on more paragraphs of the same text.
 */
function joinParagraphs(anim: SlideAnimation | undefined, next: SlideAnimation): boolean {
  if (!anim?.paragraphs || !next.paragraphs) return false;
  const effect = ({ id: _, start: _s, paragraphs: _p, ...rest }: SlideAnimation): string =>
    JSON.stringify(rest);
  if (effect(anim) !== effect(next)) return false;
  if (anim.paragraphs.some((p) => next.paragraphs!.some((n) => n.index === p.index))) return false;
  anim.paragraphs.push(...next.paragraphs.map((p, i) => (i === 0 ? { ...p, start: next.start } : p)));
  return true;
}
