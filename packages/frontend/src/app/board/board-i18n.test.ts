// @vitest-environment dom-free
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { boardShortcutCategories, boardShortcuts } from "./board-shortcuts";
import { boardShapes } from "./board-shapes";
import { titleLabel } from "./board-section-paint";
import { stampLabel, describeStamps } from "./rituals/stamps";

/**
 * Board text in Korean. Shortcut rows, shape labels and the canvas-painted
 * section pill are built when they are shown, so the locale set before that
 * decides their language.
 */
describe("board UI in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("builds the shortcut sheet in Korean", () => {
    setLocale("ko");
    expect(boardShortcutCategories()[0]).toBe("도구");
    const rows = boardShortcuts();
    expect(rows.find((r) => r.keys.includes("Mod+F"))?.description).toBe(
      "보드에서 찾기",
    );
    // Every row's heading is one the sheet renders.
    const categories = boardShortcutCategories();
    for (const row of rows) expect(categories).toContain(row.category);
  });

  it("labels shapes, section pills and stamps in Korean", () => {
    setLocale("ko");
    expect(boardShapes().find((s) => s.kind === "wedgeRoundRectCallout")?.label).toBe(
      "말풍선",
    );
    expect(titleLabel({ title: "", locked: true })).toBe("제목 없는 섹션 · 잠김");
    expect(stampLabel("heart")).toBe("하트");
    expect(
      describeStamps([{ stamp: { kind: "heart", name: "", by: "u1", el: "a", u: 0, v: 0, at: 1 } }]),
    ).toBe("하트: 알 수 없는 사용자");
  });

  it("stays English by default", () => {
    expect(boardShortcutCategories()[0]).toBe("Tools");
    expect(titleLabel({ title: "Ideas", hidden: true })).toBe("Ideas · Hidden");
  });
});
