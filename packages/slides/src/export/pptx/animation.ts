/**
 * Serialize slide transitions and object animations to OOXML; the inverse of
 * `src/import/pptx/transition-map.ts` and `src/import/pptx/timing.ts`.
 *
 * `slide.transition` and `slide.animations` hold whatever JSON was persisted
 * (an import, the content PUT API, an older schema), so nothing here
 * interpolates one of their values raw: numbers go through `toXmlInt`, names
 * through a closed `Map` (an object lookup would consult the prototype chain)
 * and the two free strings, a preset's class and a motion path, are escaped.
 */

import type { AnimEasing } from '../../model/element.js';
import type { SlideAnimation, SlideTransition } from '../../model/presentation.js';
import { SIDE, animationPreset, effectPreset, presetFilter, type PresetInfo, type PresetRef } from '../../anim/presets.js';
import { animationTiming, withEasing } from '../../anim/behaviors.js';
import type { UnitCounter } from '../../anim/paragraph-counts.js';
import { expandParagraphs, scheduled, timingRate } from '../../anim/timeline.js';
import type { SlideTrigger } from '../../model/presentation.js';
import type { SlideMedia } from '../../model/media.js';
import { timingXml } from './behaviors.js';
import { autoAdvanceMs } from '../../anim/transition.js';
import { transitionEffect, type TransitionEffect, type TransitionNamespace } from '../../anim/transition-effects.js';
import { FULL_TURN, GROW_SCALE } from '../../import/pptx/timing.js';
import { soundAttrs, type SoundRIdResolver } from './link.js';
import { escapeXmlAttr } from './xml.js';

// ---------------------------------------------------------------------------
// Transition serialization
// ---------------------------------------------------------------------------

/**
 * `SlideTransition['type']` → effect tag. `'none'` is an instant cut and
 * `'slide'` the closest directional effect.
 */
const TYPE_TO_TAG = new Map<string, string>([
  ['none', 'cut'],
  ['fade', 'fade'],
  ['dissolve', 'dissolve'],
  ['slide', 'push'],
  ['wipe', 'wipe'],
  ['push', 'push'],
]);
/** Those PowerPoint has only since 2010, outside the `p:` namespace. */
const TYPE_TO_P14_TAG = new Map<string, string>([
  ['flip', 'flip'],
  ['cube', 'prism'],
]);

/** The integer an attribute expects, or `fallback` for anything else. */
function toXmlInt(value: unknown, fallback: number): string {
  const n = Number(value);
  return String(Number.isFinite(n) ? Math.round(n) : fallback);
}

/** What the importer reads each `spd` as. */
const SPEEDS = new Map<number, string>([
  [250, 'fast'],
  [500, 'med'],
  [1000, 'slow'],
]);

/** Milliseconds → the closest `spd`. */
function msToSpd(ms: number): string {
  if (ms <= 375) return 'fast';
  if (ms <= 750) return 'med';
  return 'slow';
}

/** The side the next slide comes from → `dir`, the way it moves. */
const DIR_TO_ATTR = new Map<string, string>([
  ['left', 'r'],
  ['right', 'l'],
  ['up', 'd'],
  ['down', 'u'],
]);

const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const P14_NS = 'http://schemas.microsoft.com/office/powerpoint/2010/main';

/**
 * Serialize a `SlideTransition` to `<p:transition>`. What only PowerPoint 2010+
 * knows, a duration `spd` has no word for or a 3-D effect, comes in
 * `<mc:AlternateContent>` with the closest plain transition as its fallback.
 */
