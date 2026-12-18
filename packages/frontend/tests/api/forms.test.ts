// @vitest-environment dom-free
import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchWithAuth = vi.fn();
vi.mock("../../src/api/auth", () => ({
  fetchWithAuth: (...a: unknown[]) => fetchWithAuth(...a),
}));

import { setFormAccepting, setFormLiveSettings } from "../../src/api/forms";

describe("forms api", () => {
  beforeEach(() => fetchWithAuth.mockReset());

  it("PUTs only the live settings given", async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ documentId: "d1" }) });
    await expect(
      setFormLiveSettings("w1", "d1", { notify: true, timeZone: null }),
    ).resolves.toEqual({ documentId: "d1" });
    const [url, opts] = fetchWithAuth.mock.calls[0];
    expect(String(url)).toMatch(/\/workspaces\/w1\/forms\/d1\/live-settings$/);
    expect(opts.method).toBe("PUT");
    expect(JSON.parse(opts.body)).toEqual({ notify: true, timeZone: null });
  });

  it("PUTs the accepting flag and the closed message", async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ documentId: "d1" }) });
    await expect(setFormAccepting("w1", "d1", false, "Closed")).resolves.toEqual({
      documentId: "d1",
    });
    const [url, opts] = fetchWithAuth.mock.calls[0];
    expect(String(url)).toMatch(/\/workspaces\/w1\/forms\/d1\/live-settings$/);
    expect(opts.method).toBe("PUT");
    expect(JSON.parse(opts.body)).toEqual({ accepting: false, closedMessage: "Closed" });
  });

  it("leaves the closed message out when not given", async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({}) });
    await setFormAccepting("w1", "d1", true);
    expect(JSON.parse(fetchWithAuth.mock.calls[0][1].body)).toEqual({ accepting: true });
  });

  it("throws on a non-ok response", async () => {
    fetchWithAuth.mockResolvedValue({
      ok: false,
      status: 409,
      statusText: "Conflict",
      headers: { get: () => null },
      text: async () => "",
    });
    await expect(setFormAccepting("w1", "d1", false)).rejects.toThrow(/live form/);
  });
});
