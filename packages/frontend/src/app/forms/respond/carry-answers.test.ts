// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { createFormDefinition, type FormDefinition, type FormItem } from "@wafflebase/core/forms";
import { carryAnswers } from "./carry-answers";

function form(items: FormItem[]): FormDefinition {
  return { ...createFormDefinition("F"), items };
}

describe("carryAnswers", () => {
  const before = form([
    { id: "a", kind: "question", type: "short", title: "A", required: false },
    {
      id: "b",
      kind: "question",
      type: "checkboxes",
      title: "B",
      required: false,
      options: [
        { id: "b1", label: "1" },
        { id: "b2", label: "2" },
      ],
    },
    {
      id: "c",
      kind: "question",
      type: "choice",
      title: "C",
      required: false,
      options: [{ id: "c1", label: "1" }],
    },
    { id: "d", kind: "question", type: "short", title: "D", required: false },
  ]);

  it("keeps answers whose question and options survive, dropping the rest", () => {
    const after = form([
      { id: "a", kind: "question", type: "short", title: "A renamed", required: true },
      {
        id: "b",
        kind: "question",
        type: "checkboxes",
        title: "B",
        required: false,
        options: [{ id: "b2", label: "2" }],
      },
      // Retyped: its option id would be nonsense as text.
      { id: "c", kind: "question", type: "short", title: "C", required: false },
    ]);
    expect(
      carryAnswers(before, after, { a: "kept", b: ["b1", "b2"], c: "c1", d: "deleted" }),
    ).toEqual({ a: "kept", b: ["b2"] });
  });

  it("drops an option answer when its only option is gone", () => {
    const after = form([
      {
        id: "c",
        kind: "question",
        type: "choice",
        title: "C",
        required: false,
        options: [{ id: "c2", label: "2" }],
      },
    ]);
    expect(carryAnswers(before, after, { c: "c1" })).toEqual({});
  });
});
