// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import type { FormDefinition, FormItem, SectionTarget } from '@wafflebase/core/forms';
import { createFormDefinition } from '@wafflebase/core/forms';
import {
  QUESTION_TYPE_ORDER,
  branchIssues,
  buildOutline,
  canonicalJson,
  countBranchWarnings,
  hasBrokenBranches,
  pageHasLint,
  resolveTarget,
  sectionFallthroughs,
  sectionRevisits,
} from './form-outline-model';

function form(items: FormItem[]): FormDefinition {
  return { ...createFormDefinition('T'), items };
}

describe('QUESTION_TYPE_ORDER', () => {
  it('lists datetime after date and time', () => {
    expect(QUESTION_TYPE_ORDER.slice(-3)).toEqual(['date', 'time', 'datetime']);
  });
});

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
        revisit: false,
        revisitFix: null,
      },
      {
        optionId: 'o2',
        label: 'Monitor',
        target: { kind: 'submit' },
        implicit: false,
        revisit: false,
        revisitFix: null,
      },
      // No goTo of its own: continues to the next section.
      {
        optionId: 'o3',
        label: 'Other',
        target: { kind: 'section', sectionId: 's2', number: 3, title: 'Laptop' },
        implicit: true,
        revisit: false,
        revisitFix: null,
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

/** IT request: the device question sends Laptop and Software to their own sections. */
function deviceForm(laptopNext?: { kind: 'submit' }): FormDefinition {
  return form([
    {
      id: 'q',
      kind: 'question',
      type: 'choice',
      title: 'What do you need?',
      required: true,
      options: [
        { id: 'a', label: 'Laptop', goTo: { kind: 'section', sectionId: 'laptop' } },
        { id: 'b', label: 'Software', goTo: { kind: 'section', sectionId: 'software' } },
        { id: 'c', label: 'Other' },
      ],
    },
    { id: 'laptop', kind: 'section', title: 'Laptop details', ...(laptopNext ? { next: laptopNext } : {}) },
    { id: 'lq', kind: 'question', type: 'short', title: 'Model', required: false },
    { id: 'software', kind: 'section', title: 'Software details' },
    { id: 'sq', kind: 'question', type: 'short', title: 'App', required: false },
  ]);
}

describe('implicit section targets', () => {
  it('shows where each section continues once the form branches', () => {
    const outline = buildOutline(deviceForm());
    expect(outline.map((s) => s.implicitTarget)).toEqual([
      // The untitled first page has no row.
      null,
      { kind: 'section', sectionId: 'software', number: 3, title: 'Software details' },
      { kind: 'submit' },
    ]);
  });

  it('shows none for a section with its own target', () => {
    const [, laptop] = buildOutline(deviceForm({ kind: 'submit' }));
    expect(laptop.implicitTarget).toBeNull();
    expect(laptop.next).toEqual({ kind: 'submit' });
  });

  it('shows none while nothing branches', () => {
    const def = form([
      { id: 'q', kind: 'question', type: 'short', title: '', required: false },
      { id: 's1', kind: 'section', title: 'One' },
      { id: 's2', kind: 'section', title: 'Two' },
    ]);
    expect(buildOutline(def).map((s) => s.implicitTarget)).toEqual([null, null, null]);
  });
});

describe('sectionFallthroughs', () => {
  it('flags a branch target that runs into a sibling target', () => {
    const outline = buildOutline(deviceForm());
    expect(outline[1].fallsInto).toEqual({
      kind: 'section',
      sectionId: 'software',
      number: 3,
      title: 'Software details',
    });
    expect(outline[2].fallsInto).toBeNull();
    expect(sectionFallthroughs(outline).map((f) => [f.section.id, f.number, f.into.sectionId])).toEqual([
      ['laptop', 2, 'software'],
    ]);
  });

  it('clears once the section ends with submit', () => {
    expect(sectionFallthroughs(buildOutline(deviceForm({ kind: 'submit' })))).toEqual([]);
  });

  it('ignores a following section that no sibling option targets', () => {
    const def = deviceForm();
    // Only Laptop branches now; Software is just the next page.
    const q = def.items[0];
    if (q.kind !== 'question') throw new Error('question');
    q.options![1] = { id: 'b', label: 'Software' };
    expect(sectionFallthroughs(buildOutline(def))).toEqual([]);
  });

  it('ignores targets while branching is turned off', () => {
    const def = deviceForm();
    const q = def.items[0];
    if (q.kind !== 'question') throw new Error('question');
    q.branching = false;
    expect(sectionFallthroughs(buildOutline(def))).toEqual([]);
  });
});

describe('sectionRevisits', () => {
  /** Intro, then A and B; `aNext` / `bNext` set where each section goes. */
  function loopForm(aNext?: SectionTarget, bNext?: SectionTarget): FormDefinition {
    return form([
      { id: 'q0', kind: 'question', type: 'short', title: 'Name', required: false },
      { id: 'a', kind: 'section', title: 'A', next: aNext },
      {
        id: 'qa',
        kind: 'question',
        type: 'choice',
        title: 'Pick',
        required: false,
        options: [
          { id: 'self', label: 'Again', goTo: { kind: 'section', sectionId: 'a' } },
          { id: 'fwd', label: 'On', goTo: { kind: 'section', sectionId: 'b' } },
        ],
      },
      { id: 'b', kind: 'section', title: 'B', next: bNext },
      { id: 'qb', kind: 'question', type: 'short', title: 'More', required: false },
    ]);
  }

  it("flags an option that targets its own section", () => {
    const outline = buildOutline(loopForm());
    const branches = outline[1].questions[0].branches;
    expect(branches.map((b) => [b.optionId, b.revisit])).toEqual([
      ['self', true],
      ['fwd', false],
    ]);
    expect(sectionRevisits(outline).map((r) => [r.page.section?.id, r.target.sectionId, r.branch?.label])).toEqual([
      ['a', 'a', 'Again'],
    ]);
    expect(pageHasLint(outline[1])).toBe(true);
    expect(pageHasLint(outline[2])).toBe(false);
  });

  it("flags a section's after target that goes back", () => {
    const outline = buildOutline(loopForm(undefined, { kind: 'section', sectionId: 'a' }));
    expect(outline[2].revisit).toBe(true);
    expect(
      sectionRevisits(outline).map((r) => [r.page.section?.id, r.target.sectionId, r.branch?.label ?? null]),
    ).toEqual([
      ['a', 'a', 'Again'],
      ['b', 'a', null],
    ]);
  });

  it('flags nothing forward from the first page', () => {
    const def = loopForm();
    def.items = def.items.filter((i) => i.id !== 'q0');
    const outline = buildOutline(def);
    expect(outline[0].revisit).toBe(false);
    expect(sectionRevisits(outline).map((r) => r.branch?.label)).toEqual(['Again']);
  });

  it("flags a section whose after target is itself", () => {
    const def = loopForm({ kind: 'section', sectionId: 'a' });
    expect(buildOutline(def)[1].revisit).toBe(true);
  });

  it('leaves forward targets and an earlier section no path passes alone', () => {
    // Intro branches to A or B; A submits; B goes to A, which no path to B
    // has visited, so it is a real continuation.
    const def = form([
      {
        id: 'q0',
        kind: 'question',
        type: 'choice',
        title: 'Which?',
        required: true,
        options: [
          { id: 'x', label: 'A', goTo: { kind: 'section', sectionId: 'a' } },
          { id: 'y', label: 'B', goTo: { kind: 'section', sectionId: 'b' } },
        ],
      },
      { id: 'a', kind: 'section', title: 'A', next: { kind: 'submit' } },
      { id: 'qa', kind: 'question', type: 'short', title: 'More', required: false },
      { id: 'b', kind: 'section', title: 'B', next: { kind: 'section', sectionId: 'a' } },
      { id: 'qb', kind: 'question', type: 'short', title: 'Else', required: false },
    ]);
    const outline = buildOutline(def);
    expect(sectionRevisits(outline)).toEqual([]);
    expect(outline.every((p) => !p.revisit)).toBe(true);
  });

  it('flags a fall-through into a section an earlier path already answered', () => {
    // Intro jumps to C; C goes back to A (not yet seen) and on into B, then
    // falls into C again, which that respondent already answered. A into B
    // is fine: no path reaches B before A.
    const def = form([
      {
        id: 'q0',
        kind: 'question',
        type: 'choice',
        title: 'Skip?',
        required: true,
        options: [{ id: 'x', label: 'Skip', goTo: { kind: 'section', sectionId: 'c' } }],
      },
      { id: 'a', kind: 'section', title: 'A' },
      { id: 'b', kind: 'section', title: 'B' },
      { id: 'c', kind: 'section', title: 'C', next: { kind: 'section', sectionId: 'a' } },
    ]);
    const outline = buildOutline(def);
    expect(outline.map((p) => p.revisit)).toEqual([false, false, true, true]);
  });
});

describe('branchIssues', () => {
  /**
   * Intro sends respondents to Laptop or Software; the two go to each other,
   * then Shipping. Both paths back are flagged: one cycle.
   */
  const loop = form([
    {
      id: 'q0',
      kind: 'question',
      type: 'choice',
      title: 'Need?',
      required: true,
      options: [
        { id: 'x', label: 'Laptop', goTo: { kind: 'section', sectionId: 'lap' } },
        { id: 'y', label: 'Software', goTo: { kind: 'section', sectionId: 'sw' } },
      ],
    },
    { id: 'lap', kind: 'section', title: 'Laptop details', next: { kind: 'section', sectionId: 'sw' } },
    { id: 'sw', kind: 'section', title: 'Software details', next: { kind: 'section', sectionId: 'lap' } },
    { id: 'ship', kind: 'section', title: 'Shipping' },
  ]);

  it('merges two mirrored paths back into one loop', () => {
    const outline = buildOutline(loop);
    expect(sectionRevisits(outline)).toHaveLength(2);
    const issues = branchIssues(outline);
    expect(issues).toHaveLength(1);
    const [issue] = issues;
    if (issue.kind !== 'loop') throw new Error(issue.kind);
    expect([issue.a.title, issue.b.title]).toEqual(['Laptop details', 'Software details']);
    expect(issue.edges).toHaveLength(2);
    // The fix that breaks it is on the path from the later section back.
    expect(issue.back.map((e) => [e.page.section?.id, e.target.sectionId])).toEqual([['sw', 'lap']]);
    // Going on to Shipping is a section neither path has answered.
    expect(issue.back[0].fix?.sectionId).toBe('ship');
    expect(countBranchWarnings(loop)).toBe(1);
  });

  it('offers no Go to fix when no later section is left', () => {
    const def = { ...loop, items: loop.items.filter((i) => i.id !== 'ship') };
    const [issue] = branchIssues(buildOutline(def));
    if (issue.kind !== 'loop') throw new Error(issue.kind);
    expect(issue.back[0].fix).toBeNull();
  });

  it('keeps a self target as its own issue, with a later section to go to', () => {
    const def = form([
      { id: 'q0', kind: 'question', type: 'short', title: 'Name', required: false },
      { id: 'a', kind: 'section', title: 'A' },
      {
        id: 'qa',
        kind: 'question',
        type: 'choice',
        title: 'Pick',
        required: false,
        options: [
          { id: 'self', label: 'Again', goTo: { kind: 'section', sectionId: 'a' } },
          { id: 'fwd', label: 'On', goTo: { kind: 'submit' } },
        ],
      },
      { id: 'b', kind: 'section', title: 'B' },
    ]);
    const issues = branchIssues(buildOutline(def));
    expect(issues).toHaveLength(1);
    const [issue] = issues;
    if (issue.kind !== 'revisit') throw new Error(issue.kind);
    expect(issue.edge.self).toBe(true);
    expect(issue.edge.branch).toMatchObject({ optionId: 'self', label: 'Again' });
    expect(issue.edge.fix?.sectionId).toBe('b');
  });

  it('counts each deleted target, run-on and path back', () => {
    // items: s2 points at a deleted section.
    expect(branchIssues(buildOutline(form(items))).map((i) => i.kind)).toEqual(['missing']);
    expect(countBranchWarnings(form(items))).toBe(1);
    expect(countBranchWarnings(form([]))).toBe(0);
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
