import { describe, it, expect } from 'vitest';
import { transitionToXml, animationsToTimingXml } from '../../../src/export/pptx/animation.js';
import type { SlideAnimation, SlideTransition } from '../../../src/model/presentation.js';

// ---------------------------------------------------------------------------
// transitionToXml
// ---------------------------------------------------------------------------

describe('transitionToXml', () => {
  it('emits a <p:transition> element', () => {
    const t: SlideTransition = { type: 'fade', durationMs: 500 };
    const xml = transitionToXml(t);
    expect(xml).toContain('<p:transition');
    expect(xml).toContain('</p:transition>');
  });

  it('emits <p:fade/> child for fade type', () => {
    const xml = transitionToXml({ type: 'fade', durationMs: 500 });
    expect(xml).toContain('<p:fade/>');
  });

  it('emits <p:cut/> for none type', () => {
    const xml = transitionToXml({ type: 'none', durationMs: 500 });
    expect(xml).toContain('<p:cut/>');
  });

  it('emits <p:wipe/> for wipe type', () => {
    const xml = transitionToXml({ type: 'wipe', durationMs: 500 });
    expect(xml).toContain('<p:wipe');
  });

  it('includes direction for push/wipe', () => {
    const xml = transitionToXml({ type: 'push', durationMs: 500, direction: 'left' });
    // It comes from the left, so it moves to the right.
    expect(xml).toContain('dir="r"');
  });

  it('encodes slow duration as spd="slow"', () => {
    const xml = transitionToXml({ type: 'fade', durationMs: 1000 });
    expect(xml).toContain('spd="slow"');
  });

  it('encodes fast duration as spd="fast"', () => {
    const xml = transitionToXml({ type: 'fade', durationMs: 250 });
    expect(xml).toContain('spd="fast"');
  });

  it('omits spd attribute for default med (500ms)', () => {
    // med is the OOXML default — omitting it keeps the output compact
    const xml = transitionToXml({ type: 'fade', durationMs: 500 });
    expect(xml).not.toContain('spd=');
  });

  it('emits <p:dissolve/> for dissolve type', () => {
    const xml = transitionToXml({ type: 'dissolve', durationMs: 500 });
    expect(xml).toContain('<p:dissolve/>');
  });

  it('emits the 2010 prism for the cube type', () => {
    const xml = transitionToXml({ type: 'cube', durationMs: 500 });
    expect(xml).toContain('<p14:prism/>');
  });

  it('emits the 2010 flip for the flip type', () => {
    const xml = transitionToXml({ type: 'flip', durationMs: 500 });
    expect(xml).toContain('<p14:flip/>');
  });

  it('approximates slide type to <p:push>', () => {
    // 'slide' has no single OOXML tag; push is the closest directional effect
    const xml = transitionToXml({ type: 'slide', durationMs: 500 });
    expect(xml).toContain('<p:push');
  });

  it('includes direction for wipe right', () => {
    const xml = transitionToXml({ type: 'wipe', durationMs: 500, direction: 'right' });
    expect(xml).toContain('dir="l"');
  });
});

// ---------------------------------------------------------------------------
// animationsToTimingXml
// ---------------------------------------------------------------------------

