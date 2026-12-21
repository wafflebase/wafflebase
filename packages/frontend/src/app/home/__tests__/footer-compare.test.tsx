import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setLocale } from "@wafflebase/core/i18n";

import { Footer } from "../footer";

function renderFooter() {
  render(
    <MemoryRouter>
      <Footer />
    </MemoryRouter>,
  );
  const heading = screen.getByRole("heading", { name: /^(Compare|비교)$/ });
  return within(heading.parentElement!);
}

describe("footer comparison links", () => {
  afterEach(() => {
    cleanup();
    setLocale("en");
  });

  it("links each comparison page and the index", () => {
    const column = renderFooter();
    expect(
      column.getByRole("link", { name: "Google Workspace" }),
    ).toHaveAttribute("href", "/compare/google-workspace");
    expect(column.getByRole("link", { name: "ONLYOFFICE" })).toHaveAttribute(
      "href",
      "/compare/onlyoffice",
    );
    expect(column.getByRole("link", { name: "Notion" })).toHaveAttribute(
      "href",
      "/compare/notion",
    );
    expect(
      column.getByRole("link", { name: "All comparisons" }),
    ).toHaveAttribute("href", "/compare/");
  });

  it("speaks Korean", () => {
    setLocale("ko");
    const column = renderFooter();
    expect(column.getByRole("link", { name: "전체 비교" })).toBeTruthy();
  });
});
