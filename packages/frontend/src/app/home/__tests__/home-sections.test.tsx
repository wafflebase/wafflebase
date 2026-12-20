import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@wafflebase/core/i18n";

const { HeroSection } = await import("../hero-section");
const { JobsSection } = await import("../jobs-section");
const { OwnSection } = await import("../own-section");
const { RoutesSection } = await import("../routes-section");

function inRouter(ui: React.ReactNode) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe("HeroSection", () => {
  afterEach(() => setLocale("en"));

  it("leads with the team, its agents and servers you own", () => {
    inRouter(<HeroSection workspacePath={null} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Your team and its AI agents,in the same live document,on servers you own.",
    );
  });

  it("opens one door per audience, the workspace filled", () => {
    inRouter(<HeroSection workspacePath={null} />);
    const doors = within(
      screen.getByRole("group", { name: "Get started" }),
    ).getAllByRole("link");
    expect(doors.map((a) => [a.textContent?.trim(), a.getAttribute("href")]))
      .toEqual([
        ["Start a workspace →", "/login"],
        ["Connect an AI agent", "https://wafflebase.io/docs/agents/connect"],
        ["Self-host", "https://wafflebase.io/docs/developers/self-hosting/deploy"],
      ]);
    expect(doors[0].className).toContain("bg-primary");
  });

  it("goes to the workspace for a signed-in visitor", () => {
    inRouter(<HeroSection workspacePath="/w/abc" />);
    expect(
      screen.getByRole("link", { name: "Go to workspace →" }),
    ).toHaveAttribute("href", "/w/abc");
  });

  it("keeps GitHub to a link in the deploy line", () => {
    inRouter(<HeroSection workspacePath={null} />);
    expect(
      screen.getByText("Use it on wafflebase.io or on your own servers"),
    ).toBeInTheDocument();
    const github = screen.getByRole("link", { name: "Apache-2.0 on GitHub" });
    expect(github).toHaveAttribute(
      "href",
      "https://github.com/wafflebase/wafflebase",
    );
    expect(github.className).not.toContain("bg-primary");
    // A resting underline tells it apart from the plain text beside it.
    expect(github.className).toMatch(/(^| )underline( |$)/);
  });

  it("speaks Korean", () => {
    setLocale("ko");
    inRouter(<HeroSection workspacePath={null} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /우리 서버 위에서/,
    );
    expect(
      screen.getByRole("link", { name: /AI 에이전트 연결하기/ }),
    ).toHaveAttribute("href", "https://wafflebase.io/docs/agents/connect");
  });
});

describe("JobsSection", () => {
  it("keeps the features anchor and lists six jobs, Forms among them", () => {
    inRouter(<JobsSection />);
    const section = screen.getByRole("region", {
      name: "From the first number to the final deck",
    });
    expect(section).toHaveAttribute("id", "features");
    const verbs = within(section)
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(verbs).toEqual([
      "Model",
      "Write",
      "Present",
      "Collect",
      "Discuss",
      "Sketch",
    ]);
    const collect = screen.getByRole("link", { name: /Collect/ });
    expect(collect).toHaveAttribute("href", "https://wafflebase.io/docs/forms/");
    expect(collect).toHaveTextContent(/row in a sheet/);
    expect(collect).toHaveTextContent(/Google Forms, Typeform/);
  });
});

describe("OwnSection", () => {
  it("states only facts, and leads with the self-host guide", () => {
    inRouter(<OwnSection />);
    const facts = within(screen.getByLabelText("Wafflebase by the numbers"));
    expect(facts.getAllByRole("definition").map((d) => d.textContent))
      .toEqual(["440+", "6", "45+", "23"]);
    // The license is a line under the figures, not one of them.
    expect(
      screen.getByText("Apache-2.0 licensed, the whole stack"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Read the self-host guide" }),
    ).toHaveAttribute("href", "https://wafflebase.io/docs/developers/self-hosting/deploy");
  });
});

describe("RoutesSection", () => {
  it("routes each audience to its docs", () => {
    inRouter(<RoutesSection />);
    const links = within(
      screen.getByRole("region", { name: "What do you want to do?" }),
    ).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://wafflebase.io/docs/start/getting-started",
      "https://wafflebase.io/docs/agents/",
      "https://wafflebase.io/docs/developers/",
      "https://wafflebase.io/docs/developers/self-hosting/",
    ]);
  });
});
