import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMeOptional = vi.fn();
const fetchWorkspaces = vi.fn();
vi.mock("@/api/auth", () => ({ fetchMeOptional: () => fetchMeOptional() }));
vi.mock("@/api/workspaces", () => ({ fetchWorkspaces: () => fetchWorkspaces() }));
vi.mock("@/app/home/page", () => ({
  default: ({ workspacePath }: { workspacePath: string | null }) => (
    <p>homepage for {workspacePath ?? "a visitor"}</p>
  ),
}));

const { HomeOrRedirect } = await import("../home-or-redirect");

function open(url: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/" element={<HomeOrRedirect />} />
          <Route path="/w/:slug" element={<p>workspace</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("HomeOrRedirect", () => {
  beforeEach(() => {
    fetchMeOptional.mockResolvedValue({ id: 1 });
    fetchWorkspaces.mockResolvedValue([{ id: "w1", slug: "demo" }]);
  });

  it("sends a signed-in visitor from / to their workspace", async () => {
    open("/");
    expect(await screen.findByText("workspace")).toBeInTheDocument();
  });

  // The nav and footer link these from /templates and /compare, where a
  // signed-in visitor is reading the site, not opening the app.
  it.each(["/#features", "/#agents", "/#apps"])(
    "shows a signed-in visitor the homepage section %s names",
    async (url) => {
      open(url);
      expect(await screen.findByText("homepage for /w/demo")).toBeInTheDocument();
    },
  );

  it("shows a signed-out visitor the homepage", async () => {
    fetchMeOptional.mockResolvedValue(null);
    open("/");
    expect(await screen.findByText("homepage for a visitor")).toBeInTheDocument();
  });
});
