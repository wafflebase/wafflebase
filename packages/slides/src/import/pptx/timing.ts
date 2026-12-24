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
 * Effects map through `presetInfo`. What the engine cannot play as PowerPoint
 * does is kept in `pptxPreset` and counted. Trigger sequences and media nodes
 * are dropped and counted.
 */

import type { AnimEasing, AnimStart } from '../../model/element';
import type { SlideAnimation } from '../../model/presentation';
import { generateId } from '../../model/element';
import { effectPreset, presetInfo, type PresetInfo, type PresetRef } from '../../anim/presets';
import { motionPathPoint } from '../../anim/motion-path';
import type { ImportReport } from './report';
import { attr, attrInt, child, children, descendant } from './xml';

export interface TimingContext {
  spidToElementId: Map<string, string>;
  report: ImportReport;
}

/** Real trees are three deep. */
const MAX_DEPTH = 16;
/** Paragraph builds listed per slide; a `<p:pRg>` may claim any range. */
const MAX_PARAGRAPHS = 10_000;
/** The engine's own growth, in 1/1000 percent. */
export const GROW_SCALE = 130_000;
/** A full turn, in 1/60000 degree. */
export const FULL_TURN = 21_600_000;

export function parseTiming(timingEl: Element | undefined, ctx: TimingContext): SlideAnimation[] {
  if (!timingEl) return [];
  const { report } = ctx;
  report.animationMediaDropped += descendants(timingEl, 'audio', 'video').length;

  const root = path(timingEl, 'tnLst', 'par', 'cTn', 'childTnLst');
  const sequences = (root ? children(root, 'seq') : []).map((seq) => child(seq, 'cTn'));
  const byType = (type: string) => sequences.filter((s) => s && attr(s, 'nodeType') === type);
  report.animationTriggersDropped += byType('interactiveSeq').length;
  const main = byType('mainSeq')[0];
  if (!main) return [];

  const out: SlideAnimation[] = [];
  const budget = { paragraphs: MAX_PARAGRAPHS };
  for (const click of parsOf(main)) {
    let lostClick = false;
    effectsOf(click).forEach((cTn, i) => {
      const anim = parseEffect(cTn, resolveStart(cTn, i === 0), ctx, budget);
      if (!anim) {
        lostClick ||= resolveStart(cTn, i === 0) === 'onClick';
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

/** The effects at or under a time node, in order. */
function effectsOf(cTn: Element, depth = 0): Element[] {
  const isEffect = attr(cTn, 'presetClass') || attr(cTn, 'nodeType')?.endsWith('Effect');
  const nested = isEffect || depth >= MAX_DEPTH ? [] : parsOf(cTn);
  if (nested.length > 0) return nested.flatMap((el) => effectsOf(el, depth + 1));
  // A click without anything in it is no effect.
  return isEffect || depth > 0 ? [cTn] : [];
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
  // Playing a video or an OLE object leaves the element itself as it is.
  if (written.class === 'mediacall' || written.class === 'verb') {
    report.animationMediaDropped += 1;
    return undefined;
  }
  const target = descendant(cTn, 'spTgt');
  const elementId = target && ctx.spidToElementId.get(attr(target, 'spid') ?? '');
  if (!elementId) {
    report.animationTargetsMissing += 1;
    return undefined;
  }

  const preset = (old ? oldExportPreset(written) : undefined) ?? {
    ...presetInfo(written),
    ref: written,
  };
  const motionPath = descendant(cTn, 'animMotion')?.getAttribute('path') ?? undefined;
  const paragraphs = paragraphRange(target, budget);
  const unknown = preset.unknown || (preset.motion === 'path' && !motionPathPoint(motionPath, 1));
  if (unknown) report.animationPresetsUnmapped += 1;
  else if (preset.approximate || differs(cTn, target, preset)) report.animationsApproximated += 1;

  const behaviors = behaviorsOf(cTn);
  const easing = easingOf([cTn, ...behaviors]);
  const delayMs = startDelay(cTn);
  const anim: SlideAnimation = {
    id: generateId(),
    elementId,
    category: preset.category,
    effect: preset.unknown && preset.category === 'emphasis' ? 'pulse' : preset.effect,
    start,
    durationMs: durationOf(cTn, behaviors),
    easing,
  };
  if (preset.direction) anim.direction = preset.direction;
  if (delayMs > 0) anim.delayMs = delayMs;
  if (paragraphs) anim.byParagraph = true;
  if (paragraphs?.length) {
    anim.paragraphs = paragraphs.map((index, i) => ({ index, start: i === 0 ? start : 'withPrev' }));
  }
  if (motionPath !== undefined) anim.motionPath = motionPath;
  if (!isPlain(preset)) {
    const filter = preset.approximate && descendant(cTn, 'animEffect')?.getAttribute('filter');
    anim.pptxPreset = { ...preset.ref, ...(filter && { filter }) };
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

/** Whether PowerPoint plays the effect with settings the engine has none for. */
function differs(cTn: Element, target: Element, preset: PresetInfo): boolean {
  if (descendant(cTn, 'iterate')) return true; // by word or letter
  // Part of a chart, a table or a line of text.
  if (children(target).some((el) => !['txEl', 'bg'].includes(el.localName))) return true;
  if (descendant(target, 'charRg')) return true;
  if ([cTn, ...behaviorsOf(cTn)].some((el) => (attr(el, 'repeatCount') ?? '1000') !== '1000')) {
    return true;
  }
  if (preset.effect === 'grow') {
    const by = descendant(cTn, 'animScale') && path(descendant(cTn, 'animScale')!, 'by');
    return !!by && (attr(by, 'x') !== String(GROW_SCALE) || attr(by, 'y') !== String(GROW_SCALE));
  }
  const turn = preset.motion === 'spin' ? descendant(cTn, 'animRot') : undefined;
  return !!turn && attr(turn, 'by') !== String(FULL_TURN);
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

/** The time a node waits, in ms; 0 for one that waits for an event. */
function startDelay(cTn: Element): number {
  return conditions(cTn).map((cond) => Number(attr(cond, 'delay') ?? NaN)).find(isMs) ?? 0;
}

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
