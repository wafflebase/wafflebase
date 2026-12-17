import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import type { EditorAPI } from "@wafflebase/docs";
import { DocsFindBar } from "@/app/docs/docs-find-bar";
import { docsFitLabel } from "@/app/docs/docs-zoom";
import { InsertCommentMenuItem } from "@/app/docs/comments/InsertCommentMenuItem";
import { TooltipProvider } from "@/components/ui/tooltip";

/**
 * The docs page in Korean: the locale is read when a component renders, so
 * setting it before the render is all a Korean reader's session does.
 */
function makeEditor(): EditorAPI {
  return {
    getDoc: vi.fn(() => ({ searchText: vi.fn(() => []) })),
    getStore: vi.fn(() => ({ snapshot: vi.fn() })),
    setSearchMatches: vi.fn(),
    clearSearchMatches: vi.fn(),
    clearImageSelection: vi.fn(),
    render: vi.fn(),
    focus: vi.fn(),
  } as unknown as EditorAPI;
}

function FindBar() {
  const containerRef = useRef<HTMLDivElement>(null);
  return (
    <TooltipProvider>
      <div ref={containerRef} />
      <DocsFindBar
        editor={makeEditor()}
        showReplace
        onClose={vi.fn()}
        containerRef={containerRef}
        readOnly={false}
      />
    </TooltipProvider>
  );
}

describe("docs UI in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("renders the find bar in Korean", () => {
    setLocale("ko");
    render(<FindBar />);
    const input = screen.getByRole("textbox", { name: "찾기" });
    fireEvent.change(input, { target: { value: "waffle" } });
    expect(screen.getByText("결과 없음")).toBeTruthy();
    expect(screen.getByRole("button", { name: "바꾸기" })).toBeTruthy();
  });

  it("labels the comment row and zoom fit in Korean", () => {
    setLocale("ko");
    render(<InsertCommentMenuItem onSelect={vi.fn()} className="" />);
    expect(screen.getByRole("menuitem").textContent).toContain("댓글 삽입");
    expect(docsFitLabel()).toBe("너비 맞춤");
  });

  it("stays English by default", () => {
    render(<FindBar />);
    expect(screen.getByRole("textbox", { name: "Find" })).toBeTruthy();
    expect(docsFitLabel()).toBe("Fit width");
  });
});
