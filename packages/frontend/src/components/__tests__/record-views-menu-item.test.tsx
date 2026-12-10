/**
 * "Record my document views" in the account menu: an optimistic checkbox
 * that rolls back with a toast when the server refuses, and is absent
 * against a backend without the setting.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "@/components/ui/dropdown-menu";

const fetchRecordViews = vi.fn(() => Promise.resolve<boolean | null>(true));
const setRecordViews = vi.fn((next: boolean) => Promise.resolve(next));
vi.mock("@/api/analytics", () => ({
  fetchRecordViews: () => fetchRecordViews(),
  setRecordViews: (next: boolean) => setRecordViews(next),
}));
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => toastError(m) } }));

import { RecordViewsMenuItem } from "@/components/record-views-menu-item";

function renderOpenMenu() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DropdownMenu open>
        <DropdownMenuContent>
          <RecordViewsMenuItem />
        </DropdownMenuContent>
      </DropdownMenu>
    </QueryClientProvider>,
  );
}

const item = () =>
  screen.findByRole("menuitemcheckbox", { name: /^Record my document views/ });

describe("RecordViewsMenuItem", () => {
  beforeEach(() => {
    fetchRecordViews.mockReset().mockResolvedValue(true);
    setRecordViews.mockReset().mockImplementation((next) => Promise.resolve(next));
    toastError.mockReset();
  });

  it("shows the setting with its helper text, checked by default", async () => {
    renderOpenMenu();
    const el = await item();
    expect(el.getAttribute("aria-checked")).toBe("true");
    expect(el.textContent).toContain(
      "Adds your opens to workspace view counts. Your name is never shown.",
    );
  });

  it("flips at once and saves", async () => {
    renderOpenMenu();
    fireEvent.click(await item());
    expect((await item()).getAttribute("aria-checked")).toBe("false");
    await waitFor(() => expect(setRecordViews).toHaveBeenCalledWith(false));
    expect((await item()).getAttribute("aria-checked")).toBe("false");
  });

  it("flips back with a toast when the server refuses", async () => {
    setRecordViews.mockRejectedValue(new Error("nope"));
    renderOpenMenu();
    fireEvent.click(await item());
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect((await item()).getAttribute("aria-checked")).toBe("true");
  });

  it("is absent against a backend without the setting", async () => {
    fetchRecordViews.mockResolvedValue(null);
    renderOpenMenu();
    await waitFor(() => expect(fetchRecordViews).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Record my document views")).toBeNull();
  });
});
