// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseTiming as parseAll, type TimingContext } from '../../../src/import/pptx/timing';
import { ImportReport } from '../../../src/import/pptx/report';
import { animationsToTimingXml } from '../../../src/export/pptx/animation';
import type { SlideAnimation } from '../../../src/model/presentation';
import { parseXml } from '../../../src/import/pptx/xml';

const parseTiming = (el: Element | undefined, ctx: TimingContext) => parseAll(el, ctx).animations;

const P_NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

/**
 * Build a minimal <p:timing> element wrapping the given mainSeq content.
 *
 * Structure produced:
 *   <p:timing>
 *     <p:tnLst>
 *       <p:par>
 *         <p:cTn nodeType="tmRoot">
 *           <p:childTnLst>
 *             <p:seq>              ← nodeType="mainSeq"
 *               <p:cTn nodeType="mainSeq">
 *                 <p:childTnLst>
 *                   ${mainSeqContent}
 *                 </p:childTnLst>
 *               </p:cTn>
 *             </p:seq>
 *             ${extraSeqs}
 *           </p:childTnLst>
 *         </p:cTn>
 *       </p:par>
 *     </p:tnLst>
 *   </p:timing>
 */
function buildTiming(mainSeqContent: string, extraSeqs = ''): Element {
  const xml = `<p:timing ${P_NS}>
    <p:tnLst>
      <p:par>
        <p:cTn nodeType="tmRoot">
          <p:childTnLst>
            <p:seq>
              <p:cTn nodeType="mainSeq">
                <p:childTnLst>
                  ${mainSeqContent}
                </p:childTnLst>
              </p:cTn>
            </p:seq>
            ${extraSeqs}
          </p:childTnLst>
        </p:cTn>
      </p:par>
    </p:tnLst>
  </p:timing>`;
  const doc = parseXml(xml);
  return doc.documentElement;
}

/**
 * Build one click-group par containing one effect par.
 * spid defaults to '3'; nodeType defaults to 'clickEffect'.
 */
