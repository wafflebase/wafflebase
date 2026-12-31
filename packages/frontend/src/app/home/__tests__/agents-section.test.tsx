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
    expect(points[0]).toHaveTextContent(/Sees only what you can/);
    expect(points[1]).toHaveTextContent(/arrive live/);
    expect(points[1]).toHaveTextContent(/deletes, overwrites or sends/);
    expect(points[2]).toHaveTextContent(/By you via Claude/);
  });

  it("names the clients that connect, each opening its own steps", () => {
    render(<AgentsSection />);
    const clients = within(
      screen.getByRole("list", { name: "Works with" }),
    ).getAllByRole("link");
    // The user guide, not the developer MCP page, at each client's heading.
    expect(
      clients.map((a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual([
      ["Claude", "https://wafflebase.io/docs/agents/connect#connect-claude"],
      ["ChatGPT", "https://wafflebase.io/docs/agents/connect#connect-chatgpt"],
      ["Claude Code", "https://wafflebase.io/docs/agents/connect#connect-claude-code"],
      ["Cursor", "https://wafflebase.io/docs/agents/connect#connect-another-mcp-client"],
      ["any MCP client", "https://wafflebase.io/docs/agents/connect#connect-another-mcp-client"],
    ]);
    for (const a of clients) expect(a).not.toHaveAttribute("target");
  });

  it("adds to Claude in a new tab and points to the agents guide", () => {
    render(<AgentsSection />);
    const claude = screen.getByRole("link", { name: "Add to Claude" });
    expect(claude).toHaveAttribute(
      "href",
      "https://claude.ai/directory/wafflebase",
    );
    expect(claude).toHaveAttribute("target", "_blank");
    expect(claude).toHaveAttribute("rel", "noopener noreferrer");

    const learn = screen.getByRole("link", { name: /See what agents can do/ });
    expect(learn).toHaveAttribute("href", "https://wafflebase.io/docs/agents/");
    expect(learn).not.toHaveAttribute("target");

    for (const a of screen.getAllByRole("link")) {
      expect(a.getAttribute("href")).not.toBe("https://wafflebase.io/docs/developers/mcp");
    }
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
    ).toHaveAttribute("href", "https://wafflebase.io/docs/ko/agents/");
  });
});
