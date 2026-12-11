// @vitest-environment dom-free
import { describe, it, expect, vi } from "vitest";

const fetchWithAuth = vi.fn();
vi.mock("../../src/api/auth", () => ({
  fetchWithAuth: (...a: unknown[]) => fetchWithAuth(...a),
}));

import { putPresence } from "../../src/api/chat-live";

function body(call: unknown[]): unknown {
  return JSON.parse((call[1] as RequestInit).body as string);
}

describe("putPresence", () => {
  // A backend deployed before document location validates the body strictly
  // and refuses `documentId`; the frontend can ship ahead of it.
  it("drops documentId for good once a backend refuses it", async () => {
    fetchWithAuth
      .mockResolvedValueOnce({ ok: false, status: 400 })
      .mockResolvedValue({ ok: true, status: 204 });

    await expect(putPresence("conn", "active", "doc-1")).resolves.toBe(true);
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(body(fetchWithAuth.mock.calls[0])).toEqual({
      connectionId: "conn",
      state: "active",
      documentId: "doc-1",
    });
    expect(body(fetchWithAuth.mock.calls[1])).toEqual({
      connectionId: "conn",
      state: "active",
    });

    await putPresence("conn", "away", "doc-1");
    expect(fetchWithAuth).toHaveBeenCalledTimes(3);
    expect(body(fetchWithAuth.mock.calls[2])).toEqual({
      connectionId: "conn",
      state: "away",
    });
  });
});
