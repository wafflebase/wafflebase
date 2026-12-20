// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { FormDefinition, FormQuestion, FormSection } from "@wafflebase/core/forms";
import { describeFormDraftDiff, diffFormDefinitions } from "./form-draft-diff";
import { formPublishMessages } from "./publish.messages";

function question(id: string, title = id): FormQuestion {
  return { id, kind: "question", type: "short", title, required: false };
}

function section(id: string, title = id): FormSection {
  return { id, kind: "section", title };
}

function form(patch: Partial<FormDefinition> = {}): FormDefinition {
  return {
    title: "Feedback",
    description: "",
    items: [question("q1"), question("q2"), section("s1"), question("q3")],
    theme: { preset: "maple" },
    settings: {
      audience: "link",
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: "Thanks",
      closedMessage: "Closed",
    },
    ...patch,
  };
}

const { en, ko } = formPublishMessages.tables;
const labels = (t: typeof en) => ({
  questions: t.changedQuestions,
  sections: t.changedSections,
  title: t.changedTitle,
  description: t.changedDescription,
  order: t.changedOrder,
  theme: t.changedTheme,
  settings: t.changedSettings,
  summary: t.changedSummary,
});

describe("diffFormDefinitions", () => {
  it("finds nothing between equal definitions, whatever their key order", () => {
    const published = form();
    const draft = JSON.parse(JSON.stringify(published)) as FormDefinition;
    draft.theme = { preset: "maple" };
    const diff = diffFormDefinitions(draft, published);
    expect(diff).toEqual({
      questions: 0,
      sections: 0,
      title: false,
      description: false,
      order: false,
      theme: false,
      settings: false,
    });
    expect(describeFormDraftDiff(diff, labels(en))).toBeNull();
  });

  it("counts edited, added and removed items by id", () => {
    const published = form();
    const draft = form({
      items: [question("q1", "Edited"), section("s1", "Renamed"), question("q3"), question("q4")],
    });
    const diff = diffFormDefinitions(draft, published);
    // q1 edited, q2 removed, q4 added; s1 renamed.
    expect(diff.questions).toBe(3);
    expect(diff.sections).toBe(1);
    expect(diff.order).toBe(false);
  });

  it("counts a changed date-time range as an edited question", () => {
    const booking = (to: string): FormQuestion => ({
      id: "q1",
      kind: "question",
      type: "datetime",
      title: "When?",
      required: true,
      dateTime: { start: "today", from: "09:00", to, step: 30 },
    });
    const diff = diffFormDefinitions(
      form({ items: [booking("20:00")] }),
      form({ items: [booking("18:00")] }),
    );
    expect(diff.questions).toBe(1);
  });

  it("names a pure reorder as the order, not as changed items", () => {
    const published = form();
    const draft = form({
      items: [question("q2"), question("q1"), section("s1"), question("q3")],
    });
    const diff = diffFormDefinitions(draft, published);
    expect(diff.questions).toBe(0);
    expect(diff.order).toBe(true);
  });

  it("does not call a removal a reorder", () => {
    const published = form();
    const draft = form({ items: [question("q1"), section("s1"), question("q3")] });
    expect(diffFormDefinitions(draft, published).order).toBe(false);
  });

  it("flags the title, description, theme and settings groups", () => {
    const published = form();
    const draft = form({
      title: "New",
      description: "Intro",
      theme: { preset: "denim" },
      settings: { ...published.settings, accepting: false },
    });
    const diff = diffFormDefinitions(draft, published);
    expect(diff).toMatchObject({ title: true, description: true, theme: true, settings: true });
  });
});

describe("describeFormDraftDiff", () => {
  it("joins the parts into one sentence", () => {
    const published = form();
    const draft = form({
      items: [question("q1", "A"), question("q2", "B"), section("s1"), question("q3")],
      theme: { preset: "leaf" },
    });
    const diff = diffFormDefinitions(draft, published);
    expect(describeFormDraftDiff(diff, labels(en))).toBe(
      "2 questions and the theme changed since the last publish.",
    );
    expect(describeFormDraftDiff(diff, labels(ko))).toBe(
      "마지막 게시 이후 변경: 질문 2개, 테마.",
    );
  });

  it("capitalizes a sentence that starts with a group", () => {
    const published = form();
    const diff = diffFormDefinitions(form({ title: "New", theme: { preset: "leaf" } }), published);
    expect(describeFormDraftDiff(diff, labels(en))).toBe(
      "The title and the theme changed since the last publish.",
    );
  });

  it("uses commas before the last part and the singular for one", () => {
    const published = form();
    const draft = form({
      items: [question("q1", "A"), section("s1", "S"), question("q3")],
      settings: { ...published.settings, audience: "members" },
    });
    const diff = diffFormDefinitions(draft, published);
    expect(describeFormDraftDiff(diff, labels(en))).toBe(
      "2 questions, 1 section and the settings changed since the last publish.",
    );
  });
});
