import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/api/templates", () => ({
  browseTemplates: vi.fn(),
  createFromTemplate: vi.fn(),
}));
vi.mock("@/api/onboarding-state", () => ({
  ONBOARDING_QUERY_KEY: ["onboarding"],
  fetchOnboardingState: vi.fn(),
}));
vi.mock("@/api/onboarding", () => ({ updateOnboardingState: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import {
  browseTemplates,
  createFromTemplate,
  type TemplateCard,
} from "@/api/templates";
import { fetchOnboardingState } from "@/api/onboarding-state";
import { updateOnboardingState } from "@/api/onboarding";
import { CREATE_ITEMS } from "@/app/documents/create-items";
import { StartNewPanel } from "@/app/documents/start-new-panel";
import type { Document } from "@/types/documents";

const browse = vi.mocked(browseTemplates);
const create = vi.mocked(createFromTemplate);
const onboarding = vi.mocked(fetchOnboardingState);

function cards(n: number): TemplateCard[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `tpl-${i}`,
    title: `Template ${i}`,
    documentType: "sheet",
    thumbnailId: null,
  })) as unknown as TemplateCard[];
}

function renderPanel(props: Partial<Parameters<typeof StartNewPanel>[0]> = {}) {
  const onCreate = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/w/acme"]}>
        <Routes>
          <Route
            path="/w/acme"
            element={
              <StartNewPanel variant="empty" onCreate={onCreate} {...props} />
            }
          />
          <Route path="/s/:id" element={<p>sheet opened</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onCreate };
}

describe("StartNewPanel", () => {
  beforeEach(() => {
    browse.mockReset();
    create.mockReset();
    onboarding.mockReset();
  });

  it("creates a blank document of each type with the menu's payload", () => {
    const { onCreate } = renderPanel();
    for (const { type, title, label } of CREATE_ITEMS) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(onCreate).toHaveBeenLastCalledWith({ title, type });
    }
    expect(onCreate).toHaveBeenCalledTimes(CREATE_ITEMS.length);
  });

  it("omits the featured row without a workspace", () => {
    renderPanel();
    expect(screen.queryByText("Featured templates")).toBeNull();
    expect(browse).not.toHaveBeenCalled();
    expect(onboarding).not.toHaveBeenCalled();
    // ...and so does not promise a template it cannot offer.
    expect(
      screen.getByText("Start from a blank document, or import a file."),
    ).toBeTruthy();
    expect(screen.queryByText(/template/)).toBeNull();
  });

  it("mentions templates when it can offer them", () => {
    onboarding.mockReturnValue(new Promise(() => {}));
    browse.mockReturnValue(new Promise(() => {}));
    renderPanel({ workspaceId: "ws-1" });
    expect(
      screen.getByText(
        "Start from a blank document or a template, or import a file.",
      ),
    ).toBeTruthy();
  });

  it("asks the use case inline (for phones) until answered", async () => {
    onboarding.mockResolvedValue({
      useCase: null,
      prompted: false,
      checklistDismissed: false,
      checklist: {
        createdDocument: false,
        invitedTeammate: false,
        sentMessage: false,
        usedTemplate: false,
      },
    });
    vi.mocked(updateOnboardingState).mockResolvedValue({
      useCase: "class",
      prompted: true,
      checklistDismissed: false,
      checklist: {
        createdDocument: false,
        invitedTeammate: false,
        sentMessage: false,
        usedTemplate: false,
      },
    });
    browse.mockResolvedValue({ items: cards(4), nextCursor: null });
    renderPanel({ workspaceId: "ws-1" });
    const prompt = await screen.findByTestId("inline-use-case");
    // Only below `md`, where the sidebar card is off-canvas.
    expect(prompt).toHaveClass("md:hidden");
    fireEvent.click(screen.getByRole("button", { name: "Class" }));
    await waitFor(() =>
      expect(updateOnboardingState).toHaveBeenCalledWith({ useCase: "class" }),
    );
    // The answer drives the featured row and focus is not dropped.
    await waitFor(() =>
      expect(browse.mock.calls.at(-1)?.[0].category).toBe("education"),
    );
    expect(screen.getByRole("status")).toHaveFocus();
    expect(screen.queryByTestId("inline-use-case")).toBeNull();
  });

  it("does not ask again once answered", async () => {
    onboarding.mockResolvedValue({
      useCase: null,
      prompted: true,
      checklistDismissed: false,
      checklist: {
        createdDocument: false,
        invitedTeammate: false,
        sentMessage: false,
        usedTemplate: false,
      },
    });
    browse.mockResolvedValue({ items: cards(4), nextCursor: null });
    renderPanel({ workspaceId: "ws-1" });
    await screen.findByText("Featured templates");
    expect(screen.queryByTestId("inline-use-case")).toBeNull();
  });

  it("hides the featured row when the gallery fetch fails", async () => {
    onboarding.mockRejectedValue(new Error("404"));
    browse.mockRejectedValue(new Error("offline"));
    renderPanel({ workspaceId: "ws-1" });
    await waitFor(() => expect(browse).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByText("Featured templates")).toBeNull(),
    );
    expect(
      screen.queryByTestId("featured-template-skeleton"),
    ).toBeNull();
  });

  it("falls back to popular overall when the onboarding state errors", async () => {
    onboarding.mockRejectedValue(new Error("404"));
    browse.mockResolvedValue({ items: cards(4), nextCursor: null });
    renderPanel({ workspaceId: "ws-1" });
    expect(
      await screen.findByRole("button", { name: "Use template Template 0" }),
    ).toBeTruthy();
    expect(browse.mock.calls[0][0].category).toBeUndefined();
  });

  it("features the use case's category", async () => {
    onboarding.mockResolvedValue({
      useCase: "class",
      prompted: true,
      checklistDismissed: false,
      checklist: {
        createdDocument: false,
        invitedTeammate: false,
        sentMessage: false,
        usedTemplate: false,
      },
    });
    browse.mockResolvedValue({ items: cards(5), nextCursor: null });
    renderPanel({ workspaceId: "ws-1" });
    await screen.findByText("Featured templates");
    expect(browse.mock.calls[0][0].category).toBe("education");
  });

  it("copies a featured template into the folder and opens it", async () => {
    onboarding.mockRejectedValue(new Error("404"));
    browse.mockResolvedValue({ items: cards(4), nextCursor: null });
    let resolve!: (doc: Document) => void;
    create.mockReturnValue(
      new Promise<Document>((r) => {
        resolve = r;
      }),
    );
    renderPanel({ workspaceId: "ws-1", folderId: "f-1" });
    const card = await screen.findByRole("button", {
      name: "Use template Template 1",
    });
    fireEvent.click(card);
    // A second click while the first copy is in flight starts nothing.
    fireEvent.click(card);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith("tpl-1", "ws-1", "f-1");
    resolve({ id: "42", type: "sheet" } as unknown as Document);
    expect(await screen.findByText("sheet opened")).toBeTruthy();
  });

  it("offers See all templates when the caller can open the picker", async () => {
    onboarding.mockRejectedValue(new Error("404"));
    browse.mockResolvedValue({ items: cards(4), nextCursor: null });
    const onBrowseTemplates = vi.fn();
    renderPanel({ workspaceId: "ws-1", onBrowseTemplates });
    fireEvent.click(
      await screen.findByRole("button", { name: "See all templates" }),
    );
    expect(onBrowseTemplates).toHaveBeenCalledTimes(1);
  });
});
