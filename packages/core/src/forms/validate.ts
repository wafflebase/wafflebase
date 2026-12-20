import { checkDateTimeAnswer, formClock, type FormClock } from './datetime';
import { formPages, formPath, OPTION_QUESTION_TYPES } from './definition';
import type {
  FormAnswerError,
  FormAnswers,
  FormAnswerValue,
  FormDefinition,
  FormQuestion,
} from './types';

/** Longest accepted short answer, in characters. */
export const MAX_SHORT_ANSWER = 1_000;
/** Longest accepted paragraph answer, in characters. */
export const MAX_PARAGRAPH_ANSWER = 10_000;

/** Longest author-supplied validation pattern, in characters. */
export const MAX_VALIDATION_PATTERN = 200;

/**
 * Options for the answer checks.
 *
 * `patterns: false` skips author-supplied regex rules. The server passes it:
 * a pattern is the author's code running on respondent text, and a
 * catastrophic-backtracking pattern would block the event loop for every
 * request (ReDoS). The respondent's browser still enforces the pattern, and
 * bypassing it only degrades that respondent's own answer.
 *
 * `now` and `timeZone` place a `datetime` answer: a range that starts
 * `today` is today in the form's zone. `validateFormAnswers` reads the zone
 * from the definition; both default to the current time and UTC.
 */
export type FormCheckOptions = {
  patterns?: boolean;
  now?: Date;
  timeZone?: string;
  /** Resolved once per submission by `validateFormAnswers`. */
  clock?: FormClock;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isBlank(value: FormAnswerValue | undefined): boolean {
  if (value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return value.trim() === '';
}

function checkText(
  question: FormQuestion,
  text: string,
  options: FormCheckOptions,
): FormAnswerError | null {
  const max = question.type === 'paragraph' ? MAX_PARAGRAPH_ANSWER : MAX_SHORT_ANSWER;
  if (text.length > max) return 'too-long';
  const rule = question.validation;
  if (!rule) return null;
  switch (rule.kind) {
    case 'number': {
      const n = Number(text.trim());
      if (text.trim() === '' || !Number.isFinite(n)) return 'number';
      if (rule.min !== undefined && n < rule.min) return 'number';
      if (rule.max !== undefined && n > rule.max) return 'number';
      return null;
    }
    case 'length': {
      const len = [...text].length;
      if (rule.min !== undefined && len < rule.min) return 'length';
      if (rule.max !== undefined && len > rule.max) return 'length';
      return null;
    }
    case 'email':
      return EMAIL.test(text.trim()) ? null : 'email';
    case 'url':
      try {
        const url = new URL(text.trim());
        return url.protocol === 'http:' || url.protocol === 'https:' ? null : 'url';
      } catch {
        return 'url';
      }
    case 'regex':
      if (options.patterns === false) return null;
      if (rule.pattern.length > MAX_VALIDATION_PATTERN) return null;
      try {
        return new RegExp(rule.pattern).test(text) ? null : 'pattern';
      } catch {
        // An author's broken pattern must not lock respondents out.
        return null;
      }
  }
}

/** Checks one non-blank answer against its question. */
export function checkFormAnswer(
  question: FormQuestion,
  value: FormAnswerValue,
  options: FormCheckOptions = {},
): FormAnswerError | null {
  if (OPTION_QUESTION_TYPES.has(question.type)) {
    const ids = new Set((question.options ?? []).map((o) => o.id));
    if (question.type === 'checkboxes') {
      if (!Array.isArray(value)) return 'invalid-value';
      if (new Set(value).size !== value.length) return 'invalid-value';
      return value.every((v) => ids.has(v)) ? null : 'invalid-option';
    }
    if (typeof value !== 'string') return 'invalid-value';
    return ids.has(value) ? null : 'invalid-option';
  }
  if (typeof value !== 'string') return 'invalid-value';
  switch (question.type) {
    case 'scale': {
      const n = Number(value);
      const { min, max } = question.scale ?? { min: 1, max: 5 };
      return Number.isInteger(n) && n >= min && n <= max ? null : 'invalid-value';
    }
    case 'rating': {
      const n = Number(value);
      const max = question.rating?.max ?? 5;
      return Number.isInteger(n) && n >= 1 && n <= max ? null : 'invalid-value';
    }
    case 'date':
      return DATE.test(value) && !Number.isNaN(Date.parse(value)) ? null : 'invalid-value';
    case 'time':
      return TIME.test(value) ? null : 'invalid-value';
    case 'datetime':
      return checkDateTimeAnswer(
        question.dateTime,
        value,
        options.clock ?? formClock(options.now ?? new Date(), options.timeZone),
      );
    default:
      return checkText(question, value, options);
  }
}

export type FormValidationResult =
  | { ok: true; answers: FormAnswers }
  | { ok: false; errors: Record<string, FormAnswerError> };

/**
 * Validates a submission. Only questions on the respondent's branch path
 * count: answers to questions off the path, or to unknown ids, are dropped
 * from the normalized result, and required questions off the path are not
 * required. Blank answers are omitted.
 */
export function validateFormAnswers(
  definition: FormDefinition,
  answers: FormAnswers,
  options: FormCheckOptions = {},
): FormValidationResult {
  const pages = formPages(definition);
  const path = formPath(definition, answers);
  const checks: FormCheckOptions = {
    ...options,
    clock:
      options.clock ??
      formClock(
        options.now ?? new Date(),
        options.timeZone ?? definition.settings?.timeZone,
      ),
  };
  const errors: Record<string, FormAnswerError> = {};
  const normalized: FormAnswers = {};
  for (const index of path) {
    for (const question of pages[index].questions) {
      const value = Object.prototype.hasOwnProperty.call(answers, question.id)
        ? answers[question.id]
        : undefined;
      if (isBlank(value)) {
        if (question.required) errors[question.id] = 'required';
        continue;
      }
      const error = checkFormAnswer(question, value as FormAnswerValue, checks);
      if (error) errors[question.id] = error;
      else normalized[question.id] = value as FormAnswerValue;
    }
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, answers: normalized };
}

/**
 * The text an answer shows as in its sheet cell: option labels (joined by
 * ", " for checkboxes) instead of ids, everything else as submitted.
 */
export function formatFormAnswer(
  question: FormQuestion,
  value: FormAnswerValue | undefined,
): string {
  if (value === undefined) return '';
  if (OPTION_QUESTION_TYPES.has(question.type)) {
    const labels = new Map((question.options ?? []).map((o) => [o.id, o.label]));
    const ids = Array.isArray(value) ? value : [value];
    return ids.map((id) => labels.get(id) ?? id).join(', ');
  }
  return Array.isArray(value) ? value.join(', ') : value;
}
