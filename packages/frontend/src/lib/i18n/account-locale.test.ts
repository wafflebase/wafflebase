import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

vi.mock("@/api/user-locale", () => ({
  saveUserLocale: vi.fn().mockResolvedValue(true),
}));

import { saveUserLocale } from "@/api/user-locale";
import { adoptAccountLocale, applyLocaleChoice } from "./account-locale";
import { getLocalePreference } from "./locale-preference";

const STORAGE_KEY = "wafflebase-locale";

afterEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  setLocale(DEFAULT_LOCALE);
  vi.restoreAllMocks();
  vi.mocked(saveUserLocale).mockClear();
});

describe("applyLocaleChoice", () => {
  it("stores the pick, saves it on the account, then reloads", async () => {
    const reload = vi.fn();
    expect(applyLocaleChoice("ko", reload)).toBe(true);
    expect(getLocalePreference()).toBe("ko");
    expect(saveUserLocale).toHaveBeenCalledWith("ko");
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it("reloads after a bounded wait when the save hangs", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(saveUserLocale).mockReturnValueOnce(new Promise(() => {}));
      const reload = vi.fn();
      applyLocaleChoice("ko", reload);
      await vi.advanceTimersByTimeAsync(1499);
      expect(reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves null on the account when the pick is to follow the browser", () => {
    localStorage.setItem(STORAGE_KEY, "ko");
    applyLocaleChoice(null, vi.fn());
    expect(getLocalePreference()).toBeNull();
    expect(saveUserLocale).toHaveBeenCalledWith(null);
  });

  it("still reloads when the account save fails (signed out)", async () => {
    vi.mocked(saveUserLocale).mockResolvedValueOnce(false);
    const reload = vi.fn();
    expect(applyLocaleChoice("ko", reload)).toBe(true);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it("neither saves nor reloads when this browser cannot store it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const reload = vi.fn();
    expect(applyLocaleChoice("ko", reload)).toBe(false);
    expect(saveUserLocale).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("adoptAccountLocale", () => {
  it("adopts the account's language in a browser with no setting, once", () => {
    const reload = vi.fn();
    expect(adoptAccountLocale("ko", reload)).toBe(true);
    expect(getLocalePreference()).toBe("ko");
    expect(reload).toHaveBeenCalledOnce();

    // After the reload the page renders Korean and has its own setting, so a
    // second session check must not reload again.
    setLocale("ko");
    expect(adoptAccountLocale("ko", reload)).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps an explicit follow-the-browser pick over a stale account value", () => {
    // The account save of `null` may not have landed before the reloaded
    // page reads `/auth/me`; the pick must survive that.
    applyLocaleChoice(null, vi.fn());
    const reload = vi.fn();
    expect(adoptAccountLocale("ko", reload)).toBe(false);
    expect(getLocalePreference()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps this browser's own setting over the account's", () => {
    localStorage.setItem(STORAGE_KEY, "en");
    const reload = vi.fn();
    expect(adoptAccountLocale("ko", reload)).toBe(false);
    expect(getLocalePreference()).toBe("en");
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([null, undefined, "fr", 3])("ignores an account locale of %p", (value) => {
    const reload = vi.fn();
    expect(adoptAccountLocale(value, reload)).toBe(false);
    expect(getLocalePreference()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("stores without reloading when the page already shows that language", () => {
    setLocale("ko");
    const reload = vi.fn();
    expect(adoptAccountLocale("ko", reload)).toBe(false);
    expect(getLocalePreference()).toBe("ko");
    expect(reload).not.toHaveBeenCalled();
  });

  it("never reloads when storage is unavailable, which would loop", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const reload = vi.fn();
    expect(adoptAccountLocale("ko", reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
