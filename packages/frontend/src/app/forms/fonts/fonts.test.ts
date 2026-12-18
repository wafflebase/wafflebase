import { afterEach, describe, expect, it, vi } from "vitest";
import { formFontStacks, loadFormFonts } from ".";

/** The families in a stack, unquoted, in order. */
function families(stack: string): string[] {
  return stack.split(",").map((f) => f.trim().replace(/^"|"$/g, ""));
}

describe("formFontStacks", () => {
  it("resolves each pairing to its bundled faces, Latin before Korean", () => {
    expect(families(formFontStacks("sans").title).slice(0, 1)).toEqual(["Pretendard Variable"]);
    expect(formFontStacks("sans").body).toBe(formFontStacks("sans").title);

    const editorial = formFontStacks("serif-title");
    expect(families(editorial.title).slice(0, 2)).toEqual(["Newsreader Variable", "Gowun Batang"]);
    expect(families(editorial.title)).toContain("serif");
    expect(families(editorial.body)[0]).toBe("Pretendard Variable");

    const friendly = formFontStacks("rounded");
    expect(families(friendly.title).slice(0, 2)).toEqual(["Nunito Variable", "Gowun Dodum"]);
    expect(friendly.body).toBe(friendly.title);
  });

  it("reads the legacy serif pairing as Editorial", () => {
    expect(formFontStacks("serif")).toEqual(formFontStacks("serif-title"));
  });

  it("ends every stack in a system fallback", () => {
    for (const pairing of ["sans", "serif-title", "rounded"] as const) {
      const { title, body } = formFontStacks(pairing);
      expect(families(title).at(-1)).toMatch(/^(sans-serif|serif)$/);
      expect(families(body).at(-1)).toBe("sans-serif");
    }
  });
});

describe("loadFormFonts", () => {
  afterEach(() => vi.restoreAllMocks());

  it("waits for the pairing's title and body faces for the given text", async () => {
    const load = vi.fn(() => Promise.resolve([]));
    Object.defineProperty(document, "fonts", { value: { load }, configurable: true });
    await loadFormFonts("serif-title", "설문 Survey");
    expect(load).toHaveBeenCalledWith(`700 32px ${formFontStacks("serif-title").title}`, "설문 Survey");
    expect(load).toHaveBeenCalledWith(`400 16px ${formFontStacks("serif-title").body}`, "설문 Survey");
  });
});
