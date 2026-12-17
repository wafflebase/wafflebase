import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { ShortcutsHelpDialog } from "./shortcuts-help-dialog";
import { SlidesShortcutsHelp } from "@/app/slides/slides-shortcuts-help";
import { DocsShortcutsHelp } from "@/app/docs/docs-shortcuts-help";
import { SheetsShortcutsHelp } from "@/app/spreadsheet/sheets-shortcuts-help";

function heading(name: string) {
  return screen.getByRole("heading", { level: 3, name });
}

describe("ShortcutsHelpDialog", () => {
  afterEach(() => {
    cleanup();
    setLocale(DEFAULT_LOCALE);
  });

  it("renders category ids as headings unless given a label", () => {
    const shortcuts = [{ category: "edit", keys: ["Mod+Z"], description: "Undo" }];
    const { rerender } = render(
      <ShortcutsHelpDialog
        open
        onOpenChange={vi.fn()}
        shortcuts={shortcuts}
        categoryOrder={["edit"]}
        formatCombo={(combo) => combo}
      />,
    );
    expect(heading("edit")).toBeTruthy();

    rerender(
      <ShortcutsHelpDialog
        open
        onOpenChange={vi.fn()}
        shortcuts={shortcuts}
        categoryOrder={["edit"]}
        categoryLabel={(id) => (id === "edit" ? "Editing" : id)}
        formatCombo={(combo) => combo}
      />,
    );
    expect(heading("Editing")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 3, name: "edit" })).toBeNull();
  });

  it("shows the slides sheet in English by default", () => {
    render(<SlidesShortcutsHelp open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    expect(heading("Z-order")).toBeTruthy();
    expect(screen.getByText("Select all elements on the current slide")).toBeTruthy();
  });

  it("shows the slides sheet in Korean", () => {
    setLocale("ko");
    render(<SlidesShortcutsHelp open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "단축키" })).toBeTruthy();
    expect(heading("앞뒤 순서")).toBeTruthy();
    expect(heading("선택")).toBeTruthy();
    expect(screen.getByText("현재 슬라이드의 모든 요소 선택")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 3, name: "Selection" })).toBeNull();
  });

  it("shows the docs sheet in Korean", () => {
    setLocale("ko");
    render(<DocsShortcutsHelp open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "단축키" })).toBeTruthy();
    expect(heading("단락")).toBeTruthy();
    expect(screen.getAllByText("실행 취소").length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { level: 3, name: "Paragraph" })).toBeNull();
  });

  it("shows the sheets sheet in Korean", () => {
    setLocale("ko");
    render(<SheetsShortcutsHelp open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "단축키" })).toBeTruthy();
    expect(heading("실행 기록")).toBeTruthy();
    expect(screen.getByText("선택 영역을 한 셀 확장")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 3, name: "History" })).toBeNull();
  });
});
