import { formPath, type FormAnswers, type FormDefinition } from "@wafflebase/core/forms";

/**
 * The page walk that reaches `target`: the branch path for the current
 * answers when it passes through `target`, otherwise the first page then
 * `target`, so Back still leads somewhere sensible.
 */
export function historyTo(
  definition: FormDefinition,
  answers: FormAnswers,
  target: number,
): number[] {
  const path = formPath(definition, answers);
  const at = path.indexOf(target);
  if (at !== -1) return path.slice(0, at + 1);
  return target === 0 ? [0] : [0, target];
}

/**
 * The page walk to resume from a saved one: its deepest page that still lies
 * on the branch path for `answers` (the form or the answers may have changed
 * since it was saved), walked to along that path. `[0]` when none does.
 */
export function restoreHistory(
  definition: FormDefinition,
  answers: FormAnswers,
  saved: readonly number[] | undefined,
): number[] {
  if (!saved || saved.length === 0) return [0];
  const path = formPath(definition, answers);
  const target = [...saved].reverse().find((i) => path.includes(i));
  return target === undefined ? [0] : historyTo(definition, answers, target);
}
