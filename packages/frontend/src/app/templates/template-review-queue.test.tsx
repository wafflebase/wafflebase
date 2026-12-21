import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import TemplateReviewQueue from "./template-review-queue";
import { toast } from "sonner";
import {
  listTemplatePerformance,
  listTemplateReports,
  listTemplatesForReview,
  resolveTemplateReport,
  reviewTemplate,
} from "@/api/templates";
import { HttpError } from "@/api/http-error";
import { ADMIN_SUMMARY_KEY } from "@/api/admin";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/api/templates", () => ({
  listTemplatesForReview: vi.fn(),
  listTemplateReports: vi.fn(),
  // The Performance section has its own tests (template-performance.test.tsx).
  listTemplatePerformance: vi.fn(() => Promise.resolve([])),
  resolveTemplateReport: vi.fn(),
  reviewTemplate: vi.fn(),
}));

// The preview mounts the real read-only viewer, which needs Yorkie and a
// document. The queue's own behavior is what these tests are about.
vi.mock("@/app/shared/shared-document", () => ({
  SharedDocumentByToken: ({ token }: { token: string }) => (
    <div>previewing {token}</div>
  ),
}));

const SUBMISSION = {
  id: "tpl-1",
  documentId: "doc-1",
  documentType: "sheet",
  title: "Weekly Report",
  description: "A weekly status sheet",
  category: "work",
  tags: [],
  thumbnailId: null,
  visibility: "workspace" as const,
  status: "pending",
  useCount: 0,
  publishedAt: null,
  author: { id: 7, username: "author", photo: null },
  previewToken: "tok-1",
  canManage: false,
  review: { submittedAt: null, reviewedAt: null, note: null, contentAt: null },
};

function renderQueue() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/admin/templates"]}>
        <TemplateReviewQueue />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

describe("TemplateReviewQueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listTemplateReports).mockResolvedValue([]);
  });

  it("explains the allowlist when the backend refuses", async () => {
    // The authority is `WAFFLEBASE_ADMIN_IDS` in the backend, so a
    // non-reviewer reaching this route gets a 403 rather than a hidden link.
    // Telling them why beats a generic failure.
    vi.mocked(listTemplatesForReview).mockRejectedValue(
      new HttpError("Not an admin", 403),
    );
    renderQueue();
    await waitFor(() =>
      expect(screen.getByText(/not an admin/i)).toBeTruthy(),
    );
  });

  it("says so when nothing is waiting", async () => {
    vi.mocked(listTemplatesForReview).mockResolvedValue([]);
    renderQueue();
    await waitFor(() =>
      expect(screen.getByText(/nothing is waiting for review/i)).toBeTruthy(),
    );
  });

  it("sends the reviewer's note with the decision", async () => {
    // The note is the only place a publisher is told why they were rejected —
    // a submission that disappears silently is the failure this pipeline
    // exists to prevent.
    vi.mocked(listTemplatesForReview).mockResolvedValue([SUBMISSION]);
    vi.mocked(reviewTemplate).mockResolvedValue(SUBMISSION);
    renderQueue();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    await userEvent.type(screen.getByPlaceholderText(/reason/i), "too thin");
    await userEvent.click(screen.getByRole("button", { name: /^reject$/i }));

    await waitFor(() =>
      expect(reviewTemplate).toHaveBeenCalledWith(
        "tpl-1",
        "reject",
        "too thin",
        undefined,
      ),
    );
  });

  it.each([
    ["reject", /template rejected/i],
    ["takedown", /template taken down/i],
    ["approve", /template approved/i],
  ] as const)("says %s in words, not by suffixing the verb", async (
    decision,
    expected,
  ) => {
    // `Template ${decision}d` produced "Template rejectd" and "Template
    // takedownd", and only read correctly for "approve" by accident.
    vi.mocked(listTemplatesForReview).mockResolvedValue([SUBMISSION]);
    vi.mocked(reviewTemplate).mockResolvedValue(SUBMISSION);
    renderQueue();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    await userEvent.type(screen.getByPlaceholderText(/reason/i), "note");
    await userEvent.click(
      screen.getByRole("button", {
        name:
          decision === "takedown"
            ? /take down/i
            : new RegExp(`^${decision}$`, "i"),
      }),
    );

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringMatching(expected),
      ),
    );
  });

  it("refreshes the Performance table after a decision", async () => {
    // An approval adds a listing to it and a takedown removes one.
    vi.mocked(listTemplatesForReview).mockResolvedValue([SUBMISSION]);
    vi.mocked(reviewTemplate).mockResolvedValue(SUBMISSION);
    renderQueue();
    await waitFor(() => expect(listTemplatePerformance).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: /^approve$/i }));

    await waitFor(() => expect(listTemplatePerformance).toHaveBeenCalledTimes(2));
  });

  it("refreshes the account menu's admin counts after a decision", async () => {
    // The account menu's counts and avatar dot read ADMIN_SUMMARY_KEY; a
    // decision that leaves it stale keeps announcing work that is done.
    vi.mocked(listTemplatesForReview).mockResolvedValue([SUBMISSION]);
    vi.mocked(reviewTemplate).mockResolvedValue(SUBMISSION);
    const client = renderQueue();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    await userEvent.click(screen.getByRole("button", { name: /^approve$/i }));

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ADMIN_SUMMARY_KEY }),
    );
  });

  it("previews on the submission's own token", async () => {
    // A reviewer belongs to neither the publisher's workspace nor the
    // document, so this token is the only thing that lets them see what they
    // are deciding.
    vi.mocked(listTemplatesForReview).mockResolvedValue([SUBMISSION]);
    renderQueue();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    await userEvent.click(screen.getByRole("button", { name: /preview/i }));
    await waitFor(() =>
      expect(screen.getByText(/previewing tok-1/)).toBeTruthy(),
    );
  });

  it("offers no preview when the link was revoked", async () => {
    vi.mocked(listTemplatesForReview).mockResolvedValue([
      { ...SUBMISSION, previewToken: null },
    ]);
    renderQueue();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());
    expect(
      screen.getByRole("button", { name: /no preview/i }).hasAttribute("disabled"),
    ).toBe(true);
  });
});

