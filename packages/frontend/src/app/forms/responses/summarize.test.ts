// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  createFormDefinition,
  type FormDefinition,
  type FormResponsesPage,
} from "@wafflebase/core/forms";
import {
  chronologicalRows,
  formatSubmittedAt,
  formatTimestampCell,
  matchColumns,
  splitCheckboxCell,
  summarizeResponses,
} from "./summarize";

const definition: FormDefinition = {
  ...createFormDefinition("Survey"),
  items: [
    {
      id: "q-color",
      kind: "question",
      type: "choice",
      title: "Color",
      required: false,
      options: [
        { id: "o-r", label: "Red" },
        { id: "o-b", label: "Blue" },
      ],
    },
    {
      id: "q-wine",
      kind: "question",
      type: "checkboxes",
      title: "Wine",
      required: false,
      options: [
        { id: "o-rw", label: "Red, white" },
        { id: "o-red", label: "Red" },
        { id: "o-rose", label: "Rosé" },
      ],
    },
    {
      id: "q-score",
      kind: "question",
      type: "scale",
      title: "Score",
      required: false,
      scale: { min: 1, max: 3 },
    },
    { id: "q-stars", kind: "question", type: "rating", title: "Stars", required: false, rating: { max: 4 } },
    { id: "q-note", kind: "question", type: "paragraph", title: "Note", required: false },
    { id: "q-gone", kind: "question", type: "short", title: "Not in sheet", required: false },
    {
      id: "q-slot",
      kind: "question",
      type: "datetime",
      title: "Slot",
      required: false,
      dateTime: { start: "today", from: "09:00", to: "18:00", step: 30 },
    },
  ],
};

const page: FormResponsesPage = {
  columns: [
    { key: "timestamp", title: "Timestamp" },
    { key: "q-color", title: "Color" },
    { key: "q-wine", title: "Wine" },
    { key: "q-score", title: "Score" },
    // An older tab keyed by title rather than id.
    { key: "col-x", title: "Stars" },
    { key: "q-note", title: "Note" },
    { key: "q-slot", title: "Slot" },
  ],
  rows: [
    ["t1", "Red", "Red, white, Rosé", "3", "4", "first", "2026-12-21 09:00"],
    ["t2", "Blue", "Red", "3", "", "", "2026-12-22 13:30"],
    ["t3", "Red", "Red, Red, white", "1", "2", "third", ""],
    ["t4", "Green", "", "", "4", "fourth", "2026-12-23 17:30"],
  ],
  rowIds: [],
  anchorColId: null,
  total: 4,
};

describe("summarizeResponses", () => {
  const summaries = summarizeResponses(definition, page);
  const byId = new Map(summaries.map((s) => [s.question.id, s]));

  it("counts choices by label, keeping unknown labels after the options", () => {
    expect(byId.get("q-color")).toMatchObject({
      kind: "bars",
      answered: 4,
      layout: "rows",
      bars: [
        { label: "Red", count: 2, known: true },
        { label: "Blue", count: 1, known: true },
        { label: "Green", count: 1, known: false },
      ],
    });
  });

  it("splits checkbox cells without breaking labels that contain the separator", () => {
    expect(byId.get("q-wine")).toMatchObject({
      answered: 3,
      bars: [
        { label: "Red, white", count: 2 },
        { label: "Red", count: 2 },
        { label: "Rosé", count: 1 },
      ],
    });
  });

  it("builds a full distribution for scale and rating, zeros included", () => {
    expect(byId.get("q-score")).toMatchObject({
      layout: "columns",
      answered: 3,
      bars: [
        { label: "1", count: 1 },
        { label: "2", count: 0 },
        { label: "3", count: 2 },
      ],
    });
    expect(byId.get("q-stars")).toMatchObject({
      answered: 3,
      bars: [
        { label: "1", count: 0 },
        { label: "2", count: 1 },
        { label: "3", count: 0 },
        { label: "4", count: 2 },
      ],
    });
  });

  it("lists the latest text answers newest first, skipping blanks", () => {
    expect(byId.get("q-note")).toEqual({
      kind: "latest",
      question: definition.items[4],
      answered: 3,
      latest: ["fourth", "third", "first"],
    });
  });

  it("lists the latest date-time answers newest first", () => {
    expect(byId.get("q-slot")).toMatchObject({
      kind: "latest",
      answered: 3,
      latest: ["2026-12-23 17:30", "2026-12-22 13:30", "2026-12-21 09:00"],
    });
  });

  it("marks a question with no column", () => {
    expect(byId.get("q-gone")).toMatchObject({ kind: "no-column" });
  });
});

