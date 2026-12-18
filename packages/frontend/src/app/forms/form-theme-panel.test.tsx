import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { FormStore } from "./form-store";
import { FormThemePanel } from "./form-theme-panel";

const fonts = vi.hoisted(() => ({
  loadFormFonts: vi.fn<(pairing: string) => Promise<void>>(() => Promise.resolve()),
  formFontStacks: vi.fn((pairing: string) => ({ title: `title-${pairing}`, body: `body-${pairing}` })),
}));
vi.mock("./fonts", () => fonts);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  setLocale(DEFAULT_LOCALE);
});

function setup(fontsValue?: "sans" | "serif-title" | "rounded" | "serif") {
  const store = { setTheme: vi.fn(), applyPreset: vi.fn() } as unknown as FormStore & {
    setTheme: ReturnType<typeof vi.fn>;
    applyPreset: ReturnType<typeof vi.fn>;
  };
  render(
    <TooltipProvider>
      <FormThemePanel
        theme={{ preset: "maple", ...(fontsValue && { fonts: fontsValue }) }}
        store={store}
        workspaceId="w1"
      />
    </TooltipProvider>,
  );
  return store;
}

describe("FormThemePanel", () => {
  it("shows every override under Customize, with no disclosure", () => {
    setup();
    const customize = screen.getByRole("region", { name: "Customize" });
    expect(within(customize).getByText("Header image")).toBeInTheDocument();
    expect(within(customize).getByRole("radiogroup", { name: "Accent" })).toBeInTheDocument();
    expect(within(customize).getByRole("radiogroup", { name: "Fonts" })).toBeInTheDocument();
    expect(within(customize).getByRole("radiogroup", { name: "Background" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { expanded: false })).not.toBeInTheDocument();
  });

  it("names accent swatches by color, not hex", () => {
    const store = setup();
    const names = screen
      .getAllByRole("radio", { name: /^Accent / })
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([
      "Accent Syrup",
      "Accent Denim",
      "Accent Leaf",
      "Accent Berry",
      "Accent Teal",
      "Accent Charcoal",
    ]);
    fireEvent.click(screen.getByRole("radio", { name: "Accent Teal" }));
    expect(store.setTheme).toHaveBeenCalledWith({ accent: "#1F6F6B" });
  });

  it("speaks Korean", () => {
    setLocale("ko");
    setup();
    expect(screen.getByRole("radio", { name: "강조 색상 틸" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "연한 색" })).toBeInTheDocument();
  });

  it("makes preset, accent and background single-choice radio groups", async () => {
    const store = setup();
    const presets = screen.getByRole("radiogroup", { name: "Preset" });
    const radios = within(presets).getAllByRole("radio");
    expect(radios).toHaveLength(6);
    expect(within(presets).getByRole("radio", { name: "Maple" })).toHaveAttribute("aria-checked", "true");
    // One tab stop per group; arrow keys move to the next choice and pick it.
    expect(radios.every((r) => r.tabIndex === -1)).toBe(true);
    act(() => radios[0].focus());
    fireEvent.keyDown(radios[0], { key: "ArrowRight" });
    // Radix moves focus on the next tick.
    await waitFor(() => expect(document.activeElement).toBe(radios[1]));
    expect(store.applyPreset).toHaveBeenCalledWith("denim");
    store.applyPreset.mockClear();
    // With no override, the preset accent is the checked one.
    expect(screen.getByRole("radio", { name: "Preset accent" })).toHaveAttribute("aria-checked", "true");
    const background = screen.getByRole("radiogroup", { name: "Background" });
    expect(within(background).getByRole("radio", { name: "Plain" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Preset accent" }));
    fireEvent.click(screen.getByRole("radio", { name: "Tinted" }));
    expect(store.setTheme).toHaveBeenCalledWith({ background: "tinted" });
    fireEvent.click(within(presets).getByRole("radio", { name: "Leaf" }));
    expect(store.applyPreset).toHaveBeenCalledWith("leaf");
  });

  it("offers three font pairings as sample tiles, each drawn in its own fonts", async () => {
    const store = setup();
    const group = screen.getByRole("radiogroup", { name: "Fonts" });
    const radios = within(group).getAllByRole("radio");
    // The sample glyphs are decoration; each tile is named by its pairing.
    expect(radios.map((r) => r.textContent)).toEqual(["Aa 가나Modern", "Aa 가나Editorial", "Aa 가나Friendly"]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(fonts.loadFormFonts.mock.calls.map(([p]) => p)).toEqual(["sans", "serif-title", "rounded"]);
    const sample = within(radios[2]).getByText("Aa 가나");
    expect(sample).toHaveAttribute("aria-hidden", "true");
    expect(sample.style.fontFamily).toBe("title-rounded");
    // The tile's own label stays on the UI stack.
    expect(within(radios[2]).getByText("Friendly").style.fontFamily).toBe("");
    // Same roving radio group as the presets.
    expect(radios.every((r) => r.tabIndex === -1)).toBe(true);
    act(() => radios[0].focus());
    fireEvent.keyDown(radios[0], { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(radios[1]));
    expect(store.setTheme).toHaveBeenCalledWith({ fonts: "serif-title" });
  });

  it("shows a legacy serif theme as Editorial and never offers serif", () => {
    setup("serif");
    const group = screen.getByRole("radiogroup", { name: "Fonts" });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(within(group).getByRole("radio", { name: "Editorial" })).toHaveAttribute("aria-checked", "true");
  });

  it("names the pairings in Korean", () => {
    setLocale("ko");
    setup();
    const group = screen.getByRole("radiogroup", { name: "글꼴" });
    expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "Aa 가나모던",
      "Aa 가나에디토리얼",
      "Aa 가나친근",
    ]);
  });
});
