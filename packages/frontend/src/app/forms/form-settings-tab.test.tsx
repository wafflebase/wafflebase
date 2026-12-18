import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createFormDefinition,
  type FormDefinition,
  type FormStatus,
} from "@wafflebase/core/forms";
import { TooltipProvider } from "@/components/ui/tooltip";
import { normalizeFormRoot } from "@/types/form-document";
import type { FormStore } from "./form-store";
import { canonicalJson } from "./form-outline-model";
import { FormSettingsTab } from "./form-settings-tab";

const setFormLiveSettings = vi.fn();
vi.mock("@/api/forms", () => ({
  setFormLiveSettings: (...a: unknown[]) => setFormLiveSettings(...a),
  formRespondUrl: (id: string) => `http://x/r/${id}`,
}));
vi.mock("@/api/documents", () => ({ fetchDocuments: async () => [] }));
const toastSuccess = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: vi.fn(),
  }),
}));

beforeAll(() => {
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
});

beforeEach(() => {
  setFormLiveSettings.mockReset();
  setFormLiveSettings.mockResolvedValue({});
  toastSuccess.mockReset();
});
afterEach(cleanup);

const published: FormStatus = {
  documentId: "d1",
  publication: {
    publicId: "p1",
    version: 1,
    publishedAt: "2026-12-18T00:00:00Z",
    accepting: true,
    audience: "members",
  },
  link: { sheetId: "s1", tabId: "t1", sheetTitle: "Laptop responses" },
  respondUrl: null,
  counts: { pending: 0, applied: 3 },
  capacity: null,
};

const PUBLISHED_KEY = ["forms", "published", "p1", 1];

function setup(
  status: FormStatus | undefined,
  def: FormDefinition = createFormDefinition("IT"),
  publishedDef?: FormDefinition,
) {
  // The draft as the store writes it, so a test can compare it to the
  // cached publication the way the builder's header does.
  let draft: FormDefinition = structuredClone(def);
  const store = {
    setSettings: vi.fn((patch: Partial<FormDefinition["settings"]>) => {
      draft = { ...draft, settings: { ...draft.settings, ...patch } };
    }),
  } as unknown as FormStore & {
    setSettings: ReturnType<typeof vi.fn>;
  };
  const onLink = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (publishedDef) client.setQueryData(PUBLISHED_KEY, structuredClone(publishedDef));
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <FormSettingsTab
            definition={def}
            store={store}
            status={status}
            workspaceId="w1"
            documentId="d1"
            linking={false}
            onLink={onLink}
            onCopyLink={vi.fn()}
          />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return {
    store,
    onLink,
    client,
    /** The header's "Publish changes" test: draft differs from the publication. */
    hasChanges: () =>
      canonicalJson(draft) !==
      canonicalJson(normalizeFormRoot(client.getQueryData<FormDefinition>(PUBLISHED_KEY))),
  };
}

