// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import type { FormDefinition, FormItem } from '@wafflebase/core/forms';
import { createFormDefinition } from '@wafflebase/core/forms';
import {
  buildOutline,
  canonicalJson,
  hasBrokenBranches,
  resolveTarget,
} from './form-outline-model';

function form(items: FormItem[]): FormDefinition {
  return { ...createFormDefinition('T'), items };
}

const items: FormItem[] = [
  { id: 'q1', kind: 'question', type: 'short', title: 'Name', required: true },
  { id: 's1', kind: 'section', title: 'Device' },
  {
    id: 'q2',
    kind: 'question',
    type: 'choice',
    title: 'Which?',
    required: false,
    options: [
      { id: 'o1', label: 'Laptop', goTo: { kind: 'section', sectionId: 's2' } },
      { id: 'o2', label: 'Monitor', goTo: { kind: 'submit' } },
      { id: 'o3', label: 'Other' },
    ],
  },
  { id: 's2', kind: 'section', title: 'Laptop', next: { kind: 'section', sectionId: 'gone' } },
  { id: 'q3', kind: 'question', type: 'date', title: 'When', required: false },
];

describe('buildOutline', () => {
  it('numbers pages and questions across sections', () => {
    const outline = buildOutline(form(items));
    expect(outline.map((s) => [s.section?.id ?? null, s.number])).toEqual([
      [null, 1],
      ['s1', 2],
      ['s2', 3],
    ]);
    expect(outline.flatMap((s) => s.questions.map((q) => [q.question.id, q.number]))).toEqual([
      ['q1', 1],
      ['q2', 2],
      ['q3', 3],
    ]);
  });

  it('lists branching options with resolved targets', () => {
    const [, device, laptop] = buildOutline(form(items));
    expect(device.questions[0].branches).toEqual([
      {
        optionId: 'o1',
        label: 'Laptop',
        target: { kind: 'section', sectionId: 's2', number: 3, title: 'Laptop' },
        implicit: false,
      },
      { optionId: 'o2', label: 'Monitor', target: { kind: 'submit' }, implicit: false },
      // No goTo of its own: continues to the next section.
      {
        optionId: 'o3',
        label: 'Other',
        target: { kind: 'section', sectionId: 's2', number: 3, title: 'Laptop' },
        implicit: true,
      },
    ]);
    expect(laptop.next).toEqual({ kind: 'missing' });
  });

  it('lists no branches while no option branches', () => {
    const def = form([
      {
        id: 'q',
        kind: 'question',
        type: 'choice',
        title: '',
        required: false,
        options: [{ id: 'o', label: 'A' }],
      },
    ]);
    expect(buildOutline(def)[0].questions[0].branches).toEqual([]);
  });

  it('sends implicit options to submit on the last page', () => {
    const def = form([
      {
        id: 'q',
        kind: 'question',
        type: 'dropdown',
        title: '',
        required: false,
        options: [
          { id: 'a', label: 'A', goTo: { kind: 'submit' } },
          { id: 'b', label: 'B' },
        ],
      },
    ]);
    expect(buildOutline(def)[0].questions[0].branches[1]).toMatchObject({
      target: { kind: 'submit' },
      implicit: true,
    });
  });

  it('lists no branches while branching is turned off', () => {
    const def = form([
      {
        id: 'q',
        kind: 'question',
        type: 'choice',
        title: '',
        required: false,
        branching: false,
        options: [{ id: 'o', label: 'A', goTo: { kind: 'submit' } }],
      },
    ]);
    expect(buildOutline(def)[0].questions[0].branches).toEqual([]);
  });

  it('gives each page its default target', () => {
    const def = form([
      { id: 'q', kind: 'question', type: 'short', title: '', required: false },
      { id: 's1', kind: 'section', title: 'One' },
      { id: 's2', kind: 'section', title: 'Two', next: { kind: 'submit' } },
      { id: 's3', kind: 'section', title: 'Three' },
    ]);
    expect(buildOutline(def).map((s) => s.defaultTarget)).toEqual([
      { kind: 'section', sectionId: 's1', number: 2, title: 'One' },
      { kind: 'section', sectionId: 's2', number: 3, title: 'Two' },
      { kind: 'submit' },
      { kind: 'submit' },
    ]);
  });

  it('ignores goTo on non-branching types', () => {
    const def = form([
      {
        id: 'q',
        kind: 'question',
        type: 'checkboxes',
        title: '',
        required: false,
        options: [{ id: 'o', label: 'A', goTo: { kind: 'submit' } }],
      },
    ]);
    expect(buildOutline(def)[0].questions[0].branches).toEqual([]);
  });
});

describe('hasBrokenBranches', () => {
  it('flags a target that points at a deleted section', () => {
    expect(hasBrokenBranches(form(items))).toBe(true);
    expect(hasBrokenBranches(form(items.filter((i) => i.id !== 's2' && i.id !== 'q3')))).toBe(true);
    expect(
      hasBrokenBranches(form([items[0], items[1], { ...items[3], next: undefined } as FormItem])),
    ).toBe(false);
  });
});

describe('resolveTarget', () => {
  it('treats an absent target as next', () => {
    expect(resolveTarget(form(items), undefined)).toEqual({ kind: 'next' });
  });
});

describe('canonicalJson', () => {
  it('is independent of key order and skips undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe(
      canonicalJson({ a: { d: [1, { x: 1, y: 2 }] }, b: 1 }),
    );
  });
});