function clickGroup(opts: {
  presetClass?: string;
  presetID?: number;
  presetSubtype?: number;
  nodeType?: string;
  dur?: string | number;
  delay?: string | number;
  spid?: string;
  accel?: number;
  decel?: number;
  withTxEl?: boolean;
  withMotionPath?: string;
}): string {
  const {
    presetClass = 'entr',
    presetID = 10,
    presetSubtype,
    nodeType = 'clickEffect',
    dur = 500,
    delay,
    spid = '3',
    accel,
    decel,
    withTxEl = false,
    withMotionPath,
  } = opts;

  const presetSubtypeAttr = presetSubtype !== undefined ? ` presetSubtype="${presetSubtype}"` : '';
  const accelAttr = accel !== undefined ? ` accel="${accel}"` : '';
  const decelAttr = decel !== undefined ? ` decel="${decel}"` : '';
  const delayAttr = delay !== undefined ? `delay="${delay}"` : 'delay="0"';
  const stCond =
    nodeType === 'clickEffect'
      ? `<p:stCondLst><p:cond evt="onNext" delay="indefinite"/></p:stCondLst>`
      : `<p:stCondLst><p:cond ${delayAttr}/></p:stCondLst>`;

  const txElContent = withTxEl
    ? `<p:txEl><p:pRg st="0" end="0"/></p:txEl>`
    : '';
  const animMotionContent = withMotionPath
    ? `<p:animMotion path="${withMotionPath}"><p:cBhvr><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animMotion>`
    : '';

  return `<p:par>
    <p:cTn>
      <p:childTnLst>
        <p:par>
          <p:cTn nodeType="${nodeType}" presetClass="${presetClass}" presetID="${presetID}"${presetSubtypeAttr} dur="${dur}"${accelAttr}${decelAttr}>
            ${stCond}
            <p:childTnLst>
              ${animMotionContent || `<p:animEffect>`}
              <p:cBhvr>
                <p:tgtEl>
                  <p:spTgt spid="${spid}">
                    ${txElContent}
                  </p:spTgt>
                </p:tgtEl>
              </p:cBhvr>
              ${animMotionContent ? '' : `</p:animEffect>`}
            </p:childTnLst>
          </p:cTn>
        </p:par>
      </p:childTnLst>
    </p:cTn>
  </p:par>`;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('parseTiming', () => {
  it('returns [] when timingEl is undefined', () => {
    const report = new ImportReport();
    const result = parseTiming(undefined, { spidToElementId: new Map(), report });
    expect(result).toEqual([]);
    expect(report.animationPresetsUnmapped).toBe(0);
    expect(report.animationTargetsMissing).toBe(0);
  });

  it('flattens a mapped entrance clickEffect → SlideAnimation with correct fields', () => {
    const timingEl = buildTiming(
      clickGroup({ presetClass: 'entr', presetID: 10, dur: 500, spid: '3' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims).toHaveLength(1);
    expect(anims[0]).toMatchObject({
      elementId: 'e3',
      category: 'entrance',
      effect: 'fadeIn',
      start: 'onClick',
      durationMs: 500,
    });
    expect(anims[0].id).toBeTruthy();
    expect(report.animationPresetsUnmapped).toBe(0);
    expect(report.animationTargetsMissing).toBe(0);
  });

  it('preserves an unmapped presetID and bumps animationPresetsUnmapped', () => {
    const timingEl = buildTiming(
      // presetID 9999 is not in the map
      clickGroup({ presetClass: 'entr', presetID: 9999, spid: '3' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims).toHaveLength(1);
    expect(anims[0].pptxPreset).toBeDefined();
    expect(anims[0].pptxPreset).toEqual({ class: 'entr', id: 9999 });
    expect(anims[0].effect).toBe('appear');
    expect(anims[0].category).toBe('entrance');
    expect(report.animationPresetsUnmapped).toBe(1);
  });

  it('bumps animationPresetsUnmapped counter for each unmapped effect', () => {
    const twoEffects = [
      clickGroup({ presetClass: 'entr', presetID: 9999, spid: '3' }),
      clickGroup({ presetClass: 'exit', presetID: 8888, spid: '3', nodeType: 'withEffect' }),
    ].join('\n');
    const timingEl = buildTiming(twoEffects);
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    parseTiming(timingEl, ctx);

    expect(report.animationPresetsUnmapped).toBe(2);
  });

  it('skips effects with unresolvable spid and bumps animationTargetsMissing', () => {
    const timingEl = buildTiming(
      // spid '99' is NOT in the map
      clickGroup({ spid: '99' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims).toHaveLength(0);
    expect(report.animationTargetsMissing).toBe(1);
  });

  it('drops interactiveSeq triggers and bumps animationTriggersDropped', () => {
    const interactiveSeq = `
      <p:seq>
        <p:cTn nodeType="interactiveSeq">
          <p:childTnLst/>
        </p:cTn>
      </p:seq>`;
    const timingEl = buildTiming('', interactiveSeq);
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map(), report };

    parseTiming(timingEl, ctx);

    expect(report.animationTriggersDropped).toBeGreaterThanOrEqual(1);
  });

  it('does not emit animations from interactiveSeq', () => {
    // mainSeq is empty; only interactiveSeq present.
    const interactiveSeq = `
      <p:seq>
        <p:cTn nodeType="interactiveSeq">
          <p:childTnLst>
            <p:par>
              <p:cTn>
                <p:childTnLst>
                  <p:par>
                    <p:cTn nodeType="clickEffect" presetClass="entr" presetID="10" dur="500">
                      <p:stCondLst><p:cond evt="onNext" delay="indefinite"/></p:stCondLst>
                      <p:childTnLst>
                        <p:animEffect>
                          <p:cBhvr><p:tgtEl><p:spTgt spid="3"/></p:tgtEl></p:cBhvr>
                        </p:animEffect>
                      </p:childTnLst>
                    </p:cTn>
                  </p:par>
                </p:childTnLst>
              </p:cTn>
            </p:par>
          </p:childTnLst>
        </p:cTn>
      </p:seq>`;
    const timingEl = buildTiming('', interactiveSeq);
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    // No animations from trigger sequences.
    expect(anims).toHaveLength(0);
  });

  it('maps exit fadeOut (exit:10) correctly', () => {
    const timingEl = buildTiming(
      clickGroup({ presetClass: 'exit', presetID: 10, spid: '5' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['5', 'e5']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims).toHaveLength(1);
    expect(anims[0]).toMatchObject({
      elementId: 'e5',
      category: 'exit',
      effect: 'fadeOut',
      start: 'onClick',
    });
  });

  it('reads the directions our old exports wrote (entr:2, subtype 4 → up)', () => {
    const timingEl = buildTiming(
      clickGroup({ presetClass: 'entr', presetID: 2, presetSubtype: 4, spid: '3' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims[0]).toMatchObject({ effect: 'flyIn', direction: 'up' });
  });

  it('resolves withEffect nodeType → start withPrev', () => {
    // Two effects in one click group: first is onClick, second is withEffect.
    const twoEffects = [
      clickGroup({ spid: '3', nodeType: 'clickEffect', presetID: 10 }),
      clickGroup({ spid: '3', nodeType: 'withEffect', presetID: 10 }),
    ].join('\n');
    const timingEl = buildTiming(twoEffects);
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims).toHaveLength(2);
    expect(anims[0].start).toBe('onClick');
    expect(anims[1].start).toBe('withPrev');
  });

  it('resolves afterEffect nodeType → start afterPrev', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', nodeType: 'afterEffect', presetID: 10 }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims[0].start).toBe('afterPrev');
  });

  it('easing: accel+decel → easeInOut', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', accel: 10000, decel: 10000, presetID: 10 }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };

    const anims = parseTiming(timingEl, ctx);

    expect(anims[0].easing).toBe('easeInOut');
  });

  it('easing: accel only → easeIn', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', accel: 10000, presetID: 10 }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].easing).toBe('easeIn');
  });

  it('easing: decel only → easeOut', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', decel: 10000, presetID: 10 }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].easing).toBe('easeOut');
  });

  it('easing: neither accel nor decel → linear', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', presetID: 10 }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].easing).toBe('linear');
  });

  it('generates a unique id for each animation', () => {
    const twoEffects = [
      clickGroup({ spid: '3', nodeType: 'clickEffect', presetID: 10 }),
      clickGroup({ spid: '3', nodeType: 'withEffect', presetID: 10 }),
    ].join('\n');
    const timingEl = buildTiming(twoEffects);
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].id).not.toBe(anims[1].id);
  });

  it('pptxPreset includes subtype when present', () => {
    const timingEl = buildTiming(
      clickGroup({ presetClass: 'entr', presetID: 9999, presetSubtype: 4, spid: '3' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].pptxPreset).toEqual({ class: 'entr', id: 9999, subtype: 4 });
  });

  it('returns [] when timingEl has no mainSeq', () => {
    // A timing element with no seq at all.
    const xml = `<p:timing ${P_NS}><p:tnLst><p:par><p:cTn nodeType="tmRoot"><p:childTnLst/></p:cTn></p:par></p:tnLst></p:timing>`;
    const doc = parseXml(xml);
    const timingEl = doc.documentElement;
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map(), report };
    expect(parseTiming(timingEl, ctx)).toEqual([]);
  });

  it('handles indefinite dur → durationMs 500 fallback', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', presetID: 10, dur: 'indefinite' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].durationMs).toBe(500);
  });

  it('dur="0" → durationMs 0 (instant effect, NOT treated as missing)', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', presetID: 10, dur: 0 }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].durationMs).toBe(0);
  });

  it('absent dur → durationMs 500 fallback', () => {
    // Build a timing element without a dur attribute on the cTn node.
    const xml = `<p:timing ${P_NS}>
      <p:tnLst>
        <p:par>
          <p:cTn nodeType="tmRoot">
            <p:childTnLst>
              <p:seq>
                <p:cTn nodeType="mainSeq">
                  <p:childTnLst>
                    <p:par>
                      <p:cTn>
                        <p:childTnLst>
                          <p:par>
                            <p:cTn nodeType="clickEffect" presetClass="entr" presetID="10">
                              <p:stCondLst><p:cond evt="onNext" delay="indefinite"/></p:stCondLst>
                              <p:childTnLst>
                                <p:animEffect>
                                  <p:cBhvr><p:tgtEl><p:spTgt spid="3"/></p:tgtEl></p:cBhvr>
                                </p:animEffect>
                              </p:childTnLst>
                            </p:cTn>
                          </p:par>
                        </p:childTnLst>
                      </p:cTn>
                    </p:par>
                  </p:childTnLst>
                </p:cTn>
              </p:seq>
            </p:childTnLst>
          </p:cTn>
        </p:par>
      </p:tnLst>
    </p:timing>`;
    const doc = parseXml(xml);
    const timingEl = doc.documentElement;
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].durationMs).toBe(500);
  });

  it('sets byParagraph true when txEl with pRg is present in spTgt', () => {
    const timingEl = buildTiming(
      clickGroup({ spid: '3', presetID: 10, withTxEl: true }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims[0].byParagraph).toBe(true);
  });

  it('unmapped animMotion effect preserves motionPath on SlideAnimation', () => {
    // presetID 9999 is unmapped; withMotionPath supplies a <p:animMotion path="..."> node
    const timingEl = buildTiming(
      clickGroup({ presetClass: 'entr', presetID: 9999, spid: '3', withMotionPath: 'M0,0 L1,1' }),
    );
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map([['3', 'e3']]), report };
    const anims = parseTiming(timingEl, ctx);
    expect(anims).toHaveLength(1);
    expect(anims[0].motionPath).toBe('M0,0 L1,1');
  });

  it('audio/video node in timing tree bumps animationMediaDropped', () => {
    // Wrap audio and video nodes inside the timing element's tree.
    const timingWithMedia = `<p:timing ${P_NS}>
      <p:tnLst>
        <p:par>
          <p:cTn nodeType="tmRoot">
            <p:childTnLst>
              <p:seq>
                <p:cTn nodeType="mainSeq">
                  <p:childTnLst/>
                </p:cTn>
              </p:seq>
              <p:audio/>
              <p:video/>
            </p:childTnLst>
          </p:cTn>
        </p:par>
      </p:tnLst>
    </p:timing>`;
    const doc = parseXml(timingWithMedia);
    const timingEl = doc.documentElement;
    const report = new ImportReport();
    const ctx = { spidToElementId: new Map<string, string>(), report };
    parseTiming(timingEl, ctx);
    expect(report.animationMediaDropped).toBe(2);
  });

  it('easing: no accel/decel → linear; accel only → easeIn; decel only → easeOut; both → easeInOut', () => {
    const spidMap = new Map([['3', 'e3']]);

    // No accel/decel → linear
    const noEasingEl = buildTiming(clickGroup({ spid: '3', presetID: 10 }));
    const r0 = new ImportReport();
    const a0 = parseTiming(noEasingEl, { spidToElementId: spidMap, report: r0 });
    expect(a0[0].easing).toBe('linear');

    // accel only → easeIn
    const accelOnlyEl = buildTiming(clickGroup({ spid: '3', presetID: 10, accel: 10000 }));
    const r1 = new ImportReport();
    const a1 = parseTiming(accelOnlyEl, { spidToElementId: spidMap, report: r1 });
    expect(a1[0].easing).toBe('easeIn');

    // decel only → easeOut
    const decelOnlyEl = buildTiming(clickGroup({ spid: '3', presetID: 10, decel: 10000 }));
    const r2 = new ImportReport();
    const a2 = parseTiming(decelOnlyEl, { spidToElementId: spidMap, report: r2 });
    expect(a2[0].easing).toBe('easeOut');

    // both → easeInOut
    const bothEl = buildTiming(clickGroup({ spid: '3', presetID: 10, accel: 10000, decel: 10000 }));
    const r3 = new ImportReport();
    const a3 = parseTiming(bothEl, { spidToElementId: spidMap, report: r3 });
    expect(a3[0].easing).toBe('easeInOut');
  });

  it('whole build does NOT set byParagraph; pRg build sets byParagraph true', () => {
    // Build a timing with <p:txEl><p:whole/></p:txEl> — should NOT set byParagraph.
    const wholeXml = `<p:par>
      <p:cTn>
        <p:childTnLst>
          <p:par>
            <p:cTn nodeType="clickEffect" presetClass="entr" presetID="10" dur="500">
              <p:stCondLst><p:cond evt="onNext" delay="indefinite"/></p:stCondLst>
              <p:childTnLst>
                <p:animEffect>
                  <p:cBhvr>
                    <p:tgtEl>
                      <p:spTgt spid="3">
                        <p:txEl><p:whole/></p:txEl>
                      </p:spTgt>
                    </p:tgtEl>
                  </p:cBhvr>
                </p:animEffect>
              </p:childTnLst>
            </p:cTn>
          </p:par>
        </p:childTnLst>
      </p:cTn>
    </p:par>`;
    const timingWholeEl = buildTiming(wholeXml);
    const spidMap = new Map([['3', 'e3']]);
    const rWhole = new ImportReport();
    const animsWhole = parseTiming(timingWholeEl, { spidToElementId: spidMap, report: rWhole });
    expect(animsWhole).toHaveLength(1);
    expect(animsWhole[0].byParagraph).toBeFalsy();

    // pRg build (existing withTxEl helper) → byParagraph true
    const timingPRgEl = buildTiming(clickGroup({ spid: '3', presetID: 10, withTxEl: true }));
    const rPRg = new ImportReport();
    const animsPRg = parseTiming(timingPRgEl, { spidToElementId: spidMap, report: rPRg });
    expect(animsPRg[0].byParagraph).toBe(true);
  });

  it('summary() reports animation counters when non-zero', () => {
    const report = new ImportReport();
    report.animationPresetsUnmapped = 2;
    report.animationTargetsMissing = 1;
    report.animationTriggersDropped = 3;
    report.animationMediaDropped = 1;
    const summary = report.summary();
    expect(summary).toContain('2 animation preset(s) unmapped');
    expect(summary).toContain('1 animation target(s) missing');
    expect(summary).toContain('3 animation trigger(s) dropped');
    expect(summary).toContain('1 animation media node(s) dropped');
  });
});

