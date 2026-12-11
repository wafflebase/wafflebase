import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AddEmojiDialog } from "@/components/chat/add-emoji-dialog";

vi.mock("@/components/chat/custom-emoji-dialog", () => ({
  default: ({ open }: { open: boolean }) => (
    <div data-testid="dialog" data-open={String(open)} />
  ),
}));

function renderWrapper(open: boolean) {
  const client = new QueryClient();
  const ui = (o: boolean) => (
    <QueryClientProvider client={client}>
      <AddEmojiDialog workspaceId="w1" open={o} onOpenChange={() => {}} />
    </QueryClientProvider>
  );
  const view = render(ui(open));
  return { rerender: (o: boolean) => view.rerender(ui(o)) };
}

describe("AddEmojiDialog", () => {
  it("loads nothing until it is first opened", () => {
    renderWrapper(false);
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("loads the dialog on first open", async () => {
    renderWrapper(true);
    expect(await screen.findByTestId("dialog")).toHaveAttribute(
      "data-open",
      "true",
    );
  });

  it("stays mounted after closing, so the close can animate", async () => {
    const { rerender } = renderWrapper(false);
    rerender(true);
    await screen.findByTestId("dialog");
    rerender(false);
    await waitFor(() =>
      expect(screen.getByTestId("dialog")).toHaveAttribute(
        "data-open",
        "false",
      ),
    );
  });
});