describe("TemplateReviewQueue reports", () => {
  const REPORT = {
    id: "rep-1",
    reason: "copyright",
    note: "taken from our site",
    createdAt: "2026-09-03T00:00:00.000Z",
    listing: SUBMISSION,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listTemplatesForReview).mockResolvedValue([]);
  });

  it("shows an open report with its reason", async () => {
    vi.mocked(listTemplateReports).mockResolvedValue([REPORT]);
    renderQueue();
    await waitFor(() =>
      expect(screen.getByText(/taken from our site/)).toBeTruthy(),
    );
  });

  it("closes a report without touching the listing", async () => {
    // A queue that only empties when content is removed pressures whoever
    // drains it toward removing content.
    vi.mocked(listTemplateReports).mockResolvedValue([REPORT]);
    vi.mocked(resolveTemplateReport).mockResolvedValue(undefined);
    renderQueue();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    await userEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    await waitFor(() =>
      expect(resolveTemplateReport).toHaveBeenCalledWith("rep-1", "dismissed"),
    );
    expect(reviewTemplate).not.toHaveBeenCalled();
  });

  it("will not take down on the reporter's words alone", async () => {
    // The note reaches the publisher labelled as a reviewer's decision, so up
    // to 500 characters of reporter-authored text must not pass through under
    // that authority. The button waits for the reviewer to write their own.
    vi.mocked(listTemplateReports).mockResolvedValue([REPORT]);
    renderQueue();
    await waitFor(() => expect(screen.getByText("Weekly Report")).toBeTruthy());

    const takedown = screen.getByRole("button", { name: /take down/i });
    expect(takedown.hasAttribute("disabled")).toBe(true);

    await userEvent.type(
      screen.getByLabelText(/reason for taking down/i),
      "confirmed copyright claim",
    );
    await userEvent.click(screen.getByRole("button", { name: /take down/i }));
    await waitFor(() =>
      expect(reviewTemplate).toHaveBeenCalledWith(
        "tpl-1",
        "takedown",
        "confirmed copyright claim",
        undefined,
      ),
    );
  });

  it("does not ask for reports when the caller is not a reviewer", async () => {
    // A second 403 would only produce a second error state saying the same
    // thing the first one already said.
    vi.mocked(listTemplatesForReview).mockRejectedValue(
      new HttpError("Not an admin", 403),
    );
    renderQueue();
    await waitFor(() =>
      expect(screen.getByText(/not an admin/i)).toBeTruthy(),
    );
    expect(listTemplateReports).not.toHaveBeenCalled();
  });
});
