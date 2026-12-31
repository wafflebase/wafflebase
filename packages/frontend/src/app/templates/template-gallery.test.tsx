import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";

import { TemplateGallery } from "./template-gallery";
import { browseTemplates } from "@/api/templates";

vi.mock("@/api/templates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/templates")>()),
  browseTemplates: vi.fn(),
}));

const CARD = {
  id: "tpl-1",
  documentType: "sheet",
  title: "Weekly Report",
  description: null,
  category: null,
  locale: "en" as const,
  tags: [],
  thumbnailId: null,
  visibility: "public" as const,
  status: "listed",
  useCount: 0,
  publishedAt: null,
  author: null,
  canManage: false,
  review: null,
};

function renderGallery(skin?: "app" | "marketing") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TemplateGallery
        scope="workspace"
        workspaceId="ws-1"
        selectLabel="Use"
        onSelect={() => {}}
        {...(skin ? { skin } : {})}
      />
    </QueryClientProvider>,
  );
}

describe("TemplateGallery skins", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browseTemplates).mockResolvedValue({
      items: [CARD],
      nextCursor: null,
    });
  });

  // The default is the property that matters: `TemplateGallery` is shared with
  // the workspace Templates tab and the New-from-template dialog, both of which
  // live *inside* the app. Only the public gallery at `/templates` opts into
  // the landing page's skin, and it has to opt in explicitly — flipping this
  // default would put marketing chrome inside the product.
  it("defaults to the app skin, where the card's control is a separate button", async () => {
    renderGallery();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    const control = screen.getByRole("button", { name: "Use Weekly Report" });
    // A small control beside the card, not the card: its own text is just the
    // label, and the title reaches assistive tech through `aria-label` only.
    expect(control.textContent).toBe("Use");
  });

  it("makes the whole card the control under the marketing skin", async () => {
    renderGallery("marketing");
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    const control = screen.getByRole("button", { name: "Use Weekly Report" });
    // The card itself is the button, so the title is inside it — which is the
    // point: a gallery whose pictures are not clickable reads as a list.
    expect(control.textContent).toContain("Weekly Report");
  });
});

describe("TemplateGallery initial type facet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browseTemplates).mockResolvedValue({ items: [], nextCursor: null });
  });

  function renderWithType(initialType: string | null) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TemplateGallery
          scope="public"
          selectLabel="Use"
          onSelect={() => {}}
          initialType={initialType}
        />
      </QueryClientProvider>,
    );
  }

  // The empty board's "Start from a template" links here with `?type=board`.
  it("fills the marketing empty state so the ruler backdrop stays out", async () => {
    vi.mocked(browseTemplates).mockResolvedValue({ items: [], nextCursor: null });
    renderGallery("marketing");
    const title = await screen.findByText("No templates yet");
    expect(title.parentElement!.className).toContain("bg-[color:var(--wb-paper)]");
  });

  it("opens filtered to a known type", async () => {
    renderWithType("board");
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());
    expect(vi.mocked(browseTemplates).mock.calls[0][0]).toMatchObject({ type: "board" });
  });

  // Form templates have no thumbnail renderer yet, so their cards fall back to
  // the type icon and label; the facet has to offer the type all the same.
  it("opens filtered to forms, and labels a form card as one", async () => {
    vi.mocked(browseTemplates).mockResolvedValue({
      items: [{ ...CARD, documentType: "form", title: "Event Registration" }],
      nextCursor: null,
    });
    renderWithType("form");
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());
    expect(vi.mocked(browseTemplates).mock.calls[0][0]).toMatchObject({ type: "form" });
    await waitFor(() => expect(screen.getByText("Event Registration")).toBeTruthy());
    expect(screen.getAllByText("Forms").length).toBeGreaterThan(0);
  });

  it("ignores a type it does not know", async () => {
    renderWithType("spaceship");
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());
    expect(vi.mocked(browseTemplates).mock.calls[0][0]).not.toHaveProperty("type");
  });
});

