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
import { SIDE, animationPreset, effectPreset, type PresetInfo, type PresetRef } from '../../anim/presets.js';
import { expandParagraphs } from '../../anim/timeline.js';
import { autoAdvanceMs } from '../../anim/transition.js';
import { FULL_TURN, GROW_SCALE } from '../../import/pptx/timing.js';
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
export function transitionToXml(t: SlideTransition): string {
  const spd = msToSpd(t.durationMs);
  const advance = autoAdvanceMs(t);
  const attrs =
    (spd !== 'med' ? ` spd="${spd}"` : '') +
    (t.advanceOnClick === false ? ' advClick="0"' : '') +
    (advance !== undefined ? ` advTm="${toXmlInt(advance, 0)}"` : '');

  const p14 = TYPE_TO_P14_TAG.get(t.type);
  const tag = p14 ? 'fade' : (TYPE_TO_TAG.get(t.type) ?? 'cut');
  // Without a direction our wipe starts at the left, OOXML's at the right.
  const direction = t.direction ?? (tag === 'wipe' ? 'left' : undefined);
  const dir = tag === 'push' || tag === 'wipe' ? DIR_TO_ATTR.get(direction as string) : undefined;
  const effect = `<p:${tag}${dir ? ` dir="${dir}"` : ''}/>`;
  const plain = `<p:transition${attrs}>${effect}</p:transition>`;

  const exact = tag !== 'cut' && t.durationMs >= 0 && !SPEEDS.has(t.durationMs);
  if (!p14 && !exact) return plain;
  const duration = exact ? ` p14:dur="${toXmlInt(t.durationMs, 500)}"` : '';
  return (
    `<mc:AlternateContent xmlns:mc="${MC_NS}">` +
    `<mc:Choice xmlns:p14="${P14_NS}" Requires="p14">` +
    `<p:transition${attrs}${duration}>${p14 ? `<p14:${p14}/>` : effect}</p:transition>` +
    `</mc:Choice><mc:Fallback>${plain}</mc:Fallback></mc:AlternateContent>`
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
        return filtered(WIPE_FILTERS.get(ref.subtype) ?? 'wipe(left)');
      case 'split':
        return filtered(SPLIT_FILTERS.get(ref.subtype) ?? 'barn(inVertical)');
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
}

const delayOf = (anim: SlideAnimation): number =>
  Math.max(0, Number(toXmlInt(anim.delayMs ?? 0, 0)));

/** `ST_TLTimeNodePresetClassType`; the stored class may be anything. */
const PRESET_CLASSES: ReadonlySet<string> = new Set(['entr', 'exit', 'emph', 'path', 'verb', 'mediacall']);

/** One effect, `<p:par>` and all. */
function effectXml({ anim, paragraph, spid }: Effect): string {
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
  return (
    `<p:par><p:cTn id="0" presetID="${toXmlInt(ref.id, 1)}" presetClass="${PRESET_CLASSES.has(ref.class) ? ref.class : cls}"` +
    ` presetSubtype="${toXmlInt(ref.subtype, 0)}" fill="hold"${byParagraph ? ' grpId="0"' : ''}` +
    ` nodeType="${START_TO_NODE_TYPE.get(anim.start) ?? 'clickEffect'}">` +
    `<p:stCondLst><p:cond delay="${delayOf(anim)}"/></p:stCondLst>` +
    `<p:childTnLst>${behaviorsXml(anim, preset, target)}</p:childTnLst></p:cTn></p:par>`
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

/** One click and what follows it without another. */
function clickXml(effects: Effect[]): string {
  let at = 0;
  // "After previous" waits in a group of its own, for all that runs before it.
  const groups = splitBefore(effects, (e) => e.anim.start === 'afterPrev').map((group) => {
    const xml =
      `<p:par><p:cTn id="0" fill="hold"><p:stCondLst><p:cond delay="${at}"/></p:stCondLst>` +
      `<p:childTnLst>${group.map(effectXml).join('')}</p:childTnLst></p:cTn></p:par>`;
    const ends = group.map((e) => delayOf(e.anim) + Math.max(0, Number(toXmlInt(e.anim.durationMs, 500))));
    at += ends.reduce((a, b) => Math.max(a, b), 0);
    return xml;
  });
  const start = effects[0].anim.start;
  // The first effects of a slide may wait for the slide only.
  const onEntry =
    start === 'withPrev' || start === 'afterPrev'
      ? `<p:cond evt="onBegin" delay="0"><p:tn val="${MAIN_SEQUENCE_ID}"/></p:cond>`
      : '';
  return (
    `<p:par><p:cTn id="0" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${onEntry}</p:stCondLst>` +
    `<p:childTnLst>${groups.join('')}</p:childTnLst></p:cTn></p:par>`
  );
}

const onSlide = (event: string): string =>
  `<p:cond evt="${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>`;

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
): string {
  const effects = expandParagraphs(anims, paragraphCounts).flatMap(({ anim, paragraph }) => {
    const spid = elementIdToSpid.get(anim.elementId);
    return spid === undefined ? [] : [{ anim, paragraph, spid }];
  });
  if (effects.length === 0) return '';

  const starts = (e: Effect): boolean => e.anim.start !== 'withPrev' && e.anim.start !== 'afterPrev';
  const clicks = splitBefore(effects, starts).map(clickXml).join('');
  const built = new Set(effects.filter((e) => e.paragraph !== undefined).map((e) => e.spid));
  const builds = [...built].map((spid) => `<p:bldP spid="${spid}" grpId="0" build="p"/>`).join('');
  return (
    `<p:timing><p:tnLst><p:par><p:cTn id="0" dur="indefinite" restart="never" nodeType="tmRoot">` +
    `<p:childTnLst><p:seq concurrent="1" nextAc="seek">` +
    `<p:cTn id="0" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks}</p:childTnLst></p:cTn>` +
    `<p:prevCondLst>${onSlide('onPrev')}</p:prevCondLst>` +
    `<p:nextCondLst>${onSlide('onNext')}</p:nextCondLst>` +
    `</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>` +
    `${builds && `<p:bldLst>${builds}</p:bldLst>`}</p:timing>`
  );
}
