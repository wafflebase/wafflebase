import { beforeEach, describe, expect, it, vi } from "vitest";
import { isStoredFontSrc } from "@wafflebase/slides";

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }));
vi.mock("@/api/auth", () => ({ fetchWithAuth }));

import { postFont } from "./fonts";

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
