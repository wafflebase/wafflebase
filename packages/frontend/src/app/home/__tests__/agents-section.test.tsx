import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@wafflebase/core/i18n";

const { AgentsSection } = await import("../agents-section");

describe("AgentsSection", () => {
  afterEach(() => setLocale("en"));

  it("names itself by its heading", () => {
    render(<AgentsSection />);
    const section = screen.getByRole("region", {
      name: "Ask an AI agent for the finished document",
    });
    expect(section).toHaveAttribute("id", "agents");
  });

  it("leads with three requests and the document each comes back as", () => {
    render(<AgentsSection />);
    const examples = within(
      screen.getByRole("list", { name: "What you can ask for" }),
    ).getAllByRole("listitem");
    expect(examples).toHaveLength(3);

    const asks = within(
      screen.getByRole("list", { name: "What you can ask for" }),
    )
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(asks).toEqual([
      "“Draft a project plan from my meeting notes”",
      "“Build a budget sheet from this CSV with a chart”",
      "“Turn this doc into a 6-slide deck”",
    ]);
    expect(examples[0]).toHaveTextContent(/structured doc/);
    expect(examples[1]).toHaveTextContent(/totals and a chart/);
    expect(examples[2]).toHaveTextContent(/speaker notes/);
  });

  it("follows with the three safeguards", () => {
    render(<AgentsSection />);
    const points = within(
      screen.getByRole("list", { name: "How agents stay in check" }),
    ).getAllByRole("listitem");
    expect(points).toHaveLength(3);
    expect(points[0]).toHaveTextContent(/Read only by default/);
    expect(points[1]).toHaveTextContent(/sent, deleted or overwritten/);
    expect(points[2]).toHaveTextContent(/By you via Claude/);
  });

  it("adds to Claude in a new tab and points to the agents guide and the setup guide", () => {
    render(<AgentsSection />);
    const claude = screen.getByRole("link", { name: "Add to Claude" });
    expect(claude).toHaveAttribute(
      "href",
      "https://claude.ai/directory/wafflebase",
    );
    expect(claude).toHaveAttribute("target", "_blank");
    expect(claude).toHaveAttribute("rel", "noopener noreferrer");

    const learn = screen.getByRole("link", { name: /See what agents can do/ });
    expect(learn).toHaveAttribute("href", "/docs/agents/");
    expect(learn).not.toHaveAttribute("target");

    const other = screen.getByRole("link", { name: /another agent\? Connect it/ });
    expect(other).toHaveAttribute("href", "/docs/developers/mcp");
    expect(other).not.toHaveAttribute("target");
  });

  it("speaks Korean", () => {
    setLocale("ko");
    render(<AgentsSection />);
    expect(
      screen.getByRole("heading", {
        name: "AI 에이전트에게 맡기면 문서가 완성됩니다",
      }),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("list", { name: "이렇게 부탁할 수 있습니다" }),
      ).getAllByRole("listitem"),
    ).toHaveLength(3);
    expect(
      screen.getByText(/Claude에서 내가 만든 버전/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Claude에 추가" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /에이전트로 할 수 있는 일 보기/ }),
    ).toHaveAttribute("href", "/docs/agents/");
  });
});
