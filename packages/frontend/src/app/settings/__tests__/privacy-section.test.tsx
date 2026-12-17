import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

vi.mock("@/api/chat-live", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chat-live")>()),
  fetchShowDocument: () => Promise.resolve(true),
}));
vi.mock("@/api/analytics", () => ({
  fetchRecordViews: () => Promise.resolve(false),
  setRecordViews: vi.fn(),
}));
vi.mock("@/app/settings/blocked-users-section", () => ({
  BlockedUsersSection: () => <h2>Blocked users</h2>,
}));

import { PrivacySection } from "@/app/settings/privacy-section";

afterEach(() => setLocale(DEFAULT_LOCALE));

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PrivacySection />
    </QueryClientProvider>,
  );
}

describe("Settings privacy", () => {
  it("holds the presence and view-recording switches above blocked users", async () => {
    renderSection();
    expect(
      await screen.findByRole("switch", { name: "Show which document I'm in" }),
    ).toBeChecked();
    expect(
      await screen.findByRole("switch", { name: "Record my document views" }),
    ).not.toBeChecked();
    expect(screen.getByRole("heading", { name: "Blocked users" })).toBeTruthy();
  });

  it("renders in Korean", async () => {
    setLocale("ko");
    renderSection();
    expect(screen.getByRole("heading", { name: "개인정보" })).toBeTruthy();
    expect(
      await screen.findByRole("switch", { name: "내가 보고 있는 문서 표시" }),
    ).toBeTruthy();
  });
});
