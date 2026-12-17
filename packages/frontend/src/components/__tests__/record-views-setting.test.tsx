/**
 * "Record my document views" in account settings: an optimistic switch
 * that rolls back with a toast when the server refuses, and is absent
 * against a backend without the setting. Turning it off reaches the shared
 * setting (which the member tracker reads) at once; turning it on only once
 * the server confirms.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const fetchRecordViews = vi.fn(() => Promise.resolve<boolean | null>(true));
const setRecordViews = vi.fn((next: boolean) => Promise.resolve(next));
vi.mock("@/api/analytics", () => ({
  fetchRecordViews: () => fetchRecordViews(),
  setRecordViews: (next: boolean) => setRecordViews(next),
}));
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => toastError(m) } }));

import { AuthExpiredError } from "@/api/auth";
import { RecordViewsSetting } from "@/components/record-views-setting";
import { RECORD_VIEWS_KEY } from "@/hooks/use-record-views";

let client: QueryClient;
function renderSetting() {
  client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <RecordViewsSetting />
    </QueryClientProvider>,
  );
}

const item = () =>
  screen.findByRole("switch", { name: "Record my document views" });

describe("RecordViewsSetting", () => {
  beforeEach(() => {
    fetchRecordViews.mockReset().mockResolvedValue(true);
    setRecordViews.mockReset().mockImplementation((next) => Promise.resolve(next));
    toastError.mockReset();
  });

  it("shows the setting with its helper text, checked by default", async () => {
    renderSetting();
    const el = await item();
    expect(el.getAttribute("aria-checked")).toBe("true");
    expect(el).toHaveAccessibleDescription(
      "Adds your opens to workspace view counts. Your name is never shown.",
    );
  });

  it("flips at once and saves", async () => {
    renderSetting();
    fireEvent.click(await item());
    expect((await item()).getAttribute("aria-checked")).toBe("false");
    await waitFor(() => expect(setRecordViews).toHaveBeenCalledWith(false));
    expect((await item()).getAttribute("aria-checked")).toBe("false");
  });

  it("flips back with a toast when the server refuses", async () => {
    setRecordViews.mockRejectedValue(new Error("nope"));
    renderSetting();
    fireEvent.click(await item());
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect((await item()).getAttribute("aria-checked")).toBe("true");
  });

  it("stops recording at once when turned off", async () => {
    setRecordViews.mockReturnValue(new Promise(() => {}));
    renderSetting();
    fireEvent.click(await item());
    await waitFor(() =>
      expect(client.getQueryData(RECORD_VIEWS_KEY)).toBe(false),
    );
  });

  it("starts recording only once the server confirms turning it on", async () => {
    fetchRecordViews.mockResolvedValue(false);
    let confirm: (v: boolean) => void = () => {};
    setRecordViews.mockReturnValue(
      new Promise<boolean>((resolve) => (confirm = resolve)),
    );
    renderSetting();
    fireEvent.click(await item());

    // The check shows the pending value; the setting the tracker reads
    // does not move yet.
    await waitFor(async () =>
      expect((await item()).getAttribute("aria-checked")).toBe("true"),
    );
    expect(setRecordViews).toHaveBeenCalledWith(true);
    expect(client.getQueryData(RECORD_VIEWS_KEY)).toBe(false);

    confirm(true);
    await waitFor(() =>
      expect(client.getQueryData(RECORD_VIEWS_KEY)).toBe(true),
    );
    expect((await item()).getAttribute("aria-checked")).toBe("true");
  });

  it("never starts recording when turning it on fails", async () => {
    fetchRecordViews.mockResolvedValue(false);
    setRecordViews.mockRejectedValue(new Error("nope"));
    renderSetting();
    fireEvent.click(await item());
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(client.getQueryData(RECORD_VIEWS_KEY)).toBe(false);
    expect((await item()).getAttribute("aria-checked")).toBe("false");
  });

  it("rolls back without a toast when the session has expired", async () => {
    setRecordViews.mockRejectedValue(new AuthExpiredError());
    renderSetting();
    fireEvent.click(await item());
    await waitFor(() =>
      expect(client.getQueryData(RECORD_VIEWS_KEY)).toBe(true),
    );
    await waitFor(async () =>
      expect((await item()).getAttribute("aria-checked")).toBe("true"),
    );
    expect(setRecordViews).toHaveBeenCalledWith(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("is absent against a backend without the setting", async () => {
    fetchRecordViews.mockResolvedValue(null);
    renderSetting();
    await waitFor(() => expect(fetchRecordViews).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Record my document views")).toBeNull();
  });
});
