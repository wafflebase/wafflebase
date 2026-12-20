import {
  checkFormAnswer,
  MAX_PARAGRAPH_ANSWER,
  MAX_SHORT_ANSWER,
  type FormAnswerError,
  type FormAnswers,
  type FormCheckOptions,
  type FormAnswerValue,
  type FormQuestion,
} from "@wafflebase/core/forms";
import { formRendererMessages } from "./messages";

/**
 * What the renderer can show under a question: the server's validation
 * errors, plus `slot-full` when a `datetime` answer's slot filled up between
 * picking it and submitting.
 */
export type FormFieldError = FormAnswerError | "slot-full";

function isBlank(value: FormAnswerValue | undefined): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) ? value.length === 0 : value.trim() === "";
}

/**
 * Errors for one page's questions, the way the server will judge them:
 * blank required answers, then each non-blank answer against its type and
 * validation rule. `options.timeZone` is the form's zone, which places a
 * `datetime` answer.
 */
export function checkPageAnswers(
  questions: readonly FormQuestion[],
  answers: FormAnswers,
  options: FormCheckOptions = {},
): Record<string, FormAnswerError> {
  const errors: Record<string, FormAnswerError> = {};
  for (const question of questions) {
    const value = answers[question.id];
    if (isBlank(value)) {
      if (question.required) errors[question.id] = "required";
      continue;
    }
    const error = checkFormAnswer(question, value as FormAnswerValue, options);
    if (error) errors[question.id] = error;
  }
  return errors;
}

/** The sentence shown under a question for `error`, naming the fix. */
export function formErrorMessage(
  question: FormQuestion,
  error: FormFieldError,
): string {
  const t = formRendererMessages().errors;
  const rule = question.validation;
  switch (error) {
    case "required":
      return t.required;
    case "invalid-option":
      return t.invalidOption;
    case "invalid-value":
      return t.invalidValue;
    case "too-long":
      return t.tooLong(
        question.type === "paragraph" ? MAX_PARAGRAPH_ANSWER : MAX_SHORT_ANSWER,
      );
    case "number":
    case "length": {
      const min = rule && "min" in rule ? rule.min : undefined;
      const max = rule && "max" in rule ? rule.max : undefined;
      if (error === "number") {
        if (min !== undefined && max !== undefined) return t.numberBetween(min, max);
        if (min !== undefined) return t.numberAtLeast(min);
        if (max !== undefined) return t.numberAtMost(max);
        return t.number;
      }
      if (min !== undefined && max !== undefined) return t.lengthBetween(min, max);
      if (min !== undefined) return t.lengthAtLeast(min);
      if (max !== undefined) return t.lengthAtMost(max);
      return t.invalidValue;
    }
    case "email":
      return t.email;
    case "url":
      return t.url;
    case "pattern":
      return t.pattern;
    case "out-of-range":
      return t.outOfRange;
    case "slot-full":
      return t.slotFull;
  }
}
