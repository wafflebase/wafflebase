import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import ConsentPage from "@/app/oauth/consent-page";
import { HttpError } from "@/api/http-error";
import {
  fetchAuthorizeRequest,
  submitAuthorizeDecision,
  type OAuthAuthorizeRequest,
} from "@/api/oauth";

vi.mock("@/api/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/oauth")>()),
  fetchAuthorizeRequest: vi.fn(),
  submitAuthorizeDecision: vi.fn(),
}));

const REQUEST: OAuthAuthorizeRequest = {
  id: "req-1",
  client: {
    id: "client-1",
    name: "Muse",
    uri: "https://muse.example/about",
    logoUri: null,
    redirectHost: "muse.example",
    loopbackOnly: false,
  },
  requestedScopes: ["read", "write"],
  workspaces: [
    { id: "ws-1", name: "Acme" },
    { id: "ws-2", name: "Side project" },
  ],
  expiresAt: "2026-12-14T00:10:00.000Z",
};

function renderAt(path = "/oauth/consent?request=req-1") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <ConsentPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ConsentPage", () => {
  const assign = vi.fn();
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchAuthorizeRequest).mockResolvedValue(REQUEST);
    vi.mocked(submitAuthorizeDecision).mockResolvedValue({
      redirectUrl: "https://muse.example/cb?code=abc&state=xyz",
    });
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("shows the client, its redirect host and the first workspace", async () => {
    renderAt();
    expect(
      await screen.findByRole("heading", {
        name: "Muse wants to access your Wafflebase",
      }),
    ).toBeTruthy();
    expect(fetchAuthorizeRequest).toHaveBeenCalledWith("req-1");
    expect(screen.getByTestId("redirect-host").textContent).toBe(
      "muse.example",
    );
    expect(screen.getByRole("link", { name: "muse.example" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Workspace" }).textContent).toBe(
      "Acme",
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("defaults to read only and offers write when it was requested", async () => {
    renderAt();
    const read = await screen.findByRole("radio", { name: /Read only/ });
    const write = screen.getByRole("radio", { name: /Read and write/ });
    expect(read.getAttribute("aria-checked")).toBe("true");
    expect(write.getAttribute("aria-checked")).toBe("false");
  });

  it("hides the write option when only read was requested", async () => {
    vi.mocked(fetchAuthorizeRequest).mockResolvedValue({
      ...REQUEST,
      requestedScopes: ["read"],
    });
    renderAt();
    expect(await screen.findByRole("radio", { name: /Read only/ })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Read and write/ })).toBeNull();
  });

  it("approves read only by default and follows the redirect", async () => {
    renderAt();
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://muse.example/cb?code=abc&state=xyz",
      ),
    );
    expect(submitAuthorizeDecision).toHaveBeenCalledWith({
      requestId: "req-1",
      approve: true,
      workspaceId: "ws-1",
      scopes: ["read"],
    });
  });

  it("approves read and write when chosen", async () => {
    renderAt();
    await userEvent.click(
      await screen.findByRole("radio", { name: /Read and write/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(submitAuthorizeDecision).toHaveBeenCalledWith({
      requestId: "req-1",
      approve: true,
      workspaceId: "ws-1",
      scopes: ["read", "write"],
    });
  });

  it("denies and follows the error redirect", async () => {
    vi.mocked(submitAuthorizeDecision).mockResolvedValue({
      redirectUrl: "https://muse.example/cb?error=access_denied",
    });
    renderAt();
    await userEvent.click(await screen.findByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://muse.example/cb?error=access_denied",
      ),
    );
    expect(submitAuthorizeDecision).toHaveBeenCalledWith({
      requestId: "req-1",
      approve: false,
    });
  });

  it("warns when the app only redirects to this computer", async () => {
    vi.mocked(fetchAuthorizeRequest).mockResolvedValue({
      ...REQUEST,
      client: { ...REQUEST.client, redirectHost: "127.0.0.1", loopbackOnly: true },
    });
    renderAt();
    const note = await screen.findByRole("note");
    expect(note.textContent).toMatch(/runs on your computer/);
  });

  it("explains an expired or unknown request", async () => {
    vi.mocked(fetchAuthorizeRequest).mockRejectedValue(
      new HttpError("Not found", 404),
    );
    renderAt();
    expect(
      await screen.findByRole("heading", { name: "This request has expired" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("treats a missing request id as expired without fetching", async () => {
    renderAt("/oauth/consent");
    expect(
      await screen.findByRole("heading", { name: "This request has expired" }),
    ).toBeTruthy();
    expect(fetchAuthorizeRequest).not.toHaveBeenCalled();
  });

  it("offers a retry when the server can't be reached", async () => {
    vi.mocked(fetchAuthorizeRequest).mockRejectedValueOnce(new Error("offline"));
    renderAt();
    await userEvent.click(
      await screen.findByRole("button", { name: "Try again" }),
    );
    expect(
      await screen.findByRole("button", { name: "Approve" }),
    ).toBeTruthy();
  });

  it("refuses to render the decision inside a frame", async () => {
    const top = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      configurable: true,
      get: () => ({}),
    });
    try {
      renderAt();
      expect(
        await screen.findByRole("heading", { name: "Open this page directly" }),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(fetchAuthorizeRequest).not.toHaveBeenCalled();
    } finally {
      if (top) Object.defineProperty(window, "top", top);
    }
  });
});
