import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { fetchMe } from "@/api/auth";
import { updateOnboardingState } from "@/api/onboarding";
import {
  fetchOnboardingState,
  type OnboardingState,
} from "@/api/onboarding-state";
import { fetchWorkspace } from "@/api/workspaces";
import { SidebarProvider } from "@/components/ui/sidebar";
import { checklistItems } from "./checklist-items";
import { OnboardingCard } from "./onboarding-card";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/api/auth", () => ({ fetchMe: vi.fn() }));
vi.mock("@/api/onboarding", () => ({ updateOnboardingState: vi.fn() }));
vi.mock("@/api/onboarding-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboarding-state")>()),
  fetchOnboardingState: vi.fn(),
}));
vi.mock("@/api/workspaces", () => ({ fetchWorkspace: vi.fn() }));

// jsdom ships no matchMedia; `SidebarProvider` reads it via `useIsMobile()`.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const ME = {
  id: 1,
  authProvider: "github",
  username: "ada",
  email: "ada@example.com",
  photo: "",
};

const FRESH: OnboardingState = {
  useCase: null,
  prompted: false,
  checklistDismissed: false,
  checklist: {
    createdDocument: false,
    invitedTeammate: false,
    sentMessage: false,
    usedTemplate: false,
  },
};

const PROMPTED: OnboardingState = { ...FRESH, prompted: true };

function workspaceWithRole(role: "owner" | "member") {
  return {
    id: "ws-1",
    name: "Ada's Workspace",
    slug: "ada",
    members: [{ id: "m-1", role, user: ME }],
  };
}

