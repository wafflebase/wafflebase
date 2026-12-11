// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { chatAuthorName } from "@/components/chat/author-name";

describe("chatAuthorName", () => {
  const minji = { id: 2, username: "Minji", photo: null };

  it("is the author's name", () => {
    expect(chatAuthorName({ author: minji })).toBe("Minji");
  });

  it("is Wafflebase for a system message, which has no author", () => {
    expect(chatAuthorName({ author: null, systemKind: "welcome" })).toBe(
      "Wafflebase",
    );
  });

  it("falls back for a deleted account", () => {
    expect(chatAuthorName({ author: null })).toBe("Deleted user");
    expect(chatAuthorName({ author: null }, "a deleted user")).toBe(
      "a deleted user",
    );
  });
});
