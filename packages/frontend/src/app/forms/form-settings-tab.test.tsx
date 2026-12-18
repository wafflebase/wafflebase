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
import type { FormStore } from "./form-store";
import { FormSettingsTab } from "./form-settings-tab";

const setFormAccepting = vi.fn();
vi.mock("@/api/forms", () => ({
  setFormAccepting: (...a: unknown[]) => setFormAccepting(...a),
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
  setFormAccepting.mockReset();
  setFormAccepting.mockResolvedValue({});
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
};

function setup(status: FormStatus | undefined, def: FormDefinition = createFormDefinition("IT")) {
  const store = { setSettings: vi.fn() } as unknown as FormStore & {
    setSettings: ReturnType<typeof vi.fn>;
  };
  const onLink = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  return { store, onLink };
}

describe("FormSettingsTab", () => {
  it("closes a published form right away and keeps the draft in step", async () => {
    const { store } = setup(published);
    fireEvent.click(screen.getByRole("switch", { name: "Accepting responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ accepting: false });
    await waitFor(() => expect(setFormAccepting).toHaveBeenCalledWith("w1", "d1", false, ""));
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Closed. Respondents now see your message."),
    );
    expect(screen.queryByText(/Changes to settings reach respondents when you publish/)).not.toBeInTheDocument();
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
      expect(setFormAccepting).toHaveBeenCalledWith("w1", "d1", true, "Done for this year"),
    );
  });

  it("keeps the toggle draft-only before the first publish", () => {
    const { store } = setup({ ...published, publication: null });
    fireEvent.click(screen.getByRole("switch", { name: "Accepting responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ accepting: false });
    expect(setFormAccepting).not.toHaveBeenCalled();
    expect(screen.getByText("Changes to settings reach respondents when you publish.")).toBeInTheDocument();
  });

  it("writes the notify setting", () => {
    const { store } = setup(published);
    fireEvent.click(screen.getByRole("switch", { name: "Notify me of new responses" }));
    expect(store.setSettings).toHaveBeenCalledWith({ notify: true });
  });

  it("shows the form's time zone", () => {
    const def = createFormDefinition("IT");
    def.settings.timeZone = "Asia/Seoul";
    setup(published, def);
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveTextContent("Asia/Seoul");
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
