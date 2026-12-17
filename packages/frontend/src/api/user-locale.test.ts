// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ refreshAuthSession: vi.fn() }));

import { refreshAuthSession } from "./auth";
import { saveUserLocale } from "./user-locale";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(refreshAuthSession).mockReset();
});

describe("saveUserLocale", () => {
  it("PUTs the locale and survives the reload that follows", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await expect(saveUserLocale("ko")).resolves.toBe(true);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/users\/me\/locale$/);
    expect(init).toMatchObject({
      method: "PUT",
      credentials: "include",
      keepalive: true,
      body: JSON.stringify({ locale: "ko" }),
    });
  });

  it("reports a refused save (signed out) without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    await expect(saveUserLocale(null)).resolves.toBe(false);
  });

  it("reports an unreachable server without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(saveUserLocale("en")).resolves.toBe(false);
  });

  it("refreshes an expired session once and retries", async () => {
    vi.mocked(refreshAuthSession).mockResolvedValue(true);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({ ok: true, status: 204 });
    vi.stubGlobal("fetch", fetchMock);
    await expect(saveUserLocale("ko")).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up without retrying when the refresh fails", async () => {
    vi.mocked(refreshAuthSession).mockResolvedValue(false);
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    vi.stubGlobal("fetch", fetchMock);
    await expect(saveUserLocale("ko")).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
