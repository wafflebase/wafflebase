// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/templates", () => ({
  browseTemplates: vi.fn(),
}));
// Node reports the machine's own language, which would decide these tests.
vi.mock("@/lib/i18n/locale-preference", () => ({
  browserLanguages: vi.fn(() => ["en-US"]),
}));

import { browseTemplates, type TemplateCard } from "@/api/templates";
import {
  featuredCategory,
  fetchFeaturedTemplates,
} from "@/app/documents/featured-templates";
import { browserLanguages } from "@/lib/i18n/locale-preference";

const browse = vi.mocked(browseTemplates);

function cards(n: number, prefix = "t"): TemplateCard[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    title: `Template ${i}`,
    documentType: "doc",
  })) as unknown as TemplateCard[];
}

describe("featuredCategory", () => {
  it("maps each use case to its gallery category", () => {
    expect(featuredCategory("team")).toBe("work");
    expect(featuredCategory("class")).toBe("education");
    expect(featuredCategory("personal")).toBe("personal");
  });

  it("leaves other and unanswered use cases uncategorised", () => {
    expect(featuredCategory("other")).toBeUndefined();
    expect(featuredCategory(null)).toBeUndefined();
    expect(featuredCategory(undefined)).toBeUndefined();
  });
});

describe("fetchFeaturedTemplates", () => {
  beforeEach(() => browse.mockReset());

  it("asks for the popular public templates in the use case's category", async () => {
    browse.mockResolvedValueOnce({ items: cards(5), nextCursor: null });
    const result = await fetchFeaturedTemplates("team");
    expect(browse).toHaveBeenCalledTimes(1);
    expect(browse).toHaveBeenCalledWith({
      scope: "public",
      category: "work",
      locale: "en",
      sort: "popular",
      limit: 6,
    });
    expect(result).toHaveLength(5);
  });

  it("falls back to popular overall when the category has fewer than 4", async () => {
    browse
      .mockResolvedValueOnce({ items: cards(2, "cat"), nextCursor: null })
      .mockResolvedValueOnce({ items: cards(6, "all"), nextCursor: null });
    const result = await fetchFeaturedTemplates("class");
    expect(browse).toHaveBeenCalledTimes(2);
    expect(browse.mock.calls[1][0]).toEqual({
      scope: "public",
      locale: "en",
      sort: "popular",
      limit: 6,
    });
    expect(result.map((c) => c.id)).toEqual(
      cards(6, "all").map((c) => c.id),
    );
  });

  it("asks for every language for a Korean reader", async () => {
    vi.mocked(browserLanguages).mockReturnValueOnce(["ko-KR"]);
    browse.mockResolvedValue({ items: cards(1), nextCursor: null });
    await fetchFeaturedTemplates("team");
    // Both the category page and the fallback.
    expect(browse.mock.calls.map(([q]) => q.locale)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("does not refetch when there was no category to drop", async () => {
    browse.mockResolvedValueOnce({ items: cards(1), nextCursor: null });
    const result = await fetchFeaturedTemplates(null);
    expect(browse).toHaveBeenCalledTimes(1);
    expect(browse.mock.calls[0][0].category).toBeUndefined();
    expect(result).toHaveLength(1);
  });

  it("returns at most 6 cards", async () => {
    browse.mockResolvedValueOnce({ items: cards(9), nextCursor: null });
    expect(await fetchFeaturedTemplates("personal")).toHaveLength(6);
  });
});
