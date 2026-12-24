// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readTiming, type Timing } from '../../../src/anim/behaviors';
import { animationsToTimingXml } from '../../../src/export/pptx/animation';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseTiming, type ParsedTiming } from '../../../src/import/pptx/timing';
import { parseXml } from '../../../src/import/pptx/xml';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const IDS = new Map([['3', 'e3'], ['4', 'e4'], ['5', 'video']]);
const SPIDS = new Map([...IDS].map(([spid, id]) => [id, Number(spid)]));
const TARGET = '<p:tgtEl><p:spTgt spid="3"/></p:tgtEl>';

const read = (xml: string): ParsedTiming & { report: ImportReport } => {
  const report = new ImportReport();
  const el = parseXml(xml.replace('<p:timing>', `<p:timing ${NS}>`)).documentElement;
  return { ...parseTiming(el, { spidToElementId: IDS, report, mediaElementIds: new Set(['video']) }), report };
};
const bhvr = (cTn: string, attrs = '', target = TARGET): string =>
  `<p:cBhvr><p:cTn ${cTn}/>${target}<p:attrNameLst>${attrs.split(' ').filter(Boolean).map((n) => `<p:attrName>${n}</p:attrName>`).join('')}</p:attrNameLst></p:cBhvr>`;
const effect = (cTn: string, behaviors: string, more = '', before = ''): string =>
  `<p:par><p:cTn nodeType="clickEffect" ${cTn}><p:stCondLst><p:cond delay="0"/></p:stCondLst>${before}<p:childTnLst>${behaviors}</p:childTnLst>${more}</p:cTn></p:par>`;
const click = (effects: string): string =>
  `<p:par><p:cTn><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
const main = (effects: string): string =>
  `<p:seq><p:cTn nodeType="mainSeq"><p:childTnLst>${click(effects)}</p:childTnLst></p:cTn></p:seq>`;
const tree = (nodes: string): string =>
  `<p:timing><p:tnLst><p:par><p:cTn nodeType="tmRoot"><p:childTnLst>${nodes}</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
const SHOW = `<p:set>${bhvr('dur="1" fill="hold"', 'style.visibility')}<p:to><p:strVal val="visible"/></p:to></p:set>`;

/** The behaviors read from one effect, and those read again after an export. */
function both(effectXml: string): { timing: Timing; again: Timing; report: ImportReport } {
  const first = read(tree(main(effectXml)));
  const second = read(animationsToTimingXml(first.animations, SPIDS));
  return {
    timing: readTiming(first.animations[0].timing)!,
    again: readTiming(second.animations[0].timing)!,
    report: first.report,
  };
}

