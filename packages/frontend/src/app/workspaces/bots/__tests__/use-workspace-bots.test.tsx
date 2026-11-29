import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchBots } from "@/api/bots";
import { useWorkspaceBots } from "../use-workspace-bots";

vi.mock("@/api/bots", () => ({ fetchBots: vi.fn() }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useWorkspaceBots", () => {
  // PR review: failed refetches keep the old data and its time, so
  // readiness must age on a clock of its own.
  it("moves its clock on even when refetches fail", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(fetchBots).mockResolvedValueOnce([]);
    const { result } = renderHook(() => useWorkspaceBots("w1", true), { wrapper });
    await waitFor(() => expect(result.current.bots).toEqual([]));
    const first = result.current.readAt;

    vi.mocked(fetchBots).mockRejectedValue(new Error("down"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(result.current.bots).toEqual([]);
    expect(result.current.readAt).toBeGreaterThanOrEqual(first + 30_000);
  });

  it("asks nothing for a workspace without bots", () => {
    renderHook(() => useWorkspaceBots("w1", false), { wrapper });
    expect(vi.mocked(fetchBots)).not.toHaveBeenCalled();
  });
});
