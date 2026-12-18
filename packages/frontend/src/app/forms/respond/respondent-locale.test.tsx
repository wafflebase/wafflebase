import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { DEFAULT_LOCALE, getLocale, setLocale } from "@wafflebase/core/i18n";
import { respondentLocale, useRespondentLocale } from "./respondent-locale";

function Probe() {
  useRespondentLocale();
  return <span>{getLocale()}</span>;
}

describe("respondent locale", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setLocale(DEFAULT_LOCALE);
    window.localStorage.clear();
  });

  it("prefers a language picked in this browser over the browser's own", () => {
    expect(respondentLocale("en", ["ko-KR"])).toBe("en");
    expect(respondentLocale(null, ["ko-KR", "en-US"])).toBe("ko");
    expect(respondentLocale(null, ["fr-FR"])).toBe("en");
  });

  it("follows a Korean browser while mounted and restores the app locale after", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["ko-KR", "en-US"]);
    const { container, unmount } = render(<Probe />);
    expect(container.textContent).toBe("ko");
    expect(document.documentElement.lang).toBe("ko");
    unmount();
    expect(getLocale()).toBe("en");
  });

  it("keeps a picked language", () => {
    window.localStorage.setItem("wafflebase-locale", "en");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["ko-KR"]);
    const { container } = render(<Probe />);
    expect(container.textContent).toBe("en");
  });
});
