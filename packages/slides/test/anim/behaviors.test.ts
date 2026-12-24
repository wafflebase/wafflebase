import { describe, expect, it, vi } from 'vitest';
import {
  animationTiming, isEndless, progressOf, readTiming, spanMs, timingMs, type Behavior, type Timing,
} from '../../src/anim/behaviors';
import { evaluateFormula, isFormula } from '../../src/anim/formula';
import { playTiming } from '../../src/anim/play';
import { AnimationPlayer } from '../../src/anim/player';
import { coverRegion, revealRegion } from '../../src/anim/reveal';
import { compileTimeline, compileTriggers } from '../../src/anim/timeline';
import type { Slide, SlideAnimation } from '../../src/model/presentation';

const SLIDE = { w: 1000, h: 500 };
const BOX = { x: 100, y: 100, w: 200, h: 100 };
const timing = (behaviors: Behavior[], rest: Partial<Timing> = {}): Timing => ({
  of: { effect: 'fadeIn', durationMs: 500 }, behaviors, ...rest,
});
const at = (t: Timing, elapsedMs: number, entrance = false, unit = 0) => {
  const s = playTiming(t, { elapsedMs }, SLIDE, entrance, unit);
  return { ...s, ...s.atBox?.[0](BOX) };
};

describe('formulas', () => {
  const place = { x: 0.2, y: 0.3, w: 0.2, h: 0.2 };
  it.each<[string, number]>([
    ['#ppt_x', 0.2],
    ['1+#ppt_w/2', 1.1],
    ['0-#ppt_h/2', -0.1],
    ['ppt_y+sin(pi/2)*0.1', 0.4],
    ['#ppt_w*sin(2.5*pi*$)', 0.2 * Math.sin(2.5 * Math.PI * 0.4)],
    ['-(1+2)*3', -9],
    ['2^3', 8],
    ['max(1,3)', 3],
  ])('%s', (source, value) => {
    expect(isFormula(source)).toBe(true);
    expect(evaluateFormula(source, place, 0.4)).toBeCloseTo(value, 6);
  });

  it('refuses all else, and nesting without end', () => {
    for (const source of ['alert(1)', 'this', 'constructor', '1;2', '1+', '', '('.repeat(5000), '-'.repeat(900) + '1', '#ppt_z']) {
      expect(isFormula(source), source.slice(0, 20)).toBe(false);
      expect(evaluateFormula(source, place)).toBeUndefined();
    }
    expect(Number.isFinite(evaluateFormula('1/0', place) ?? 0)).toBe(true);
  });
});

describe('time', () => {
  it('speeds up, turns back, repeats and stays', () => {
    const p = (b: Partial<Behavior>, t: number) => progressOf({ kind: 'reveal', filter: 'fade', dur: 100, ...b } as Behavior, t);
    expect(p({}, 50)).toEqual({ phase: 'active', p: 0.5 });
    expect(p({ autoRev: true }, 150)).toEqual({ phase: 'active', p: 0.5 });
    expect(p({ autoRev: true }, 200)).toEqual({ phase: 'after', p: 0 });
    expect(p({ repeat: 2.5 }, 175)).toMatchObject({ p: 0.75 });
    expect(p({ repeat: 2.5 }, 999)).toEqual({ phase: 'after', p: 0.5 });
    expect(p({ repeat: 'forever' }, 1e6 + 25)).toMatchObject({ phase: 'active', p: 0.25 });
    expect(p({ accel: 1 }, 50)).toMatchObject({ p: 0.25 });
    expect(p({ decel: 1 }, 50)).toMatchObject({ p: 0.75 });
    expect(p({ curve: [[0, 0], [0.5, 1], [1, 0]] }, 25)).toMatchObject({ p: 0.5 });
    expect(p({ delay: 20 }, 10)).toEqual({ phase: 'before' });
  });

  it('adds up a word after the other', () => {
    const t = timing([{ kind: 'reveal', filter: 'fade', dur: 100 }], { iterate: { by: 'letter', step: 10 } });
    expect(spanMs(t)).toBe(100);
    expect(timingMs(t, 5)).toBe(140);
    expect(at(t, 45, false, 4).opacity).toBeCloseTo(0.05);
  });
});

