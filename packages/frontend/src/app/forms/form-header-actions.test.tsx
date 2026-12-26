import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HeaderPlacementContext, type HeaderPlacement } from "@/components/header-placement";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { FormHeaderActions, type PublishState } from "./form-header-actions";
import type { SendFormInfo } from "./send-form-popover";

afterEach(cleanup);

const info: SendFormInfo = {
  respondUrl: "https://example.test/r/abc",
  title: "IT request",
  audience: "link",
  accepting: true,
  sheetTitle: "IT request (Responses)",
  sheetHref: "/s/sheet-1",
};

function renderActions(
  publishState: PublishState,
  {
    sendOpen = false,
    accepting = true,
    placement = "bar",
    extra = {},
  }: {
    sendOpen?: boolean;
    accepting?: boolean;
    placement?: HeaderPlacement;
    extra?: Partial<Parameters<typeof FormHeaderActions>[0]>;
  } = {},
) {
  const props = {
    publishState,
    publishing: false,
    canPublish: true,
    onPublish: vi.fn(),
    onPreview: vi.fn(),
    sendInfo: publishState === "unpublished" ? null : { ...info, accepting },
    sendOpen,
    onSendOpenChange: vi.fn(),
    onCopyLink: vi.fn(),
    onReopen: vi.fn(),
    onDiscard: publishState === "changes" ? vi.fn() : undefined,
    ...extra,
  };
  const actions = <FormHeaderActions {...props} />;
  render(
    <TooltipProvider>
      <HeaderPlacementContext.Provider value={placement}>
        {placement === "menu" ? (
          <DropdownMenu open>
            <DropdownMenuContent>{actions}</DropdownMenuContent>
          </DropdownMenu>
        ) : (
          actions
        )}
      </HeaderPlacementContext.Provider>
    </TooltipProvider>,
    { wrapper: MemoryRouter },
  );
  return props;
}

