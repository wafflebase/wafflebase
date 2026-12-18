import {
  formQuestions,
  type FormDefinition,
  type FormQuestion,
  type FormResponsesPage,
} from "@wafflebase/core/forms";

/** How many recent answers a text, date or time question lists. */
export const LATEST_ANSWERS = 5;

/** The `key` the backend gives the Timestamp column in `FormResponsesPage`. */
export const TIMESTAMP_KEY = "timestamp";
/** The Timestamp header with a form time zone; without one it says `(UTC)`. */
const ZONED_TIMESTAMP_TITLE = "Timestamp";
const TIMESTAMP_TITLES = new Set([ZONED_TIMESTAMP_TITLE, "Timestamp (UTC)"]);

const SHEET_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/;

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
 * The Timestamp column's index: by key, else by its header text (an older
 * page without keys). -1 when the tab has none.
 */
export function timestampColumn(columns: FormResponsesPage["columns"]): number {
  const byKey = columns.findIndex((c) => c.key === TIMESTAMP_KEY);
  return byKey !== -1 ? byKey : columns.findIndex((c) => TIMESTAMP_TITLES.has(c.title));
}

/**
 * A Timestamp cell as a sortable `YYYY-MM-DD HH:MM:SS` string, or null for
 * a cell a person edited into something else. Every row of a tab is written
 * in the same zone, so these compare in submission order as plain strings.
 */
export function submittedAtKey(raw: string): string | null {
  const match = SHEET_TIMESTAMP.exec(raw.trim());
  return match ? `${match[1]} ${match[2]}:${match[3] ?? "00"}` : null;
}

/**
 * Row indexes oldest to newest by the Timestamp column. The sheet's row
 * order is whatever its owner sorted it into, so it says nothing about
 * when a response came in. Rows without a readable timestamp count as
 * oldest; ties and a tab without the column keep row order.
 */
export function chronologicalRows(page: FormResponsesPage): number[] {
  const indexes = page.rows.map((_, i) => i);
  const column = timestampColumn(page.columns);
  if (column === -1) return indexes;
  const keys = page.rows.map((row) => submittedAtKey(row[column] ?? ""));
  return indexes.sort((a, b) => {
    const ka = keys[a];
    const kb = keys[b];
    if (ka !== kb) {
      if (ka === null) return -1;
      if (kb === null) return 1;
      return ka < kb ? -1 : 1;
    }
    return a - b;
  });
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
  const newestFirst = chronologicalRows(page).reverse();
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
      default: {
        const latest: string[] = [];
        for (const i of newestFirst) {
          const cell = (page.rows[i][column] ?? "").trim();
          if (cell) latest.push(cell);
          if (latest.length === LATEST_ANSWERS) break;
        }
        return { kind: "latest", question, answered: cells.length, latest };
      }
    }
  });
}

/**
 * A response tab's Timestamp cell (UTC, `YYYY-MM-DD HH:MM:SS`) as a local
 * date and time in `locale`. Anything else (a cell a person edited) shows
 * as written.
 */
export function formatSubmittedAt(raw: string, locale: string, timeZone?: string): string {
  const key = submittedAtKey(raw);
  if (!key) return raw;
  const date = new Date(`${key.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
}

/**
 * The Timestamp column's title and cell as a date and time to show. Under
 * `Timestamp (UTC)` the cell is UTC and shows in the viewer's zone; under
 * `Timestamp` it is already wall time in the form's zone, so it shows
 * unshifted.
 */
export function formatTimestampCell(title: string, raw: string, locale: string): string {
  return formatSubmittedAt(raw, locale, title === ZONED_TIMESTAMP_TITLE ? "UTC" : undefined);
}
