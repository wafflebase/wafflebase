import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ resolvedTheme: "light" as "light" | "dark" }));

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => theme,
}));

const { ChatSection } = await import("../chat-section");
const { chatShots } = await import("@/assets/home/shots");

function activePanel() {
  return screen.getByRole("tabpanel");
}

describe("ChatSection", () => {
  it("opens on the document scene", () => {
    render(<ChatSection />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("tabindex", "0");
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    expect(activePanel()).toHaveAttribute("aria-labelledby", tabs[0].id);
  });

  it("switches scenes on click", async () => {
    render(<ChatSection />);
    await userEvent.click(screen.getByRole("tab", { name: /With a bot/ }));
    expect(screen.getByRole("tab", { name: /With a bot/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(activePanel()).toHaveTextContent(/Claude Code/);
  });

  it("moves between tabs with the arrow, Home and End keys", async () => {
    render(<ChatSection />);
    const [first, second, third] = screen.getAllByRole("tab");
    first.focus();

    await userEvent.keyboard("{ArrowRight}");
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{End}");
    expect(third).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    expect(first).toHaveFocus();

    await userEvent.keyboard("{ArrowLeft}");
    expect(third).toHaveFocus();

    await userEvent.keyboard("{Home}");
    expect(first).toHaveFocus();
    expect(activePanel()).toHaveAttribute("aria-labelledby", first.id);
  });

  it("gives every screenshot a meaningful alt and a reserved size", () => {
    const { container } = render(<ChatSection />);
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(3);
    for (const img of images) {
      expect(img.getAttribute("alt")?.length ?? 0).toBeGreaterThan(40);
      expect(img).toHaveAttribute("width");
      expect(img).toHaveAttribute("height");
      expect(img).toHaveAttribute("loading", "lazy");
    }
  });

  it("shows the screenshot in the app's resolved theme", () => {
    theme.resolvedTheme = "dark";
    try {
      render(<ChatSection />);
      const img = within(activePanel()).getByRole("img");
      expect(img).toHaveAttribute("srcset", chatShots.beside.dark);
    } finally {
      theme.resolvedTheme = "light";
    }
  });

  it("links every specific to a chat or bots docs page", () => {
    render(<ChatSection />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(4);
    for (const link of links) {
      expect(link.getAttribute("href")).toMatch(
        /^https:\/\/wafflebase\.io\/docs\/(collaborate\/(chat|chat-and-documents|chat-catch-up|chat-reference|report-and-block)|developers\/bots)(#[a-z0-9-]+)?$/,
      );
    }
  });
});
