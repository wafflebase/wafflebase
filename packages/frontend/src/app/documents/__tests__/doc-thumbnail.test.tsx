import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const backfill = vi.hoisted(() => vi.fn(() => Promise.resolve(null)));
const bind = vi.hoisted(() => vi.fn());
vi.mock("@/lib/document-thumbnail", () => ({
  backfillBlobThumbnail: backfill,
  bindThumbnailQueryClient: bind,
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocThumbnail, IMAGE_RETRY_MS } from "../doc-thumbnail";
import type { Document } from "@/types/documents";

// A real ThumbHash (a flat light-grey 4×4 image), base64.
const HASH = "MQiCBQAMaEN/eIU4SAAAAAAASBCJiIQIFQ==";

function doc(over: Partial<Document> = {}): Document {
  return {
    id: "d1",
    title: "Photo",
    type: "image",
    description: "",
    workspaceId: "ws-1",
    createdAt: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

// jsdom has no IntersectionObserver. This one records its callbacks so a
// test can scroll the thumbnail "into view" on demand.
let observers: Array<(entries: Array<{ isIntersecting: boolean }>) => void>;
const saved = globalThis.IntersectionObserver;

beforeEach(() => {
  observers = [];
  backfill.mockClear();
  globalThis.IntersectionObserver = class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      observers.push(cb);
    }
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
});
afterEach(() => {
  globalThis.IntersectionObserver = saved;
});

function scrollIntoView() {
  act(() => {
    for (const cb of observers) cb([{ isIntersecting: true }]);
  });
}

describe("DocThumbnail", () => {
  it("is a plain lazy <img> on the versioned thumbnail URL", () => {
    render(
      <DocThumbnail
        doc={doc({ thumbnailVersion: "2026-11-02T00:00:00.000Z" })}
        size="lg"
      />,
    );
    const img = screen.getByTestId("doc-thumbnail-img");
    const src = img.getAttribute("src")!;
    expect(src).toContain("/documents/d1/thumbnail?");
    expect(src).toContain("size=lg");
    expect(src).toContain("v=2026-11-02T00%3A00%3A00.000Z");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("decoding")).toBe("async");
  });

  it("carries a share token for an anonymous viewer", () => {
    render(
      <DocThumbnail
        doc={doc({ thumbnailVersion: "v1" })}
        size="sm"
        token="tok"
      />,
    );
    expect(
      screen.getByTestId("doc-thumbnail-img").getAttribute("src"),
    ).toContain("token=tok");
  });

  it("paints the ThumbHash underneath while the image loads", () => {
    render(
      <DocThumbnail
        doc={doc({ thumbnailVersion: "v1", thumbnailHash: HASH })}
        size="lg"
      />,
    );
    const box = screen.getByTestId("doc-thumbnail-img").parentElement!;
    expect(box.style.backgroundImage).toContain("data:image/png;base64,");
  });

  it("ignores a malformed hash", () => {
    render(
      <DocThumbnail
        doc={doc({ thumbnailVersion: "v1", thumbnailHash: "%%%" })}
        size="lg"
      />,
    );
    const box = screen.getByTestId("doc-thumbnail-img").parentElement!;
    expect(box.style.backgroundImage).toBe("");
  });

  it("drops the ThumbHash once the image has loaded", () => {
    render(
      <DocThumbnail
        doc={doc({ type: "pdf", thumbnailVersion: "v1", thumbnailHash: HASH })}
        size="lg"
      />,
    );
    const img = screen.getByTestId("doc-thumbnail-img");
    fireEvent.load(img);
    expect(img.parentElement!.style.backgroundImage).toBe("");
  });

  it("retries a failed image once before falling back to the icon", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <DocThumbnail doc={doc({ thumbnailVersion: "v1" })} size="sm" />,
      );
      fireEvent.error(screen.getByTestId("doc-thumbnail-img"));
      // Still the image: the first failure may be an expiring session.
      expect(
        screen.getByTestId("doc-thumbnail-img").getAttribute("src"),
      ).not.toContain("r=1");
      act(() => {
        vi.advanceTimersByTime(IMAGE_RETRY_MS);
      });
      const retried = screen.getByTestId("doc-thumbnail-img");
      expect(retried.getAttribute("src")).toContain("&r=1");
      fireEvent.error(retried);
      expect(screen.queryByTestId("doc-thumbnail-img")).toBeNull();
      expect(container.querySelector("svg")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the type icon when the image fails, until a new version", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <DocThumbnail doc={doc({ thumbnailVersion: "v1" })} size="sm" />,
    );
    fireEvent.error(screen.getByTestId("doc-thumbnail-img"));
    act(() => {
      vi.advanceTimersByTime(IMAGE_RETRY_MS);
    });
    fireEvent.error(screen.getByTestId("doc-thumbnail-img"));
    vi.useRealTimers();
    expect(screen.queryByTestId("doc-thumbnail-img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();

    rerender(<DocThumbnail doc={doc({ thumbnailVersion: "v2" })} size="sm" />);
    expect(screen.getByTestId("doc-thumbnail-img")).toBeTruthy();
  });

  it("shows the type icon for a document with no thumbnail", () => {
    const { container } = render(
      <DocThumbnail doc={doc({ type: "sheet" })} size="lg" />,
    );
    expect(screen.queryByTestId("doc-thumbnail-img")).toBeNull();
    expect(container.querySelector("svg.text-type-sheet")).not.toBeNull();
  });

  it("backfills a visible image the viewer may edit, once", async () => {
    render(<DocThumbnail doc={doc()} size="sm" backfill />);
    expect(backfill).not.toHaveBeenCalled();

    scrollIntoView();
    await waitFor(() => expect(backfill).toHaveBeenCalledTimes(1));
    expect(observers).toHaveLength(1);
  });

  it("cancels the backfill when the thumbnail leaves the screen", async () => {
    render(<DocThumbnail doc={doc()} size="sm" backfill />);
    scrollIntoView();
    await waitFor(() => expect(backfill).toHaveBeenCalledTimes(1));
    const signal = (backfill.mock.calls[0] as unknown[])[1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    act(() => {
      for (const cb of observers) cb([{ isIntersecting: false }]);
    });
    expect(signal.aborted).toBe(true);
    // Back in view: asked afresh.
    scrollIntoView();
    await waitFor(() => expect(backfill).toHaveBeenCalledTimes(2));
  });

  it("keeps the backfill running across a poll's fresh doc object", async () => {
    const { rerender } = render(<DocThumbnail doc={doc()} size="sm" backfill />);
    scrollIntoView();
    await waitFor(() => expect(backfill).toHaveBeenCalledTimes(1));
    const signal = (backfill.mock.calls[0] as unknown[])[1] as AbortSignal;
    rerender(<DocThumbnail doc={doc()} size="sm" backfill />);
    expect(signal.aborted).toBe(false);
    expect(observers).toHaveLength(1);
  });

  it("binds the query client so the backfilled version patches cached lists", async () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <DocThumbnail doc={doc()} size="sm" backfill />
      </QueryClientProvider>,
    );
    scrollIntoView();
    await waitFor(() => expect(backfill).toHaveBeenCalledTimes(1));
    expect(bind).toHaveBeenCalledWith(client);
  });

  it("never backfills for a share-link viewer, a stored thumbnail, or a non-blob type", () => {
    render(<DocThumbnail doc={doc()} size="sm" token="share-token" />);
    render(
      <DocThumbnail doc={doc({ thumbnailVersion: "v1" })} size="sm" backfill />,
    );
    render(<DocThumbnail doc={doc({ type: "doc" })} size="sm" backfill />);
    // None of them even watch for visibility.
    expect(observers).toHaveLength(0);
  });

  it("backfills by default for any member, manager or not", async () => {
    // The upload's gate is workspace membership, so every list surface
    // (rows, grid, Recents) offers the same thing without passing a flag.
    render(
      <DocThumbnail doc={doc({ type: "pdf", canManage: false })} size="lg" />,
    );
    scrollIntoView();
    await waitFor(() => expect(backfill).toHaveBeenCalledTimes(1));
  });
});
