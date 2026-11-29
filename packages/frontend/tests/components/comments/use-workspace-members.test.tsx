import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  useWorkspaceMembers,
  useWorkspaceMembersQuery,
} from "@/components/comments/use-workspace-members";

vi.mock("@/api/workspaces", () => ({
  fetchWorkspace: async () => ({
    members: [
      { user: { id: 1, username: "alex", photo: null } },
      { user: { id: 9, username: "deck-bot", photo: null, kind: "bot" } },
    ],
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useWorkspaceMembers", () => {
  it("offers comment mentions to people only: a comment gives a bot no work", async () => {
    const { result } = renderHook(() => useWorkspaceMembers("w1"), { wrapper });
    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(result.current[0].username).toBe("alex");
  });

  it("keeps bots in the full member query, for chat", async () => {
    const { result } = renderHook(() => useWorkspaceMembersQuery("w1"), {
      wrapper,
    });
    await waitFor(() => expect(result.current.members).toHaveLength(2));
  });
});
