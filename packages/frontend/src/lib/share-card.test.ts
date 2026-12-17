// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  SHARE_CARD_LAYOUT_VERSION,
  baselineIn,
  breakLines,
  coverTopLeft,
  ellipsize,
  fitTitle,
  normalizeTitle,
  shareCardKey,
  shareCardType,
  spaceBetweenMiddleTop,
  tokenize,
  type Measure,
} from "./share-card";

/** Monospace stand-in: every character is `size / 2` wide, wide ones `size`. */
const measureAt =
  (size: number): Measure =>
  (text) =>
    Array.from(text).reduce(
      (w, ch) => w + (/[ᄀ-￿]/.test(ch) ? size : size / 2),
      0,
    );
const unit = measureAt(2); // 1 per Latin character, 2 per wide one

describe("tokenize", () => {
  it("keeps Latin and Hangul words whole and splits Han/Kana per character", () => {
    expect(tokenize("Q4 리뷰  회의")).toEqual(["Q4", " ", "리뷰", "  ", "회의"]);
    expect(tokenize("東京移転")).toEqual(["東", "京", "移", "転"]);
  });

  it("sticks closing punctuation and small kana to the character before", () => {
    expect(tokenize("計画。ジェ")).toEqual(["計", "画。", "ジェ"]);
  });

  it("sticks opening punctuation to the token after", () => {
    expect(tokenize("書（2027年）")).toEqual(["書", "（2027", "年）"]);
  });
});

describe("breakLines", () => {
  it("wraps Latin between words and drops the spaces at a break", () => {
    expect(breakLines("Q4 2026 Revenue Review", 10, unit)).toEqual([
      "Q4 2026",
      "Revenue",
      "Review",
    ]);
    expect(breakLines("aa bb cc", 5, unit)).toEqual(["aa bb", "cc"]);
  });

  it("breaks a word wider than a line between its characters", () => {
    expect(breakLines("abcdefghij", 4, unit)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("wraps Korean at spaces, not inside words", () => {
    // Each syllable is 2 wide: "매출 리뷰" is 9, too wide for 8.
    expect(breakLines("매출 리뷰 회의록", 8, unit)).toEqual([
      "매출",
      "리뷰",
      "회의록",
    ]);
    expect(breakLines("매출 리뷰 회의록", 9, unit)).toEqual([
      "매출 리뷰",
      "회의록",
    ]);
  });

  it("wraps Japanese between any two characters", () => {
    expect(breakLines("東京オフィス移転", 6, unit)).toEqual([
      "東京オ",
      "フィス",
      "移転",
    ]);
  });

  it("returns nothing for an empty string", () => {
    expect(breakLines("", 10, unit)).toEqual([]);
  });
});

describe("ellipsize", () => {
  it("cuts the line until it fits with an ellipsis", () => {
    expect(ellipsize("abcdefgh", 5, unit)).toBe("abc…");
    expect(ellipsize("ab   cdef", 5, unit)).toBe("ab…");
  });
});

describe("fitTitle", () => {
  const sizes = [68, 60, 48];
  const width = 520;

  it("keeps the largest size when the title fits in three lines", () => {
    const fit = fitTitle("Weekly Sync Notes", sizes, 3, width, measureAt);
    expect(fit).toEqual({
      size: 68,
      lines: ["Weekly Sync", "Notes"],
      truncated: false,
    });
  });

  it("steps the size down before it ellipsizes", () => {
    // 34px per char at 68 → 15 chars/line: one word per line, five lines.
    // 30px at 60 → 17 chars/line: two words per line, three lines.
    const title = "aaaaaaaa bbbbbbbb cccccccc dddddddd eeeeeeee";
    expect(breakLines(title, width, measureAt(68))).toHaveLength(5);
    const fit = fitTitle(title, sizes, 3, width, measureAt);
    expect(fit.size).toBe(60);
    expect(fit.lines).toHaveLength(3);
    expect(fit.truncated).toBe(false);
  });

  it("ellipsizes the third line at the smallest size", () => {
    const title = Array.from({ length: 20 }, () => "word").join(" ");
    const fit = fitTitle(title, sizes, 3, width, measureAt);
    expect(fit.size).toBe(48);
    expect(fit.lines).toHaveLength(3);
    expect(fit.truncated).toBe(true);
    expect(fit.lines[2].endsWith("…")).toBe(true);
    expect(measureAt(48)(fit.lines[2])).toBeLessThanOrEqual(width);
  });

  it("steps down for a long Korean title too", () => {
    // 68px syllables: 7 per line; 60px: 8; 48px: 10.
    const title = "이천이십육년 사분기 매출 리뷰 및 내년도 사업 계획 초안 회의록";
    const fit = fitTitle(title, sizes, 3, width, measureAt);
    expect(fit.size).toBeLessThan(68);
    expect(fit.lines.length).toBeLessThanOrEqual(3);
    for (const line of fit.lines) {
      expect(measureAt(fit.size)(line)).toBeLessThanOrEqual(width);
    }
  });
});

describe("shareCardKey", () => {
  it("is stable, short and versioned by the layout", () => {
    const key = shareCardKey("Q4 Review", "sheet", "2026-12-17T00:00:00.000Z");
    expect(key).toBe(shareCardKey("Q4 Review", "sheet", "2026-12-17T00:00:00.000Z"));
    expect(key.length).toBeLessThanOrEqual(64);
    expect(key.startsWith(`v${SHARE_CARD_LAYOUT_VERSION}-`)).toBe(true);
  });

  it("changes with the title, type or thumbnail version", () => {
    const base = shareCardKey("Q4 Review", "sheet", "t1");
    expect(shareCardKey("Q4 Review!", "sheet", "t1")).not.toBe(base);
    expect(shareCardKey("Q4 Review", "doc", "t1")).not.toBe(base);
    expect(shareCardKey("Q4 Review", "sheet", "t2")).not.toBe(base);
    expect(shareCardKey("Q4 Review", "sheet", null)).not.toBe(base);
    expect(shareCardKey("매출 리뷰", "sheet", "t1")).not.toBe(
      shareCardKey("매출 리배", "sheet", "t1"),
    );
  });

  it("ignores whitespace the card does not draw", () => {
    expect(shareCardKey("  Q4\n Review ", "sheet", null)).toBe(
      shareCardKey("Q4 Review", "sheet", undefined),
    );
  });
});

describe("helpers", () => {
  it("normalizes titles, naming an empty one", () => {
    expect(normalizeTitle(" a \t b ")).toBe("a b");
    expect(normalizeTitle("   ")).toBe("Untitled");
  });

  it("falls back to the file style for an unknown type", () => {
    expect(shareCardType("sheet").label).toBe("SPREADSHEET");
    expect(shareCardType("toString").label).toBe("FILE");
  });

  it("centres a baseline in a line box", () => {
    expect(baselineIn(100, 80, 50, 10)).toBe(100 + 10 + 50);
  });

  it("splits free space evenly around the middle item", () => {
    expect(spaceBetweenMiddleTop(72, 486, 44, 200, 26)).toBe(72 + 44 + 108);
    expect(spaceBetweenMiddleTop(0, 100, 50, 80, 20)).toBe(50);
  });

  it("covers a box keeping the aspect ratio", () => {
    expect(coverTopLeft(800, 400, 640, 420)).toEqual({ width: 840, height: 420 });
    expect(coverTopLeft(600, 800, 640, 420)).toEqual({
      width: 640,
      height: (800 * 640) / 600,
    });
  });
});
