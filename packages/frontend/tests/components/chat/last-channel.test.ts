import { beforeEach, describe, expect, it } from "vitest";
import {
  readLastChannel,
  readRecentChannels,
  writeLastChannel,
} from "@/components/chat/last-channel";

describe("recent channels", () => {
  beforeEach(() => window.localStorage.clear());

  it("keeps each opened channel once, newest first, per workspace", () => {
    writeLastChannel("w1", "a");
    writeLastChannel("w1", "b");
    writeLastChannel("w1", "a");
    writeLastChannel("w2", "z");
    expect(readRecentChannels("w1")).toEqual(["a", "b"]);
    expect(readRecentChannels("w2")).toEqual(["z"]);
    expect(readLastChannel("w1")).toBe("a");
  });

  it("remembers at most twenty", () => {
    for (let i = 0; i < 25; i += 1) writeLastChannel("w1", `c${i}`);
    const recent = readRecentChannels("w1");
    expect(recent).toHaveLength(20);
    expect(recent[0]).toBe("c24");
  });

  it("reads anything unexpected in storage as nothing", () => {
    window.localStorage.setItem("wafflebase:chat-recent:w1", "{not json");
    expect(readRecentChannels("w1")).toEqual([]);
    window.localStorage.setItem(
      "wafflebase:chat-recent:w1",
      JSON.stringify(["a", 3, null]),
    );
    expect(readRecentChannels("w1")).toEqual(["a"]);
  });
});
