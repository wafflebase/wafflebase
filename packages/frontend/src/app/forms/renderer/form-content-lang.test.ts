// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { createFormDefinition, type FormDefinition } from "@wafflebase/core/forms";
import { formHasHangul, hasHangul } from "./form-content-lang";

const form = (patch: Partial<FormDefinition>): FormDefinition => ({
  ...createFormDefinition("Event registration"),
  ...patch,
});

describe("formHasHangul", () => {
  it("finds Hangul in the title, the description or any item title", () => {
    expect(formHasHangul(form({}))).toBe(false);
    expect(formHasHangul(form({ title: "행사 참가 신청" }))).toBe(true);
    expect(formHasHangul(form({ description: "자리를 맡아 두세요." }))).toBe(true);
    expect(
      formHasHangul(
        form({
          items: [{ id: "q1", kind: "question", type: "short", title: "이름", required: false }],
        }),
      ),
    ).toBe(true);
  });

  it("ignores other CJK scripts, which keep their own line breaking", () => {
    expect(hasHangul("イベント登録")).toBe(false);
    expect(hasHangul("活动报名")).toBe(false);
    expect(hasHangul("ㅎㅎ")).toBe(true);
  });
});