export function transitionToXml(t: SlideTransition, soundRId?: SoundRIdResolver): string {
  const sound = transitionSoundXml(t, soundRId);
  const spd = msToSpd(t.durationMs);
  const advance = autoAdvanceMs(t);
  const attrs =
    (spd !== 'med' ? ` spd="${spd}"` : '') +
    (t.advanceOnClick === false ? ' advClick="0"' : '') +
    (advance !== undefined ? ` advTm="${toXmlInt(advance, 0)}"` : '');

  const exact = transitionEffect(t);
  if (exact) return exactTransitionXml(t, exact, attrs, sound);

  const p14 = TYPE_TO_P14_TAG.get(t.type);
  const tag = p14 ? 'fade' : (TYPE_TO_TAG.get(t.type) ?? 'cut');
  // Without a direction our wipe starts at the left, OOXML's at the right.
  const direction = t.direction ?? (tag === 'wipe' ? 'left' : undefined);
  const dir = tag === 'push' || tag === 'wipe' ? DIR_TO_ATTR.get(direction as string) : undefined;
  const effect = `<p:${tag}${dir ? ` dir="${dir}"` : ''}/>`;
  const plain = `<p:transition${attrs}>${effect}${sound}</p:transition>`;

  const timed = tag !== 'cut' && t.durationMs >= 0 && !SPEEDS.has(t.durationMs);
  if (!p14 && !timed) return plain;
  const duration = timed ? ` p14:dur="${toXmlInt(t.durationMs, 500)}"` : '';
  return (
    `<mc:AlternateContent xmlns:mc="${MC_NS}">` +
    `<mc:Choice xmlns:p14="${P14_NS}" Requires="p14">` +
    `<p:transition${attrs}${duration}>${p14 ? `<p14:${p14}/>` : effect}${sound}</p:transition>` +
    `</mc:Choice><mc:Fallback>${plain}</mc:Fallback></mc:AlternateContent>`
  );
}

/** `<p:sndAc>`: a sound that plays as the slide comes, or an end to the one before. */
function transitionSoundXml(t: SlideTransition, soundRId: SoundRIdResolver | undefined): string {
  const sound = soundAttrs(t.sound, soundRId);
  if (!sound) return '';
  if (sound === 'stop') return '<p:sndAc><p:endSnd/></p:sndAc>';
  return `<p:sndAc><p:stSnd${t.soundLoop === true ? ' loop="1"' : ''}><p:snd${sound}/></p:stSnd></p:sndAc>`;
}

const NAMESPACES: Readonly<Record<TransitionNamespace, string>> = {
  p: '',
  p14: P14_NS,
  p15: 'http://schemas.microsoft.com/office/powerpoint/2012/main',
  p159: 'http://schemas.microsoft.com/office/powerpoint/2015/09/main',
};

/** One of PowerPoint's own effects, as it was read. A fade stands in for one it has since 2010. */
function exactTransitionXml(t: SlideTransition, effect: TransitionEffect, attrs: string, sound: string): string {
  const { name, ns } = effect;
  const own = [...effect.attrs].map(([key, value]) => ` ${key}="${escapeXmlAttr(value)}"`).join('');
  const tag = `<${ns}:${name}${own}/>`;
  const timed = t.durationMs >= 0 && !SPEEDS.has(t.durationMs);
  if (ns === 'p' && !timed) return `<p:transition${attrs}>${tag}${sound}</p:transition>`;
  const required = ns === 'p' || ns === 'p14' ? 'p14' : ns;
  const declared = [...new Set(['p14', required])] as Array<'p14' | 'p15' | 'p159'>;
  return (
    `<mc:AlternateContent xmlns:mc="${MC_NS}">` +
    `<mc:Choice${declared.map((n) => ` xmlns:${n}="${NAMESPACES[n]}"`).join('')} Requires="${required}">` +
    `<p:transition${attrs} p14:dur="${toXmlInt(t.durationMs, 500)}">${tag}${sound}</p:transition></mc:Choice>` +
    `<mc:Fallback><p:transition${attrs}>${ns === 'p' ? tag : '<p:fade/>'}${sound}</p:transition></mc:Fallback></mc:AlternateContent>`
  );
}

// ---------------------------------------------------------------------------
// Animation (timing) serialization
// ---------------------------------------------------------------------------

/** `AnimStart` → `nodeType`, defaulting to a click. */
const START_TO_NODE_TYPE = new Map<string, string>([
  ['onClick', 'clickEffect'],
  ['withPrev', 'withEffect'],
  ['afterPrev', 'afterEffect'],
]);

