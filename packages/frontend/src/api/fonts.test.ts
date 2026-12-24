import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStoredFontSrc } from "@wafflebase/slides";

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }));
vi.mock("@/api/auth", () => ({ fetchWithAuth }));

import { fetchFont, postFont } from "./fonts";

const url = "/fonts/0b9f3f0e-1111-4222-8333-444455556666.otf";

describe("postFont", () => {
  beforeEach(() => fetchWithAuth.mockReset());

  it("sends the bytes as the field the route reads and returns a storable src", async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ id: "x", url }) });
    const src = await postFont(new Uint8Array([1, 2, 3]), "font/otf");
    expect(src).toBe(url);
    expect(isStoredFontSrc(src)).toBe(true);

    const [target, init] = fetchWithAuth.mock.calls[0] as [string, { method: string; body: FormData }];
    expect(target).toMatch(/\/fonts$/);
    expect(init.method).toBe("POST");
    const file = init.body.get("file") as File;
    expect([file.name, file.type, file.size]).toEqual(["font.otf", "font/otf", 3]);
  });

  it("throws when the server refuses, so the import can count it", async () => {
    fetchWithAuth.mockResolvedValue({ ok: false, status: 413, statusText: "Too Large" });
    await expect(postFont(new Uint8Array(1), "font/ttf")).rejects.toThrow("413");
  });
});

describe("fetchFont", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads the public route without the session", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2])));
    expect(await fetchFont(url)).toEqual(new Uint8Array([1, 2]));
    const [target, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(target.endsWith(url)).toBe(true);
    expect(init.credentials).toBe("omit");
  });

  it("refuses any other URL, and rejects a missing font", async () => {
    await expect(fetchFont("https://attacker.example/x.ttf")).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(fetchFont(url)).rejects.toThrow("404");
  });
});
