import { describe, expect, it } from 'vitest';
import type { AnimEffect, ObjectAnimation } from '../../src/model/element';
import type { SlideAnimation, Slide } from '../../src/model/presentation';
import { sampleAnimation, sampleEffect } from '../../src/anim/effects';
import { motionPathPoint } from '../../src/anim/motion-path';
import { animationPreset, presetInfo } from '../../src/anim/presets';
import { sampleTimeline } from '../../src/anim/sample';
import { compileTimeline } from '../../src/anim/timeline';
import { autoAdvanceMs, sampleTransition } from '../../src/anim/transition';

const SIZE = { slideW: 1000, slideH: 500 };
const at = (progress: number) => ({ ...SIZE, progress, phase: 'active' as const });
const entr = (id: number, subtype?: number, effect?: AnimEffect) => {
  const pptxPreset = { class: 'entr', id, ...(subtype !== undefined && { subtype }) };
  return { effect: effect ?? presetInfo(pptxPreset).effect, pptxPreset } as ObjectAnimation;
};
const exit = (id: number, subtype?: number) => {
  const pptxPreset = { class: 'exit', id, subtype };
  return { effect: presetInfo(pptxPreset).effect, pptxPreset } as ObjectAnimation;
};
const INF = Infinity;

describe('sampleAnimation', () => {
  it.each([
    [1, 'y', [-INF, 0.25]],
    [2, 'x', [0.75, INF]],
    [4, 'y', [0.75, INF]],
    [8, 'x', [-INF, 0.25]],
  ])('wipes in from the side subtype %i names', (subtype, axis, span) => {
    expect(sampleAnimation(entr(22, subtype), at(0.25)).clips).toEqual([{ axis, spans: [span] }]);
  });

  it('wipes out towards the opposite side', () => {
    expect(sampleAnimation(exit(22, 8), at(0.25)).clips).toEqual([{ axis: 'x', spans: [[0.25, INF]] }]);
  });

  it('splits inwards and outwards', () => {
    expect(sampleAnimation(entr(16, 21), at(0.5)).clips).toEqual([
      { axis: 'x', spans: [[-INF, 0.25], [0.75, INF]] },
    ]);
    expect(sampleAnimation(entr(16, 42), at(0.5)).clips).toEqual([{ axis: 'y', spans: [[0.25, 0.75]] }]);
    expect(sampleAnimation(exit(16, 21), at(0.5)).clips).toEqual([{ axis: 'x', spans: [[0.25, 0.75]] }]);
    expect(sampleAnimation(exit(16, 37), at(0.5)).clips).toEqual([
      { axis: 'x', spans: [[-INF, 0.25], [0.75, INF]] },
    ]);
  });

  it('hides before an entrance and after an exit, without a clip', () => {
    const o = { ...SIZE, progress: 0, phase: 'before' as const };
    expect(sampleAnimation(entr(22, 1), o)).toMatchObject({ hidden: true });
    expect(sampleAnimation(entr(22, 1), o).clips).toBeUndefined();
    expect(sampleAnimation(exit(22, 1), { ...o, progress: 1, phase: 'after' }).hidden).toBe(true);
  });

  it('floats a tenth of the slide, and flies from a corner', () => {
    expect(sampleAnimation(entr(42), at(0)).dy).toBe(50);
    expect(sampleAnimation(entr(47), at(0.5)).dy).toBe(-25);
    expect(sampleAnimation(entr(2, 6), at(0))).toMatchObject({ dx: 1000, dy: 500 });
  });

  it('turns once and follows a path', () => {
    const spin = { effect: 'pulse', pptxPreset: { class: 'emph', id: 8 } } as ObjectAnimation;
    expect(sampleAnimation(spin, at(0.5)).rotation).toBeCloseTo(Math.PI);
    const path = {
      effect: 'pulse', pptxPreset: { class: 'path', id: 0 }, motionPath: 'M 0 0 L 0.2 0 L 0.2 0.2 E',
    } as ObjectAnimation;
    const state = sampleAnimation(path, at(0.75));
    expect(state.dx).toBeCloseTo(200);
    expect(state.dy).toBeCloseTo(50);
    expect(sampleAnimation({ ...path, motionPath: 'junk' }, at(0.5))).toMatchObject({ dx: 0, hidden: false });
  });

  it('does not hide the target of an emphasis it does not know', () => {
    const anim = { effect: 'appear', pptxPreset: { class: 'emph', id: 999 } } as ObjectAnimation;
    expect(sampleAnimation(anim, { ...SIZE, progress: 0, phase: 'before' }).hidden).toBe(false);
  });
});