describe('animationsToTimingXml', () => {
  it('returns empty string for no animations', () => {
    expect(animationsToTimingXml([])).toBe('');
  });

  it('emits <p:timing> for a single animation', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 2]]));
    expect(xml).toContain('<p:timing>');
    expect(xml).toContain('</p:timing>');
  });

  it('includes tnLst and the tmRoot par', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'fadeIn',
      start: 'onClick',
      durationMs: 400,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 3]]));
    expect(xml).toContain('<p:tnLst>');
    expect(xml).toContain('nodeType="tmRoot"');
    expect(xml).toContain('nodeType="mainSeq"');
  });

  it('emits spTgt with the correct spid', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'el-abc',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
    };
    const xml = animationsToTimingXml([anim], new Map([['el-abc', 42]]));
    expect(xml).toContain('spid="42"');
  });

  it('skips animations whose element is not in the spid map', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'missing',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
    };
    // missing element → empty result
    expect(animationsToTimingXml([anim], new Map())).toBe('');
  });

  it('emits nodeType="clickEffect" for onClick', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 2]]));
    expect(xml).toContain('nodeType="clickEffect"');
  });

  it('emits nodeType="withEffect" for withPrev', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'withPrev',
      durationMs: 500,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 2]]));
    expect(xml).toContain('nodeType="withEffect"');
  });

  it('emits nodeType="afterEffect" for afterPrev', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'afterPrev',
      durationMs: 500,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 2]]));
    expect(xml).toContain('nodeType="afterEffect"');
  });

  it('emits correct presetClass and presetID for known effect (flyIn)', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'flyIn',
      start: 'onClick',
      durationMs: 500,
      direction: 'left',
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 5]]));
    expect(xml).toContain('presetClass="entr"');
    expect(xml).toContain('presetID="2"');
    // from the left ↔ subtype 8
    expect(xml).toContain('presetSubtype="8"');
  });

  it('round-trips a preserved pptxPreset (unknown preset)', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',  // fallback effect for unmapped presets
      start: 'onClick',
      durationMs: 600,
      pptxPreset: { class: 'entr', id: 99, subtype: 7 },
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 10]]));
    // Should write back the preserved preset class/id/subtype
    expect(xml).toContain('presetClass="entr"');
    expect(xml).toContain('presetID="99"');
    expect(xml).toContain('presetSubtype="7"');
  });

  it('emits motionPath in animMotion element', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 1000,
      motionPath: 'M 0 0 L 1 1 Z',
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 7]]));
    expect(xml).toContain('<p:animMotion');
    expect(xml).toContain('path="M 0 0 L 1 1 Z"');
  });

  it('emits pRg txEl when byParagraph is true', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'fadeIn',
      start: 'onClick',
      durationMs: 500,
      byParagraph: true,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 4]]), new Map([['e1', 2]]));
    expect(xml.match(/<p:pRg [^>]*>/g)).toEqual([
      ...Array(2).fill('<p:pRg st="0" end="0"/>'),
      ...Array(2).fill('<p:pRg st="1" end="1"/>'),
    ]);
    expect(xml).toContain('<p:bldLst><p:bldP spid="4" grpId="0" build="p"/></p:bldLst>');
  });

  it('emits dur attribute with animation duration', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'exit',
      effect: 'fadeOut',
      start: 'onClick',
      durationMs: 800,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 6]]));
    expect(xml).toContain('dur="800"');
  });

  it('groups onClick animations into separate click groups', () => {
    const anims: SlideAnimation[] = [
      { id: 'a1', elementId: 'e1', category: 'entrance', effect: 'appear', start: 'onClick', durationMs: 500 },
      { id: 'a2', elementId: 'e2', category: 'entrance', effect: 'fadeIn', start: 'onClick', durationMs: 500 },
    ];
    const xml = animationsToTimingXml(anims, new Map([['e1', 1], ['e2', 2]]));
    // Two click groups → two par blocks inside mainSeq's childTnLst
    // Just verify both spids appear
    expect(xml).toContain('spid="1"');
    expect(xml).toContain('spid="2"');
  });

  it('works without elementIdToSpid map (zero-arg guard)', () => {
    // Providing no map skips all animations → ''
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
    };
    expect(animationsToTimingXml([anim])).toBe('');
  });

  it('escapes special chars in motionPath attribute', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 1000,
      motionPath: 'M 0 0 L 1&1 Z "end"',
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 7]]));
    expect(xml).toContain('path="M 0 0 L 1&amp;1 Z &quot;end&quot;"');
    expect(xml).not.toContain('path="M 0 0 L 1&1 Z "end""');
  });

  it('emits exactly one delay attribute with correct value when delayMs set', () => {
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
      delayMs: 500,
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 2]]));
    // On the effect itself, not on the groups around it.
    expect(xml).toContain('nodeType="clickEffect"><p:stCondLst><p:cond delay="500"/></p:stCondLst>');
    expect(xml.match(/delay="500"/g)).toHaveLength(1);
  });

  it('escapes special chars in pptxPreset.class attribute', () => {
    // pptxPreset.class may contain arbitrary strings from an imported PPTX;
    // ensure they are XML-attribute-escaped.
    const anim: SlideAnimation = {
      id: 'a1',
      elementId: 'e1',
      category: 'entrance',
      effect: 'appear',
      start: 'onClick',
      durationMs: 500,
      pptxPreset: { class: 'entr"&bad', id: 1, subtype: 0 },
    };
    const xml = animationsToTimingXml([anim], new Map([['e1', 2]]));
    // Raw " and & must not appear inside the attribute value
    expect(xml).toContain('presetClass="entr&quot;&amp;bad"');
    expect(xml).not.toContain('presetClass="entr"&bad"');
  });
});

