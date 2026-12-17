import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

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
  setLocale(DEFAULT_LOCALE);
});

describe("InviteAccept", () => {
  // Opening the link alone must not enrol anyone: a link is something a
  // stranger can get a signed-in person to open.
  it("joins nothing until the person confirms", async () => {
    renderAt("tok");
    expect(
      await screen.findByRole("heading", { name: "Join this workspace?" }),
    ).toBeTruthy();
    expect(acceptInvite).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Not now" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("opens the workspace once the invite is accepted", async () => {
    vi.mocked(acceptInvite).mockResolvedValue({ workspaceId: "acme" });
    renderAt("tok");
    await userEvent.click(
      screen.getByRole("button", { name: "Join workspace" }),
    );
    expect(acceptInvite).toHaveBeenCalledWith("tok");
    expect(await screen.findByText("workspace home")).toBeTruthy();
  });

  it("shows the server's refusal on a brand page with a way out", async () => {
    vi.mocked(acceptInvite).mockRejectedValue(
      new HttpError("Invite has expired", 410),
    );
    renderAt("tok");
    await userEvent.click(
      screen.getByRole("button", { name: "Join workspace" }),
    );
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
    await userEvent.click(
      screen.getByRole("button", { name: "Join workspace" }),
    );
    expect(
      await screen.findByText(/couldn't be reached/),
    ).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it("asks in Korean when the UI is Korean", async () => {
    setLocale("ko");
    renderAt("tok");
    expect(
      await screen.findByRole("heading", {
        name: "이 워크스페이스에 참여하시겠습니까?",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "워크스페이스 참여" }),
    ).toBeTruthy();
  });
});
