import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@wafflebase/core/i18n";

const { AgentsSection } = await import("../agents-section");

describe("AgentsSection", () => {
  afterEach(() => setLocale("en"));

  it("names itself by its heading", () => {
    render(<AgentsSection />);
    const section = screen.getByRole("region", {
      name: "Use it from Claude, ChatGPT or another AI agent",
    });
    expect(section).toHaveAttribute("id", "agents");
  });

  it("lists the three safeguards", () => {
    render(<AgentsSection />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/Read only is the default/);
    expect(items[1]).toHaveTextContent(/sends, deletes or overwrites/);
    expect(items[2]).toHaveTextContent(/same document at the same time/);
  });

  it("adds to Claude in a new tab and guides every other agent to the docs", () => {
    render(<AgentsSection />);
    const claude = screen.getByRole("link", { name: "Add to Claude" });
    expect(claude).toHaveAttribute(
      "href",
      "https://claude.ai/directory/wafflebase",
    );
    expect(claude).toHaveAttribute("target", "_blank");
    expect(claude).toHaveAttribute("rel", "noopener noreferrer");

    const other = screen.getByRole("link", { name: /Connect another agent/ });
    expect(other).toHaveAttribute("href", "/docs/developers/mcp");
    expect(other).not.toHaveAttribute("target");
  });

  it("speaks Korean", () => {
    setLocale("ko");
    render(<AgentsSection />);
    expect(
      screen.getByRole("heading", {
        name: "Claude, ChatGPT 등 AI 에이전트에서 바로 쓰세요",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Claude에 추가" })).toBeInTheDocument();
  });
});
