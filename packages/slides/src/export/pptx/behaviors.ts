/**
 * Write a `Timing` back as the behaviors of a `<p:cTn>`; the inverse of
 * `src/import/pptx/behaviors.ts`. `readTiming` has checked every value, and
 * what is a string is escaped here.
 */

import { KEYWORD_ATTRS, type Behavior, type Pair, type Timed, type Timing, type Value } from '../../anim/behaviors.js';
import { colorChildXml } from './color.js';
import { attr as attribute } from './xml.js';

const WHOLE = 100_000;
const DEGREE = 60_000;
const whole = (share: number): number => Math.round(share * WHOLE);

/** Text attributes only reach the text of a shape this way. */
const CHILD_STYLES: ReadonlySet<string> = new Set([
  'style.color', 'style.fontSize', 'style.fontWeight', 'style.fontStyle', 'style.textDecorationUnderline',
]);

type Node = Pick<Timed, 'accel' | 'decel' | 'autoRev' | 'repeat' | 'repeatMs'>;

function timedAttrs(t: Node, rate: number): string {
  return (
    attribute('repeatCount', t.repeat === 'forever' ? 'indefinite' : t.repeat && Math.round(t.repeat * 1000)) +
    attribute('repeatDur', t.repeatMs === undefined ? undefined : Math.round(t.repeatMs * rate)) +
    attribute('accel', whole(t.accel ?? 0) || undefined) +
    attribute('decel', whole(t.decel ?? 0) || undefined) +
    attribute('autoRev', t.autoRev && 1)
  );
}

const value = (attr: string, v: Value): string => {
  if (attr === 'style.visibility' || typeof v === 'string') return `<p:strVal${attribute('val', String(v))}/>`;
  return `<p:fltVal val="${v}"/>`;
};

const pair = (tag: string, p: Pair | undefined): string =>
  p ? `<p:${tag} x="${whole(p[0])}" y="${whole(p[1])}"/>` : '';

