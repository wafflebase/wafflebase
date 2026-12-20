import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@wafflebase/core/i18n";

const { WhySection } = await import("../why-section");

/** Each row's cells read as the lucide icon class: check or x. */
function marks(rowName: string) {
  const row = screen.getByRole("rowheader", { name: rowName }).closest("tr")!;
  return within(row)
    .getAllByRole("cell")
    .map((cell) =>
      cell.querySelector(".lucide-check")
        ? "check"
        : cell.querySelector(".lucide-x")
          ? "cross"
          : "none",
    );
}

describe("WhySection agent rows", () => {
  afterEach(() => setLocale("en"));

  it("gives both columns a check for agents editing live", () => {
    render(<WhySection />);
    expect(marks("AI agents edit alongside people in real time")).toEqual([
      "check",
      "check",
    ]);
  });

  it("crosses Google only on hosting the MCP server yourself", () => {
    render(<WhySection />);
    expect(
      marks("An MCP server you host, for Claude, ChatGPT and other AI agents"),
    ).toEqual(["check", "cross"]);
  });

  it("speaks Korean", () => {
    setLocale("ko");
    render(<WhySection />);
    expect(
      screen.getByRole("rowheader", {
        name: "AI 에이전트가 사람과 실시간으로 함께 편집",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("rowheader", {
        name: "Claude, ChatGPT 등 AI 에이전트용 MCP 서버를 직접 운영",
      }),
    ).toBeInTheDocument();
  });
});