describe('behaviors of an effect', () => {
  const cases: Array<[string, string, Partial<Timing>]> = [
    [
      'keys with formulas (swivel, bounce)',
      effect('presetID="45" presetClass="entr"', SHOW +
        `<p:anim calcmode="lin" valueType="num">${bhvr('dur="500" fill="hold" tmFilter="0,0; .5, 1; 1, 1" decel="50000"', 'ppt_w')}<p:tavLst>` +
        '<p:tav tm="0" fmla="#ppt_w*sin(2.5*pi*$)"><p:val><p:fltVal val="0"/></p:val></p:tav>' +
        '<p:tav tm="100000"><p:val><p:fltVal val="1"/></p:val></p:tav></p:tavLst></p:anim>'),
      { behaviors: [
        { kind: 'set', attr: 'style.visibility', to: 'visible', dur: 1, hold: true },
        { kind: 'anim', attr: 'ppt_w', dur: 500, hold: true, decel: 0.5, curve: [[0, 0], [0.5, 1], [1, 1]],
          keys: [[0, 0, '#ppt_w*sin(2.5*pi*$)'], [1, 1]] },
      ] },
    ],
    [
      'filters',
      effect('presetID="21" presetClass="entr" presetSubtype="4"', SHOW +
        `<p:animEffect transition="in" filter="wheel(4)">${bhvr('dur="700"')}</p:animEffect>`),
      { behaviors: [
        { kind: 'set', attr: 'style.visibility', to: 'visible', dur: 1, hold: true },
        { kind: 'reveal', filter: 'wheel(4)', dur: 700 },
      ] },
    ],
    [
      'motion, turn and size with repeats, back again and rewound',
      effect('presetID="99" presetClass="emph" repeatCount="indefinite" autoRev="1" fill="remove"',
        `<p:animMotion origin="layout" path="M 0 0 L 0.25 0 E">${bhvr('dur="2000" accel="50000" decel="50000" fill="hold"', 'ppt_x ppt_y')}</p:animMotion>` +
        `<p:animRot by="5400000">${bhvr('dur="2000" repeatCount="3000"', 'r')}</p:animRot>` +
        `<p:animScale>${bhvr('dur="100" autoRev="1"')}<p:by x="150000" y="50000"/></p:animScale>`,
        '', '<p:endCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>'),
      { repeat: 'forever', autoRev: true, rewind: true, untilNext: true, behaviors: [
        { kind: 'motion', path: 'M 0 0 L 0.25 0 E', dur: 2000, accel: 0.5, decel: 0.5, hold: true },
        { kind: 'rotate', by: 90, dur: 2000, repeat: 3 },
        { kind: 'scale', by: [1.5, 0.5], dur: 100, autoRev: true },
      ] },
    ],
    [
      'colors, by letter, dimmed on the next click',
      effect('presetID="3" presetClass="emph" presetSubtype="2"',
        `<p:animClr clrSpc="hsl" dir="cw">${bhvr('dur="500" fill="hold"', 'style.color')}<p:to><a:schemeClr val="accent2"/></p:to></p:animClr>` +
        `<p:animClr clrSpc="hsl" dir="cw">${bhvr('dur="500" fill="hold"', 'fillcolor')}<p:by><p:hsl h="10800000" s="0" l="0"/></p:by></p:animClr>`,
        `<p:subTnLst><p:animClr clrSpc="rgb" dir="cw">${bhvr('dur="1" fill="hold" display="0" masterRel="nextClick" afterEffect="1"', 'ppt_c')}<p:to><a:srgbClr val="C0C0C0"/></p:to></p:animClr></p:subTnLst>`,
        '<p:iterate type="lt"><p:tmPct val="10000"/></p:iterate>'),
      { iterate: { by: 'letter', step: 50 },
        after: { onNext: true, behaviors: [{ kind: 'color', attr: 'ppt_c', to: { kind: 'srgb', value: '#C0C0C0' }, dur: 1, hold: true }] },
        behaviors: [
          { kind: 'color', attr: 'style.color', hue: 'cw', to: { kind: 'role', role: 'accent2' }, dur: 500, hold: true },
          { kind: 'color', attr: 'fillcolor', hue: 'cw', by: [0.5, 0, 0], byHsl: true, dur: 500, hold: true },
        ] },
    ],
    [
      'style and opacity that are only set',
      effect('presetID="9" presetClass="emph"',
        `<p:set>${bhvr('dur="indefinite"', 'style.fontWeight')}<p:to><p:strVal val="bold"/></p:to></p:set>` +
        `<p:set>${bhvr('dur="indefinite"', 'style.opacity')}<p:to><p:strVal val="0.5"/></p:to></p:set>` +
        `<p:set>${bhvr('dur="indefinite"', 'style.color')}<p:to><p:clrVal><a:srgbClr val="FF0000"/></p:clrVal></p:to></p:set>`),
      { behaviors: [
        { kind: 'set', attr: 'style.fontWeight', to: 'bold' },
        { kind: 'set', attr: 'style.opacity', to: 0.5 },
        { kind: 'color', attr: 'style.color', to: { kind: 'srgb', value: '#FF0000' } },
      ] },
    ],
  ];
  it.each(cases)('reads and writes %s', (_, xml, expected) => {
    const { timing, again, report } = both(xml);
    const normal = (t: Timing) => JSON.parse(JSON.stringify(t).replace(/#[0-9a-f]{6}/gi, (c) => c.toUpperCase()));
    const { of: _of, ...rest } = normal(timing);
    expect(rest).toEqual(expected);
    expect(normal(again)).toEqual(normal(timing));
    expect(report.animationPresetsUnmapped + report.animationsApproximated).toBe(0);
  });

  it('counts what it cannot play, and plays the rest', () => {
    const odd = (behavior: string) => read(tree(main(effect('presetID="77" presetClass="entr"', SHOW + behavior))));
    const wrong = [
      `<p:animEffect filter="unheardOf">${bhvr('dur="5"')}</p:animEffect>`,
      `<p:anim>${bhvr('dur="5"', 'ppt_x')}<p:tavLst><p:tav tm="0"><p:val><p:strVal val="alert(1)"/></p:val></p:tav></p:tavLst></p:anim>`,
      `<p:set>${bhvr('dur="5"', 'imageData.gain')}<p:to><p:strVal val="1"/></p:to></p:set>`,
    ];
    for (const behavior of wrong) {
      const { animations, report } = odd(behavior);
      expect(report.animationsApproximated).toBe(1);
      expect(animations[0]).toMatchObject({ effect: 'appear' });
    }
    expect(read(tree(main(effect('presetID="77" presetClass="entr"', wrong[0])))).report.animationPresetsUnmapped).toBe(1);
  });
});

describe('trigger sequences', () => {
  const on = (spid: number, effects: string, evt = 'onClick'): string => {
    const cond = `<p:cond evt="${evt}" delay="0"><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cond>`;
    return `<p:seq><p:cTn nodeType="interactiveSeq"><p:stCondLst>${cond}</p:stCondLst><p:childTnLst>${click(effects)}</p:childTnLst></p:cTn></p:seq>`;
  };
  const appear = effect('presetID="1" presetClass="entr"', SHOW);

  it('reads and writes them', () => {
    const { animations, triggers, report } = read(tree(main(appear) + on(4, appear) + on(5, appear)));
    expect(animations).toHaveLength(1);
    expect(triggers.map((t) => [t.elementId, t.animations.length])).toEqual([['e4', 1], ['video', 1]]);
    expect(report.animationTriggersDropped).toBe(0);
    const again = read(animationsToTimingXml(animations, SPIDS, undefined, { triggers }));
    expect(again.triggers.map((t) => [t.elementId, t.animations[0].effect])).toEqual([['e4', 'appear'], ['video', 'appear']]);
    expect(again.animations).toHaveLength(1);
    // A slide may have nothing but triggers.
    expect(read(animationsToTimingXml([], SPIDS, undefined, { triggers })).triggers).toHaveLength(2);
  });

  it('counts one without its object, or started by anything else', () => {
    const { triggers, report } = read(tree(on(99, appear) + on(4, appear, 'onMouseOver')));
    expect(triggers).toEqual([]);
    expect(report.animationTriggersDropped).toBe(2);
  });
});

describe('media', () => {
  const VIDEO = '<p:tgtEl><p:spTgt spid="5"/></p:tgtEl>';
  const play = effect('presetID="1" presetClass="mediacall"', `<p:cmd type="call" cmd="playFrom(1.5)">${bhvr('dur="9000" fill="hold"', '', VIDEO)}</p:cmd>`);
  const node = (spid: number, attrs = '', cTn = ''): string =>
    `<p:video fullScrn="1"><p:cMediaNode vol="80000" ${attrs}><p:cTn fill="hold" display="0" ${cTn}/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cMediaNode></p:video>`;

  it('reads when and how it plays', () => {
    const { animations, media, report } = read(tree(main(play) + node(5, 'mute="1" showWhenStopped="0"', 'repeatCount="indefinite"')));
    expect(readTiming(animations[0].timing)!.behaviors).toEqual([{ kind: 'media', command: 'play', at: 1500, dur: 9000, hold: true }]);
    expect(media.get('video')).toEqual({ volume: 0.8, muted: true, loop: true, hideStopped: true, fullScreen: true });
    expect(report.animationMediaDropped + report.animationPresetsUnmapped + report.animationsApproximated).toBe(0);

    const settings = { kind: 'video' as const, src: 'x', ...media.get('video') };
    const again = read(animationsToTimingXml(animations, SPIDS, undefined, { media: new Map([['video', settings]]) }));
    expect(again.media.get('video')).toEqual(media.get('video'));
    expect(readTiming(again.animations[0].timing)!.behaviors).toEqual(readTiming(animations[0].timing)!.behaviors);
  });

  it('keeps how often it plays, by number and by time', () => {
    const { media, report } = read(tree(node(5, '', 'repeatCount="2500" repeatDur="9000"')));
    expect(media.get('video')).toMatchObject({ repeat: 2.5, repeatMs: 9000 });
    expect(report.animationMediaDropped).toBe(0);
    const settings = { kind: 'video' as const, src: 'x', ...media.get('video') };
    expect(animationsToTimingXml([], SPIDS, undefined, { media: new Map([['video', settings]]) }))
      .toContain('repeatCount="2500" repeatDur="9000"');
  });

  it('reads an effect that ends the sounds, and writes it back', () => {
    const stop = `<p:subTnLst><p:cmd type="evt" cmd="onstopaudio">${bhvr('dur="1"', '', '<p:tgtEl><p:sldTgt/></p:tgtEl>')}</p:cmd></p:subTnLst>`;
    const first = read(tree(main(effect('presetID="1" presetClass="entr"', SHOW, stop))));
    expect(first.animations[0].sound).toBe('stop');
    expect(first.report.animationMediaDropped + first.report.animationsApproximated).toBe(0);
    expect(read(animationsToTimingXml(first.animations, SPIDS)).animations[0].sound).toBe('stop');
  });

  it('counts a medium that did not come along, and the sound of an effect', () => {
    const { report } = read(tree(node(3)));
    expect(report.animationMediaDropped).toBe(1);
    const sound = '<p:subTnLst><p:audio><p:cMediaNode><p:cTn/><p:tgtEl><p:sndTgt/></p:tgtEl></p:cMediaNode></p:audio></p:subTnLst>';
    expect(read(tree(main(effect('presetID="1" presetClass="entr"', SHOW, sound)))).report.animationMediaDropped).toBe(1);
  });
});
