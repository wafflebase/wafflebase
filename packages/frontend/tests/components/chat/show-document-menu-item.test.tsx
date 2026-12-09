import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ShowDocumentMenuItem } from "@/components/chat/show-document-menu-item";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/*
 * "Show which document I'm in" in the account menu
 * (docs/design/chat-presence.md § Where a person is): on by default, flips
 * at once, and flips back when the server refuses.
 */

const fetchShowDocumentSpy = vi.fn<() => Promise<boolean | null>>();
const setShowDocumentSpy = vi.fn<(show: boolean) => Promise<boolean>>();
vi.mock("@/api/chat-live", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chat-live")>();
  return {
    ...actual,
    fetchShowDocument: () => fetchShowDocumentSpy(),
    setShowDocument: (show: boolean) => setShowDocumentSpy(show),
  };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

afterEach(() => vi.clearAllMocks());

function renderMenu() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <DropdownMenu open>
        <DropdownMenuTrigger>Account</DropdownMenuTrigger>
        <DropdownMenuContent>
          <ShowDocumentMenuItem />
        </DropdownMenuContent>
      </DropdownMenu>
    </QueryClientProvider>,
  );
}

const item = () =>
  screen.findByRole("menuitemcheckbox", {
    name: /^Show which document I'm in/,
  });

describe("ShowDocumentMenuItem", () => {
  it("shows the setting checked by default and turns it off", async () => {
    fetchShowDocumentSpy.mockResolvedValue(true);
    let resolve: (v: boolean) => void = () => {};
    setShowDocumentSpy.mockReturnValue(new Promise((r) => (resolve = r)));
    renderMenu();
    expect(await item()).toHaveAttribute("aria-checked", "true");

    fireEvent.click(await item());
    // Optimistic: the check flips before the server answers.
    await waitFor(async () =>
      expect(await item()).toHaveAttribute("aria-checked", "false"),
    );
    expect(setShowDocumentSpy).toHaveBeenCalledWith(false);
    resolve(false);
    await waitFor(async () =>
      expect(await item()).toHaveAttribute("aria-checked", "false"),
    );
  });

  it("flips back when the server refuses", async () => {
    fetchShowDocumentSpy.mockResolvedValue(true);
    setShowDocumentSpy.mockRejectedValue(new Error("nope"));
    renderMenu();
    fireEvent.click(await item());
    await waitFor(() => expect(setShowDocumentSpy).toHaveBeenCalled());
    await waitFor(async () =>
      expect(await item()).toHaveAttribute("aria-checked", "true"),
    );
  });

  it("shows nothing against a backend without the setting", async () => {
    fetchShowDocumentSpy.mockResolvedValue(null);
    renderMenu();
    await waitFor(() => expect(fetchShowDocumentSpy).toHaveBeenCalled());
    expect(screen.queryByRole("menuitemcheckbox")).toBeNull();
  });
});