describe('stored animations', () => {
  it('plays what an earlier import stored for a preset it did not know', () => {
    expect(animationPreset(entr(22, 1, 'appear'))?.motion).toBe('wipe');
  });

  it('plays an effect without a preset as it always did', () => {
    for (const effect of ['appear', 'flyIn', 'spin', 'grow', 'zoomOut'] as const) {
      const anim = { effect, direction: 'up' } as ObjectAnimation;
      expect(sampleAnimation(anim, at(0.3))).toEqual(sampleEffect(effect, { ...at(0.3), direction: 'up' }));
    }
  });

  it('drops the preset once another client picked an effect or direction', () => {
    expect(animationPreset(entr(22, 1, 'zoomIn'))).toBeUndefined();
    expect(animationPreset({ ...entr(2, 9), direction: 'left' })).toBeUndefined();
  });

  it.each([null, 'x', {}, { class: 1, id: 2 }, { class: 'entr', id: -1 }, { class: 'entr', id: 'a' }])(
    'ignores a preset that is not one: %o',
    (pptxPreset) => {
      const anim = { effect: 'fadeIn', pptxPreset } as unknown as ObjectAnimation;
      expect(animationPreset(anim)).toBeUndefined();
      expect(sampleAnimation(anim, at(0.5)).opacity).toBe(0.5);
    },
  );

  it('leaves alone what a newer client may store', () => {
    expect(sampleEffect('vortex' as AnimEffect, at(0.5)).hidden).toBe(false);
    const t = sampleTransition({ type: 'morph' as never, durationMs: 1 }, 0.5, { w: 10, h: 10 });
    expect(t).toMatchObject({ prevAlpha: 0, nextAlpha: 1 });
  });
});

describe('motionPathPoint', () => {
  it('reads relative commands, curves and closing', () => {
    expect(motionPathPoint('m 0 0 l 0.5 0 l 0 0.5 z', 1)!.x).toBeCloseTo(0);
    expect(motionPathPoint('M0,0C0,1 1,1 1,0E', 0.5)!.x).toBeCloseTo(0.5);
  });

  it.each(['', 'M 1', 'Q 0 0 1 1', 'M 0 0 L 1e999 0', 'M 0 0 ' + 'L 1 1 '.repeat(5000), 7, null])(
    'gives up on %s',
    (path) => expect(motionPathPoint(path, 0.5)).toBeUndefined(),
  );
});

describe('by paragraph', () => {
  const anim: SlideAnimation = {
    id: 'a', elementId: 'e', category: 'entrance', effect: 'fadeIn', start: 'onClick', durationMs: 100, byParagraph: true,
  };
  const steps = (part: Partial<SlideAnimation>, count = 3) =>
    compileTimeline({ animations: [{ ...anim, ...part }] } as unknown as Slide, {
      paragraphCounts: new Map([['e', count]]),
    });

  it('plays the listed paragraphs on their own clicks, and only them', () => {
    const list = steps({ paragraphs: [{ index: 2, start: 'afterPrev' }, { index: 0, start: 'onClick' }] });
    expect(list.map((s) => s.items.map((i) => i.paragraph))).toEqual([[2], [0]]);
    const state = sampleTimeline(list, 0, 100, { w: 1, h: 1 }).get('e')!;
    expect(state.hidden).toBe(false);
    expect(state.paragraphs?.get(2)?.hidden).toBe(false);
    expect(state.paragraphs?.get(0)?.hidden).toBe(true);
    expect(state.paragraphs?.has(1)).toBe(false);
  });

  it.each([
    [[{ index: 9, start: 'onClick' }]],
    [[null, 'x', { index: 1.5, start: 'onClick' }, { index: 1, start: 'later' }]],
    ['all'],
  ])('plays every paragraph when the list says nothing: %o', (paragraphs) => {
    expect(steps({ paragraphs: paragraphs as never })[0].items.map((i) => i.paragraph)).toEqual([0, 1, 2]);
  });
});

describe('transitions', () => {
  const size = { w: 100, h: 50 };
  it('pushes and wipes from every side', () => {
    const push = (direction: 'up' | 'down' | 'left') =>
      sampleTransition({ type: 'push', durationMs: 1, direction }, 0, size);
    expect([push('up').nextDx, push('up').nextDy]).toEqual([0, -50]);
    expect(push('down').nextDy).toBe(50);
    expect(push('left').nextDx).toBe(-100);
    const wipe = (direction?: 'right' | 'down') =>
      sampleTransition({ type: 'wipe', durationMs: 1, direction }, 0.25, size).clipNext;
    expect(wipe()).toEqual({ x: 0, y: 0, w: 25, h: 50 });
    expect(wipe('right')).toEqual({ x: 75, y: 0, w: 25, h: 50 });
    expect(wipe('down')).toEqual({ x: 0, y: 37.5, w: 100, h: 12.5 });
  });

  it('bounds the time a slide advances after', () => {
    const ms = (advanceAfterMs: unknown) =>
      autoAdvanceMs({ type: 'none', durationMs: 0, advanceAfterMs } as never);
    expect([ms(0), ms(2000), ms(1e12), ms(-1), ms('5'), ms(NaN), ms(undefined)]).toEqual([
      0, 2000, 0x7fffffff, undefined, undefined, undefined, undefined,
    ]);
  });
});
