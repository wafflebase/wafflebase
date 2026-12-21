import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchWorkspaces: vi.fn(),
}));
vi.mock("@/api/demo", () => ({ copyDemoDocument: vi.fn() }));
vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchMeOptional: vi.fn().mockResolvedValue(null),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { toast } from "sonner";
import { copyDemoDocument } from "@/api/demo";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { HttpError } from "@/api/http-error";
import { CopyDemoPage } from "../copy-demo-page";

const acme: Workspace = {
  id: "ws-acme",
  name: "Acme",
  slug: "acme",
  createdAt: "2026-01-01T00:00:00.000Z",
  chatEnabled: false,
};
const home: Workspace = {
  id: "ws-home",
  name: "Home",
  slug: "home",
  createdAt: "2026-01-01T00:00:00.000Z",
  chatEnabled: false,
};
const copied = { id: "doc-1", title: "Budget", type: "sheet" };

function renderAt(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/demo/copy" element={<CopyDemoPage />} />
            <Route path="/s/:id" element={<p>sheet editor</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}

afterEach(() => {
  cleanup();
  vi.mocked(fetchWorkspaces).mockReset();
  vi.mocked(copyDemoDocument).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("CopyDemoPage", () => {
  it("waits for a click even with one workspace, then copies once", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([acme]);
    vi.mocked(copyDemoDocument).mockResolvedValue(copied as never);

    renderAt("/demo/copy?token=demo-sheet");

    // A link alone must never copy: the demo is world-editable.
    expect(
      await screen.findByRole("heading", { name: "Copy this demo?" }),
    ).toBeTruthy();
    expect(copyDemoDocument).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Copy to Acme" }));

    expect(await screen.findByText("sheet editor")).toBeTruthy();
    expect(copyDemoDocument).toHaveBeenCalledTimes(1);
    expect(copyDemoDocument).toHaveBeenCalledWith("demo-sheet", "ws-acme");
    expect(toast.success).toHaveBeenCalledWith("Copied to Acme");
  });

  it("asks which workspace when there are several", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([acme, home]);
    vi.mocked(copyDemoDocument).mockResolvedValue(copied as never);

    renderAt("/demo/copy?token=demo-sheet");

    expect(
      await screen.findByRole("heading", { name: "Copy to which workspace?" }),
    ).toBeTruthy();
    expect(copyDemoDocument).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Home" }));

    expect(await screen.findByText("sheet editor")).toBeTruthy();
    expect(copyDemoDocument).toHaveBeenCalledTimes(1);
    expect(copyDemoDocument).toHaveBeenCalledWith("demo-sheet", "ws-home");
    expect(toast.success).toHaveBeenCalledWith("Copied to Home");
  });

  it("explains a link without a token and copies nothing", async () => {
    renderAt("/demo/copy");

    expect(
      await screen.findByRole("heading", { name: "Couldn't copy the demo" }),
    ).toBeTruthy();
    expect(
      screen.getByText("This link doesn't name a demo to copy."),
    ).toBeTruthy();
    expect(fetchWorkspaces).not.toHaveBeenCalled();
    expect(copyDemoDocument).not.toHaveBeenCalled();
  });

  it("explains having no workspace to copy into", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([]);

    renderAt("/demo/copy?token=demo-sheet");

    expect(
      await screen.findByText(
        "You don't have a workspace to copy the demo into yet.",
      ),
    ).toBeTruthy();
    expect(copyDemoDocument).not.toHaveBeenCalled();
  });

  it("shows the server's refusal with a way home", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([acme]);
    vi.mocked(copyDemoDocument).mockRejectedValue(
      new HttpError("Demo not found", 404),
    );

    renderAt("/demo/copy?token=nope");
    await userEvent.click(
      await screen.findByRole("button", { name: "Copy to Acme" }),
    );

    expect(await screen.findByText("Demo not found")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Go to Wafflebase" }),
    ).toHaveAttribute("href", "/");
    await waitFor(() => expect(copyDemoDocument).toHaveBeenCalledTimes(1));
  });

  it("never shows developer text from a failed request", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([acme]);
    vi.mocked(copyDemoDocument).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );

    renderAt("/demo/copy?token=demo-sheet");
    await userEvent.click(
      await screen.findByRole("button", { name: "Copy to Acme" }),
    );

    expect(await screen.findByText(/couldn't copy the demo\./)).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });
});
