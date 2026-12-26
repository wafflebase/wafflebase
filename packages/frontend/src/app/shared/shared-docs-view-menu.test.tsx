import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EditorAPI } from "@wafflebase/docs";

const device = vi.hoisted(() => ({ phone: true }));
vi.mock("@/app/docs/docs-view-mode", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isTouchPhone: () => device.phone,
}));

import { SharedDocsViewMenu } from "./shared-docs-view-menu";

function stubEditor(reading: boolean) {
  return {
    requestFind: vi.fn(),
    isReading: () => reading,
    onReadingChange: () => () => {},
  } as unknown as EditorAPI;
}

const trigger = () => screen.queryByRole("button", { name: "View options" });

afterEach(() => {
  cleanup();
  device.phone = true;
});

describe("SharedDocsViewMenu", () => {
  it("gives a phone viewer Find and the page view", async () => {
    const user = userEvent.setup();
    const editor = stubEditor(false);
    render(<SharedDocsViewMenu editor={editor} zoom={null} readOnly />);

    await user.click(trigger()!);
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Page view" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Find" }));
    await vi.waitFor(() => expect(editor.requestFind).toHaveBeenCalledOnce());
  });

  it("gives an editor the menu only while the toolbar is away", () => {
    render(
      <SharedDocsViewMenu
        editor={stubEditor(false)}
        zoom={null}
        readOnly={false}
      />,
    );
    expect(trigger()).toBeNull();
    cleanup();
    render(
      <SharedDocsViewMenu
        editor={stubEditor(true)}
        zoom={null}
        readOnly={false}
      />,
    );
    expect(trigger()).not.toBeNull();
  });

  it("is absent off a phone", () => {
    device.phone = false;
    render(<SharedDocsViewMenu editor={stubEditor(false)} zoom={null} readOnly />);
    expect(trigger()).toBeNull();
  });
});