/** `AnimCategory` → `presetClass`, for an effect we do not know. */
const CATEGORY_TO_CLASS = new Map<string, string>([
  ['entrance', 'entr'],
  ['exit', 'exit'],
  ['emphasis', 'emph'],
]);

/** Absent easing is the engine's default, `easeInOut`. */
function easingAttrs(easing: AnimEasing | undefined): string {
  switch (easing) {
    case 'easeIn':
      return ' accel="100000"';
    case 'easeOut':
      return ' decel="100000"';
    case 'linear':
      return '';
    default:
      return ' accel="50000" decel="50000"';
  }
}

type Key = string | number;

/**
 * The behaviors that make up an effect. PowerPoint plays these; the preset
 * beside them only names the entry of its menu.
 */
function behaviorsXml(
  anim: SlideAnimation,
  { category, motion, ref }: PresetInfo & { ref: PresetRef },
  target: string,
): string {
  const ms = Math.max(0, Number(toXmlInt(anim.durationMs, 500)));
  const easing = easingAttrs(anim.easing);
  const exit = category === 'exit';
  const cBhvr = (attrName: string, timing: string, inner = ''): string =>
    `<p:cBhvr><p:cTn id="0" ${timing}${inner ? `>${inner}</p:cTn>` : '/>'}${target}` +
    (attrName && `<p:attrNameLst>${attrName.split(' ').map((n) => `<p:attrName>${n}</p:attrName>`).join('')}</p:attrNameLst>`) +
    `</p:cBhvr>`;
  const running = (attrName = '', dur = ms, more = ''): string =>
    cBhvr(attrName, `dur="${dur}"${more}${easing} fill="hold"`);
  const visibility = (value: string, delay: number): string =>
    `<p:set>` +
    cBhvr('style.visibility', 'dur="1" fill="hold"', `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`) +
    `<p:to><p:strVal val="${value}"/></p:to></p:set>`;
  const filtered = (filter: string): string =>
    `<p:animEffect transition="${exit ? 'out' : 'in'}" filter="${escapeXmlAttr(filter)}">` +
    `${running()}</p:animEffect>`;
  const val = (v: Key): string =>
    typeof v === 'number' ? `<p:fltVal val="${v}"/>` : `<p:strVal val="${v}"/>`;
  /** From `away` to where the element belongs, or back on an exit. */
  const moved = (attrName: string, away: Key, home: Key = `#${attrName}`): string => {
    const [from, to] = exit ? [home, away] : [away, home];
    return (
      `<p:anim calcmode="lin" valueType="num">${running(attrName)}<p:tavLst>` +
      `<p:tav tm="0"><p:val>${val(from)}</p:val></p:tav>` +
      `<p:tav tm="100000"><p:val>${val(to)}</p:val></p:tav></p:tavLst></p:anim>`
    );
  };
  const scaled = (by: number, timing: string): string =>
    `<p:animScale>${timing}<p:by x="${by}" y="${by}"/></p:animScale>`;

  const moves = (): string => {
    switch (motion) {
      case 'wipe':
        return filtered(presetFilter(ref) ?? 'wipe(left)');
      case 'split':
        return filtered(presetFilter(ref) ?? 'barn(inVertical)');
      case 'float':
        return filtered('fade') + moved('ppt_y', `#ppt_y${ref.id === 47 ? '-' : '+'}.1`);
      case 'fly': {
        const sides = ref.subtype ?? SIDE.left;
        const away = (low: number, high: number, at: string, size: string): string =>
          sides & low ? `0-#${size}/2` : sides & high ? `1+#${size}/2` : `#${at}`;
        return (
          moved('ppt_x', away(SIDE.left, SIDE.right, 'ppt_x', 'ppt_w')) +
          moved('ppt_y', away(SIDE.top, SIDE.bottom, 'ppt_y', 'ppt_h'))
        );
      }
      case 'spin':
        return `<p:animRot by="${FULL_TURN}">${running('r')}</p:animRot>`;
      case 'path':
      case 'none':
        return '';
      case 'effect':
        break;
    }
    if (category === 'emphasis') {
      if (ref.id === 6) return scaled(GROW_SCALE, running());
      return scaled(PULSE_SCALE, running('', Math.round(ms / 2), ' autoRev="1"'));
    }
    if (ref.id === 1) return '';
    if (ref.id === 23) return moved('ppt_w', 0) + moved('ppt_h', 0);
    if (ref.id === 53) return moved('ppt_w', 0) + moved('ppt_h', 0) + filtered('fade');
    if (ref.id === 49) return moved('style.rotation', 360, 0);
    return filtered(ref.filter ?? 'fade');
  };

  const path =
    typeof anim.motionPath === 'string'
      ? `<p:animMotion origin="layout" path="${escapeXmlAttr(anim.motionPath)}" pathEditMode="relative">` +
        `${running('ppt_x ppt_y')}</p:animMotion>`
      : '';
  const body = moves() + path;
  if (exit) return body + visibility('hidden', Math.max(0, body ? ms - 1 : 0));
  // An emphasis we cannot tell PowerPoint how to play still needs a target.
  return category === 'entrance' || !body ? visibility('visible', 0) + body : body;
}

