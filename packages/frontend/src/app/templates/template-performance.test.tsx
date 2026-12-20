import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TemplatePerformance } from "./template-performance";
import { listTemplatePerformance } from "@/api/templates";

vi.mock("@/api/templates", () => ({
  listTemplatePerformance: vi.fn(),
}));

const row = (
  id: string,
  title: string,
  viewCount: number,
  useCount: number,
) => ({
  id,
  title,
  documentType: "sheet",
  category: null,
  status: "listed",
  author: "author",
  publishedAt: null,
  viewCount,
  useCount,
  conversion: viewCount > 0 ? useCount / viewCount : null,
});

function renderPerformance() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TemplatePerformance />
    </QueryClientProvider>,
  );
}

/** Template titles in table order. */
function titles(): string[] {
  const body = screen.getAllByRole("rowgroup")[1];
  return within(body)
    .getAllByRole("row")
    .map((r) => within(r).getAllByRole("cell")[0].querySelector("p")!.textContent!);
}

describe("TemplatePerformance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listTemplatePerformance).mockResolvedValue([
      row("a", "Budget", 100, 5),
      row("b", "Roadmap", 20, 10),
      row("c", "Unseen", 0, 2),
    ]);
  });

  it("lists views, uses and conversion, most viewed first", async () => {
    renderPerformance();
    await waitFor(() => expect(screen.getByText("Budget")).toBeTruthy());
    expect(titles()).toEqual(["Budget", "Roadmap", "Unseen"]);
    expect(screen.getByText("5.0%")).toBeTruthy();
    expect(screen.getByText("50.0%")).toBeTruthy();
    // No views is "no data", not 0% or Infinity.
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("sorts by a column, toggling direction, with no-data rows last", async () => {
    const user = userEvent.setup();
    renderPerformance();
    await waitFor(() => expect(screen.getByText("Budget")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "Sort by Conversion" }));
    expect(titles()).toEqual(["Roadmap", "Budget", "Unseen"]);
    expect(
      screen
        .getByRole("button", { name: "Sort by Conversion" })
        .closest("th")!
        .getAttribute("aria-sort"),
    ).toBe("descending");

    await user.click(screen.getByRole("button", { name: "Sort by Conversion" }));
    expect(titles()).toEqual(["Budget", "Roadmap", "Unseen"]);

    await user.click(screen.getByRole("button", { name: "Sort by Uses" }));
    expect(titles()).toEqual(["Roadmap", "Budget", "Unseen"]);
  });

  it("says so when there are no public templates", async () => {
    vi.mocked(listTemplatePerformance).mockResolvedValue([]);
    renderPerformance();
    await waitFor(() =>
      expect(screen.getByText("No public templates yet.")).toBeTruthy(),
    );
  });

  it("says so when the numbers fail to load", async () => {
    vi.mocked(listTemplatePerformance).mockRejectedValue(new Error("boom"));
    renderPerformance();
    await waitFor(() =>
      expect(
        screen.getByText("Couldn't load template performance."),
      ).toBeTruthy(),
    );
  });
});
