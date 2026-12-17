// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithAuth = vi.fn();
vi.mock("./auth", () => ({
  fetchWithAuth: (...a: unknown[]) => fetchWithAuth(...a),
}));

import { putShareCard } from "./share-card";

describe("putShareCard", () => {
  beforeEach(() => fetchWithAuth.mockReset());

  it("PUTs the card and its key as multipart fields", async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({}) });
    const card = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {
      type: "image/jpeg",
    });

    await putShareCard("doc/1", card, "v1-abc");

    const [url, init] = fetchWithAuth.mock.calls[0];
    expect(String(url)).toMatch(/\/documents\/doc%2F1\/share-card$/);
    expect(init.method).toBe("PUT");
    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const part = form.get("card") as File;
    expect(part.name).toBe("share-card.jpg");
    expect(part.type).toBe("image/jpeg");
    expect(part.size).toBe(3);
    expect(form.get("key")).toBe("v1-abc");
  });

  it("throws on a non-ok response", async () => {
    fetchWithAuth.mockResolvedValue({
      ok: false,
      status: 413,
      statusText: "Too Large",
      headers: { get: () => null },
      text: async () => "",
    });
    await expect(
      putShareCard("d1", new Blob([new Uint8Array([1])]), "k"),
    ).rejects.toThrow(/Share card upload failed/);
  });
});
