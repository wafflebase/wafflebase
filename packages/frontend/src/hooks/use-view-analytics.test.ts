// jsdom + react-dom is available in this repo's test environment, but
// @testing-library/react's renderHook requires the React "act environment"
// flag to be set, or it throws/warns about updates not wrapped in act().
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const sent: Record<string, unknown>[] = [];
vi.mock("@/api/analytics", () => ({
  sendViewEvents: (i: Record<string, unknown>) => sent.push(i),
  getVisitorId: () => "v-1",
  newSessionId: () => "s-1",
}));

import { renderHook, act } from "@testing-library/react";
import {
  useViewAnalytics,
  useViewSession,
  type ViewSessionEvent,
} from "./use-view-analytics";

describe("useViewAnalytics", () => {
  beforeEach(() => { sent.length = 0; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("emits open on mount and close on unmount", () => {
    const { unmount } = renderHook(() =>
      useViewAnalytics({ shareToken: "tok", enabled: true }),
    );
    expect(sent.map((s) => s.eventType)).toContain("open");
    act(() => unmount());
    expect(sent.map((s) => s.eventType)).toContain("close");
  });

  it("emits heartbeat on the 30s interval", () => {
    renderHook(() => useViewAnalytics({ shareToken: "tok", enabled: true }));
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(sent.filter((s) => s.eventType === "heartbeat").length).toBeGreaterThanOrEqual(1);
  });

  it("does nothing when disabled", () => {
    renderHook(() => useViewAnalytics({ shareToken: "tok", enabled: false }));
    expect(sent).toHaveLength(0);
  });

  it("sends tabchange with the share token when the target moves", () => {
    const { rerender } = renderHook(
      ({ target }) => useViewAnalytics({ shareToken: "tok", enabled: true, target }),
      { initialProps: { target: "a" } },
    );
    rerender({ target: "b" });
    expect(sent.at(-1)).toMatchObject({
      shareToken: "tok",
      sessionId: "s-1",
      visitorId: "v-1",
      eventType: "tabchange",
      target: "b",
    });
  });
});

describe("useViewSession", () => {
  type Call = [string, ViewSessionEvent];
  let calls: Call[];
  const send = (key: string, event: ViewSessionEvent) => {
    calls.push([key, event]);
  };
  const types = () => calls.map(([key, e]) => `${key}:${e.eventType}`);

  beforeEach(() => {
    calls = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens, heartbeats while visible, and closes by beacon", () => {
    const { unmount } = renderHook(() =>
      useViewSession({ sessionKey: "doc-1", enabled: true, send }),
    );
    act(() => { vi.advanceTimersByTime(30_000); });
    act(() => unmount());
    expect(types()).toEqual(["doc-1:open", "doc-1:heartbeat", "doc-1:close"]);
    expect(calls[0][1]).toMatchObject({ sessionId: "s-1", beacon: false });
    expect(calls[2][1].beacon).toBe(true);
  });

  it("skips the heartbeat while the tab is hidden", () => {
    const spy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    renderHook(() =>
      useViewSession({ sessionKey: "doc-1", enabled: true, send }),
    );
    act(() => { vi.advanceTimersByTime(60_000); });
    spy.mockRestore();
    expect(types()).toEqual(["doc-1:open"]);
  });

  it("closes on pagehide", () => {
    renderHook(() =>
      useViewSession({ sessionKey: "doc-1", enabled: true, send }),
    );
    act(() => { window.dispatchEvent(new Event("pagehide")); });
    expect(calls.at(-1)).toEqual([
      "doc-1",
      expect.objectContaining({ eventType: "close", beacon: true }),
    ]);
  });

  it("emits tabchange with the new target", () => {
    const { rerender } = renderHook(
      ({ target }) =>
        useViewSession({ sessionKey: "doc-1", enabled: true, target, send }),
      { initialProps: { target: "sheet-1" } },
    );
    rerender({ target: "sheet-2" });
    expect(calls.at(-1)).toEqual([
      "doc-1",
      expect.objectContaining({ eventType: "tabchange", target: "sheet-2" }),
    ]);
  });

  it("closes the old key's session and opens the new one on a key change", () => {
    const { rerender } = renderHook(
      ({ sessionKey }) => useViewSession({ sessionKey, enabled: true, send }),
      { initialProps: { sessionKey: "doc-1" } },
    );
    rerender({ sessionKey: "doc-2" });
    expect(types()).toEqual(["doc-1:open", "doc-1:close", "doc-2:open"]);
  });

  it("sends nothing for an empty key", () => {
    renderHook(() => useViewSession({ sessionKey: "", enabled: true, send }));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(calls).toHaveLength(0);
  });
});
