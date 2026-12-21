import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { PresenceLocation } from "@/api/chat-live";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ProfileCard } from "@/components/chat/profile-card";
import { personLocationKeys } from "@/components/chat/use-person-location";
import { __resetPresenceStore } from "@/components/chat/use-presence";

/*
 * "Message" in a person's card opens the DM in the editor's chat panel. The
 * sidebar's Online list opens the card while the panel is closed, so the
 * button must open the panel, not only pick its channel. The card's "In"
 * row says where the person is (docs/design/chat-presence.md § Where a
 * person is).
 */

const DOC = "0b6c1f7e-1111-4222-8333-944445555666";
const OTHER = "0b6c1f7e-aaaa-4bbb-8ccc-9ddddeeeefff";

vi.mock("@/api/chat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chat")>();
  return { ...actual, openDm: vi.fn(async () => ({ id: "dm-1" })) };
});
vi.mock("@/api/workspaces", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/workspaces")>();
  return {
    ...actual,
    fetchWorkspace: vi.fn(async () => ({
      members: [
        {
          role: "member",
          user: { id: 2, username: "Ana", email: "ana@team.dev", photo: null },
        },
      ],
    })),
  };
});
vi.mock("@/api/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/auth")>();
  return { ...actual, fetchMe: vi.fn(async () => ({ id: 1 })) };
});

const fetchPresenceSpy = vi.fn();
const fetchLocationSpy = vi.fn();
vi.mock("@/api/chat-live", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chat-live")>();
  return {
    ...actual,
    fetchPresence: (w: string) => fetchPresenceSpy(w),
    fetchLocation: (w: string, u: number) => fetchLocationSpy(w, u),
  };
});

afterEach(() => {
  __resetPresenceStore();
  vi.clearAllMocks();
});

function renderCard({
  path = "/w/ws1/documents",
  state = "active" as "active" | "away" | "offline",
  location = null as PresenceLocation | null,
  userId = 2,
  kind,
}: {
  path?: string;
  state?: "active" | "away" | "offline";
  location?: PresenceLocation | null;
  userId?: number;
  kind?: "person" | "bot";
} = {}) {
  fetchPresenceSpy.mockResolvedValue(
    state === "offline" ? [] : [{ userId, state }],
  );
  fetchLocationSpy.mockResolvedValue(location);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["workspaces"], [{ id: "ws1", chatEnabled: true }]);
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ChatPanelProvider
          workspaceId="ws1"
          open={false}
          onOpenChange={onOpenChange}
        >
          <Routes>
            <Route
              path="*"
              element={
                <ProfileCard
                  workspaceId="ws1"
                  user={{ id: userId, username: "Ana", photo: null, kind }}
                  me={1}
                >
                  <button type="button">Ana</button>
                </ProfileCard>
              }
            />
          </Routes>
        </ChatPanelProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Ana" }));
  return { client, onOpenChange };
}

describe("ProfileCard", () => {
  it("opens a closed editor chat panel on Message", async () => {
    const { onOpenChange } = renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Message" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(true));
  });

  it("shows the email as text, with no Copy email", async () => {
    renderCard();
    expect(await screen.findByText("ana@team.dev")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /copy email/i })).toBeNull();
  });
});

describe("ProfileCard location", () => {
  it("links the document the person is in, and closes on open", async () => {
    renderCard({
      location: { kind: "document", id: DOC, type: "doc", title: "Q4 budget" },
    });
    const link = await screen.findByRole("link", {
      name: "In · Q4 budget, open where Ana is",
    });
    expect(link).toHaveAttribute("href", `/d/${DOC}`);
    expect(link).toHaveTextContent("In · Q4 budget");
    expect(fetchLocationSpy).toHaveBeenCalledWith("ws1", 2);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(link);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("routes each type the way the documents list does", async () => {
    renderCard({
      location: { kind: "document", id: DOC, type: "pdf", title: "Spec" },
    });
    expect(
      await screen.findByRole("link", { name: "In · Spec, open where Ana is" }),
    ).toHaveAttribute("href", `/f/${DOC}`);
  });

  it("says 'In · This document' when the reader is on it", async () => {
    renderCard({
      path: `/s/${DOC}`,
      location: { kind: "document", id: DOC, type: "sheet", title: "Q4" },
    });
    expect(
      await screen.findByText(
        (_, el) =>
          el?.tagName === "P" && el.textContent === "In · This document",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("still links another document while the reader is on one", async () => {
    renderCard({
      path: `/s/${OTHER}`,
      location: { kind: "document", id: DOC, type: "sheet", title: "Q4" },
    });
    expect(
      await screen.findByRole("link", { name: "In · Q4, open where Ana is" }),
    ).toHaveAttribute("href", `/s/${DOC}`);
  });

  it("words a person outside any document", async () => {
    renderCard({ location: { kind: "none" } });
    expect(await screen.findByText("Not in a document")).toBeInTheDocument();
  });

  it("words a document the reader cannot open, without its title", async () => {
    renderCard({ state: "away", location: { kind: "restricted" } });
    expect(
      await screen.findByText("In a document you can't open"),
    ).toBeInTheDocument();
  });

  it("shows nothing for a null location", async () => {
    renderCard({ location: null });
    await waitFor(() => expect(fetchLocationSpy).toHaveBeenCalled());
    await screen.findByText("ana@team.dev");
    expect(screen.queryByText(/document/)).toBeNull();
  });

  it("does not ask for an offline person", async () => {
    renderCard({ state: "offline" });
    await screen.findByText("ana@team.dev");
    await act(async () => {});
    expect(fetchLocationSpy).not.toHaveBeenCalled();
  });

  it("does not ask for a bot", async () => {
    renderCard({ kind: "bot" });
    await screen.findByText("Bot");
    await act(async () => {});
    expect(fetchLocationSpy).not.toHaveBeenCalled();
  });

  it("does not ask for the reader's own card", async () => {
    renderCard({ userId: 1 });
    await act(async () => {});
    expect(fetchLocationSpy).not.toHaveBeenCalled();
  });

  it("follows the person while the card is open", async () => {
    const { client } = renderCard({ location: { kind: "none" } });
    await screen.findByText("Not in a document");
    fetchLocationSpy.mockResolvedValue({
      kind: "document",
      id: DOC,
      type: "note",
      title: "Standup",
    });
    await act(() =>
      client.invalidateQueries({ queryKey: personLocationKeys.person(2) }),
    );
    expect(
      await screen.findByRole("link", { name: "In · Standup, open where Ana is" }),
    ).toHaveAttribute("href", `/n/${DOC}`);
  });
});
