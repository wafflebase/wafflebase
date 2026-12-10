/**
 * The "Record my document views" setting is re-read when it may have
 * changed elsewhere (another tab or device), so a tab does not keep
 * recording on an answer the person has since reversed.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import type { ReactNode } from "react";

const fetchRecordViews = vi.fn(() => Promise.resolve<boolean | null>(true));
vi.mock("@/api/analytics", () => ({
  fetchRecordViews: () => fetchRecordViews(),
}));

import { useRecordViews } from "@/hooks/use-record-views";

function renderSetting() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useRecordViews(), { wrapper });
}

/** Leave and come back to the window. */
function refocus() {
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

describe("useRecordViews", () => {
  afterEach(() => {
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  });

  it("re-reads the setting on focus once it is a minute old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchRecordViews.mockResolvedValue(true);
    const { result } = renderSetting();
    await waitFor(() => expect(result.current).toBe(true));
    expect(fetchRecordViews).toHaveBeenCalledTimes(1);

    // Fresh: coming back right away asks nothing.
    refocus();
    expect(fetchRecordViews).toHaveBeenCalledTimes(1);

    // Another tab turned it off meanwhile.
    fetchRecordViews.mockResolvedValue(false);
    vi.setSystemTime(Date.now() + 61_000);
    refocus();
    await waitFor(() => expect(result.current).toBe(false));
    expect(fetchRecordViews).toHaveBeenCalledTimes(2);
  });
});