describe('animation attribute sinks are closed', () => {
  const spids = new Map([['e1', 3]]);
  const base: SlideAnimation = {
    id: 'a1',
    elementId: 'e1',
    start: 'onClick',
    category: 'entrance',
    effect: 'fadeIn',
    durationMs: 500,
  };

  it('never interpolates a hostile durationMs / delayMs into the cTn', () => {
    // `durationMs` and `delayMs` are typed as numbers but hold whatever JSON
    // was persisted — the backend never validates `slide.animations`.
    const xml = animationsToTimingXml(
      [
        {
          ...base,
          durationMs: '500"><p:evil/><p:cTn id="0" dur="1' as unknown as number,
          delayMs: '0"/><p:evil2 x="' as unknown as number,
        },
      ],
      spids,
    );
    expect(xml).not.toContain('<p:evil');
    expect(xml).toContain('dur="500"');
    expect(xml).toContain('delay="0"');
  });

  it('never interpolates a hostile preserved presetID / presetSubtype', () => {
    const xml = animationsToTimingXml(
      [
        {
          ...base,
          pptxPreset: {
            class: 'entr',
            id: '1"/><p:evil/><p:cTn id="0' as unknown as number,
            subtype: '2"><p:evil2/><p:x y="' as unknown as number,
          },
        } as SlideAnimation,
      ],
      spids,
    );
    expect(xml).not.toContain('<p:evil');
    expect(xml).toContain('presetID="10"');
    expect(xml).toContain('presetSubtype="0"');
  });

  it('falls back on an unknown category / start / effect rather than emitting undefined', () => {
    const xml = animationsToTimingXml(
      [
        {
          ...base,
          start: 'constructor' as unknown as SlideAnimation['start'],
          category: 'toString' as unknown as SlideAnimation['category'],
          effect: '__proto__' as unknown as SlideAnimation['effect'],
        },
      ],
      spids,
    );
    expect(xml).toContain('nodeType="clickEffect"');
    expect(xml).toContain('presetClass="entr"');
    expect(xml).toContain('presetID="1"');
    expect(xml).not.toContain('undefined');
    expect(xml).not.toContain('native code');
  });

  it('falls back to <p:cut/> and omits dir for an unknown transition type/direction', () => {
    const unknownType = transitionToXml({
      type: 'constructor' as unknown as SlideTransition['type'],
      durationMs: 500,
    });
    expect(unknownType).toContain('<p:cut/>');
    expect(unknownType).not.toContain('undefined');
    expect(unknownType).not.toContain('native code');

    const unknownDir = transitionToXml({
      type: 'push',
      direction: 'toString' as unknown as SlideTransition['direction'],
      durationMs: 500,
    });
    expect(unknownDir).toBe('<p:transition><p:push/></p:transition>');
  });
});

describe('transition timing', () => {
  it('writes an exact duration beside the closest speed', () => {
    const xml = transitionToXml({ type: 'fade', durationMs: 700 });
    expect(xml).toContain('Requires="p14"><p:transition p14:dur="700"><p:fade/>');
    expect(xml).toContain('<mc:Fallback><p:transition><p:fade/></p:transition></mc:Fallback>');
  });

  it('writes when the slide advances', () => {
    expect(
      transitionToXml({ type: 'fade', durationMs: 500, advanceAfterMs: 3000, advanceOnClick: false }),
    ).toBe('<p:transition advClick="0" advTm="3000"><p:fade/></p:transition>');
    expect(
      transitionToXml({ type: 'fade', durationMs: 500, advanceAfterMs: '1"/><p:evil' as never }),
    ).toBe('<p:transition><p:fade/></p:transition>');
  });

  it('says which side a wipe without a direction starts at', () => {
    expect(transitionToXml({ type: 'wipe', durationMs: 500 })).toContain('<p:wipe dir="r"/>');
  });
});

describe('the tree PowerPoint reads', () => {
  const base: SlideAnimation = {
    id: 'a', elementId: 'e1', category: 'entrance', effect: 'fadeIn', start: 'onClick', durationMs: 400,
  };
  const spids = new Map([['e1', 3]]);

  it('nests click > group > effect, with an "after" group once the one before ends', () => {
    const xml = animationsToTimingXml(
      [base, { ...base, start: 'withPrev', delayMs: 200 }, { ...base, start: 'afterPrev' }],
      spids,
    );
    expect(xml.match(/<p:cond delay="indefinite"\/>/g)).toHaveLength(1);
    expect(xml).toContain('<p:cTn id="0" fill="hold"><p:stCondLst><p:cond delay="600"/>');
    expect(xml).toContain('concurrent="1" nextAc="seek"');
    expect(xml).toContain('<p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/>');
  });

  it('starts effects that need no click with the slide', () => {
    expect(animationsToTimingXml([{ ...base, start: 'afterPrev' }], spids)).toContain(
      '<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>',
    );
  });

  it.each([
    ['fadeOut', 'exit', undefined, 'transition="out" filter="fade"'],
    ['flyIn', 'entrance', 'down', '<p:strVal val="1+#ppt_h/2"/></p:val></p:tav><p:tav tm="100000"'],
    ['zoomIn', 'entrance', undefined, '<p:fltVal val="0"/></p:val></p:tav><p:tav tm="100000"'],
    ['grow', 'emphasis', undefined, '<p:by x="130000" y="130000"/>'],
  ] as const)('gives %s its behaviors', (effect, category, direction, part) => {
    expect(animationsToTimingXml([{ ...base, effect, category, direction }], spids)).toContain(part);
  });

  it('hides the target when an exit ends', () => {
    const xml = animationsToTimingXml([{ ...base, category: 'exit', effect: 'fadeOut' }], spids);
    expect(xml).toContain('<p:cond delay="399"/>');
    expect(xml).toContain('<p:strVal val="hidden"/>');
  });

  it('plays the preset it kept, unless another effect was picked since', () => {
    const wipe = { ...base, pptxPreset: { class: 'entr', id: 22, subtype: 1 } };
    expect(animationsToTimingXml([wipe], spids)).toContain('filter="wipe(up)"');
    expect(animationsToTimingXml([{ ...wipe, effect: 'zoomIn' }], spids)).toContain('presetID="23"');
  });
});
