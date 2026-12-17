import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { OfflineScreen } from "@/components/offline-screen";
import { AppCrashFallback } from "@/components/app-crash-fallback";
import { routeTitle } from "@/app/route-titles";
import { formatRelativeTime } from "@/lib/utils";
import { STYLE_OPTIONS } from "@/components/text-formatting/text-style-options";
import { templateCategoryLabel } from "@/app/templates/messages";

/**
 * The shell reads its strings when it renders, so switching the locale
 * switches the text with no reload (the app reloads only because nothing
 * re-renders on a locale change).
 */
afterEach(() => {
  cleanup();
  setLocale(DEFAULT_LOCALE);
});

describe("shell strings in Korean", () => {
  it("renders the offline screen in Korean", () => {
    setLocale("ko");
    render(<OfflineScreen onRetry={() => {}} retrying={false} />);
    expect(
      screen.getByRole("heading", { name: "오프라인 상태입니다" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  });

  it("renders the crash screen in Korean", () => {
    setLocale("ko");
    render(<AppCrashFallback error={new Error("boom")} />);
    expect(
      screen.getByRole("heading", { name: "문제가 발생했습니다" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "새로고침" })).toBeInTheDocument();
  });

  it("names routes in the UI language when matched", () => {
    expect(routeTitle("/w/acme/trash").title).toBe("Trash");
    setLocale("ko");
    expect(routeTitle("/w/acme/trash").title).toBe("휴지통");
    expect(routeTitle("/w/acme/documents").title).toBe("문서");
  });

  it("formats compact relative times in Korean", () => {
    const now = Date.UTC(2026, 0, 10, 12);
    setLocale("ko");
    expect(formatRelativeTime(now - 10_000, now)).toBe("방금");
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe("5분 전");
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe("3시간 전");
    expect(formatRelativeTime(now - 24 * 3_600_000, now)).toBe("어제");
  });

  it("resolves module-level style option labels on read", () => {
    expect(STYLE_OPTIONS[3].label).toBe("Heading 1");
    setLocale("ko");
    expect(STYLE_OPTIONS.map((o) => o.label).slice(0, 4)).toEqual([
      "일반 텍스트",
      "제목",
      "부제목",
      "제목 1",
    ]);
  });

  it("labels template categories by slug and legacy label", () => {
    setLocale("ko");
    expect(templateCategoryLabel("finance/budget")).toBe("예산");
    expect(templateCategoryLabel("Business")).toBe("업무");
    expect(templateCategoryLabel("not-a-category")).toBe("not-a-category");
  });
});
