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
  return outline;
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
