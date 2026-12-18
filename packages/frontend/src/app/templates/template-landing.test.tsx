import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { TemplateLanding } from "./template-landing";
import { createFromTemplate, getTemplate } from "@/api/templates";
import { fetchMeOptional } from "@/api/auth";
import { fetchWorkspaces } from "@/api/workspaces";

vi.mock("@/api/templates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/templates")>()),
  getTemplate: vi.fn(),
  createFromTemplate: vi.fn(),
}));
vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchMeOptional: vi.fn(),
}));
vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchWorkspaces: vi.fn(),
}));
// The page chrome is not under test, and it reaches for session state.
vi.mock("@/app/home/marketing-page", () => ({
  MarketingPage: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const FORM_LISTING = {
  id: "tpl-form",
  documentType: "form",
  title: "Event Registration",
  description: "A sign-up form.",
  category: "personal/travel-events",
  tags: ["form"],
  thumbnailId: null,
  previewToken: "preview-token",
  useCount: 0,
  author: null,
};

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderLanding() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/t/tpl-form"]}>
        <Routes>
          <Route path="/t/:id" element={<TemplateLanding />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("TemplateLanding for a form template", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTemplate).mockResolvedValue(
      FORM_LISTING as unknown as Awaited<ReturnType<typeof getTemplate>>,
    );
    vi.mocked(fetchMeOptional).mockResolvedValue(
      { id: 1, username: "me" } as unknown as Awaited<ReturnType<typeof fetchMeOptional>>,
    );
    vi.mocked(fetchWorkspaces).mockResolvedValue(
      [{ id: "ws-1", name: "Team" }] as unknown as Awaited<ReturnType<typeof fetchWorkspaces>>,
    );
  });

  // A form's share link renders a card pointing at the source document's
  // builder, not a read-only form, so "Preview" would be a dead end.
  it("offers no preview", async () => {
    renderLanding();
    await screen.findByText("Event Registration");
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
  });

  it("creates the form and opens it in the builder", async () => {
    vi.mocked(createFromTemplate).mockResolvedValue(
      { id: "doc-9", type: "form" } as unknown as Awaited<ReturnType<typeof createFromTemplate>>,
    );
    renderLanding();
    const use = await screen.findByRole("button", { name: "Use this template" });
    // The workspace picker selects the first workspace once they load.
    await screen.findByText("Team");
    fireEvent.click(use);
    await waitFor(() =>
      expect(createFromTemplate).toHaveBeenCalledWith("tpl-form", "ws-1"),
    );
    expect((await screen.findByTestId("where")).textContent).toBe("/q/doc-9");
  });
});
