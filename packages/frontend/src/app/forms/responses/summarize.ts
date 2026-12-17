import {
  formQuestions,
  type FormDefinition,
  type FormQuestion,
  type FormResponsesPage,
} from "@wafflebase/core/forms";

/** How many recent answers a text, date or time question lists. */
export const LATEST_ANSWERS = 5;

export type SummaryBar = {
  label: string;
  count: number;
  /** False for a cell value no current option carries (a renamed option). */
  known: boolean;
};

export type QuestionSummary =
  | {
      kind: "bars";
      question: FormQuestion;
      /** Responses that answered this question. */
      answered: number;
      bars: SummaryBar[];
      /** Columns for an ordered numeric distribution (scale, rating). */
      layout: "rows" | "columns";
    }
  | {
      kind: "latest";
      question: FormQuestion;
      answered: number;
      /** Newest first. */
      latest: string[];
    }
  | { kind: "no-column"; question: FormQuestion };

/**
 * The response-tab column index of each question. Columns are keyed by
 * question id; a column whose key is not an id (an older tab, a renamed
 * header) falls back to an exact title match.
 */
export function matchColumns(
  questions: readonly FormQuestion[],
  columns: FormResponsesPage["columns"],
): Map<string, number> {
  const byKey = new Map(columns.map((c, i) => [c.key, i]));
  const used = new Set<number>();
  const result = new Map<string, number>();
  for (const q of questions) {
    const index = byKey.get(q.id);
    if (index !== undefined) {
      result.set(q.id, index);
      used.add(index);
    }
  }
  for (const q of questions) {
    if (result.has(q.id) || !q.title.trim()) continue;
    const index = columns.findIndex((c, i) => !used.has(i) && c.title === q.title);
    if (index !== -1) {
      result.set(q.id, index);
      used.add(index);
    }
  }
  return result;
}

/**
 * Splits a checkboxes cell (labels joined by ", ") back into labels. A
 * label that itself contains ", " is matched whole first, longest run of
 * parts wins, so "Red, white" is not counted as "Red" and "white".
 */
export function splitCheckboxCell(cell: string, labels: readonly string[]): string[] {
  const known = new Set(labels);
  const parts = cell.split(", ");
  const result: string[] = [];
  let i = 0;
  while (i < parts.length) {
    let matched = 0;
    for (let j = parts.length; j > i; j--) {
      if (known.has(parts.slice(i, j).join(", "))) {
        matched = j - i;
        break;
      }
    }
    if (matched > 0) {
      result.push(parts.slice(i, i + matched).join(", "));
      i += matched;
    } else {
      const part = parts[i].trim();
      if (part) result.push(part);
      i += 1;
    }
  }
  return result;
}

function range(from: number, to: number): string[] {
  const values: string[] = [];
  for (let n = from; n <= to; n++) values.push(String(n));
  return values;
}

/** Bars in a fixed order, plus any unexpected values after them. */
function countValues(
  expected: readonly string[],
  answers: ReadonlyArray<readonly string[]>,
): SummaryBar[] {
  const counts = new Map<string, number>(expected.map((label) => [label, 0]));
  for (const values of answers) {
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const expectedSet = new Set(expected);
  return [...counts].map(([label, count]) => ({
    label,
    count,
    known: expectedSet.has(label),
  }));
}

/**
 * Per-question summary of the response tab, in form order. Cells hold what
 * the sheet shows: option labels (not ids), numbers as text, dates and
 * times as submitted. Blank cells are unanswered.
 */
export function summarizeResponses(
  definition: FormDefinition,
  page: FormResponsesPage,
): QuestionSummary[] {
  const questions = formQuestions(definition);
  const columns = matchColumns(questions, page.columns);
  return questions.map((question): QuestionSummary => {
    const column = columns.get(question.id);
    if (column === undefined) return { kind: "no-column", question };
    const cells = page.rows
      .map((row) => (row[column] ?? "").trim())
      .filter((cell) => cell !== "");
    const labels = (question.options ?? []).map((o) => o.label);
    switch (question.type) {
      case "choice":
      case "dropdown":
        return {
          kind: "bars",
          question,
          answered: cells.length,
          bars: countValues(labels, cells.map((c) => [c])),
          layout: "rows",
        };
      case "checkboxes":
        return {
          kind: "bars",
          question,
          answered: cells.length,
          bars: countValues(
            labels,
            cells.map((c) => [...new Set(splitCheckboxCell(c, labels))]),
          ),
          layout: "rows",
        };
      case "scale": {
        const { min, max } = question.scale ?? { min: 1, max: 5 };
        return {
          kind: "bars",
          question,
          answered: cells.length,
          bars: countValues(range(min, max), cells.map((c) => [c])),
          layout: "columns",
        };
      }
      case "rating":
        return {
          kind: "bars",
          question,
          answered: cells.length,
          bars: countValues(range(1, question.rating?.max ?? 5), cells.map((c) => [c])),
          layout: "columns",
        };
      default:
        return {
          kind: "latest",
          question,
          answered: cells.length,
          latest: cells.slice(-LATEST_ANSWERS).reverse(),
        };
    }
  });
}

const SHEET_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/;

/**
 * A response tab's Timestamp cell (UTC, `YYYY-MM-DD HH:MM:SS`) as a local
 * date and time in `locale`. Anything else (a cell a person edited) shows
 * as written.
 */
export function formatSubmittedAt(raw: string, locale: string, timeZone?: string): string {
  const match = SHEET_TIMESTAMP.exec(raw.trim());
  if (!match) return raw;
  const date = new Date(`${match[1]}T${match[2]}Z`);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
}
