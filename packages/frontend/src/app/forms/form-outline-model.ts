import {
  formPages,
  questionBranches,
  type FormDefinition,
  type FormQuestion,
  type FormQuestionType,
  type FormSection,
  type SectionTarget,
} from '@wafflebase/core/forms';

/** Builder menu order: text, choices, scales, then date and time (Google's order). */
export const QUESTION_TYPE_ORDER: readonly FormQuestionType[] = [
  'short',
  'paragraph',
  'choice',
  'checkboxes',
  'dropdown',
  'scale',
  'rating',
  'date',
  'time',
];

/** Where a branch or a section's "after" target resolves, for display. */
export type ResolvedTarget =
  | { kind: 'next' }
  | { kind: 'submit' }
  | { kind: 'section'; sectionId: string; number: number; title: string }
  /** A branch to a section that no longer exists. */
  | { kind: 'missing' };

export type SectionRef = Extract<ResolvedTarget, { kind: 'section' }>;

export type OutlineBranch = {
  optionId: string;
  label: string;
  target: ResolvedTarget;
  /**
   * No goTo of its own: the option continues where the page does (its
   * "after this section" target, else the next section or submit). Listed
   * only once a sibling option branches, so every path is visible.
   */
  implicit: boolean;
  /**
   * Lint: the explicit target is this option's own section or one a
   * respondent may already have answered on the way here. The renderer
   * never shows a page twice, so such a respondent submits instead.
   */
  revisit: boolean;
};

export type OutlineQuestion = {
  question: FormQuestion;
  /** 1-based across the whole form. */
  number: number;
  /**
   * Every option with its target once one branches and branching is on
   * (`questionBranches`), in option order; empty otherwise.
   */
  branches: OutlineBranch[];
};

export type OutlineSection = {
  /** `null` for questions before the first section break. */
  section: FormSection | null;
  /** 1-based page number, as respondents count sections. */
  number: number;
  questions: OutlineQuestion[];
  /** The section's own "after this section" target, when set. */
  next: ResolvedTarget | null;
  /**
   * Where a respondent goes when nothing on this page branches: the "after
   * this section" target, else the following section, else submit.
   */
  defaultTarget: ResolvedTarget;
  /**
   * Where the page continues when the author set no "after this section"
   * target, listed once the form branches anywhere so every path shows (as
   * implicit option targets are); null otherwise.
   */
  implicitTarget: ResolvedTarget | null;
  /**
   * Lint: this section is a branch target and, with no "after this section"
   * target, falls through into a sibling target of the same question. A
   * respondent sent here also answers that next section, which Google allows
   * silently; the builder warns and offers "End here".
   */
  fallsInto: SectionRef | null;
  /**
   * Lint: the page's default target (`defaultTarget`) is this section or
   * one a respondent may already have answered on some path here, so a
   * respondent reaching it submits instead of going there.
   */
  revisit: boolean;
};

/** Page number (1-based) of every section, keyed by id. */
export function sectionNumbers(definition: FormDefinition): Map<string, number> {
  const numbers = new Map<string, number>();
  formPages(definition).forEach((page, index) => {
    if (page.section) numbers.set(page.section.id, index + 1);
  });
  return numbers;
}

export function resolveTarget(
  definition: FormDefinition,
  target: SectionTarget | undefined,
  numbers = sectionNumbers(definition),
): ResolvedTarget {
  if (!target || target.kind === 'next') return { kind: 'next' };
  if (target.kind === 'submit') return { kind: 'submit' };
  const number = numbers.get(target.sectionId);
  if (number === undefined) return { kind: 'missing' };
  const section = definition.items.find(
    (i): i is FormSection => i.kind === 'section' && i.id === target.sectionId,
  );
  return {
    kind: 'section',
    sectionId: target.sectionId,
    number,
    title: section?.title ?? '',
  };
}

/** The outline the builder's left pane draws: pages, numbered questions, branches. */
export function buildOutline(definition: FormDefinition): OutlineSection[] {
  const numbers = sectionNumbers(definition);
  const pages = formPages(definition);
  let questionNumber = 0;
  const outline: OutlineSection[] = pages.map((page, index) => {
    const next = page.section?.next
      ? resolveTarget(definition, page.section.next, numbers)
      : null;
    const following = pages[index + 1]?.section;
    // Where a respondent goes when nothing on this page branches; a target
    // to a deleted section falls through, as `nextPageIndex` does.
    const fallthrough: ResolvedTarget = following
      ? { kind: 'section', sectionId: following.id, number: index + 2, title: following.title }
      : { kind: 'submit' };
    const pageDefault: ResolvedTarget =
      next && next.kind !== 'missing' && next.kind !== 'next' ? next : fallthrough;
    return {
      section: page.section,
      number: index + 1,
      next,
      defaultTarget: pageDefault,
      implicitTarget: null,
      fallsInto: null,
      revisit: false,
      questions: page.questions.map((question) => {
        questionNumber += 1;
        const options = questionBranches(question) ? question.options ?? [] : [];
        const branchesAtAll = options.some((o) => o.goTo && o.goTo.kind !== 'next');
        const branches: OutlineBranch[] = branchesAtAll
          ? options.map((o) => {
              const explicit = !!o.goTo && o.goTo.kind !== 'next';
              return {
                optionId: o.id,
                label: o.label,
                target: explicit ? resolveTarget(definition, o.goTo, numbers) : pageDefault,
                implicit: !explicit,
                revisit: false,
              };
            })
          : [];
        return { question, number: questionNumber, branches };
      }),
    };
  });

  const bySection = new Map<string, OutlineSection>();
  for (const page of outline) if (page.section) bySection.set(page.section.id, page);
  const branching = outline.some((p) => p.questions.some((q) => q.branches.length > 0));
  for (const page of outline) {
    // Only a section row shows it; a missing target already warns.
    if (branching && page.section && (!page.next || page.next.kind === 'next')) {
      page.implicitTarget = page.defaultTarget;
    }
  }

  // Sibling targets: the sections one question's options send respondents
  // to. One that falls through (no target of its own) into another of them
  // runs the two paths together.
  for (const page of outline) {
    for (const { branches } of page.questions) {
      const siblings = new Set(
        branches
          .filter((b) => !b.implicit && b.target.kind === 'section')
          .map((b) => (b.target as SectionRef).sectionId),
      );
      for (const id of siblings) {
        const target = bySection.get(id);
        const into = target?.implicitTarget;
        if (target && !target.fallsInto && into?.kind === 'section' && siblings.has(into.sectionId)) {
          target.fallsInto = into;
        }
      }
    }
  }
  markRevisits(pages, outline);
  return outline;
}