// ---------------------------------------------------------------------------
// The tree PowerPoint itself writes
// ---------------------------------------------------------------------------

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';

/** One effect; `behaviors` stand beside the `<p:set>` of an entrance. */
function effect(attrs: string, behaviors = '', target = '<p:spTgt spid="3"/>', delay = 0): string {
  return `<p:par><p:cTn id="5" ${attrs} fill="hold" grpId="0">
    <p:stCondLst><p:cond delay="${delay}"/></p:stCondLst><p:childTnLst>
    <p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
      <p:tgtEl>${target}</p:tgtEl></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>
    ${behaviors.replaceAll('TGT', `<p:tgtEl>${target}</p:tgtEl>`)}
  </p:childTnLst></p:cTn></p:par>`;
}
const fade = (dur = 750) =>
  `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="7" dur="${dur}"/>TGT</p:cBhvr></p:animEffect>`;
/** One click: its groups, each `[time so far, ...effects]`. */
const click = (...groups: Array<[number, ...string[]]>) =>
  `<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>
    ${groups
      .map(
        ([at, ...effects]) => `<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="${at}"/></p:stCondLst>
        <p:childTnLst>${effects.join('')}</p:childTnLst></p:cTn></p:par>`,
      )
      .join('')}
  </p:childTnLst></p:cTn></p:par>`;