/** The engine's own pulse, in 1/1000 percent. */
const PULSE_SCALE = 120_000;

interface Effect {
  anim: SlideAnimation;
  paragraph?: number;
  spid: number;
  durationMs: number;
  /** Of `effectSoundXml`. */
  sound: string;
}

const delayOf = (anim: SlideAnimation): number =>
  Math.max(0, Number(toXmlInt(anim.delayMs ?? 0, 0)));

/** `ST_TLTimeNodePresetClassType`; the stored class may be anything. */
const PRESET_CLASSES: ReadonlySet<string> = new Set(['entr', 'exit', 'emph', 'path', 'verb', 'mediacall']);

/** The `<p:tn>` of an effect's own time node; `renumberCTnIds` fills in its number. */
export const EFFECT_NODE = '<p:tn val="0"/>';

/** What is heard with an effect, or falls silent, for its `<p:subTnLst>`. */
function effectSoundXml(anim: SlideAnimation, soundRId: SoundRIdResolver | undefined): string {
  const sound = soundAttrs(anim.sound, soundRId);
  if (!sound) return '';
  const start =
    `<p:cTn id="0" display="0" masterRel="sameClick"><p:stCondLst><p:cond evt="begin" delay="0">${EFFECT_NODE}</p:cond></p:stCondLst>`;
  if (sound === 'stop') {
    return `<p:cmd type="evt" cmd="onstopaudio"><p:cBhvr>${start}</p:cTn><p:tgtEl><p:sldTgt/></p:tgtEl></p:cBhvr></p:cmd>`;
  }
  const volume = Number(anim.soundVolume ?? 0.5);
  const vol = Math.round(Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.5)) * 100_000);
  return (
    `<p:audio><p:cMediaNode vol="${vol}">${start}` +
    `<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst></p:cTn>` +
    `<p:tgtEl><p:sndTgt${sound}/></p:tgtEl></p:cMediaNode></p:audio>`
  );
}