/**
 * Page indices a respondent may move to from each page, as `nextPageIndex`
 * resolves them for any answer: the page's own target plus every branching
 * option's. `pages.length` (submit) is left out.
 */
function pageEdges(pages: ReturnType<typeof formPages>): number[][] {
  const indexOf = (id: string) => pages.findIndex((p) => p.section?.id === id);
  const resolve = (from: number, target: SectionTarget | undefined): number => {
    if (!target || target.kind === 'next') return from + 1;
    if (target.kind === 'submit') return pages.length;
    const index = indexOf(target.sectionId);
    return index === -1 ? from + 1 : index;
  };
  return pages.map((page, index) => {
    const targets = new Set<number>([resolve(index, page.section?.next)]);
    for (const question of page.questions) {
      if (!questionBranches(question)) continue;
      for (const option of question.options ?? []) {
        if (option.goTo) targets.add(resolve(index, option.goTo));
      }
    }
    return [...targets].filter((t) => t < pages.length);
  });
}

/** Every page reachable from `from` (itself included) without entering `avoid`. */
function reachable(edges: number[][], from: number, avoid = -1): Set<number> {
  const seen = new Set<number>([from]);
  const stack = [from];
  while (stack.length > 0) {
    for (const next of edges[stack.pop()!]) {
      if (next !== avoid && !seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

/**
 * Flags targets that go back: to the page itself, or to a page some path
 * from the start passes before reaching this one. `formPath` and the
 * renderer end the walk at a repeated page, so those respondents submit.
 *
 * "Passes before" is the start reaching the target without going through
 * this page, and the target reaching this page: exact for the forms people
 * build (an exact test, a simple path through a given page, is NP-hard).
 */
function markRevisits(pages: ReturnType<typeof formPages>, outline: OutlineSection[]): void {
  const edges = pageEdges(pages);
  const reach = pages.map((_, i) => reachable(edges, i));
  outline.forEach((page, index) => {
    if (!reach[0].has(index)) return; // No respondent gets here.
    // Nothing precedes the first page.
    const before = index === 0 ? new Set<number>() : reachable(edges, 0, index);
    const goesBack = (target: ResolvedTarget) => {
      if (target.kind !== 'section') return false;
      const t = target.number - 1;
      return t === index || (before.has(t) && reach[t].has(index));
    };
    page.revisit = !!page.section && goesBack(page.defaultTarget);
    for (const { branches } of page.questions) {
      for (const branch of branches) branch.revisit = !branch.implicit && goesBack(branch.target);
    }
  });
}

export type OutlineRevisit = {
  /** The page the path leaves from. */
  page: OutlineSection;
  /** The section it goes back to. */
  target: SectionRef;
  /** The branching option, or null for the page's own "after" target. */
  branch: { question: FormQuestion; label: string } | null;
};

/** Every target that goes back to a section already answered, in outline order. */
export function sectionRevisits(outline: OutlineSection[]): OutlineRevisit[] {
  return outline.flatMap((page) => {
    const found: OutlineRevisit[] = [];
    for (const { question, branches } of page.questions) {
      for (const branch of branches) {
        if (branch.revisit && branch.target.kind === 'section') {
          found.push({ page, target: branch.target, branch: { question, label: branch.label } });
        }
      }
    }
    if (page.revisit && page.defaultTarget.kind === 'section') {
      found.push({ page, target: page.defaultTarget, branch: null });
    }
    return found;
  });
}

/** Every section that falls through into a sibling branch target, in outline order. */
export function sectionFallthroughs(
  outline: OutlineSection[],
): Array<{ section: FormSection; number: number; into: SectionRef }> {
  return outline.flatMap((page) =>
    page.section && page.fallsInto
      ? [{ section: page.section, number: page.number, into: page.fallsInto }]
      : [],
  );
}

/** Whether any branch or section target points at a deleted section. */
export function hasBrokenBranches(definition: FormDefinition): boolean {
  return buildOutline(definition).some(
    (s) =>
      s.next?.kind === 'missing' ||
      s.questions.some((q) => q.branches.some((b) => b.target.kind === 'missing')),
  );
}

/**
 * Ids in outline order, for Up/Down. The untitled first page holds no
 * section item, so this is just the item list.
 */
export function outlineOrder(definition: FormDefinition): string[] {
  return definition.items.map((i) => i.id);
}

/**
 * Canonical JSON (sorted keys) of a definition, so a draft compares equal to
 * its publication however either side ordered object keys.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Whether a page carries any branch lint: a deleted, looping or run-on target. */
export function pageHasLint(page: OutlineSection): boolean {
  return (
    page.next?.kind === 'missing' ||
    !!page.fallsInto ||
    page.revisit ||
    page.questions.some((q) => q.branches.some((b) => b.revisit || b.target.kind === 'missing'))
  );
}
