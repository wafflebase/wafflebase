import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/api/templates", () => ({
  browseTemplates: vi.fn(),
}));

// The grid itself is covered by template-gallery.test.tsx; here only which
// audience each pane asks for matters.
vi.mock("@/app/templates/template-gallery", () => ({
  TemplateGallery: ({ scope }: { scope: string }) => (
    <p data-testid="gallery">{scope}</p>
  ),
}));

import { browseTemplates, type TemplateBrowsePage } from "@/api/templates";
import WorkspaceTemplates from "@/app/workspaces/workspace-templates";

function page(count: number): TemplateBrowsePage {
  return {
    items: Array.from({ length: count }, (_, i) => ({ id: `t-${i}` })) as never,
    nextCursor: null,
  };
}

function renderAt(url: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/w/:workspaceId/templates"
            element={<WorkspaceTemplates />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(browseTemplates).mockReset();
});

afterEach(cleanup);

describe("WorkspaceTemplates", () => {
  it("opens on the public gallery when the workspace has no templates", async () => {
    vi.mocked(browseTemplates).mockResolvedValue(page(0));
    renderAt("/w/acme/templates");
    expect((await screen.findByTestId("gallery")).textContent).toBe("public");
    expect(
      screen.getByRole("tab", { name: "Public gallery" }).dataset.state,
    ).toBe("active");
    expect(browseTemplates).toHaveBeenCalledWith({
      scope: "workspace",
      workspaceId: "acme",
      limit: 1,
    });
  });

  it("opens on the workspace's own templates when it has some", async () => {
    vi.mocked(browseTemplates).mockResolvedValue(page(1));
    renderAt("/w/acme/templates");
    expect((await screen.findByTestId("gallery")).textContent).toBe(
      "workspace",
    );
  });

  it("follows ?tab=public without asking", async () => {
    renderAt("/w/acme/templates?tab=public");
    expect((await screen.findByTestId("gallery")).textContent).toBe("public");
    expect(browseTemplates).not.toHaveBeenCalled();
  });

  it("falls back to the workspace tab when the probe fails", async () => {
    vi.mocked(browseTemplates).mockRejectedValue(new Error("down"));
    renderAt("/w/acme/templates");
    expect((await screen.findByTestId("gallery")).textContent).toBe(
      "workspace",
    );
  });
});
