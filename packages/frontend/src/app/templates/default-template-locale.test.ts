import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { defaultTemplateLocale } from "./default-template-locale";

function browserSpeaks(...languages: string[]) {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
}

afterEach(() => {
  vi.restoreAllMocks();
  setLocale(DEFAULT_LOCALE);
});

describe("defaultTemplateLocale", () => {
  it("keeps to English for a reader with no sign of Korean", () => {
    browserSpeaks("en-US", "en");
    expect(defaultTemplateLocale()).toBe("en");
    browserSpeaks("fr-FR");
    expect(defaultTemplateLocale()).toBe("en");
  });

  it("shows every language when the app is in Korean", () => {
    browserSpeaks("en-US");
    setLocale("ko");
    expect(defaultTemplateLocale()).toBeUndefined();
  });

  // The app stays in English until Korean is picked, so the UI language alone
  // would hide Korean templates from most first-time Korean visitors.
  it("shows every language when the browser lists Korean anywhere", () => {
    browserSpeaks("ko-KR", "en-US");
    expect(defaultTemplateLocale()).toBeUndefined();
    browserSpeaks("en-US", "ko");
    expect(defaultTemplateLocale()).toBeUndefined();
  });
});