describe("FormSettingsTab", () => {
  it("closes a published form right away and keeps the draft in step", async () => {
    const { store } = setup(published);
    fireEvent.click(screen.getByRole("switch", { name: "Accepting responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ accepting: false });
    await waitFor(() =>
      expect(setFormLiveSettings).toHaveBeenCalledWith("w1", "d1", { accepting: false, closedMessage: "" }),
    );
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Closed. Respondents now see your message."),
    );
  });

  it("saves a changed closed message to the live form on blur", async () => {
    setup(published);
    const field = screen.getByLabelText("Closed message");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Done for this year" } });
    // The store is a stub, so the field keeps its old value; blur reads it.
    (field as HTMLTextAreaElement).value = "Done for this year";
    act(() => field.blur());
    await waitFor(() =>
      expect(setFormLiveSettings).toHaveBeenCalledWith("w1", "d1", { closedMessage: "Done for this year" }),
    );
  });

  it("keeps the toggle draft-only before the first publish", () => {
    const { store } = setup({ ...published, publication: null });
    fireEvent.click(screen.getByRole("switch", { name: "Accepting responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ accepting: false });
    expect(setFormLiveSettings).not.toHaveBeenCalled();
    // Nothing is live yet, so no group says when its settings apply.
    expect(document.querySelectorAll("[data-when-caption]")).toHaveLength(0);
  });

  it("captions each group with when its settings reach respondents once published", () => {
    setup(published);
    const caption = (heading: string) =>
      screen.getByRole("heading", { name: heading }).closest("section")!.querySelector("[data-when-caption]")
        ?.textContent;
    expect(caption("Responses")).toBe("Changes the live form right away");
    expect(caption("Respondents")).toBe("Reaches respondents when you publish");
    // One neutral caption per group, no per-row chips.
    expect(document.querySelectorAll("[data-when]")).toHaveLength(0);
    expect(screen.getByRole("switch", { name: "Accepting responses" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Who can respond" })).toBeInTheDocument();
    const learn = screen.getByRole("link", {
      name: "Learn more about settings that apply now and on publish",
    });
    expect(learn).toHaveAttribute("href", expect.stringMatching(/^https:\/\/wafflebase\.io\/docs\//));
    expect(learn).toHaveAttribute("target", "_blank");
  });

  it("fades the one-response row while anyone with the link can respond", () => {
    const def = createFormDefinition("IT");
    def.settings = { ...def.settings, audience: "link" };
    setup(published, def);
    const toggle = screen.getByRole("switch", { name: "Limit to one response per member" });
    expect(toggle).toBeDisabled();
    // The label and hint fade with the switch, not just the switch.
    expect(toggle.closest("[aria-disabled]")).toHaveAttribute("aria-disabled", "true");
    cleanup();
    setup(published);
    expect(
      screen.getByRole("switch", { name: "Limit to one response per member" }).closest("[aria-disabled]"),
    ).toBeNull();
  });

  it("opens the linked sheet in a new tab", () => {
    setup(published);
    const open = screen.getByRole("link", { name: "Open in sheet" });
    expect(open).toHaveAttribute("href", "/s/s1");
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("says publishing creates the sheet and folds the existing-sheet picker", () => {
    setup({ ...published, publication: null, link: null });
    expect(screen.getByText("A response sheet is created when you publish.")).toBeInTheDocument();
    expect(screen.queryByText(/in the sheet/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link a new sheet" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Choose sheet" })).not.toBeInTheDocument();
    const disclosure = screen.getByRole("button", { name: "Use an existing sheet…" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("combobox", { name: "Choose sheet" })).toBeInTheDocument();
  });

  it("keeps the draft equal to the publication after a live change", async () => {
    const def = createFormDefinition("IT");
    const { hasChanges } = setup(published, def, def);
    expect(hasChanges()).toBe(false);
    fireEvent.click(screen.getByRole("switch", { name: "Accepting responses" }));
    // The draft moves first; the cached publication catches up on success.
    expect(hasChanges()).toBe(true);
    await waitFor(() => expect(hasChanges()).toBe(false));
  });

  it("does not patch the publication when the live change fails", async () => {
    setFormLiveSettings.mockRejectedValue(new Error("down"));
    const def = createFormDefinition("IT");
    const { hasChanges } = setup(published, def, def);
    fireEvent.click(screen.getByRole("switch", { name: "Notify me of new responses" }));
    await waitFor(() => expect(setFormLiveSettings).toHaveBeenCalled());
    // Still a draft change: it reaches respondents on the next publish.
    await waitFor(() => expect(hasChanges()).toBe(true));
  });

  it("turns notify on for the live form and the draft", async () => {
    const def = createFormDefinition("IT");
    const { store, hasChanges } = setup(published, def, def);
    fireEvent.click(screen.getByRole("switch", { name: "Notify me of new responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ notify: true });
    await waitFor(() =>
      expect(setFormLiveSettings).toHaveBeenCalledWith("w1", "d1", { notify: true }),
    );
    await waitFor(() => expect(hasChanges()).toBe(false));
  });

  it("writes notify to the draft only before the first publish", () => {
    const { store } = setup({ ...published, publication: null });
    fireEvent.click(screen.getByRole("switch", { name: "Notify me of new responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ notify: true });
    expect(setFormLiveSettings).not.toHaveBeenCalled();
  });

  it("shows the form's time zone", () => {
    const def = createFormDefinition("IT");
    def.settings.timeZone = "Asia/Seoul";
    setup(published, def);
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveTextContent("Asia/Seoul");
  });

  it("searches every time zone and applies the pick live", async () => {
    const def = createFormDefinition("IT");
    def.settings.timeZone = "Asia/Seoul";
    const { store, hasChanges } = setup(published, def, def);
    fireEvent.click(screen.getByRole("combobox", { name: "Time zone" }));
    const search = await screen.findByRole("combobox", { name: "Search time zones" });
    const all = screen.getAllByRole("option");
    // Beyond the old 25-zone shortlist.
    expect(all.length).toBeGreaterThan(100);
    fireEvent.change(search, { target: { value: "kathmandu" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      expect.stringContaining("Asia/Kathmandu"),
    ]);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.setSettings).toHaveBeenCalledWith({ timeZone: "Asia/Kathmandu" });
    await waitFor(() =>
      expect(setFormLiveSettings).toHaveBeenCalledWith("w1", "d1", { timeZone: "Asia/Kathmandu" }),
    );
    await waitFor(() => expect(hasChanges()).toBe(false));
  });

  it("pins this device's time zone first and says when nothing matches", async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setup(published);
    fireEvent.click(screen.getByRole("combobox", { name: "Time zone" }));
    const search = await screen.findByRole("combobox", { name: "Search time zones" });
    const first = screen.getAllByRole("option")[0];
    if (zone && zone !== "UTC") expect(first).toHaveTextContent("This device");
    fireEvent.change(search, { target: { value: "atlantis" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No time zone matches “atlantis”")).toBeInTheDocument();
  });

  it("orders live settings, publish-gated ones, then the link and the sheet", () => {
    setup(published);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Responses",
      "Respondents",
      "Publishing",
      "Response sheet",
    ]);
  });

  it("asks before relinking a linked form to another sheet", () => {
    const { onLink } = setup(published);
    expect(screen.queryByRole("button", { name: "Link a new sheet" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change sheet…" }));
    fireEvent.click(screen.getByRole("button", { name: "Link a new sheet" }));
    expect(onLink).not.toHaveBeenCalled();
    expect(
      screen.getByText("New responses go to the new tab; rows already in Laptop responses stay there."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change sheet" }));
    expect(onLink).toHaveBeenCalledWith(undefined);
  });

  it("links straight away when no sheet is linked", () => {
    const { onLink } = setup({ ...published, link: null });
    fireEvent.click(screen.getByRole("button", { name: "Link a new sheet" }));
    expect(onLink).toHaveBeenCalledWith(undefined);
  });
});
