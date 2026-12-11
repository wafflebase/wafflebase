import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  groupOnline,
  ONLINE_GROUP_LIMIT,
  useFrozenGroups,
  type OnlineGroups,
  type OnlineMember,
  type OnlineState,
} from "@/components/chat/workspace-online-order";

const m = (userId: string, username: string): OnlineMember => ({
  userId,
  username,
});

const minji = m("1", "Minji");
const junho = m("2", "junho");
const sora = m("3", "Sora");
const hyun = m("4", "Hyun");

function stateMap(
  map: Record<string, OnlineState>,
): (userId: string) => OnlineState {
  return (id) => map[id] ?? "offline";
}

const ids = (g: OnlineGroups) => ({
  active: g.active.map((x) => x.userId),
  away: g.away.map((x) => x.userId),
  offline: g.offline.map((x) => x.userId),
});

describe("groupOnline", () => {
  it("splits by state and sorts each group alphabetically, ignoring case", () => {
    const g = groupOnline(
      [sora, minji, hyun, junho],
      stateMap({ "1": "active", "2": "active", "3": "away" }),
    );
    expect(ids(g)).toEqual({
      active: ["2", "1"], // junho, Minji
      away: ["3"],
      offline: ["4"],
    });
  });

  it("breaks a name tie by userId", () => {
    const a = m("b", "Kim");
    const b = m("a", "kim");
    const g = groupOnline([a, b], stateMap({ a: "active", b: "active" }));
    expect(g.active.map((x) => x.userId)).toEqual(["a", "b"]);
  });

  it("does not mutate the input", () => {
    const input = [sora, minji];
    groupOnline(input, stateMap({}));
    expect(input).toEqual([sora, minji]);
  });

  it("caps each group at 8 rows", () => {
    expect(ONLINE_GROUP_LIMIT).toBe(8);
  });
});

describe("useFrozenGroups", () => {
  const initial = groupOnline(
    [minji, junho, sora, hyun],
    stateMap({ "1": "active", "2": "active", "3": "away" }),
  );

  it("passes groups through while not frozen", () => {
    const { result } = renderHook(
      ({ g, f }) => useFrozenGroups(g, f),
      { initialProps: { g: initial, f: false } },
    );
    expect(result.current).toBe(initial);
  });

  it("keeps the old order while frozen, then applies the new one", () => {
    const { result, rerender } = renderHook(
      ({ g, f }) => useFrozenGroups(g, f),
      { initialProps: { g: initial, f: false } },
    );
    rerender({ g: initial, f: true });

    // Minji goes away, Hyun comes online.
    const changed = groupOnline(
      [minji, junho, sora, hyun],
      stateMap({ "1": "away", "2": "active", "3": "away", "4": "active" }),
    );
    rerender({ g: changed, f: true });
    expect(ids(result.current)).toEqual(ids(initial));

    rerender({ g: changed, f: false });
    expect(ids(result.current)).toEqual({
      active: ["4", "2"],
      away: ["1", "3"],
      offline: [],
    });
  });

  it("drops a member who left the workspace while frozen", () => {
    const { result, rerender } = renderHook(
      ({ g, f }) => useFrozenGroups(g, f),
      { initialProps: { g: initial, f: true } },
    );
    const without = groupOnline(
      [junho, sora, hyun],
      stateMap({ "2": "active", "3": "away" }),
    );
    rerender({ g: without, f: true });
    expect(ids(result.current)).toEqual({
      active: ["2"],
      away: ["3"],
      offline: ["4"],
    });
  });

  it("appends a member who joined while frozen to their group", () => {
    const { result, rerender } = renderHook(
      ({ g, f }) => useFrozenGroups(g, f),
      { initialProps: { g: initial, f: true } },
    );
    const ari = m("5", "Ari"); // sorts first, but is appended
    const withAri = groupOnline(
      [minji, junho, sora, hyun, ari],
      stateMap({ "1": "active", "2": "active", "3": "away", "5": "active" }),
    );
    rerender({ g: withAri, f: true });
    expect(ids(result.current)).toEqual({
      active: ["2", "1", "5"],
      away: ["3"],
      offline: ["4"],
    });
  });

  it("shows a frozen member's latest profile in their held slot", () => {
    const { result, rerender } = renderHook(
      ({ g, f }) => useFrozenGroups(g, f),
      { initialProps: { g: initial, f: true } },
    );
    const renamed = groupOnline(
      [{ ...minji, username: "Zed" }, junho, sora, hyun],
      stateMap({ "1": "active", "2": "active", "3": "away" }),
    );
    rerender({ g: renamed, f: true });
    expect(result.current.active.map((x) => x.username)).toEqual([
      "junho",
      "Zed",
    ]);
  });
});
