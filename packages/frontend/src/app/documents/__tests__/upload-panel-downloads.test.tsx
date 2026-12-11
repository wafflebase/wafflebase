import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const fetchWithAuth = vi.hoisted(() => vi.fn());
vi.mock("@/api/auth", () => ({ fetchWithAuth }));

import * as uploads from "@/app/documents/upload-queue";
import * as q from "@/app/documents/download-queue";
import { UploadPanel } from "@/app/documents/upload-panel";

type Marked = { __WAFFLEBASE_DESKTOP__?: unknown };

/** A response that stays open after its first chunk, so a row stays in flight. */
function openResponse(first: number, length: number): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(first));
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(length),
    },
  });
}

const okResponse = () =>
  new Response(new Uint8Array(1), {
    headers: { "Content-Type": "application/pdf" },
  });

const renderPanel = () =>
  render(
    <MemoryRouter>
      <UploadPanel />
    </MemoryRouter>,
  );

beforeEach(() => {
  uploads.__resetForTest();
  q.__resetForTest();
  fetchWithAuth.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:test/1") as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as Marked).__WAFFLEBASE_DESKTOP__;
});

describe("UploadPanel — downloads", () => {
  it("shows which file of the batch is in hand and each row's bytes", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = { platform: "macos" };
    fetchWithAuth
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(openResponse(2048, 4096));
    renderPanel();

    act(() => {
      void q.downloadDocuments([
        { id: "a", title: "a.pdf" },
        { id: "b", title: "b.pdf" },
      ]);
    });

    // The byte count lands on the next throttled progress flush.
    expect(await screen.findByText("2.0 KB of 4.0 KB")).toBeTruthy();
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(screen.getByText("Downloading 1 file…")).toBeTruthy();
    expect(
      screen.getByRole("progressbar", { name: "Downloading b.pdf" })
        .getAttribute("aria-valuenow"),
    ).toBe("50");
  });

  it("says where a shell-confirmed file landed", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = {
      platform: "macos",
      downloadEvents: true,
    };
    fetchWithAuth.mockResolvedValueOnce(okResponse());
    renderPanel();

    await act(async () => {
      const done = q.downloadDocuments([{ id: "a", title: "a.pdf" }]);
      await vi.waitFor(() =>
        expect(q.getSnapshot()[0].status).toBe("saving"),
      );
      window.dispatchEvent(
        new CustomEvent(q.SHELL_DOWNLOAD_EVENT, {
          detail: { url: "blob:test/1", success: true },
        }),
      );
      await done;
    });

    expect(screen.getByText("Downloads")).toBeTruthy();
    expect(screen.getByText("Saved to Downloads")).toBeTruthy();
  });

  it("shows a failed row's reason with a retry that re-runs it", async () => {
    fetchWithAuth.mockResolvedValueOnce(new Response("", { status: 403 }));
    renderPanel();
    await act(() => q.downloadDocuments([{ id: "a", title: "a.pdf" }]));

    expect(
      screen.getByText("You no longer have access to this file."),
    ).toBeTruthy();

    fetchWithAuth.mockResolvedValueOnce(okResponse());
    await userEvent.click(
      screen.getByRole("button", { name: "Retry downloading a.pdf" }),
    );
    await vi.waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
  });
});