describe("latest answers by submission time", () => {
  // The owner sorted the tab by Note, so row order is not arrival order.
  const sorted: FormResponsesPage = {
    columns: [
      { key: "q-note", title: "Note" },
      { key: "timestamp", title: "Timestamp (UTC)" },
    ],
    rows: [
      ["apple", "2026-12-18 09:05:00"],
      ["banana", "2026-12-18 11:00:00"],
      ["cherry", "2026-12-17 23:59:59"],
      ["edited", "last week"],
    ],
    rowIds: [],
    anchorColId: null,
    total: 4,
  };

  it("orders rows by the Timestamp column, unreadable cells first", () => {
    expect(chronologicalRows(sorted)).toEqual([3, 2, 0, 1]);
  });

  it("finds the column by its header when the key is missing", () => {
    const untitled = {
      ...sorted,
      columns: [
        { key: "q-note", title: "Note" },
        { key: "", title: "Timestamp" },
      ],
    };
    expect(chronologicalRows(untitled)).toEqual([3, 2, 0, 1]);
  });

  it("keeps row order without a Timestamp column", () => {
    expect(chronologicalRows({ ...sorted, columns: [sorted.columns[0]] })).toEqual([0, 1, 2, 3]);
  });

  it("lists the newest answers first", () => {
    const note = summarizeResponses(definition, sorted).find((s) => s.question.id === "q-note");
    expect(note).toMatchObject({ latest: ["banana", "apple", "cherry", "edited"] });
  });
});

describe("splitCheckboxCell", () => {
  it("prefers the longest known label", () => {
    expect(splitCheckboxCell("Red, white, Red", ["Red", "Red, white"])).toEqual([
      "Red, white",
      "Red",
    ]);
  });

  it("keeps unknown parts as their own labels", () => {
    expect(splitCheckboxCell("A, Other", ["A"])).toEqual(["A", "Other"]);
  });
});

describe("matchColumns", () => {
  it("matches by key first and never reuses a column for a title match", () => {
    const columns = [
      { key: "timestamp", title: "Timestamp" },
      { key: "q1", title: "Same" },
      { key: "x", title: "Same" },
    ];
    const questions = [
      { id: "q1", kind: "question", type: "short", title: "Same", required: false },
      { id: "q2", kind: "question", type: "short", title: "Same", required: false },
    ] as const;
    expect(matchColumns([...questions], columns)).toEqual(
      new Map([
        ["q1", 1],
        ["q2", 2],
      ]),
    );
  });
});

describe("formatSubmittedAt", () => {
  it("reads the sheet timestamp as UTC and formats it in the locale", () => {
    expect(formatSubmittedAt("2026-12-18 09:05:00", "en-US", "Asia/Seoul")).toBe(
      "Dec 18, 2026, 6:05 PM",
    );
    expect(formatSubmittedAt("2026-12-18 09:05:00", "ko-KR", "UTC")).toContain("2026");
  });

  it("shows a zoned Timestamp as written and converts only a UTC one", () => {
    expect(formatTimestampCell("Timestamp", "2026-12-18 09:05:00", "en-US")).toBe(
      "Dec 18, 2026, 9:05 AM",
    );
    expect(formatTimestampCell("Timestamp (UTC)", "2026-12-18 09:05", "en-US")).toBe(
      formatSubmittedAt("2026-12-18 09:05:00", "en-US"),
    );
  });

  it("leaves an edited cell as written", () => {
    expect(formatSubmittedAt("yesterday", "en-US")).toBe("yesterday");
  });
});