describe('playTiming', () => {
  const show: Behavior = { kind: 'set', attr: 'style.visibility', to: 'visible', dur: 1, hold: true };

  it('flies in from the edge, unfaded', () => {
    const t = timing([show, { kind: 'anim', attr: 'ppt_x', dur: 100, hold: true, keys: [[0, '0-#ppt_w/2'], [1, '#ppt_x']] }]);
    expect(at(t, -1, true).hidden).toBe(true);
    expect(at(t, 0, true)).toMatchObject({ opacity: 1, dx: expect.closeTo(-300), dy: 0 });
    expect(at(t, 50, true).dx).toBeCloseTo(-150);
    expect(at(t, 500, true).dx).toBeCloseTo(0);
  });

  it('lets go of what is not held, and goes back when it is to rewind', () => {
    const grow: Behavior = { kind: 'scale', by: [2, 0.5], dur: 100 };
    expect(at(timing([grow]), 50).stretch).toEqual([1.5, 0.75]);
    expect(at(timing([grow]), 100).stretch).toEqual([1, 1]);
    expect(at(timing([{ ...grow, hold: true }]), 100).stretch).toEqual([2, 0.5]);
    expect(at(timing([{ ...grow, hold: true }], { rewind: true }), 100).stretch).toBeUndefined();
  });

  it('adds up turns, masks and colors', () => {
    const s = at(timing([
      { kind: 'rotate', by: 90, dur: 100, hold: true },
      { kind: 'reveal', filter: 'wheel(4)', dur: 100 },
      { kind: 'color', attr: 'fillcolor', to: { kind: 'srgb', value: '#ff0000' }, dur: 100, hold: true },
      { kind: 'set', attr: 'style.fontWeight', to: 'bold' },
    ]), 50);
    expect(s.rotation).toBeCloseTo(Math.PI / 4);
    expect(s.masks?.[0].polygons).toHaveLength(4);
    expect(s.look).toMatchObject({ bold: true, colors: [{ part: 'fill' }] });
    expect(s.look!.colors![0].mix([0, 0, 0], {} as never)).toEqual([127.5, 0, 0]);
  });

  it('hides, dims and stops once the next click comes', () => {
    const t = timing([{ kind: 'rotate', by: 360, dur: 100 }], {
      repeat: 'forever', untilNext: true, after: { onNext: true, behaviors: [{ kind: 'set', attr: 'style.visibility', to: 'hidden' }] },
    });
    expect(isEndless(t)).toBe(true);
    expect(at(t, 1025).rotation).toBeCloseTo(Math.PI / 2);
    expect(playTiming(t, { elapsedMs: 1025, sinceNextMs: 0 }, SLIDE, false).hidden).toBe(true);
  });
});

/** The share of the box that the polygons cover, on a grid. */
const area = (polygons: number[][]) => {
  const n = 41;
  let hits = 0;
  for (let i = 0; i < n * n; i++) {
    const [x, y] = [((i % n) + 0.5) / n, (Math.floor(i / n) + 0.5) / n];
    hits += polygons.some((p) => {
      let inside = false;
      for (let k = 0, j = p.length - 2; k < p.length; j = k, k += 2) {
        if (p[k + 1] > y !== p[j + 1] > y && x < ((p[j] - p[k]) * (y - p[k + 1])) / (p[j + 1] - p[k + 1]) + p[k]) inside = !inside;
      }
      return inside;
    }) ? 1 : 0;
  }
  return hits / (n * n);
};

describe('revealRegion', () => {
  const names: Array<[string, string]> = [
    ['wipe', 'left'], ['wipe', 'up'], ['barn', 'inVertical'], ['barn', 'outHorizontal'], ['blinds', 'horizontal'],
    ['checkerboard', 'across'], ['box', 'in'], ['box', 'out'], ['plus', 'in'], ['diamond', 'out'], ['circle', 'in'],
    ['wedge', ''], ['wheel', '1'], ['wheel', '8'], ['wheelreverse', '1'], ['randombar', 'vertical'], ['dissolve', ''],
    ['strips', 'downLeft'], ['strips', 'upRight'],
  ];
  it.each(names)('%s(%s) goes from nothing to all', (name, argument) => {
    const shown = (p: number): number => {
      const r = revealRegion(name, argument, p)!;
      return r.inverted ? 1 - area(r.polygons) : area(r.polygons);
    };
    expect(shown(0)).toBeCloseTo(0, 1);
    expect(shown(0.5)).toBeGreaterThan(0.1);
    expect(shown(0.5)).toBeLessThan(0.9);
    expect(shown(1)).toBeGreaterThanOrEqual(0.99);
    const cover = coverRegion(revealRegion(name, argument, 0.5)!);
    expect(!!cover.inverted).toBe(!revealRegion(name, argument, 0.5)!.inverted);
  });

  it('knows no other name', () => {
    expect(revealRegion('nothing', '', 0.5)).toBeUndefined();
    expect(revealRegion('constructor', '', 0.5)).toBeUndefined();
  });
});