describe("TemplateGallery category", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a card's category by its label, not its slug", async () => {
    vi.mocked(browseTemplates).mockResolvedValue({
      items: [{ ...CARD, category: "work/meeting" }],
      nextCursor: null,
    });
    renderGallery();
    await waitFor(() => expect(screen.getByText("Meeting & 1:1")).toBeTruthy());
    expect(screen.queryByText("work/meeting")).toBeNull();
  });
});

describe("TemplateGallery keys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browseTemplates).mockResolvedValue({
      items: [
        CARD,
        { ...CARD, id: "tpl-2", title: "Budget" },
        { ...CARD, id: "tpl-3", title: "Roadmap" },
      ],
      nextCursor: null,
    });
  });

  it("clears the search on Esc, and lets an empty one through", async () => {
    renderGallery();
    const search = screen.getByRole("textbox", { name: /search/i });
    fireEvent.change(search, { target: { value: "budget" } });
    expect(search).toHaveAttribute("data-template-search", "clearable");

    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    try {
      fireEvent.keyDown(search, { key: "Escape" });
      expect(search).toHaveValue("");
      expect(outer).not.toHaveBeenCalled();
      // Nothing left to clear: the Esc is the host's (a dialog closing).
      fireEvent.keyDown(search, { key: "Escape" });
      expect(outer).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("moves focus between cards with the arrow keys", async () => {
    renderGallery("marketing");
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Use / })).toHaveLength(3),
    );
    const [first, second, third] = screen.getAllByRole("button", { name: /^Use / });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowRight" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "ArrowRight" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(second);
  });
});

describe("TemplateGallery language facet", () => {
  // jsdom lacks the pointer-capture and scroll APIs Radix Select calls.
  beforeAll(() => {
    const proto = window.HTMLElement.prototype as unknown as Record<
      string,
      unknown
    >;
    proto.hasPointerCapture ??= () => false;
    proto.setPointerCapture ??= () => {};
    proto.releasePointerCapture ??= () => {};
    proto.scrollIntoView ??= () => {};
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browseTemplates).mockResolvedValue({ items: [], nextCursor: null });
  });

  function renderPublic() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TemplateGallery scope="public" selectLabel="Use" onSelect={() => {}} />
      </QueryClientProvider>,
    );
  }

  // The public gallery holds Korean-only official forms, which an English
  // reader cannot use.
  it("opens the public gallery on English for an English reader", async () => {
    renderPublic();
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());
    expect(vi.mocked(browseTemplates).mock.calls[0][0]).toMatchObject({ locale: "en" });
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveTextContent(
      "English",
    );
  });

  it("opens the public gallery on every language for a Korean reader", async () => {
    const languages = vi
      .spyOn(navigator, "languages", "get")
      .mockReturnValue(["ko-KR"]);
    renderPublic();
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());
    expect(vi.mocked(browseTemplates).mock.calls[0][0]).not.toHaveProperty("locale");
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveTextContent(
      "All languages",
    );
    languages.mockRestore();
  });

  // A workspace's own templates are its members' work; none may go missing.
  it("browses every locale of a workspace by default", async () => {
    renderGallery();
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());
    expect(vi.mocked(browseTemplates).mock.calls[0][0]).not.toHaveProperty("locale");
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveTextContent(
      "All languages",
    );
  });

  it("passes the picked locale to the API, and drops it again on All", async () => {
    renderGallery();
    await waitFor(() => expect(browseTemplates).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("combobox", { name: "Language" }));
    await userEvent.click(screen.getByRole("option", { name: "한국어" }));
    await waitFor(() =>
      expect(vi.mocked(browseTemplates).mock.lastCall?.[0]).toMatchObject({
        locale: "ko",
      }),
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Language" }));
    await userEvent.click(screen.getByRole("option", { name: "All languages" }));
    await waitFor(() =>
      expect(vi.mocked(browseTemplates).mock.lastCall?.[0]).not.toHaveProperty(
        "locale",
      ),
    );
  });
});
