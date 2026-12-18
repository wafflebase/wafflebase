import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FormHeaderActions, type PublishState } from "./form-header-actions";
import type { SendFormInfo } from "./send-form-popover";

afterEach(cleanup);

const info: SendFormInfo = {
  respondUrl: "https://example.test/r/abc",
  audience: "link",
  accepting: true,
  sheetTitle: "IT request (Responses)",
};

function renderActions(publishState: PublishState, sendOpen = false) {
  const props = {
    publishState,
    publishing: false,
    canPublish: true,
    onPublish: vi.fn(),
    onPreview: vi.fn(),
    sendInfo: publishState === "unpublished" ? null : info,
    sendOpen,
    onSendOpenChange: vi.fn(),
    onCopyLink: vi.fn(),
  };
  render(
    <TooltipProvider>
      <FormHeaderActions {...props} />
    </TooltipProvider>,
  );
  return props;
}

describe("FormHeaderActions", () => {
  it("offers only Publish before the first publish", () => {
    const props = renderActions("unpublished");
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(props.onPublish).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("names unpublished changes and keeps Send secondary", () => {
    const props = renderActions("changes");
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    expect(props.onPublish).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" }).className).not.toContain("bg-primary");
  });

  it("goes quiet once published and up to date", () => {
    const props = renderActions("published");
    const published = screen.getByRole("button", { name: "Published" });
    expect(published.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(published);
    expect(props.onPublish).not.toHaveBeenCalled();
    // With nothing to publish, Send is the one primary action.
    expect(screen.getByRole("button", { name: "Send" }).className).toContain("bg-primary");
  });

  it("shows the respond link, audience, state and sheet in Send", () => {
    renderActions("published", true);
    expect(screen.getByDisplayValue(info.respondUrl)).toBeTruthy();
    expect(screen.getByText("Anyone with the link · anonymous")).toBeTruthy();
    expect(screen.getByText("Accepting responses")).toBeTruthy();
    expect(screen.getByText("Responses go to IT request (Responses)")).toBeTruthy();
  });
});
