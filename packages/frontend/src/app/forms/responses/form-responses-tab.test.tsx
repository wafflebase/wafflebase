import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createFormDefinition,
  type FormDefinition,
  type FormResponsesPage,
  type FormStatus,
} from "@wafflebase/core/forms";
import { decodeAnchor } from "@wafflebase/core/document-link";
import { FormResponsesTab } from "./form-responses-tab";

const fetchFormStatus = vi.fn();
const fetchFormResponses = vi.fn();
vi.mock("@/api/forms", () => ({
  fetchFormStatus: (...a: unknown[]) => fetchFormStatus(...a),
  fetchFormResponses: (...a: unknown[]) => fetchFormResponses(...a),
  linkFormSheet: vi.fn(),
  formRespondUrl: (id: string) => `http://app.test/r/${id}`,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const publication = {
  publicId: "p1",
  version: 1,
  publishedAt: "2026-12-18T00:00:00Z",
  accepting: true,
  audience: "link" as const,
};

function status(overrides: Partial<FormStatus> = {}): FormStatus {
  return {
    documentId: "d1",
    publication,
    link: { sheetId: "s1", tabId: "t1", sheetTitle: "Lunch responses" },
    respondUrl: "https://forms.test/r/p1",
    counts: { pending: 0, applied: 0 },
    capacity: null,
    ...overrides,
  };
}

function lunchForm(): FormDefinition {
  return {
    ...createFormDefinition("Lunch"),
    items: [
      {
        id: "q-side",
        kind: "question",
        type: "checkboxes",
        title: "Sides",
        required: false,
        options: [
          { id: "o-rice", label: "Rice" },
          { id: "o-soup", label: "Soup" },
        ],
      },
      { id: "q-stars", kind: "question", type: "rating", title: "Stars", required: false },
    ],
  };
}

const EMPTY: FormResponsesPage = {
  columns: [],
  rows: [],
  rowIds: [],
  anchorColId: null,
  total: 0,
};

function renderTab(
  next: FormStatus,
  page: FormResponsesPage = EMPTY,
  definition = lunchForm(),
  onPublish?: () => void,
) {
  fetchFormStatus.mockResolvedValue(next);
  fetchFormResponses.mockResolvedValue(page);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FormResponsesTab
          workspaceId="w1"
          documentId="d1"
          definition={definition}
          onPublish={onPublish}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("FormResponsesTab", () => {
  it("points an unpublished form at Publish, with an inline button when it can publish", async () => {
    const unpublished = status({ publication: null, respondUrl: null, link: null });
    const { unmount } = renderTab(unpublished);
    expect(await screen.findByText(/Publish the form to start collecting/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Publish/ })).not.toBeInTheDocument();
    unmount();

    const user = userEvent.setup();
    const onPublish = vi.fn();
    renderTab(unpublished, EMPTY, lunchForm(), onPublish);
    expect(await screen.findByText(/Publish the form to start collecting/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(onPublish).toHaveBeenCalledOnce();
  });

  it("offers the live link from an empty published form", async () => {
    renderTab(status());
    expect(await screen.findByRole("button", { name: "Copy form link" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open form" })).toHaveAttribute(
      "href",
      "https://forms.test/r/p1",
    );
  });

  it("shows how full the sheet is from half full, and warns from 80%", async () => {
    let view = renderTab(status({ capacity: { used: 3_360_000, budget: 8_000_000 } }));
    await screen.findByText("Lunch responses");
    // 42%: a mostly empty sheet needs no meter.
    expect(screen.queryByText(/% full/)).not.toBeInTheDocument();
    view.unmount();

    view = renderTab(status({ capacity: { used: 4_400_000, budget: 8_000_000 } }));
    expect(await screen.findByText("Sheet 55% full")).toBeInTheDocument();
    expect(screen.queryByText(/before it fills/)).not.toBeInTheDocument();
    view.unmount();

    renderTab(status({ capacity: { used: 6_800_000, budget: 8_000_000 } }));
    expect(await screen.findByText("Sheet 85% full")).toBeInTheDocument();
    expect(screen.getByText("Link a new sheet in Settings before it fills.")).toBeInTheDocument();
  });

  it("hides the meter until the sheet is measured", async () => {
    renderTab(status());
    await screen.findByText("Lunch responses");
    expect(screen.queryByText(/% full/)).not.toBeInTheDocument();
  });

  it("links a response to its own row in the sheet", async () => {
    const user = userEvent.setup();
    const page: FormResponsesPage = {
      columns: [
        { key: "timestamp", title: "Timestamp (UTC)" },
        { key: "q-side", title: "Sides" },
      ],
      rows: [
        ["2026-12-18 09:00", "Rice"],
        ["2026-12-18 09:05", "Soup"],
      ],
      rowIds: ["row-a", "row-b"],
      anchorColId: "col-ts",
      total: 2,
    };
    renderTab(status({ counts: { pending: 0, applied: 2 } }), page);
    await user.click(await screen.findByRole("tab", { name: "Individual" }));

    // The pager opens on the newest response, the second row.
    const href = screen.getByRole("link", { name: "Open row in sheet" }).getAttribute("href") ?? "";
    const [path, query] = href.split("?");
    expect(path).toBe("/s/s1");
    expect(decodeAnchor(new URLSearchParams(query).get("at"), "sheet")).toEqual({
      tabId: "t1",
      rowId: "row-b",
      colId: "col-ts",
      rowSpan: 1,
      colSpan: 1,
      kind: "row",
    });

    // The sheet opens beside the responses, as its external-link icon says.
    expect(screen.getByRole("link", { name: "Open row in sheet" })).toHaveAttribute(
      "target",
      "_blank",
    );

    await user.click(screen.getByRole("button", { name: "Previous response" }));
    const previous = screen.getByRole("link", { name: "Open row in sheet" }).getAttribute("href");
    expect(decodeAnchor(new URLSearchParams(previous?.split("?")[1]).get("at"), "sheet")).toMatchObject(
      { rowId: "row-a" },
    );
  });

  it("jumps to a response by number and pages with the arrow keys", async () => {
    const user = userEvent.setup();
    const page: FormResponsesPage = {
      columns: [
        { key: "timestamp", title: "Timestamp (UTC)" },
        { key: "q-side", title: "Sides" },
      ],
      rows: [
        ["2026-12-18 09:00", "Rice"],
        ["2026-12-18 09:05", "Soup"],
        ["2026-12-18 09:10", "Kimchi"],
      ],
      rowIds: [],
      anchorColId: null,
      total: 3,
    };
    renderTab(status({ counts: { pending: 0, applied: 3 } }), page);
    await user.click(await screen.findByRole("tab", { name: "Individual" }));
    const jump = () => screen.getByRole("spinbutton", { name: "Go to response" });
    expect(jump()).toHaveValue(3);
    expect(screen.getByText("Kimchi")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous response" })).toHaveTextContent("Previous");

    await user.clear(jump());
    await user.type(jump(), "1{Enter}");
    expect(screen.getByText("Rice")).toBeInTheDocument();
    expect(jump()).toHaveValue(1);

    // Out of range lands on the nearest response and says why.
    await user.clear(jump());
    await user.type(jump(), "9{Enter}");
    expect(screen.getByText("Kimchi")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "There are 3 responses. Showing response 3.",
    );
    expect(jump()).toHaveAccessibleDescription("There are 3 responses. Showing response 3.");
    expect(jump()).toHaveClass("border-input-border");

    // Arrows move only when focus is outside a field.
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("Kimchi")).toBeInTheDocument();
    jump().blur();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("Soup")).toBeInTheDocument();
    // Moving on clears the range note.
    expect(screen.queryByText(/There are 3 responses/)).not.toBeInTheDocument();
    // The arrows are hinted on the pager itself, not only in a tooltip.
    expect(
      screen.getByRole("button", { name: "Previous response" }).querySelector("kbd"),
    ).toHaveTextContent("←");
    expect(screen.getByRole("button", { name: "Next response" }).querySelector("kbd")).toHaveTextContent(
      "→",
    );
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("Kimchi")).toBeInTheDocument();
  });

  it("lists the latest text answers without boxing them like fields", async () => {
    const definition: FormDefinition = {
      ...createFormDefinition("Lunch"),
      items: [{ id: "q-note", kind: "question", type: "short", title: "Note", required: false }],
    };
    const page: FormResponsesPage = {
      columns: [{ key: "q-note", title: "Note" }],
      rows: [["Less salt"], ["More rice"]],
      rowIds: [],
      anchorColId: null,
      total: 2,
    };
    renderTab(status({ counts: { pending: 0, applied: 2 } }), page, definition);
    const list = within(await screen.findByRole("region", { name: "Note" })).getByRole("list");
    expect(list).not.toHaveClass("border");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  });

  it("links a response past the summary page to the row its own fetch names", async () => {
    const user = userEvent.setup();
    // The summary page holds one row of three; the newest is fetched alone.
    const page: FormResponsesPage = {
      columns: [{ key: "q-side", title: "Sides" }],
      rows: [["Rice"]],
      rowIds: ["row-a"],
      anchorColId: "col-1",
      total: 3,
    };
    fetchFormResponses.mockImplementation(async (_w: string, _d: string, opts: { offset: number }) =>
      opts.offset === 0
        ? page
        : { ...page, rows: [["Soup"]], rowIds: ["row-c"], anchorColId: "col-1", total: 3 },
    );
    fetchFormStatus.mockResolvedValue(status({ counts: { pending: 0, applied: 3 } }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <FormResponsesTab workspaceId="w1" documentId="d1" definition={lunchForm()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("tab", { name: "Individual" }));
    const link = await screen.findByRole("link", { name: "Open row in sheet" });
    const at = new URLSearchParams(link.getAttribute("href")?.split("?")[1]).get("at");
    expect(decodeAnchor(at, "sheet")).toMatchObject({ rowId: "row-c", colId: "col-1" });
  });

  it("sizes option bars by share of answers and links the individual view to the sheet", async () => {
    const user = userEvent.setup();
    const page: FormResponsesPage = {
      columns: [
        { key: "timestamp", title: "Timestamp (UTC)" },
        { key: "q-side", title: "Sides" },
        { key: "q-stars", title: "Stars" },
      ],
      rows: [
        ["2026-12-18 09:00", "Rice", "5"],
        ["2026-12-18 09:05", "Rice, Soup", "4"],
        ["2026-12-18 09:10", "Rice", "5"],
        ["2026-12-18 09:15", "Soup", "5"],
      ],
      rowIds: [],
      anchorColId: null,
      total: 4,
    };
    const { container } = renderTab(status({ counts: { pending: 0, applied: 4 } }), page);
    const sides = await screen.findByRole("region", { name: "Sides" });
    const widths = Array.from(sides.querySelectorAll<HTMLElement>("li [style]")).map(
      (bar) => bar.style.width,
    );
    // Rice 3 of 4 and Soup 2 of 4: the bar is the share, not a fraction of the top count.
    expect(widths).toEqual(["75%", "50%"]);
    expect(within(sides).getByText("3 · 75%")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Stars" })).getByText("Responses per star rating"),
    ).toBeInTheDocument();
    expect(container.querySelectorAll("figcaption")).toHaveLength(1);

    await user.click(screen.getByRole("tab", { name: "Individual" }));
    const links = screen.getAllByRole("link", { name: "Open in sheet" });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/s/s1");
      expect(link).toHaveAttribute("target", "_blank");
    }
  });
});
