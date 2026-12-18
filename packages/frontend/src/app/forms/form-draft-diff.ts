import type { FormDefinition } from "@wafflebase/core/forms";
import { canonicalJson } from "./form-outline-model";

/**
 * What the draft changed against the published definition, in the groups an
 * author thinks in. Items match by id, so an edited, added or removed
 * question each count once; a pure reorder counts as `order` instead.
 */
export type FormDraftDiff = {
  questions: number;
  sections: number;
  /** The respondent-facing form title. */
  title: boolean;
  description: boolean;
  /** Items kept but put in a different order. */
  order: boolean;
  theme: boolean;
  settings: boolean;
};

export function diffFormDefinitions(
  draft: FormDefinition,
  published: FormDefinition,
): FormDraftDiff {
  const diff: FormDraftDiff = {
    questions: 0,
    sections: 0,
    title: draft.title !== published.title,
    description: draft.description !== published.description,
    order: false,
    theme: canonicalJson(draft.theme) !== canonicalJson(published.theme),
    settings: canonicalJson(draft.settings) !== canonicalJson(published.settings),
  };

  const before = new Map(published.items.map((item) => [item.id, item]));
  const after = new Map(draft.items.map((item) => [item.id, item]));
  const count = (kind: "question" | "section") => {
    if (kind === "question") diff.questions += 1;
    else diff.sections += 1;
  };
  for (const item of draft.items) {
    const old = before.get(item.id);
    if (!old) count(item.kind);
    else if (canonicalJson(old) !== canonicalJson(item)) count(item.kind);
  }
  for (const item of published.items) {
    if (!after.has(item.id)) count(item.kind);
  }

  // Order among the items both versions share.
  const kept = draft.items.filter((item) => before.has(item.id)).map((item) => item.id);
  const keptBefore = published.items.filter((item) => after.has(item.id)).map((item) => item.id);
  diff.order = kept.some((id, index) => id !== keptBefore[index]);
  return diff;
}

/** The labels a summary is built from, in the UI language. */
export type DraftDiffLabels = {
  questions: (count: number) => string;
  sections: (count: number) => string;
  title: string;
  description: string;
  order: string;
  theme: string;
  settings: string;
  summary: (parts: string[]) => string;
};

/**
 * "2 questions and the theme changed since the last publish"; null when the
 * diff names nothing, so the caller falls back to its generic hint.
 */
export function describeFormDraftDiff(
  diff: FormDraftDiff,
  labels: DraftDiffLabels,
): string | null {
  const parts: string[] = [];
  if (diff.questions > 0) parts.push(labels.questions(diff.questions));
  if (diff.sections > 0) parts.push(labels.sections(diff.sections));
  if (diff.title) parts.push(labels.title);
  if (diff.description) parts.push(labels.description);
  if (diff.order) parts.push(labels.order);
  if (diff.theme) parts.push(labels.theme);
  if (diff.settings) parts.push(labels.settings);
  return parts.length > 0 ? labels.summary(parts) : null;
}

/**
 * How many changes the Publish button names ("Publish 3 changes"): each
 * changed question or section, plus one for each other group touched. The
 * same groups the summary lists, so the count and the tooltip agree.
 */
export function countFormDraftChanges(diff: FormDraftDiff): number {
  const flags = [diff.title, diff.description, diff.order, diff.theme, diff.settings];
  return diff.questions + diff.sections + flags.filter(Boolean).length;
}