function read(...clicks: string[]) {
  const report = new ImportReport();
  const ctx = { spidToElementId: new Map([['3', 'e3'], ['4', 'e4']]), report };
  return { anims: parseTiming(buildTiming(clicks.join('')), ctx), report };
}
const FADE = 'presetID="10" presetClass="entr" presetSubtype="0"';
const paragraph = (st: number, end = st) =>
  `<p:spTgt spid="3"><p:txEl><p:pRg st="${st}" end="${end}"/></p:txEl></p:spTgt>`;

/** The order of attributes and a wait of 0 ms say nothing. */
const withoutLayoutOnly = (xml: string): string =>
  xml
    .replace(/<p:(\w+) ([^>]*?)(\/?)>/g, (_, tag, attrs: string, end) =>
      `<p:${tag} ${(attrs.match(/[\w:]+="[^"]*"/g) ?? []).sort().join(' ')}${end}>`)
    .replace(/<p:cTn ([^>]*)><p:stCondLst><p:cond delay="0"\/><\/p:stCondLst><\/p:cTn>/g, '<p:cTn $1/>');

describe('parseTiming on PowerPoint trees', () => {
  it('keeps clicks, "with" and "after" apart and takes the time from the behaviors', () => {
    const { anims, report } = read(
      click(
        [0, effect(`${FADE} nodeType="clickEffect"`, fade()), effect(`${FADE} nodeType="withEffect"`, fade(), undefined, 100)],
        [850, effect(`${FADE} nodeType="afterEffect"`, fade(300))],
      ),
      click([0, effect(`${FADE} nodeType="clickEffect"`, fade())]),
    );
    expect(anims.map((a) => [a.start, a.effect, a.durationMs, a.delayMs])).toEqual([
      ['onClick', 'fadeIn', 750, undefined],
      ['withPrev', 'fadeIn', 750, 100],
      ['afterPrev', 'fadeIn', 300, undefined],
      ['onClick', 'fadeIn', 750, undefined],
    ]);
    expect(report.hasNotices()).toBe(false);
  });

  it.each([
    [1, 'up'], [2, 'right'], [4, 'down'], [8, 'left'],
  ])('flies in from the side subtype %i names', (subtype, direction) => {
    const { anims } = read(
      click([0, effect(`presetID="2" presetClass="entr" presetSubtype="${subtype}" nodeType="clickEffect"`)]),
    );
    expect(anims[0]).toMatchObject({ effect: 'flyIn', direction });
    expect(anims[0].pptxPreset).toBeUndefined();
  });

  it.each([
    ['entr', 22, 1, 'fadeIn', 0],
    ['exit', 16, 21, 'fadeOut', 0],
    ['entr', 42, 0, 'fadeIn', 0],
    ['entr', 2, 9, 'flyIn', 0],
    ['entr', 53, 0, 'zoomIn', 0],
    ['entr', 3, 10, 'fadeIn', 1],
    ['emph', 8, 0, 'pulse', 0],
  ])('keeps %s %i.%i and gives older clients %s', (cls, id, subtype, plain, approximated) => {
    const { anims, report } = read(
      click([0, effect(`presetID="${id}" presetClass="${cls}" presetSubtype="${subtype}" nodeType="clickEffect"`)]),
    );
    expect(anims[0]).toMatchObject({ effect: plain, pptxPreset: { class: cls, id, subtype } });
    expect(report.animationsApproximated).toBe(approximated);
    expect(report.animationPresetsUnmapped).toBe(0);
  });

  it('joins the effects of a "by paragraph" build', () => {
    const { anims } = read(
      click([0, effect(`${FADE} nodeType="clickEffect"`, fade(), paragraph(0))]),
      click([0, effect(`${FADE} nodeType="clickEffect"`, fade(), paragraph(1, 2))]),
    );
    expect(anims).toHaveLength(1);
    expect(anims[0]).toMatchObject({
      byParagraph: true,
      paragraphs: [
        { index: 0, start: 'onClick' },
        { index: 1, start: 'onClick' },
        { index: 2, start: 'withPrev' },
      ],
    });
  });

  it('does not list the paragraphs of an absurd range', () => {
    const { anims } = read(click([0, effect(`${FADE} nodeType="clickEffect"`, fade(), paragraph(0, 4e9))]));
    expect(anims[0].byParagraph).toBe(true);
    expect(anims[0].paragraphs).toBeUndefined();
  });

  it('leaves out media and lets what plays with it wait for the click', () => {
    const { anims, report } = read(
      click([
        0,
        effect('presetID="1" presetClass="mediacall" presetSubtype="0" nodeType="clickEffect"'),
        effect(`${FADE} nodeType="withEffect"`, fade()),
      ]),
    );
    expect(anims.map((a) => a.start)).toEqual(['onClick']);
    expect(report.animationMediaDropped).toBe(1);
  });

  it('survives a tree nested without end', () => {
    const deep = '<p:par><p:cTn><p:childTnLst>'.repeat(200) + '</p:childTnLst></p:cTn></p:par>'.repeat(200);
    expect(read(deep).anims).toEqual([]);
  });

  it.each<Partial<SlideAnimation>>([
    { effect: 'fadeIn', easing: 'easeIn', delayMs: 50 },
    { effect: 'flyIn', direction: 'up' },
    { effect: 'spin' },
    { effect: 'zoomIn', start: 'afterPrev' },
    { category: 'exit', effect: 'flyOut', direction: 'down' },
    { category: 'exit', effect: 'zoomOut' },
    { category: 'emphasis', effect: 'grow' },
    { category: 'emphasis', effect: 'pulse' },
    { effect: 'fadeIn', pptxPreset: { class: 'entr', id: 22, subtype: 4 } },
    { effect: 'fadeIn', pptxPreset: { class: 'entr', id: 5, subtype: 10, filter: 'checkerboard(across)' } },
    { category: 'emphasis', effect: 'pulse', pptxPreset: { class: 'path', id: 0, subtype: 0 }, motionPath: 'M 0 0 L 0.2 0 E' },
    { effect: 'fadeIn', byParagraph: true, paragraphs: [{ index: 1, start: 'onClick' }, { index: 0, start: 'afterPrev' }] },
  ])('reads back what it exports: %o', (part) => {
    const anim: SlideAnimation = {
      id: 'a', elementId: 'e3', category: 'entrance', effect: 'fadeIn', start: 'onClick',
      durationMs: 600, easing: 'linear', ...part,
    };
    const xml = animationsToTimingXml([anim], new Map([['e3', 3]]), new Map([['e3', 2]]));
    const report = new ImportReport();
    const el = parseXml(xml.replace('<p:timing>', `<p:timing xmlns:p="${P}">`)).documentElement;
    const [back] = parseTiming(el, { spidToElementId: new Map([['3', 'e3']]), report });
    // The behaviors written for the effect come back beside it.
    const { timing: _, ...plain } = { ...back, id: 'a' };
    expect(plain).toEqual(anim);
    // And make the same tree again.
    const again = animationsToTimingXml([{ ...back }], new Map([['e3', 3]]), new Map([['e3', 2]]));
    expect(withoutLayoutOnly(again)).toBe(withoutLayoutOnly(xml));
  });
});
