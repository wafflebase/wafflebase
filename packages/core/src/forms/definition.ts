import { createDateTimeRange } from './datetime';
import type {
  FormAnswers,
  FormDefinition,
  FormItem,
  FormPage,
  FormQuestion,
  FormQuestionType,
  FormSection,
  SectionTarget,
} from './types';

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * A random 8-character item or option id. Random rather than sequential so
 * two authors adding questions at once never mint the same id.
 */
export function createFormItemId(existing?: ReadonlySet<string>): string {
  for (;;) {
    let id = '';
    for (let i = 0; i < 8; i++) {
      id += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
    }
    if (!existing?.has(id)) return id;
  }
}

/** Types whose answers are option ids. */
export const OPTION_QUESTION_TYPES: ReadonlySet<FormQuestionType> = new Set([
  'choice',
  'checkboxes',
  'dropdown',
]);

/** Types an answered option may branch from. */
export const BRANCHING_QUESTION_TYPES: ReadonlySet<FormQuestionType> = new Set([
  'choice',
  'dropdown',
]);

/**
 * Whether a question's answered option may branch: a choice or dropdown
 * whose `branching` flag is on, or, when the flag is absent, one with any
 * option `goTo` (definitions written before the flag existed).
 */
export function questionBranches(question: FormQuestion): boolean {
  if (!BRANCHING_QUESTION_TYPES.has(question.type)) return false;
  if (question.branching !== undefined) return question.branching;
  return (question.options ?? []).some((o) => o.goTo !== undefined);
}

/** A new question of `type` with the defaults the builder starts from. */
export function createFormQuestion(
  type: FormQuestionType,
  title = '',
): FormQuestion {
  const question: FormQuestion = {
    id: createFormItemId(),
    kind: 'question',
    type,
    title,
    required: false,
  };
  if (OPTION_QUESTION_TYPES.has(type)) {
    question.options = [{ id: createFormItemId(), label: '' }];
  }
  if (type === 'scale') question.scale = { min: 1, max: 5 };
  if (type === 'rating') question.rating = { max: 5 };
  if (type === 'datetime') question.dateTime = createDateTimeRange();
  return question;
}

export function createFormSection(title = ''): FormSection {
  return { id: createFormItemId(), kind: 'section', title };
}

/** The initial root of a new form document. */
export function createFormDefinition(title = ''): FormDefinition {
  return {
    title,
    description: '',
    items: [createFormQuestion('short')],
    theme: { preset: 'maple' },
    settings: {
      audience: 'members',
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: '',
      closedMessage: '',
    },
  };
}

export function isFormQuestion(item: FormItem): item is FormQuestion {
  return item.kind === 'question';
}

export function formQuestions(definition: FormDefinition): FormQuestion[] {
  return definition.items.filter(isFormQuestion);
}

/**
 * Splits the item list into pages. Questions before the first section form
 * an untitled first page; it is omitted when empty and a section follows.
 */
export function formPages(definition: FormDefinition): FormPage[] {
  const pages: FormPage[] = [{ section: null, questions: [] }];
  for (const item of definition.items) {
    if (item.kind === 'section') {
      pages.push({ section: item, questions: [] });
    } else {
      pages[pages.length - 1].questions.push(item);
    }
  }
  if (pages.length > 1 && pages[0].questions.length === 0) pages.shift();
  return pages;
}

function resolveTarget(
  pages: FormPage[],
  from: number,
  target: SectionTarget | undefined,
): number {
  if (!target || target.kind === 'next') return from + 1;
  if (target.kind === 'submit') return pages.length;
  const index = pages.findIndex((p) => p.section?.id === target.sectionId);
  // A branch to a deleted section falls through to the next page rather
  // than stranding the respondent.
  return index === -1 ? from + 1 : index;
}

/**
 * The page after `pageIndex` given `answers`, or `pages.length` when the
 * form should submit. An answered branching option wins over the section's
 * own `next`; when several questions on a page branch, the last one wins
 * (Google Forms' rule).
 */
export function nextPageIndex(
  pages: FormPage[],
  pageIndex: number,
  answers: FormAnswers,
): number {
  const page = pages[pageIndex];
  let target: SectionTarget | undefined;
  for (const question of page.questions) {
    if (!questionBranches(question)) continue;
    const answer = answers[question.id];
    if (typeof answer !== 'string') continue;
    const option = question.options?.find((o) => o.id === answer);
    if (option?.goTo) target = option.goTo;
  }
  return resolveTarget(pages, pageIndex, target ?? page.section?.next);
}

/**
 * The page indices a respondent with `answers` walks through, in order.
 * Only questions on these pages are required or recorded. A branch that
 * loops back ends the walk at the repeated page.
 */
export function formPath(
  definition: FormDefinition,
  answers: FormAnswers,
): number[] {
  const pages = formPages(definition);
  const seen = new Set<number>();
  const path: number[] = [];
  let index = 0;
  while (index < pages.length && !seen.has(index)) {
    seen.add(index);
    path.push(index);
    index = nextPageIndex(pages, index, answers);
  }
  return path;
}
