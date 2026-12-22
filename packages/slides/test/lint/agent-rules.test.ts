import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCK_STYLE,
  type Block,
  type ResolvedFont,
  type TextMeasurer,
} from '@wafflebase/docs';
import { lintSlides } from '../../src/lint/index';
import type { LintOptions } from '../../src/lint/types';
import type { Element } from '../../src/model/element';
import type { Slide, SlidesDocument } from '../../src/model/presentation';
import { defaultLight } from '../../src/themes/default-light';

// Deterministic: every character is 0.5 em.
const measurer: TextMeasurer = {
  measureWidth: (text: string, font: ResolvedFont) => text.length * font.size * 0.5,
};

const frame = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });

function para(text: string, type: Block['type'] = 'paragraph'): Block {
  return {
    id: `b-${Math.random()}`,
    type,
    inlines: [{ text, style: { fontSize: 24 } }],
    style: { ...DEFAULT_BLOCK_STYLE },
    ...(type === 'list-item' ? { listKind: 'unordered', listLevel: 0 } : {}),
  } as Block;
}

function box(id: string, f: ReturnType<typeof frame>, lines: string[], type?: Block['type']): Element {
  return {
    id,
    type: 'text',
    frame: f,
    data: { blocks: lines.map((l) => para(l, type)), autofit: 'none' },
  } as Element;
}

function image(id: string, f: ReturnType<typeof frame>): Element {
  return { id, type: 'image', frame: f, data: { src: 'data:,' } } as Element;
}

function deck(elements: Element[], layoutId = 'l'): SlidesDocument {
  return {
    meta: { title: 't', themeId: defaultLight.id, masterId: 'm' },
    themes: [defaultLight],
    masters: [],
    layouts: [],
    guides: [],
    slides: [
      {
        id: 's1',
        layoutId,
        background: { fill: { kind: 'srgb', value: '#ffffff' } },
        elements,
        notes: [],
      } as Slide,
    ],
  };
}

const rules = (d: SlidesDocument, ...r: NonNullable<LintOptions['rules']>) =>
  lintSlides(d, { measurer, rules: r });

describe('vertical-budget', () => {
  it('flags content stacked taller than the safe area', () => {
    const d = deck([
      box('title', frame(100, 80, 1600, 100), ['Title']),
      box('body', frame(100, 300, 1600, 900), Array.from({ length: 24 }, (_, i) => `Line ${i}`)),
    ]);
    const [f] = rules(d, 'vertical-budget');
    expect(f).toMatchObject({ rule: 'vertical-budget', severity: 'warning', slideId: 's1' });
    expect(f.message).toMatch(/safe area is 936px/);
  });

  it('passes a slide whose content fits', () => {
    const d = deck([
      box('title', frame(100, 80, 1600, 100), ['Title']),
      box('body', frame(100, 300, 1600, 500), ['One', 'Two', 'Three']),
    ]);
    expect(rules(d, 'vertical-budget')).toEqual([]);
  });

  it('ignores a text-less decorative shape bleeding off the slide', () => {
    const accent = {
      id: 'dot',
      type: 'shape',
      frame: frame(280, 720, 520, 520),
      data: { kind: 'ellipse', fill: { kind: 'srgb', value: '#C0392B' } },
    } as unknown as Element;
    const d = deck([
      accent,
      box('title', frame(740, 80, 1052, 140), ['Customer and challenge']),
      box('body', frame(740, 260, 1052, 720), ['Who the customer is']),
    ]);
    expect(rules(d, 'vertical-budget')).toEqual([]);
  });

  it('ignores a full-height picture', () => {
    const d = deck([image('photo', frame(0, 0, 960, 1080)), box('t', frame(1000, 200, 800, 100), ['Hi'])]);
    expect(rules(d, 'vertical-budget')).toEqual([]);
  });
});

describe('fake-table', () => {
  it('warns on a row of boxes padded with blank lines', () => {
    const cols = ['Plan', 'Price', 'Seats'].map((h, i) =>
      box(`c${i}`, frame(100 + i * 500, 300, 400, 400), [h, '', 'Free', '', 'Pro']),
    );
    const [f] = rules(deck(cols), 'fake-table');
    expect(f).toMatchObject({ rule: 'fake-table', severity: 'warning', elementId: 'c0' });
    expect(f.message).toMatch(/3 text boxes aligned in a row/);
  });

  it('notes a row of boxes with equal short line counts', () => {
    const cols = [0, 1, 2].map((i) =>
      box(`c${i}`, frame(100 + i * 500, 300, 400, 300), [`H${i}`, `a${i}`, `b${i}`]),
    );
    const [f] = rules(deck(cols), 'fake-table');
    expect(f).toMatchObject({ severity: 'info' });
  });

  it('leaves bullet cards and uneven boxes alone', () => {
    const cards = [0, 1, 2].map((i) =>
      box(`c${i}`, frame(100 + i * 500, 300, 400, 300), ['One', 'Two', 'Three'], 'list-item'),
    );
    expect(rules(deck(cards), 'fake-table')).toEqual([]);
    const uneven = [0, 1, 2].map((i) =>
      box(`u${i}`, frame(100 + i * 500, 300, 400, 300), ['x', 'y', 'z', 'w'].slice(0, 2 + i)),
    );
    expect(rules(deck(uneven), 'fake-table')).toEqual([]);
  });

  it('needs three aligned boxes', () => {
    const two = [0, 1].map((i) =>
      box(`c${i}`, frame(100 + i * 500, 300, 400, 400), ['A', '', 'B', '', 'C']),
    );
    expect(rules(deck(two), 'fake-table')).toEqual([]);
  });

  it('runs by default', () => {
    const cols = [0, 1, 2].map((i) =>
      box(`c${i}`, frame(100 + i * 500, 300, 400, 400), ['A', '', 'B', '', 'C']),
    );
    const ids = new Set(lintSlides(deck(cols), { measurer }).map((f) => f.rule));
    expect(ids.has('fake-table')).toBe(true);
  });
});