function behaviorXml(b: Behavior, target: string, rate: number, extra = ''): string {
  const attr = 'attr' in b ? b.attr : undefined;
  const names = attr ?? { motion: 'ppt_x ppt_y', rotate: 'r', reveal: '', scale: '', media: '', set: '', anim: '', color: '' }[b.kind];
  const node =
    `<p:cTn id="0"` +
    attribute('dur', b.dur === undefined ? undefined : Math.round(b.dur * rate)) +
    timedAttrs(b, rate) +
    (b.hold ? ' fill="hold"' : '') +
    attribute('tmFilter', b.curve?.map((k) => k.join(',')).join('; ')) +
    extra;
  const delay = Math.round((b.delay ?? 0) * rate);
  const cBhvr =
    `<p:cBhvr${b.sum ? ' additive="sum"' : ''}${attr && CHILD_STYLES.has(attr) ? ' override="childStyle"' : ''}>` +
    (delay ? `${node}><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst></p:cTn>` : `${node}/>`) +
    target +
    (names &&
      `<p:attrNameLst>${names.split(' ').map((n) => `<p:attrName>${n}</p:attrName>`).join('')}</p:attrNameLst>`) +
    `</p:cBhvr>`;
  switch (b.kind) {
    case 'set':
      return `<p:set>${cBhvr}<p:to>${value(b.attr, b.to)}</p:to></p:set>`;
    case 'anim': {
      const keys = b.keys?.map(
        ([t, v, formula]) =>
          `<p:tav tm="${whole(t)}"${attribute('fmla', formula)}><p:val>${value(b.attr, v)}</p:val></p:tav>`,
      );
      const ends = ([['by', b.by], ['from', b.from], ['to', b.to]] as const)
        .map(([name, v]) => attribute(name, v))
        .join('');
      return (
        `<p:anim${keys ? '' : ends} calcmode="${b.calc ?? 'lin'}" valueType="${KEYWORD_ATTRS.has(b.attr) ? 'str' : 'num'}">` +
        `${cBhvr}${keys ? `<p:tavLst>${keys.join('')}</p:tavLst>` : ''}</p:anim>`
      );
    }
    case 'reveal':
      return (
        `<p:animEffect transition="${b.out ? 'out' : 'in'}"${attribute('filter', b.filter)}` +
        `${attribute('prLst', b.opacity === undefined ? undefined : `opacity: ${b.opacity}`)}>${cBhvr}</p:animEffect>`
      );
    case 'motion':
      return (
        `<p:animMotion origin="layout"${attribute('path', b.path)} pathEditMode="relative">${cBhvr}` +
        `${pair('by', b.by)}${pair('from', b.from)}${pair('to', b.to)}</p:animMotion>`
      );
    case 'rotate': {
      const turns = ([['by', b.by], ['from', b.from], ['to', b.to]] as const)
        .map(([name, v]) => attribute(name, v === undefined ? undefined : Math.round(v * DEGREE)))
        .join('');
      return `<p:animRot${turns}>${cBhvr}</p:animRot>`;
    }
    case 'scale':
      return `<p:animScale>${cBhvr}${pair('by', b.by)}${pair('from', b.from)}${pair('to', b.to)}</p:animScale>`;
    case 'color': {
      // A color that stays is a `<p:set>` where it takes no time.
      const [h, s, l] = b.by ?? [0, 0, 0];
      const by = b.by && (b.byHsl
        ? `<p:by><p:hsl h="${Math.round(h * 360 * DEGREE)}" s="${whole(s)}" l="${whole(l)}"/></p:by>`
        : `<p:by><p:rgb r="${whole(h)}" g="${whole(s)}" b="${whole(l)}"/></p:by>`);
      if (b.dur === undefined && b.to) {
        return `<p:set>${cBhvr}<p:to><p:clrVal>${colorChildXml(b.to)}</p:clrVal></p:to></p:set>`;
      }
      return (
        `<p:animClr clrSpc="${b.hue || b.byHsl ? 'hsl' : 'rgb'}" dir="${b.hue ?? 'cw'}">${cBhvr}${by ?? ''}` +
        `${b.from ? `<p:from>${colorChildXml(b.from)}</p:from>` : ''}${b.to ? `<p:to>${colorChildXml(b.to)}</p:to>` : ''}</p:animClr>`
      );
    }
    case 'media': {
      const at = ((b.at ?? 0) / 1000).toFixed(3).replace(/0{1,2}$/, '');
      const cmd = { play: `playFrom(${at})`, toggle: 'togglePause', pause: 'pause', resume: 'resume', stop: 'stop' }[b.command];
      return `<p:cmd type="call" cmd="${cmd}">${cBhvr}</p:cmd>`;
    }
  }
}

/** The attributes and children that `timing` gives the `<p:cTn>` of its effect. */
export function timingXml(
  timing: Timing,
  target: string,
  rate: number,
  /** More for `<p:subTnLst>`. */
  sub = '',
): { attrs: string; fill: 'hold' | 'remove'; ends: string; children: string } {
  const { iterate, after } = timing;
  const next = after?.onNext ? 'nextClick' : 'sameClick';
  return {
    attrs: attribute('dur', timing.dur === undefined ? undefined : Math.round(timing.dur * rate)) + timedAttrs(timing, rate),
    fill: timing.rewind ? 'remove' : 'hold',
    ends: timing.untilNext
      ? `<p:endCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>`
      : '',
    children:
      (iterate
        ? `<p:iterate type="${iterate.by === 'word' ? 'wd' : 'lt'}"${iterate.backwards ? ' backwards="1"' : ''}>` +
          `<p:tmAbs val="${Math.round(iterate.step * rate)}"/></p:iterate>`
        : '') +
      `<p:childTnLst>${timing.behaviors.map((b) => behaviorXml(b, target, rate)).join('')}</p:childTnLst>` +
      (after?.behaviors.length || sub
        ? `<p:subTnLst>${(after?.behaviors ?? [])
            .map((b) => behaviorXml(b, target, rate, ` display="0" masterRel="${next}" afterEffect="1"`))
            .join('')}${sub}</p:subTnLst>`
        : ''),
  };
}
