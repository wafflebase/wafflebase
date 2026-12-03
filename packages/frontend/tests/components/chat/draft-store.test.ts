import { afterEach, describe, expect, it, vi } from "vitest";
import { draftStore, MAX_AGE_MS, MAX_DRAFTS } from "@/components/chat/draft-store";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const stored = (k: string) => {
  const raw = window.localStorage.getItem(k);
  return raw === null ? null : (JSON.parse(raw) as { text: string }).text;
};

describe("draftStore", () => {
  it("round-trips a draft per user and channel in localStorage", () => {
    draftStore.set(1, "c1", "half a thought");
    draftStore.set(1, "c2", "another");
    expect(draftStore.get(1, "c1")).toBe("half a thought");
    expect(draftStore.get(1, "c2")).toBe("another");
    expect(stored("wafflebase:chat-draft:1:c1")).toBe("half a thought");
  });

  it("keeps one user's draft from another signing in to the same browser", () => {
    draftStore.set(1, "c1", "mine");
    expect(draftStore.get(2, "c1")).toBe("");
    expect(draftStore.get(1, "c1")).toBe("mine");
  });

  it("stores nothing while nobody is signed in", () => {
    draftStore.set(undefined, "c1", "x");
    expect(window.localStorage.length).toBe(0);
    expect(draftStore.get(undefined, "c1")).toBe("");
  });

  it("never adopts a draft saved before drafts were keyed by user, and drops it", () => {
    window.sessionStorage.setItem("wafflebase:chat-draft:c1", "whose?");
    expect(draftStore.get(1, "c1")).toBe("");
    draftStore.dropLegacy("c1");
    expect(window.sessionStorage.getItem("wafflebase:chat-draft:c1")).toBeNull();
  });

  it("reads a draft a tab kept in sessionStorage, and moves it on the next save", () => {
    window.sessionStorage.setItem("wafflebase:chat-draft:1:c1", "from before");
    expect(draftStore.get(1, "c1")).toBe("from before");
    draftStore.set(1, "c1", "from before!");
    expect(window.sessionStorage.getItem("wafflebase:chat-draft:1:c1")).toBeNull();
    expect(stored("wafflebase:chat-draft:1:c1")).toBe("from before!");
  });

  it("clears a draft, and an empty set clears it too", () => {
    draftStore.set(1, "c1", "x");
    draftStore.clear(1, "c1");
    expect(draftStore.get(1, "c1")).toBe("");
    draftStore.set(1, "c1", "y");
    draftStore.set(1, "c1", "");
    expect(window.localStorage.getItem("wafflebase:chat-draft:1:c1")).toBeNull();
  });

  it("ignores a draft past its age, and sweeps it on the next new draft", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    draftStore.set(1, "old", "stale");
    vi.setSystemTime(MAX_AGE_MS + 1);
    expect(draftStore.get(1, "old")).toBe("");
    expect(draftStore.has(1, "old")).toBe(false);
    draftStore.set(1, "new", "fresh");
    expect(window.localStorage.getItem("wafflebase:chat-draft:1:old")).toBeNull();
  });

  it("keeps at most MAX_DRAFTS per user, dropping the oldest", () => {
    vi.useFakeTimers();
    for (let i = 0; i <= MAX_DRAFTS; i++) {
      vi.setSystemTime((i + 1) * 1000);
      draftStore.set(1, `c${i}`, `draft ${i}`);
    }
    draftStore.set(2, "theirs", "kept");
    expect(draftStore.get(1, "c0")).toBe("");
    expect(draftStore.get(1, "c1")).toBe("draft 1");
    expect(draftStore.get(1, `c${MAX_DRAFTS}`)).toBe(`draft ${MAX_DRAFTS}`);
    expect(draftStore.get(2, "theirs")).toBe("kept");
  });

  it("says whether a channel has a draft, and tells subscribers when that flips", () => {
    const listener = vi.fn();
    const off = draftStore.subscribe(listener);
    expect(draftStore.has(1, "c1")).toBe(false);
    draftStore.set(1, "c1", "h");
    expect(draftStore.has(1, "c1")).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    // Typing on changes nothing a pencil shows.
    draftStore.set(1, "c1", "hi");
    expect(listener).toHaveBeenCalledTimes(1);
    draftStore.set(1, "c1", "");
    expect(listener).toHaveBeenCalledTimes(2);
    // Another tab's edit arrives as a storage event.
    window.dispatchEvent(new StorageEvent("storage"));
    expect(listener).toHaveBeenCalledTimes(3);
    off();
    draftStore.set(1, "c1", "x");
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("does not count a blank draft", () => {
    draftStore.set(1, "c1", "   ");
    expect(draftStore.has(1, "c1")).toBe(false);
  });

  it("survives a storage that throws on every access", () => {
    const boom = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(boom);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(boom);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(boom);

    expect(() => draftStore.set(1, "c1", "x")).not.toThrow();
    expect(draftStore.get(1, "c1")).toBe("");
    expect(draftStore.has(1, "c1")).toBe(false);
    expect(() => draftStore.clear(1, "c1")).not.toThrow();
    expect(() => draftStore.dropLegacy("c1")).not.toThrow();
  });
});
