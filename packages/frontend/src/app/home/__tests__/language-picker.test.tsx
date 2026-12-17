import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

vi.mock("@/api/user-locale", () => ({
  saveUserLocale: vi.fn().mockResolvedValue(false),
}));

import { LanguagePicker } from "@/app/home/footer";

const STORAGE_KEY = "wafflebase-locale";

afterEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  setLocale(DEFAULT_LOCALE);
});

describe("homepage footer language picker", () => {
  it("marks English as current by default", () => {
    render(<LanguagePicker reload={vi.fn()} />);
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("button", { name: "한국어" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("stores the pick and reloads into it", async () => {
    const reload = vi.fn();
    render(<LanguagePicker reload={reload} />);
    await userEvent.click(screen.getByRole("button", { name: "한국어" }));
    expect(localStorage.getItem(STORAGE_KEY)).toBe("ko");
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    // Locked until the reload, so a second click cannot race the first.
    expect(screen.getByRole("button", { name: "English" })).toBeDisabled();
  });

  it("labels itself in Korean on a Korean page", () => {
    setLocale("ko");
    render(<LanguagePicker reload={vi.fn()} />);
    expect(screen.getByRole("navigation", { name: "언어" })).toBeInTheDocument();
  });
});
