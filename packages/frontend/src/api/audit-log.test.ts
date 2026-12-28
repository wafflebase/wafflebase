// @vitest-environment dom-free
import { describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ fetchWithAuth: vi.fn() }));

import { exportAuditLog, fetchAuditLog } from "./audit-log";
import { fetchWithAuth } from "./auth";

const mockFetch = vi.mocked(fetchWithAuth);

describe("audit log client", () => {
  it("sends only the filters that are set, escaped", async () => {
    mockFetch.mockImplementation(() =>
      Promise.resolve(Response.json({ events: [], nextCursor: null })),
    );
    await fetchAuditLog("w/1", { action: undefined }, null);
    expect(String(mockFetch.mock.lastCall![0])).toMatch(
      /\/workspaces\/w%2F1\/audit-log$/,
    );
    await fetchAuditLog("w1", { action: "invite", actorId: 3 }, "a+b=");
    const url = new URL(String(mockFetch.mock.lastCall![0]), "http://x");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      cursor: "a+b=",
      action: "invite",
      actorId: "3",
    });
  });

  it("reports a file the server cut short", async () => {
    const answer = (truncated: string) =>
      new Response("a,b", { headers: { "X-Audit-Log-Truncated": truncated } });
    mockFetch.mockResolvedValueOnce(answer("true"));
    expect((await exportAuditLog("w1", {})).truncated).toBe(true);
    mockFetch.mockResolvedValueOnce(answer("false"));
    expect((await exportAuditLog("w1", {})).truncated).toBe(false);
  });
});
