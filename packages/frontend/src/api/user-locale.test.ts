// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveUserLocale } from "./user-locale";

afterEach(() => {
  vi.unstubAllGlobals();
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
});
