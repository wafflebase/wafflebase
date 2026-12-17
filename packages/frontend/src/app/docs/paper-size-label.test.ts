import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { PAPER_SIZES } from "@wafflebase/docs";
import { customPaperLabel, paperSizeLabel } from "./paper-size-label";

/**
 * `PaperSize.name` is stored in the document, so the dialog translates it on
 * the way to the screen and never on the way to the store.
 */
describe("paper size labels", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("shows the stored names as they are in English", () => {
    expect(paperSizeLabel(PAPER_SIZES.LETTER.name)).toBe("Letter");
    expect(paperSizeLabel(PAPER_SIZES.LEGAL.name)).toBe("Legal");
    expect(paperSizeLabel(PAPER_SIZES.A4.name)).toBe("A4");
    expect(customPaperLabel("Custom")).toBe("Custom");
    expect(customPaperLabel("B5")).toBe("Custom (B5)");
  });

  it("translates the stored names in Korean, leaving the rest as stored", () => {
    setLocale("ko");
    expect(paperSizeLabel(PAPER_SIZES.LETTER.name)).toBe("레터");
    expect(paperSizeLabel(PAPER_SIZES.LEGAL.name)).toBe("리걸");
    expect(paperSizeLabel(PAPER_SIZES.A4.name)).toBe("A4");
    // The DOCX importer's placeholder name is not repeated in parentheses.
    expect(customPaperLabel("Custom")).toBe("사용자 지정");
    expect(customPaperLabel("Letter")).toBe("사용자 지정 (레터)");
  });

  it("does not resolve names from the object prototype", () => {
    expect(paperSizeLabel("toString")).toBe("toString");
  });
});
