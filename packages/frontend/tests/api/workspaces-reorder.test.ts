// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithAuth = vi.hoisted(() => vi.fn());

vi.mock("@/api/auth", () => ({ fetchWithAuth }));

import { reorderWorkspaces } from "@/api/workspaces";

// The client half of PUT /workspaces/order; the backend half is pinned in
// packages/backend/src/workspace/workspace.controller.spec.ts.
describe("reorderWorkspaces", () => {
  beforeEach(() => {
    fetchWithAuth.mockReset();
  });

  it("PUTs the ids in order and resolves to the server's list", async () => {
    const list = [{ id: "ws-2" }, { id: "ws-1" }];
    fetchWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => list,
    } as Response);

    await expect(reorderWorkspaces(["ws-2", "ws-1"])).resolves.toEqual(list);

    expect(fetchWithAuth).toHaveBeenCalledWith(
      expect.stringMatching(/\/workspaces\/order$/),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceIds: ["ws-2", "ws-1"] }),
      },
    );
  });

  it("rejects when the server refuses the order", async () => {
    fetchWithAuth.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ message: "Workspace list is out of date" }),
      text: async () => "",
      headers: new Headers(),
    } as Response);

    await expect(reorderWorkspaces(["ws-1"])).rejects.toThrow();
  });
});