/** One effect, `<p:par>` and all. */
function effectXml({ anim, paragraph, spid, sound }: Effect): string {
  const stored = animationTiming(anim);
  const cls = CATEGORY_TO_CLASS.get(anim.category) ?? 'entr';
  const appear: PresetRef = { class: cls, id: 1 };
  const preset = animationPreset(anim) ??
    effectPreset(anim.effect, anim.direction) ?? {
      ref: appear,
      category: cls === 'exit' ? ('exit' as const) : ('entrance' as const),
      effect: 'appear' as const,
      motion: 'effect' as const,
    };
  const { ref } = preset;
  const byParagraph = paragraph !== undefined;
  const target =
    `<p:tgtEl><p:spTgt spid="${spid}"` +
    (byParagraph
      ? `><p:txEl><p:pRg st="${paragraph}" end="${paragraph}"/></p:txEl></p:spTgt>`
      : '/>') +
    `</p:tgtEl>`;
  // What the file it came from had the effect do, at the speed it has now.
  const written = stored && timingXml(withEasing(stored, anim.easing), target, timingRate(anim, stored.of.durationMs), sound);
  return (
    `<p:par><p:cTn id="0" presetID="${toXmlInt(ref.id, 1)}" presetClass="${PRESET_CLASSES.has(ref.class) ? ref.class : cls}"` +
    ` presetSubtype="${toXmlInt(ref.subtype, 0)}"${written?.attrs ?? ''} fill="${written?.fill ?? 'hold'}"${byParagraph ? ' grpId="0"' : ''}` +
    ` nodeType="${START_TO_NODE_TYPE.get(anim.start) ?? 'clickEffect'}">` +
    `<p:stCondLst><p:cond delay="${delayOf(anim)}"/></p:stCondLst>${written?.ends ?? ''}` +
    `${written?.children ?? `<p:childTnLst>${behaviorsXml(anim, preset, target)}</p:childTnLst>${sound && `<p:subTnLst>${sound}</p:subTnLst>`}`}</p:cTn></p:par>`
  );
}

/** Split `list` before each item `starts` accepts. */
function splitBefore<T>(list: readonly T[], starts: (item: T) => boolean): T[][] {
  const out: T[][] = [];
  for (const item of list) {
    if (out.length === 0 || starts(item)) out.push([item]);
    else out[out.length - 1].push(item);
  }
  return out;
}

/** The main sequence is the second node of the tree; see `renumberCTnIds`. */
const MAIN_SEQUENCE_ID = 2;

/**
 * One click and what follows it without another. The first of a trigger runs
 * with the click that starts its sequence.
 */
function clickXml(effects: Effect[], first: boolean, triggered: boolean): string {
  let at = 0;
  // "After previous" waits in a group of its own, for all that runs before it.
  const groups = splitBefore(effects, (e) => e.anim.start === 'afterPrev').map((group) => {
    const xml =
      `<p:par><p:cTn id="0" fill="hold"><p:stCondLst><p:cond delay="${at}"/></p:stCondLst>` +
      `<p:childTnLst>${group.map(effectXml).join('')}</p:childTnLst></p:cTn></p:par>`;
    const ends = group.map((e) => delayOf(e.anim) + Math.max(0, Number(toXmlInt(e.durationMs, 500))));
    at += ends.reduce((a, b) => Math.max(a, b), 0);
    return xml;
  });
  const start = effects[0].anim.start;
  // The first effects of a slide may wait for the slide only.
  const onEntry =
    !triggered && (start === 'withPrev' || start === 'afterPrev')
      ? `<p:cond evt="onBegin" delay="0"><p:tn val="${MAIN_SEQUENCE_ID}"/></p:cond>`
      : '';
  return (
    `<p:par><p:cTn id="0" fill="hold"><p:stCondLst><p:cond delay="${triggered && first ? 0 : 'indefinite'}"/>${onEntry}</p:stCondLst>` +
    `<p:childTnLst>${groups.join('')}</p:childTnLst></p:cTn></p:par>`
  );
}

const onSlide = (event: string): string =>
  `<p:cond evt="${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>`;

/** What else than its main sequence a slide's timing holds. */
export interface TimingExtras {
  /** `buildUnitCounter` of the slide. */
  unitCounter?: UnitCounter;
  triggers?: readonly SlideTrigger[];
  /** The videos and sounds written with the slide, by element. */
  media?: ReadonlyMap<string, SlideMedia>;
  soundRId?: SoundRIdResolver;
}

function repeatAttrs({ loop, repeat, repeatMs }: SlideMedia): string {
  const count = loop ? 'indefinite' : repeat && Math.round(repeat * 1000);
  return (count ? ` repeatCount="${count}"` : '') + (repeatMs ? ` repeatDur="${Math.round(repeatMs)}"` : '');
}