function renderCard({
  workspaceSlug = "ada",
  chatEnabled = true,
}: { workspaceSlug?: string | null; chatEnabled?: boolean } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SidebarProvider>
          {/* The footer: the card, then the account row it hands focus to. */}
          <div>
            <OnboardingCard
              workspaceSlug={workspaceSlug ?? undefined}
              chatEnabled={chatEnabled}
            />
            <button type="button" data-sidebar="menu-button">
              Account
            </button>
          </div>
        </SidebarProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("OnboardingCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchMe).mockResolvedValue(ME);
    vi.mocked(fetchWorkspace).mockResolvedValue(
      workspaceWithRole("owner") as never,
    );
  });

  it("asks the use-case question first, team first", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(FRESH);
    renderCard();
    const prompt = await screen.findByRole("region", {
      name: "What will you use Wafflebase for?",
    });
    const chips = within(prompt)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(chips).toEqual([
      "Team project",
      "Class",
      "Personal notes",
      "Other",
      "Skip",
    ]);
  });

  it("turns into the checklist once a use case is picked", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(FRESH);
    vi.mocked(updateOnboardingState).mockResolvedValue({
      ...PROMPTED,
      useCase: "team",
    });
    renderCard();
    await userEvent.click(
      await screen.findByRole("button", { name: "Team project" }),
    );
    expect(updateOnboardingState).toHaveBeenCalledWith({ useCase: "team" });
    expect(
      await screen.findByRole("region", { name: "Get started" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("What will you use Wafflebase for?"),
    ).not.toBeInTheDocument();
    // The chip that had focus is gone; focus lands on the new section.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Get started" })).toHaveFocus(),
    );
  });

  it("gives every control a 44px target on a coarse pointer", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(FRESH);
    renderCard();
    for (const name of ["Team project", "Other", "Skip"]) {
      expect(await screen.findByRole("button", { name })).toHaveClass(
        "pointer-coarse:min-h-11",
      );
    }
  });

  it("skips the question without an answer", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(FRESH);
    vi.mocked(updateOnboardingState).mockResolvedValue(PROMPTED);
    renderCard();
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    expect(updateOnboardingState).toHaveBeenCalledWith({ skipPrompt: true });
    expect(
      await screen.findByRole("region", { name: "Get started" }),
    ).toBeInTheDocument();
  });

  it("hides itself once the checklist is dismissed", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(PROMPTED);
    vi.mocked(updateOnboardingState).mockResolvedValue({
      ...PROMPTED,
      checklistDismissed: true,
    });
    renderCard();
    await userEvent.click(
      await screen.findByRole("button", { name: "Dismiss checklist" }),
    );
    expect(updateOnboardingState).toHaveBeenCalledWith({
      dismissChecklist: true,
    });
    await waitFor(() =>
      expect(screen.queryByTestId("onboarding-card")).not.toBeInTheDocument(),
    );
    // Not dropped to <body>: the account row below the card takes focus.
    expect(screen.getByRole("button", { name: "Account" })).toHaveFocus();
  });

  it("sizes the dismiss button for touch", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(PROMPTED);
    renderCard();
    expect(
      await screen.findByRole("button", { name: "Dismiss checklist" }),
    ).toHaveClass("pointer-coarse:size-11");
  });

  it("renders nothing once answered and dismissed", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue({
      ...PROMPTED,
      checklistDismissed: true,
    });
    renderCard();
    await waitFor(() => expect(fetchOnboardingState).toHaveBeenCalled());
    expect(screen.queryByTestId("onboarding-card")).not.toBeInTheDocument();
  });

  it("renders nothing when the state cannot be loaded", async () => {
    vi.mocked(fetchOnboardingState).mockRejectedValue(new Error("offline"));
    renderCard();
    await waitFor(() => expect(fetchOnboardingState).toHaveBeenCalled());
    expect(screen.queryByTestId("onboarding-card")).not.toBeInTheDocument();
  });

  it("renders nothing outside a workspace", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(PROMPTED);
    renderCard({ workspaceSlug: null });
    await waitFor(() => expect(fetchOnboardingState).toHaveBeenCalled());
    expect(screen.queryByTestId("onboarding-card")).not.toBeInTheDocument();
  });

  it("shows the invite item to the workspace owner", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(PROMPTED);
    renderCard();
    const invite = await screen.findByRole("link", {
      name: /Invite a teammate/,
    });
    expect(invite).toHaveAttribute("href", "/w/ada/settings#members");
    expect(screen.getByText("0 of 4")).toBeInTheDocument();
  });

  it("leaves Send a message out where the workspace has chat off", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue(PROMPTED);
    renderCard({ chatEnabled: false });
    await screen.findByRole("link", { name: /Invite a teammate/ });
    expect(screen.getByText("0 of 3")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Send a message/ }),
    ).not.toBeInTheDocument();
  });

  it("leaves the invite item out for a member", async () => {
    vi.mocked(fetchWorkspace).mockResolvedValue(
      workspaceWithRole("member") as never,
    );
    vi.mocked(fetchOnboardingState).mockResolvedValue(PROMPTED);
    renderCard();
    await waitFor(() => expect(fetchWorkspace).toHaveBeenCalled());
    expect(await screen.findByText("0 of 3")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Invite a teammate/ }),
    ).not.toBeInTheDocument();
  });

  it("counts the done items and marks them", async () => {
    vi.mocked(fetchOnboardingState).mockResolvedValue({
      ...PROMPTED,
      checklist: {
        createdDocument: true,
        invitedTeammate: false,
        sentMessage: true,
        usedTemplate: false,
      },
    });
    renderCard();
    // Waits for the owner check so the count settles at four items.
    await screen.findByRole("link", { name: /Invite a teammate/ });
    expect(screen.getByText("2 of 4")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "2",
    );
    expect(
      screen.getByRole("link", { name: /^Create a document.*done/ }),
    ).toHaveClass("line-through");
    expect(
      screen.getByRole("link", { name: "Try a template" }),
    ).not.toHaveClass("line-through");
  });

  it("says you're all set once every shown item is done", async () => {
    vi.mocked(fetchWorkspace).mockResolvedValue(
      workspaceWithRole("member") as never,
    );
    vi.mocked(fetchOnboardingState).mockResolvedValue({
      ...PROMPTED,
      // A member never sees the invite item, so it does not hold this back.
      checklist: {
        createdDocument: true,
        invitedTeammate: false,
        sentMessage: true,
        usedTemplate: true,
      },
    });
    vi.mocked(updateOnboardingState).mockResolvedValue({
      ...PROMPTED,
      checklistDismissed: true,
    });
    renderCard();
    await waitFor(() => expect(fetchWorkspace).toHaveBeenCalled());
    expect(await screen.findByText("You're all set")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(updateOnboardingState).toHaveBeenCalledWith({
      dismissChecklist: true,
    });
  });
});

describe("checklistItems", () => {
  it("links each item into the workspace", () => {
    expect(checklistItems("ada", true, true).map((i) => i.href)).toEqual([
      "/w/ada/documents",
      "/w/ada/settings#members",
      "/w/ada/chat",
      "/w/ada/templates",
    ]);
  });

  it("drops the invite item for a non-owner", () => {
    expect(checklistItems("ada", false, true).map((i) => i.key)).toEqual([
      "createdDocument",
      "sentMessage",
      "usedTemplate",
    ]);
  });

  it("drops the chat item where chat is off", () => {
    expect(checklistItems("ada", true, false).map((i) => i.key)).toEqual([
      "createdDocument",
      "invitedTeammate",
      "usedTemplate",
    ]);
  });
});
