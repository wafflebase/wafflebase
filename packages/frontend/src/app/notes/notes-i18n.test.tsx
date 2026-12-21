import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import type { NoteEditorAPI, NoteInlineFormats } from "@wafflebase/notes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NotesToolbar } from "./notes-toolbar";

// jsdom ships no matchMedia; `useIsMobile()` subscribes to it.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const FORMATS: NoteInlineFormats = {
  bold: false,
  italic: false,
  strikethrough: false,
  code: false,
  link: false,
  list: null,
  canIndent: true,
  canOutdent: true,
  heading: 2,
};

function stubEditor(): NoteEditorAPI {
  return {
    getActiveFormats: () => FORMATS,
    onSelectionChange: () => {},
    canUndo: () => true,
    canRedo: () => true,
    canInsertImage: () => true,
    focus: vi.fn(),
  } as unknown as NoteEditorAPI;
}

function renderToolbar() {
  render(
    <TooltipProvider>
      <NotesToolbar
        mode="edit"
        onModeChange={vi.fn()}
        keymap="default"
        onKeymapChange={vi.fn()}
        showAuthors={false}
        onShowAuthorsChange={vi.fn()}
        showCursors
        onShowCursorsChange={vi.fn()}
        editor={stubEditor()}
        readOnly={false}
      />
    </TooltipProvider>,
  );
}

describe("notes toolbar in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("labels its controls in Korean", () => {
    setLocale("ko");
    renderToolbar();
    expect(screen.getByRole("toolbar", { name: "노트 도구 모음" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "굵게" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "텍스트 스타일: 제목 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "편집기 설정" })).toBeTruthy();
  });

  it("stays English by default", () => {
    renderToolbar();
    expect(screen.getByRole("toolbar", { name: "Note toolbar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Text style: Heading 2" })).toBeTruthy();
  });
});
