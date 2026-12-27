/**
 * The Share trigger is shared by every editor header, so its label is
 * asserted once here: visible "Share" text (screen-reader-only below md)
 * and the `aria-label="Share"` the template seed script clicks.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ShareLinkListItem } from "@/api/share-links";
import { ShareDialog } from "./share-dialog";

const getShareLinks = vi.fn();
const createShareLink = vi.fn();
const syncShareCard = vi.fn();
const toastError = vi.fn();

vi.mock("@/api/share-links", () => ({
  getShareLinks: (...a: unknown[]) => getShareLinks(...a),
  createShareLink: (...a: unknown[]) => createShareLink(...a),
  deleteShareLink: vi.fn(),
  shareLinkUrl: (token: string) => `https://example.test/s/${token}`,
}));
vi.mock("@/lib/share-card-sync", () => ({
  syncShareCard: (...a: unknown[]) => syncShareCard(...a),
}));
vi.mock("@/components/template-share-section", () => ({
  TemplateShareSection: () => null,
}));
vi.mock("@/components/qr-code", () => ({ QrCodePopover: () => null }));
vi.mock("sonner", () => ({
  toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() },
}));

describe("ShareDialog trigger", () => {
  it("carries a visible Share label beside its icon", () => {
    render(
      <TooltipProvider>
        <ShareDialog documentId="doc-1" />
      </TooltipProvider>,
    );
    const trigger = screen.getByRole("button", { name: "Share" });
    expect(trigger).toHaveAttribute("aria-label", "Share");
    const label = trigger.querySelector("span");
    expect(label).toHaveTextContent("Share");
    // Below md the header is the mobile shell's: the label collapses to a
    // screen-reader-only name rather than disappearing.
    expect(label?.className).toContain("sr-only");
    expect(label?.className).toContain("md:not-sr-only");
  });
});

function link(overrides: Partial<ShareLinkListItem> = {}): ShareLinkListItem {
  return {
    id: "l1",
    token: "tok",
    role: "viewer",
    documentId: "doc-1",
    createdBy: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: null,
    canDelete: true,
    ...overrides,
  };
}

const PERMISSIONS = { canCreateEditorLink: true };

function renderDialog() {
  return render(
    <TooltipProvider>
      <ShareDialog documentId="doc-1" />
    </TooltipProvider>,
  );
}

async function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await screen.findByText("Share document");
}

/** Lets the lazy `import()` and the promise chain behind it settle. */
async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

describe("ShareDialog share card", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    syncShareCard.mockResolvedValue(true);
  });

  it("refreshes the card once on open when a live link exists", async () => {
    getShareLinks.mockResolvedValue({ links: [link()], permissions: PERMISSIONS });
    renderDialog();
    await openDialog();
    await waitFor(() => expect(syncShareCard).toHaveBeenCalledWith("doc-1"));
    await flush();
    expect(syncShareCard).toHaveBeenCalledTimes(1);
  });

  it("does not refresh without a live link", async () => {
    getShareLinks.mockResolvedValue({
      links: [link({ expiresAt: "2000-01-01T00:00:00.000Z" })],
      permissions: PERMISSIONS,
    });
    renderDialog();
    await openDialog();
    await screen.findByText("Expired");
    await flush();
    expect(syncShareCard).not.toHaveBeenCalled();
  });

  it("refreshes right after the first link is created", async () => {
    getShareLinks.mockResolvedValue({ links: [], permissions: PERMISSIONS });
    createShareLink.mockResolvedValue(link());
    renderDialog();
    await openDialog();
    const create = screen.getByRole("button", { name: "Create link" });
    await waitFor(() => expect(create).toBeEnabled());
    expect(syncShareCard).not.toHaveBeenCalled();

    fireEvent.click(create);
    await waitFor(() => expect(syncShareCard).toHaveBeenCalledWith("doc-1"));

    // A second link in the same open does not redraw again.
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(createShareLink).toHaveBeenCalledTimes(2));
    await flush();
    expect(syncShareCard).toHaveBeenCalledTimes(1);
  });

  it("refreshes again on the next open", async () => {
    getShareLinks.mockResolvedValue({ links: [link()], permissions: PERMISSIONS });
    renderDialog();
    await openDialog();
    await waitFor(() => expect(syncShareCard).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByText("Share document")).not.toBeInTheDocument(),
    );
    await openDialog();
    await waitFor(() => expect(syncShareCard).toHaveBeenCalledTimes(2));
  });

  it("swallows a failed refresh without telling the user", async () => {
    getShareLinks.mockResolvedValue({ links: [link()], permissions: PERMISSIONS });
    syncShareCard.mockRejectedValue(new Error("upload failed"));
    renderDialog();
    await openDialog();
    await waitFor(() => expect(syncShareCard).toHaveBeenCalled());
    await flush();
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.getByText("Share document")).toBeInTheDocument();
  });

  it("does not refresh when the links cannot be loaded", async () => {
    getShareLinks.mockRejectedValue(new Error("403"));
    renderDialog();
    await openDialog();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await flush();
    expect(syncShareCard).not.toHaveBeenCalled();
  });
});

describe("ShareDialog over plain http", () => {
  beforeEach(() => vi.clearAllMocks());

  it("copies a link from inside the dialog, or says it could not", async () => {
    // jsdom, like a page on a LAN address, has no `navigator.clipboard`.
    expect(navigator.clipboard).toBeUndefined();
    let copied = "";
    let allowed = true;
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => {
        if (!allowed) return false;
        const event = new Event("copy", { bubbles: true, cancelable: true });
        Object.assign(event, {
          clipboardData: { setData: (_: string, v: string) => (copied = v) },
        });
        document.body.dispatchEvent(event);
        return true;
      },
    });
    try {
      getShareLinks.mockResolvedValue({ links: [link()], permissions: PERMISSIONS });
      renderDialog();
      await openDialog();
      const copy = await screen.findByRole("button", { name: /copy/i });
      fireEvent.click(copy);
      await flush();
      expect(copied).toBe("https://example.test/s/tok");
      expect(toastError).not.toHaveBeenCalled();

      allowed = false;
      fireEvent.click(copy);
      await flush();
      expect(toastError).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });
});
