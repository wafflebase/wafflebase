import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const captureThumbnailCanvas =
  vi.fn<(id: string) => Promise<HTMLCanvasElement | null>>();
const makeRenditions = vi.fn<(source: unknown) => Promise<unknown>>();
const publishRenditions =
  vi.fn<(id: string, renditions: unknown) => Promise<unknown>>();

vi.mock("@/lib/thumbnail-capture", () => ({
  captureThumbnailCanvas: (id: string) => captureThumbnailCanvas(id),
}));
vi.mock("@/lib/document-thumbnail", () => ({
  makeRenditions: (source: unknown) => makeRenditions(source),
  publishRenditions: (id: string, renditions: unknown) =>
    publishRenditions(id, renditions),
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

/** A rendition whose bytes are named by `tag`, for `digest` to read. */
function blob(tag: string): Blob {
  return Object.assign(new Blob([tag], { type: "image/webp" }), { tag });
}

/** A capture result whose `sm` rendition is named by `tag`. */
function renditions(tag: string) {
  return { sm: blob(tag), lg: blob(`${tag}-lg`), hash: "h" };
}

/** Lets queued promise callbacks run under fake timers. */
async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  // Only the idle timer is faked: SubtleCrypto and Blob reads in the real
  // digest resolve through the event loop.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const canvas = document.createElement("canvas");
  captureThumbnailCanvas.mockReset().mockResolvedValue(canvas);
  makeRenditions.mockReset().mockResolvedValue(renditions("a"));
  publishRenditions.mockReset().mockResolvedValue({ thumbnailVersion: "v" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createAutoCapture", () => {
  function setup(overrides: Partial<AutoCaptureDeps> = {}) {
    const deps: AutoCaptureDeps = {
      capture: vi.fn().mockResolvedValue(renditions("a")),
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
    expect(deps.publish).toHaveBeenCalledWith("doc-1", renditions("a"));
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
        .mockResolvedValueOnce(renditions("a"))
        .mockResolvedValueOnce(renditions("b")),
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

  it("keeps the edit pending when the upload fails", async () => {
    const { deps, capture } = setup({
      publish: vi.fn().mockResolvedValueOnce(null).mockResolvedValue({}),
    });
    capture.noteChange();
    await capture.flush();
    // No new edit: the failed one is still owed, so the next trigger (here
    // the editor closing) retries it.
    await capture.dispose();
    expect(deps.publish).toHaveBeenCalledTimes(2);
    // ...and once it lands, nothing more is owed.
    await capture.flush();
    expect(deps.capture).toHaveBeenCalledTimes(2);
  });

  it("does not retry a failed upload on its own", async () => {
    const { deps, capture } = setup({
      publish: vi.fn().mockResolvedValue(null),
    });
    capture.noteChange();
    vi.advanceTimersByTime(CAPTURE_IDLE_MS);
    await settle();
    expect(deps.publish).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CAPTURE_IDLE_MS * 10);
    await settle();
    expect(deps.publish).toHaveBeenCalledTimes(1);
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
    expect(captureThumbnailCanvas).not.toHaveBeenCalled();

    act(() => emit("local-change"));
    vi.advanceTimersByTime(CAPTURE_IDLE_MS);
    expect(captureThumbnailCanvas).toHaveBeenCalledWith("doc-1");
    await vi.waitFor(() => expect(publishRenditions).toHaveBeenCalledTimes(1));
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
    expect(captureThumbnailCanvas).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(publishRenditions).toHaveBeenCalledTimes(1));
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
    expect(captureThumbnailCanvas).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(publishRenditions).toHaveBeenCalledTimes(1));
  });

  it("makes the renditions from the editor's canvas, not a re-decoded encode", async () => {
    const { doc, emit } = feed();
    const canvas = document.createElement("canvas");
    captureThumbnailCanvas.mockResolvedValue(canvas);
    const { unmount } = renderHook(
      () => useThumbnailAutoCapture("doc-1", { doc, enabled: true }),
      { wrapper: wrapper({ id: 1 }) },
    );
    await signIn();
    act(() => emit("local-change"));
    unmount();
    await vi.waitFor(() =>
      expect(publishRenditions).toHaveBeenCalledWith("doc-1", renditions("a")),
    );
    expect(makeRenditions).toHaveBeenCalledWith(canvas);
  });

  it.each([
    ["takes the picture of edits made before it was known to be allowed", true, 1],
    ["drops them when it turns out not to be", false, 0],
  ])("%s", async (_name, allowed, calls) => {
    const { doc, emit } = feed();
    const { rerender, unmount } = renderHook(
      (props: { enabled: boolean; hold: boolean }) =>
        useThumbnailAutoCapture("doc-1", { doc, ...props }),
      { wrapper: wrapper({ id: 1 }), initialProps: { enabled: true, hold: true } },
    );
    await signIn();
    act(() => emit("local-change"));
    vi.advanceTimersByTime(CAPTURE_IDLE_MS);
    expect(captureThumbnailCanvas).not.toHaveBeenCalled();
    rerender({ enabled: allowed, hold: false });
    vi.advanceTimersByTime(CAPTURE_IDLE_MS);
    expect(captureThumbnailCanvas).toHaveBeenCalledTimes(calls);
    unmount();
    expect(captureThumbnailCanvas).toHaveBeenCalledTimes(calls);
  });

  it("takes none when the editor closes before it is known", async () => {
    const { doc, emit } = feed();
    const { unmount } = renderHook(
      () => useThumbnailAutoCapture("doc-1", { doc, enabled: true, hold: true }),
      { wrapper: wrapper({ id: 1 }) },
    );
    await signIn();
    act(() => emit("local-change"));
    unmount();
    expect(captureThumbnailCanvas).not.toHaveBeenCalled();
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
    expect(captureThumbnailCanvas).not.toHaveBeenCalled();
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
    expect(captureThumbnailCanvas).not.toHaveBeenCalled();
  });
});
