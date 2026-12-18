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
  return pages.map((page, index) => {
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