describe('stored timing', () => {
  it('is dropped whole when a part cannot be played, and never throws', () => {
    const ok = timing([{ kind: 'reveal', filter: 'fade', dur: 5 }]);
    expect(readTiming(JSON.stringify(ok))).toEqual(ok);
    const bad: unknown[] = [
      null, 7, [], {}, { ...ok, behaviors: 'x' }, { ...ok, behaviors: [null] }, { ...ok, repeat: -1 }, { ...ok, dur: 1e300 },
      timing([{ kind: 'reveal', filter: 'evil(1)' }]), timing([{ kind: 'set', attr: '__proto__', to: 1 }]),
      timing([{ kind: 'anim', attr: 'ppt_x', keys: [[0, 'fetch(1)']] }]), timing(Array(65).fill({ kind: 'rotate', by: 1 })),
      { ...ok, iterate: { by: 'page', step: 1 } }, timing([{ kind: 'motion', path: 'not a path' }]),
    ];
    for (const raw of bad) expect(readTiming(JSON.stringify(raw))).toBeUndefined();
    for (const raw of [undefined, 5, '{', 'x'.repeat(1e5)]) expect(readTiming(raw)).toBeUndefined();
  });

  it('no longer counts once another effect was picked', () => {
    const json = JSON.stringify(timing([{ kind: 'reveal', filter: 'fade', dur: 5 }]));
    expect(animationTiming({ effect: 'fadeIn', timing: json })).toBeDefined();
    expect(animationTiming({ effect: 'zoomIn', timing: json })).toBeUndefined();
  });
});

describe('AnimationPlayer with triggers', () => {
  const effect = (elementId: string, behaviors: Behavior[], rest: Partial<Timing> = {}, part: Partial<SlideAnimation> = {}): SlideAnimation => ({
    id: elementId, elementId, category: 'emphasis', effect: 'pulse', start: 'onClick', durationMs: 100, ...part,
    timing: JSON.stringify({ of: { effect: 'pulse', durationMs: 100 }, behaviors, ...rest }),
  });
  const turn: Behavior = { kind: 'rotate', by: 90, dur: 100, hold: true };
  const player = (slide: Partial<Slide>, options = {}) => {
    const p = new AnimationPlayer(compileTimeline(slide as Slide), SLIDE, () => undefined, {
      triggers: compileTriggers(slide as Slide), ...options,
    });
    const turned = (id: string) => (p.restingState().get(id)?.atBox?.[0](BOX).rotation ?? 0) * 180 / Math.PI;
    return { p, turned };
  };

  it('runs a sequence any number of times beside the main one', () => {
    const { p, turned } = player({
      animations: [effect('a', [turn])],
      triggers: [{ elementId: 'button', animations: [effect('b', [turn]), effect('c', [turn])] }],
    });
    expect(p.triggerIds).toEqual(new Set(['button']));
    expect(p.trigger('nothing')).toBe(false);
    expect(p.trigger('button')).toBe(true);
    p.tick(0); p.tick(50);
    expect(turned('b')).toBeCloseTo(45);
    expect(p.isAnimating).toBe(false);
    expect(p.isMoving).toBe(true);
    // The main sequence is still where it was, and goes on by itself.
    expect(p.advance()).toBe(true);
    p.tick(50); p.tick(100);
    expect(turned('a')).toBeCloseTo(45);
    expect(turned('b')).toBeCloseTo(90);
    p.trigger('button'); p.tick(200); p.tick(300);
    expect(turned('c')).toBeCloseTo(90);
    p.trigger('button'); p.tick(400); p.tick(450);
    expect([turned('b'), turned('c')].map(Math.round)).toEqual([45, 0]);
  });

  it('goes on past an endless effect', () => {
    const { p } = player({ animations: [effect('a', [{ ...turn, hold: undefined }], { repeat: 'forever' }), effect('b', [turn])] });
    p.advance(); p.tick(0); p.tick(5000);
    expect(p.isMoving).toBe(true);
    expect(p.isAnimating).toBe(false);
    expect(p.advance()).toBe(true);
  });

  it('gives each media command once, when it is due', () => {
    const onMedia = vi.fn();
    const { p } = player({ animations: [effect('v', [{ kind: 'media', command: 'play', at: 500, delay: 50 }])] }, { onMedia });
    p.advance(); p.tick(0);
    expect(onMedia).not.toHaveBeenCalled();
    p.tick(60); p.tick(70);
    expect(onMedia.mock.calls).toEqual([['v', 'play', 500]]);
  });

  it('lands at the end under reduced motion', () => {
    const { p, turned } = player(
      { triggers: [{ elementId: 'button', animations: [effect('b', [turn])] }] }, { reducedMotion: () => true },
    );
    p.trigger('button');
    expect(turned('b')).toBeCloseTo(90);
    expect(p.isMoving).toBe(false);
  });
});