async function openPublishMenu() {
  const trigger = screen.getByRole("button", { name: "More options" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  return screen.findByRole("menu");
}

describe("FormHeaderActions", () => {
  it("offers only Publish before the first publish", () => {
    const props = renderActions("unpublished");
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(props.onPublish).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More options" })).toBeNull();
  });

  it("opens the keyboard-shortcut sheet from More options, even before publishing", async () => {
    const onShortcuts = vi.fn();
    renderActions("unpublished", { extra: { onShortcuts } });
    await openPublishMenu();
    expect(screen.queryByRole("menuitem", { name: "Publish again" })).toBeNull();
    const item = screen.getByRole("menuitem", { name: /^Keyboard shortcuts/ });
    // Labelled with its key, which is Mod+/ (Ctrl+/ in jsdom).
    expect(item).toHaveTextContent("Ctrl+/");
    expect(item).toHaveAttribute("aria-keyshortcuts", "Control+/");
    fireEvent.click(item);
    await waitFor(() => expect(onShortcuts).toHaveBeenCalled());
  });

  it("says what changed in the Publish changes tooltip", async () => {
    renderActions("changes", {
      extra: { changesSummary: "2 questions and the theme changed since the last publish." },
    });
    fireEvent.focus(screen.getByRole("button", { name: "Publish changes" }));
    expect(
      (await screen.findAllByText(/2 questions and the theme changed since the last publish\./))
        .length,
    ).toBeGreaterThan(0);
  });

  it("names unpublished changes and keeps Send secondary", () => {
    const props = renderActions("changes");
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    expect(props.onPublish).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" }).className).not.toContain("bg-primary");
    // The status chip stays and says a draft waits.
    expect(screen.queryByText("Published · Live")).toBeNull();
    expect(screen.getByText("Live · unpublished changes")).toBeTruthy();
  });

  it("counts the changes on the publish button", () => {
    renderActions("changes", { extra: { changesCount: 3 } });
    expect(screen.getByRole("button", { name: "Publish 3 changes" }).textContent).toBe(
      "Publish 3 changes",
    );
    cleanup();
    renderActions("changes", { extra: { changesCount: 1 } });
    expect(screen.getByRole("button", { name: "Publish 1 change" })).toBeTruthy();
  });

  it("offers Discard changes from the publish menu while there are changes", async () => {
    const props = renderActions("changes");
    const menu = await openPublishMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Discard changes" }));
    // After the menu has closed, so the dialog does not inherit its lock.
    await waitFor(() => expect(props.onDiscard).toHaveBeenCalled());
    expect(menu).toBeTruthy();
  });

  it("swaps the publish control for a quiet status chip once in sync", async () => {
    const props = renderActions("published");
    expect(screen.queryByRole("button", { name: "Published" })).toBeNull();
    expect(screen.getByText("Published · Live")).toBeTruthy();
    // With nothing to publish, Send is the one primary action.
    expect(screen.getByRole("button", { name: "Send" }).className).toContain("bg-primary");
    await openPublishMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Publish again" }));
    expect(props.onPublish).toHaveBeenCalled();
  });

  it("flags a closed form beside the publish control", () => {
    renderActions("published", { accepting: false });
    expect(screen.getByText("Published · Closed")).toBeTruthy();
    cleanup();
    renderActions("changes", { accepting: false });
    expect(screen.getByText("Closed · unpublished changes")).toBeTruthy();
  });

  it("shows the form link, audience, state and sheet in Send", () => {
    renderActions("published", { sendOpen: true });
    expect(screen.getByLabelText("Form link")).toBeTruthy();
    expect(screen.getByDisplayValue(info.respondUrl)).toBeTruthy();
    expect(screen.getByText("Anyone with the link · anonymous")).toBeTruthy();
    expect(screen.getByText("Accepting responses")).toBeTruthy();
    const sheet = screen.getByRole("link", { name: "Saved to sheet: IT request (Responses)" });
    expect(sheet.getAttribute("href")).toBe("/s/sheet-1");
    expect(sheet.getAttribute("target")).toBe("_blank");
  });

  it("links Send's audience to Settings", () => {
    const onChangeAudience = vi.fn();
    renderActions("published", { sendOpen: true, extra: { onChangeAudience } });
    fireEvent.click(screen.getByRole("button", { name: "Change who can respond" }));
    expect(onChangeAudience).toHaveBeenCalled();
  });

  it("offers the native share sheet only on a coarse pointer", () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const matchMedia = window.matchMedia;
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    window.matchMedia = ((query: string) =>
      ({ matches: query === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    try {
      renderActions("published", { sendOpen: true });
      fireEvent.click(screen.getByRole("button", { name: "Share" }));
      expect(share).toHaveBeenCalledWith({ url: info.respondUrl, title: "IT request" });
    } finally {
      window.matchMedia = matchMedia;
      delete (navigator as { share?: unknown }).share;
    }
    cleanup();
    renderActions("published", { sendOpen: true });
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  });

  it("warns in Send when the form is closed and reopens it", () => {
    const props = renderActions("published", { sendOpen: true, accepting: false });
    expect(screen.getByText("Closed — respondents see your closed message")).toBeTruthy();
    expect(screen.queryByText("Accepting responses")).toBeNull();
    // Reopen leads; Send itself steps back to outline.
    const reopen = screen.getByRole("button", { name: "Reopen" });
    expect(reopen.className).toContain("bg-primary");
    expect(screen.getByRole("button", { name: "Send" }).className).not.toContain("bg-primary");
    fireEvent.click(reopen);
    expect(props.onReopen).toHaveBeenCalled();
  });

  describe("on a phone", () => {
    it("keeps Send in the row once published and in sync", () => {
      const props = renderActions("published", { placement: "compact" });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      expect(props.onSendOpenChange).toHaveBeenCalledWith(true);
      expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
    });

    it("keeps Publish changes in the row while there are changes", () => {
      renderActions("changes", { placement: "compact" });
      expect(screen.getByRole("button", { name: "Publish changes" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    });

    it("shows the change count as a badge on the shortened Publish", () => {
      renderActions("changes", { placement: "compact", extra: { changesCount: 3 } });
      const button = screen.getByRole("button", { name: "Publish 3 changes" });
      expect(button.textContent).toBe("Publish3");
    });

    it("heads the More menu with the published state", () => {
      renderActions("changes", { placement: "menu" });
      const menu = screen.getByRole("menu");
      expect(menu.firstElementChild?.textContent).toBe("Live · unpublished changes");
    });

    it("moves the published state and Publish again into the More menu", () => {
      renderActions("published", { placement: "menu", accepting: false });
      expect(screen.getByText("Published · Closed")).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: "Publish again" })).toBeTruthy();
      // Send is in the row, so the menu does not repeat it.
      expect(screen.queryByRole("menuitem", { name: "Send" })).toBeNull();
    });

    it("lists Send and Discard changes in the More menu while there are changes", () => {
      renderActions("changes", { placement: "menu" });
      expect(screen.getByRole("menuitem", { name: "Send" })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: "Discard changes" })).toBeTruthy();
    });
  });
});
