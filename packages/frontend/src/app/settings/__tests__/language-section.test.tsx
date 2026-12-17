import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

import { LanguageSection } from "@/app/settings/language-section";

const STORAGE_KEY = "wafflebase-locale";

// jsdom lacks the pointer-capture and scroll APIs Radix Select calls.
beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<
    string,
    unknown
  >;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

afterEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  setLocale(DEFAULT_LOCALE);
});

describe("Settings language", () => {
  it("follows the browser until a language is picked", () => {
    render(<LanguageSection reload={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Display language" })).toHaveTextContent(
      "Match browser (English)",
    );
  });

  it("stores the pick and reloads into it", async () => {
    const reload = vi.fn();
    render(<LanguageSection reload={reload} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Display language" }));
    await userEvent.click(screen.getByRole("option", { name: "한국어" }));
    expect(localStorage.getItem(STORAGE_KEY)).toBe("ko");
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    // Locked on the new pick until the reload, so a second pick cannot race
    // the first one's account save.
    const combobox = screen.getByRole("combobox", { name: "Display language" });
    expect(combobox).toHaveTextContent("한국어");
    expect(combobox).toBeDisabled();
  });

  it("renders in Korean when the locale is Korean", () => {
    setLocale("ko");
    localStorage.setItem(STORAGE_KEY, "ko");
    render(<LanguageSection reload={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "언어" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "표시 언어" })).toHaveTextContent("한국어");
  });
});
