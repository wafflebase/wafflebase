// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { findUntranslated, type MessagesGetter } from "@wafflebase/core/i18n";

/**
 * Every message module in the app (`messages.ts`, or `<name>.messages.ts`
 * when a feature splits its strings) must translate every English string.
 * The type checker already pins the Korean shape to the English one; this
 * catches strings copied over and never translated.
 */
const modules = import.meta.glob<Record<string, unknown>>(
  ["/src/**/messages.ts", "/src/**/*.messages.ts"],
  { eager: true },
);

/**
 * Strings legitimately identical in both languages: product and brand names,
 * file formats, and keyboard keys.
 */
const SAME_IN_BOTH = [
  "Wafflebase",
  "Google",
  "Apple",
  "GitHub",
  "Claude",
  "ChatGPT",
  "Muse",
  "Markdown",
  "CSV",
  "PDF",
  "URL",
  "API",
  "OK",
];

function isGetter(value: unknown): value is MessagesGetter<unknown> {
  return typeof value === "function" && "tables" in value;
}

describe("message modules", () => {
  const entries = Object.entries(modules).flatMap(([file, exports]) =>
    Object.entries(exports)
      .filter(([, value]) => isGetter(value))
      .map(([name, value]) => [`${file}#${name}`, value] as const),
  );

  it("finds the message modules", () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)("%s translates every string", (_, getter) => {
    const { en, ko } = (getter as MessagesGetter<unknown>).tables;
    expect(findUntranslated(en, ko, SAME_IN_BOTH)).toEqual([]);
  });
});
