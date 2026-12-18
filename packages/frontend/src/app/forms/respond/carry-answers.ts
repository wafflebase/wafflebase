import {
  formQuestions,
  OPTION_QUESTION_TYPES,
  type FormAnswers,
  type FormDefinition,
} from "@wafflebase/core/forms";

/**
 * The answers worth keeping when the form is republished under a respondent.
 * Answers are keyed by stable question and option ids, so most survive; an
 * answer is dropped when its question is gone or changed type (a choice's
 * option id would read as nonsense text in a short answer), and option
 * answers lose the options that no longer exist.
 */
export function carryAnswers(
  previous: FormDefinition,
  next: FormDefinition,
  answers: FormAnswers,
): FormAnswers {
  const before = new Map(formQuestions(previous).map((q) => [q.id, q]));
  const carried: FormAnswers = {};
  for (const question of formQuestions(next)) {
    const value = answers[question.id];
    if (value === undefined) continue;
    if (before.get(question.id)?.type !== question.type) continue;
    if (!OPTION_QUESTION_TYPES.has(question.type)) {
      carried[question.id] = value;
      continue;
    }
    const ids = new Set((question.options ?? []).map((o) => o.id));
    if (Array.isArray(value)) {
      const kept = value.filter((id) => ids.has(id));
      if (kept.length > 0) carried[question.id] = kept;
    } else if (ids.has(value)) {
      carried[question.id] = value;
    }
  }
  return carried;
}
