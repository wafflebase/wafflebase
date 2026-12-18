import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Notification } from "@/api/notifications";
import { NotificationItem } from "../notification-item";

function row(over: Partial<Notification> = {}): Notification {
  return {
    id: "n-1",
    type: "form_response",
    actor: null,
    document: { id: "form-1", title: "Laptop request", type: "form" },
    workspace: { id: "ws-1", name: "Acme" },
    threadId: "3",
    commentId: "3",
    preview: "Laptop request",
    readAt: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    ...over,
  };
}

describe("NotificationItem", () => {
  it("shows the form glyph, not a '?' avatar, on a form_response row", () => {
    render(<NotificationItem notification={row()} onSelect={vi.fn()} />);
    const glyph = screen.getByTestId("notification-glyph");
    expect(glyph.querySelector("svg")).not.toBeNull();
    expect(glyph.querySelector("svg")?.getAttribute("class")).toContain(
      "text-type-form",
    );
    expect(screen.queryByText("?")).toBeNull();
  });

  it("keeps the actor avatar on a comment row", () => {
    render(
      <NotificationItem
        notification={row({
          type: "comment_mention",
          actor: { id: 7, username: "Ann Lee", photo: null },
          document: { id: "doc-1", title: "Plan", type: "doc" },
        })}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("notification-glyph")).toBeNull();
  });
});
