import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  acceptInvite: vi.fn(),
  fetchWorkspaces: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchMeOptional: vi.fn().mockResolvedValue(null),
}));

import { acceptInvite } from "@/api/workspaces";
import { HttpError } from "@/api/http-error";
import InviteAccept from "../invite-accept";

function renderAt(token: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/invite/${token}`]}>
        <Routes>
          <Route path="/invite/:token" element={<InviteAccept />} />
          <Route path="/w/:id" element={<p>workspace home</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.mocked(acceptInvite).mockReset();
});

describe("InviteAccept", () => {
  it("opens the workspace once the invite is accepted", async () => {
    vi.mocked(acceptInvite).mockResolvedValue({ workspaceId: "acme" });
    renderAt("tok");
    expect(screen.getByRole("status")).toBeTruthy();
    expect(await screen.findByText("workspace home")).toBeTruthy();
  });

  it("shows the server's refusal on a brand page with a way out", async () => {
    vi.mocked(acceptInvite).mockRejectedValue(
      new HttpError("Invite has expired", 410),
    );
    renderAt("tok");
    expect(
      await screen.findByRole("heading", { name: "This invite can't be used" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Invite has expired. Ask whoever invited you for a new link.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Go to Wafflebase" }),
    ).toHaveAttribute("href", "/");
  });

  it("never shows developer text from a failed request", async () => {
    vi.mocked(acceptInvite).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    renderAt("tok");
    expect(
      await screen.findByText(/couldn't be reached/),
    ).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });
});
