import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { FormStore } from "./form-store";
import { FormThemePanel } from "./form-theme-panel";

afterEach(() => {
  cleanup();
  setLocale(DEFAULT_LOCALE);
});

function setup() {
  const store = { setTheme: vi.fn(), applyPreset: vi.fn() } as unknown as FormStore & {
    setTheme: ReturnType<typeof vi.fn>;
  };
  render(
    <TooltipProvider>
      <FormThemePanel theme={{ preset: "maple" }} store={store} workspaceId="w1" />
    </TooltipProvider>,
  );
  return store;
}

describe("FormThemePanel", () => {
  it("shows every override under Customize, with no disclosure", () => {
    setup();
    const customize = screen.getByRole("region", { name: "Customize" });
    expect(within(customize).getByText("Header image")).toBeInTheDocument();
    expect(within(customize).getByRole("group", { name: "Accent" })).toBeInTheDocument();
    expect(within(customize).getByText("Fonts")).toBeInTheDocument();
    expect(within(customize).getByRole("group", { name: "Background" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { expanded: false })).not.toBeInTheDocument();
  });

  it("names accent swatches by color, not hex", () => {
    const store = setup();
    const names = screen
      .getAllByRole("button", { name: /^Accent / })
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([
      "Accent Syrup",
      "Accent Denim",
      "Accent Leaf",
      "Accent Berry",
      "Accent Teal",
      "Accent Charcoal",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Accent Teal" }));
    expect(store.setTheme).toHaveBeenCalledWith({ accent: "#1F6F6B" });
  });

  it("speaks Korean", () => {
    setLocale("ko");
    setup();
    expect(screen.getByRole("button", { name: "강조 색상 틸" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연한 색" })).toBeInTheDocument();
  });
});
