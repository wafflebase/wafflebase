// @vitest-environment dom-free
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import type { Notification } from "@/api/notifications";
import {
  formResponseCount,
  rowHref,
  rowSentence,
} from "../notification-text";

function row(over: Partial<Notification> = {}): Notification {
  return {
    id: "n-1",
    type: "form_response",
    actor: null,
    document: { id: "form-1", title: "Laptop request", type: "form" },
    workspace: { id: "ws-1", name: "Acme" },
    threadId: "3",
    commentId: "3",
    preview: "Laptop request",
    readAt: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    ...over,
  };
}

describe("form_response rows", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("counts the folded run from its first and latest seq", () => {
    expect(formResponseCount(row())).toBe(1);
    expect(formResponseCount(row({ threadId: "3", commentId: "7" }))).toBe(5);
    expect(formResponseCount(row({ threadId: null, commentId: "x" }))).toBe(1);
  });

  it("reads as one or many new responses, in each locale", () => {
    expect(rowSentence(row())).toBe("New form response");
    expect(rowSentence(row({ commentId: "5" }))).toBe("3 new form responses");
    setLocale("ko");
    expect(rowSentence(row())).toBe("새 설문 응답이 있습니다");
    expect(rowSentence(row({ commentId: "5" }))).toBe("새 설문 응답 3개");
  });

  it("opens the form's Responses tab, or nothing once it is gone", () => {
    expect(rowHref(row())).toBe("/q/form-1?tab=responses");
    expect(rowHref(row({ document: null }))).toBeNull();
  });

  it("leaves every other type to the shared helpers", () => {
    const mention = row({
      type: "comment_mention",
      actor: { id: 1, username: "alice", photo: null },
      document: { id: "doc-1", title: "Budget", type: "doc" },
    });
    expect(rowSentence(mention)).toBe("alice mentioned you in Budget");
    expect(rowHref(mention)).toBe("/d/doc-1");
  });
});
