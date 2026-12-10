import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getDocumentPath } from "@/app/documents/document-list-utils";
import { WelcomeCard } from "@/components/chat/welcome-card";

const { createWorkspaceDocument, fetchWorkspace, toastError } = vi.hoisted(
  () => ({
    createWorkspaceDocument: vi.fn(),
    fetchWorkspace: vi.fn(),
    toastError: vi.fn(),
  }),
);
vi.mock("@/api/workspaces", () => ({ createWorkspaceDocument, fetchWorkspace }));
vi.mock("@/api/auth", () => ({ fetchMe: () => Promise.resolve({ id: 1 }) }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

function workspace(role: "owner" | "member") {
  return {
    id: "ws-uuid",
    name: "Acme",
    slug: "acme",
    createdAt: "",
    members: [
      {
        id: "wm1",
        role,
        joinedAt: "",
        user: { id: 1, username: "minji", email: "minji@example.test" },
      },
    ],
  };
}

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function renderCard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/w/acme/chat"]}>
        <div>
          <WelcomeCard workspaceId="ws-uuid" />
        </div>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  createWorkspaceDocument.mockReset();
  fetchWorkspace.mockReset();
  toastError.mockReset();
});

describe("WelcomeCard", () => {
  it("offers an owner all three ways in, linked by slug", async () => {
    fetchWorkspace.mockResolvedValue(workspace("owner"));
    renderCard();
    expect(await screen.findByText("Welcome to Acme")).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Invite teammates" }),
    ).toHaveAttribute("href", "/w/acme/settings#members");
    expect(
      screen.getByRole("button", { name: "Create a document" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Browse templates" }),
    ).toHaveAttribute("href", "/w/acme/templates");
    expect(
      screen.getByText(
        "Start with a document, borrow a template, or bring your team in.",
      ),
    ).toBeInTheDocument();
  });

  it("offers a member no invite", async () => {
    fetchWorkspace.mockResolvedValue(workspace("member"));
    renderCard();
    expect(await screen.findByText("Welcome to Acme")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create a document" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Browse templates" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Invite teammates" }),
    ).not.toBeInTheDocument();
    // The copy must not point at an action a member does not get.
    expect(
      await screen.findByText("Start with a document or borrow a template."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/bring your team in/)).not.toBeInTheDocument();
  });

  it("falls back to Wafflebase while the workspace loads", () => {
    fetchWorkspace.mockReturnValue(new Promise(() => {}));
    renderCard();
    expect(screen.getByText("Welcome to Wafflebase")).toBeInTheDocument();
  });

  it("creates a blank document and opens it", async () => {
    fetchWorkspace.mockResolvedValue(workspace("member"));
    createWorkspaceDocument.mockResolvedValue({ id: "doc-9", type: "doc" });
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Create a document" }));
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        getDocumentPath({ id: "doc-9", type: "doc" }),
      ),
    );
    expect(createWorkspaceDocument).toHaveBeenCalledWith("ws-uuid", {
      title: "New Document",
      type: "doc",
    });
  });

  it("says so when the document cannot be created", async () => {
    fetchWorkspace.mockResolvedValue(workspace("member"));
    createWorkspaceDocument.mockRejectedValue(new Error("boom"));
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Create a document" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.getByTestId("where")).toHaveTextContent("/w/acme/chat");
  });
});
