import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const captureThumbnail = vi.fn<(id: string) => Promise<Blob | null>>();
const publishThumbnail = vi.fn<(id: string, blob: Blob) => Promise<unknown>>();

vi.mock("@/lib/thumbnail-capture", () => ({
  captureThumbnail: (id: string) => captureThumbnail(id),
}));
vi.mock("@/lib/document-thumbnail", () => ({
  publishThumbnail: (id: string, blob: Blob) => publishThumbnail(id, blob),
  bindThumbnailQueryClient: () => {},
}));
vi.mock("@/api/auth", () => ({ fetchMeOptional: vi.fn() }));

import {
  CAPTURE_IDLE_MS,
  createAutoCapture,
  useThumbnailAutoCapture,
  type AutoCaptureDeps,
  type ChangeFeed,
} from "./use-thumbnail-auto-capture";

/** A capture result whose bytes are named by `tag`, for `digest` to read. */
function blob(tag: string): Blob {
  return Object.assign(new Blob([tag], { type: "image/webp" }), { tag });
}

/** Lets queued promise callbacks run under fake timers. */
async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  // Only the idle timer is faked: SubtleCrypto and Blob reads in the real
  // digest resolve through the event loop.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  captureThumbnail.mockReset().mockResolvedValue(blob("a"));
  publishThumbnail.mockReset().mockResolvedValue({ thumbnailVersion: "v" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createAutoCapture", () => {
  function setup(overrides: Partial<AutoCaptureDeps> = {}) {
    const deps: AutoCaptureDeps = {
      capture: vi.fn().mockResolvedValue(blob("a")),
      publish: vi.fn().mockResolvedValue({ thumbnailVersion: "v" }),
      digest: vi.fn(async (b: Blob) => (b as Blob & { tag: string }).tag),
      ...overrides,
    };
    return { deps, capture: createAutoCapture("doc-1", deps) };
  }

  it("captures nothing until the document is edited", async () => {
    const { deps, capture } = setup();
    vi.advanceTimersByTime(CAPTURE_IDLE_MS * 3);
    await capture.flush();
    await capture.dispose();
    expect(deps.capture).not.toHaveBeenCalled();
  });

  it("publishes once the edits have been idle for the delay", async () => {
    const { deps, capture } = setup();
    capture.noteChange();
    vi.advanceTimersByTime(CAPTURE_IDLE_MS - 1);
    capture.noteChange(); // restarts the idle timer
    vi.advanceTimersByTime(CAPTURE_IDLE_MS - 1);
    expect(deps.capture).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await settle();
    expect(deps.capture).toHaveBeenCalledTimes(1);
    expect(deps.publish).toHaveBeenCalledWith("doc-1", expect.any(Blob));
  });

  it("starts the closing capture synchronously, before teardown", () => {
    const { deps, capture } = setup();
    capture.noteChange();
    void capture.dispose();
    expect(deps.capture).toHaveBeenCalledTimes(1);
  });

  it("skips a picture identical to the last one published", async () => {
    const { deps, capture } = setup();
    capture.noteChange();
    await capture.flush();
    capture.noteChange();
    await capture.flush();
    expect(deps.capture).toHaveBeenCalledTimes(2);
    expect(deps.publish).toHaveBeenCalledTimes(1);
  });

  it("publishes again when the picture changed", async () => {
    const { deps, capture } = setup({
      capture: vi
        .fn()
        .mockResolvedValueOnce(blob("a"))
        .mockResolvedValueOnce(blob("b")),
    });
    capture.noteChange();
    await capture.flush();
    capture.noteChange();
    await capture.flush();
    expect(deps.publish).toHaveBeenCalledTimes(2);
  });

  it("does not remember a failed publish as published", async () => {
    const { deps, capture } = setup({
      publish: vi.fn().mockResolvedValueOnce(null).mockResolvedValue({}),
    });
    capture.noteChange();
    await capture.flush();
    capture.noteChange();
    await capture.flush();
    expect(deps.publish).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the editor has no picture to give", async () => {
    const { deps, capture } = setup({
      capture: vi.fn().mockResolvedValue(null),
    });
    capture.noteChange();
    await capture.flush();
    expect(deps.publish).not.toHaveBeenCalled();
  });
});

describe("useThumbnailAutoCapture", () => {
  function feed() {
    let listener: ((event: { type: string }) => void) | null = null;
    const doc: ChangeFeed = {
      subscribe: (next) => {
        listener = next;
        return () => {
          listener = null;
        };
      },
    };
    return { doc, emit: (type: string) => listener?.({ type }) };
  }

  /** Lets the hook's session lookup resolve. */
  const signIn = () => act(async () => {});

  function wrapper(me: unknown) {
    const client = new QueryClient();
    client.setQueryData(["me"], me);
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  it("captures after local edits go idle, and ignores remote ones", async () => {
    const { doc, emit } = feed();
    renderHook(() => useThumbnailAutoCapture("doc-1", { doc, enabled: true }), {
      wrapper: wrapper({ id: 1 }),
    });
    await signIn();
    act(() => emit("remote-change"));
    vi.advanceTimersByTime(CAPTURE_IDLE_MS);
    expect(captureThumbnail).not.toHaveBeenCalled();

    act(() => emit("local-change"));
    vi.advanceTimersByTime(CAPTURE_IDLE_MS);
    expect(captureThumbnail).toHaveBeenCalledWith("doc-1");
    await vi.waitFor(() => expect(publishThumbnail).toHaveBeenCalledTimes(1));
  });

  it("captures when the tab is hidden", async () => {
    const { doc, emit } = feed();
    renderHook(() => useThumbnailAutoCapture("doc-1", { doc, enabled: true }), {
      wrapper: wrapper({ id: 1 }),
    });
    await signIn();
    act(() => emit("local-change"));
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockRestore();
    expect(captureThumbnail).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(publishThumbnail).toHaveBeenCalledTimes(1));
  });

  it("captures on unmount after an edit", async () => {
    const { doc, emit } = feed();
    const { unmount } = renderHook(
      () => useThumbnailAutoCapture("doc-1", { doc, enabled: true }),
      { wrapper: wrapper({ id: 1 }) },
    );
    await signIn();
    act(() => emit("local-change"));
    unmount();
    expect(captureThumbnail).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(publishThumbnail).toHaveBeenCalledTimes(1));
  });

  it("stays off for a read-only viewer", async () => {
    const { doc, emit } = feed();
    const { unmount } = renderHook(
      () => useThumbnailAutoCapture("doc-1", { doc, enabled: false }),
      { wrapper: wrapper({ id: 1 }) },
    );
    await signIn();
    act(() => emit("local-change"));
    unmount();
    expect(captureThumbnail).not.toHaveBeenCalled();
  });

  it("stays off for an anonymous share-link visitor", async () => {
    const { doc, emit } = feed();
    const { unmount } = renderHook(
      () => useThumbnailAutoCapture("doc-1", { doc, enabled: true }),
      { wrapper: wrapper(null) },
    );
    await signIn();
    act(() => emit("local-change"));
    unmount();
    expect(captureThumbnail).not.toHaveBeenCalled();
  });
});