/** How loud a medium plays, and whether over and over. */
function mediaNodeXml(media: SlideMedia, spid: number): string {
  const audio = media.kind === 'audio';
  const end = audio
    ? `<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>`
    : '';
  return (
    `<p:${media.kind}${!audio && media.fullScreen ? ' fullScrn="1"' : ''}>` +
    `<p:cMediaNode vol="${Math.round((media.volume ?? 0.5) * 100_000)}"${media.muted ? ' mute="1"' : ''}` +
    `${media.slides ? ` numSld="${media.slides}"` : ''}` +
    `${media.hideStopped ? ' showWhenStopped="0"' : ''}><p:cTn id="0"${repeatAttrs(media)}` +
    ` fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>${end}</p:cTn>` +
    `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cMediaNode></p:${media.kind}>`
  );
}

/**
 * Serialize a slide's animations to `<p:timing>`, in the tree PowerPoint
 * itself writes (see `parseTiming`). `''` when none has a target.
 *
 * @param elementIdToSpid - model element id → shape id on the slide; effects on
 *                          elements it lacks are left out
 * @param paragraphCounts - `buildParagraphCounts` of the slide
 */
export function animationsToTimingXml(
  anims: SlideAnimation[],
  elementIdToSpid: ReadonlyMap<string, number> = new Map(),
  paragraphCounts?: ReadonlyMap<string, number>,
  { unitCounter, triggers = [], media = new Map(), soundRId }: TimingExtras = {},
): string {
  const effectsOf = (list: readonly SlideAnimation[]): Effect[] =>
    expandParagraphs(list, paragraphCounts).flatMap(({ anim, paragraph }) => {
      const spid = elementIdToSpid.get(anim.elementId);
      if (spid === undefined) return [];
      return [{ anim, paragraph, spid, durationMs: scheduled({ anim, paragraph }, unitCounter).dur, sound: effectSoundXml(anim, soundRId) }];
    });
  const clicksXml = (effects: Effect[], triggered = false): string => {
    const starts = (e: Effect): boolean => e.anim.start !== 'withPrev' && e.anim.start !== 'afterPrev';
    return effects.length > 0 ? splitBefore(effects, starts).map((e, i) => clickXml(e, i === 0, triggered)).join('') : '';
  };

  const effects = effectsOf(anims);
  const all = [...effects];
  const main =
    effects.length > 0
      ? `<p:seq concurrent="1" nextAc="seek">` +
        `<p:cTn id="0" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicksXml(effects)}</p:childTnLst></p:cTn>` +
        `<p:prevCondLst>${onSlide('onPrev')}</p:prevCondLst>` +
        `<p:nextCondLst>${onSlide('onNext')}</p:nextCondLst></p:seq>`
      : '';
  const interactive = triggers.map(({ elementId, animations }) => {
    const spid = elementIdToSpid.get(elementId);
    const own = effectsOf(animations);
    if (spid === undefined || own.length === 0) return '';
    all.push(...own);
    const onClick = `<p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cond>`;
    return (
      `<p:seq concurrent="1" nextAc="seek"><p:cTn id="0" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq">` +
      `<p:stCondLst>${onClick}</p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync>` +
      `<p:childTnLst>${clicksXml(own, true)}</p:childTnLst></p:cTn><p:nextCondLst>${onClick}</p:nextCondLst></p:seq>`
    );
  });
  const players = [...media].map(([id, m]) => {
    const spid = elementIdToSpid.get(id);
    return spid === undefined ? '' : mediaNodeXml(m, spid);
  });
  const nodes = main + interactive.join('') + players.join('');
  if (!nodes) return '';

  const built = new Set(all.filter((e) => e.paragraph !== undefined).map((e) => e.spid));
  const builds = [...built].map((spid) => `<p:bldP spid="${spid}" grpId="0" build="p"/>`).join('');
  return (
    `<p:timing><p:tnLst><p:par><p:cTn id="0" dur="indefinite" restart="never" nodeType="tmRoot">` +
    `<p:childTnLst>${nodes}</p:childTnLst></p:cTn></p:par></p:tnLst>` +
    `${builds && `<p:bldLst>${builds}</p:bldLst>`}</p:timing>`
  );
}
