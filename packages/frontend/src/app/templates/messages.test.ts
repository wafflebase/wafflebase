import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { ALL_CATEGORY_SLUGS } from "@wafflebase/core/templates";

import { templateCategoryLabel } from "./messages";

afterEach(() => setLocale(DEFAULT_LOCALE));

describe("templateCategoryLabel", () => {
  it.each(["en", "ko"] as const)(
    "labels every category slug in %s, each distinctly",
    (locale) => {
      setLocale(locale);
      const labels = ALL_CATEGORY_SLUGS.map(templateCategoryLabel);
      // The type checker already requires an entry per slug; this pins that
      // the lookup resolves each one rather than echoing the slug back.
      for (const [i, slug] of ALL_CATEGORY_SLUGS.entries()) {
        expect(labels[i], slug).not.toBe(slug);
      }
      expect(new Set(labels).size).toBe(labels.length);
    },
  );

  it("translates the v3 categories into Korean", () => {
    setLocale("ko");
    expect(templateCategoryLabel("people/hiring")).toBe("채용");
    expect(templateCategoryLabel("operations/inventory")).toBe("재고·자산");
    expect(templateCategoryLabel("work/diagram-framework")).toBe(
      "다이어그램·프레임워크",
    );
  });

  it("resolves a legacy v1 label before translating", () => {
    setLocale("ko");
    expect(templateCategoryLabel("Project management")).toBe("프로젝트 관리");
  });
});
