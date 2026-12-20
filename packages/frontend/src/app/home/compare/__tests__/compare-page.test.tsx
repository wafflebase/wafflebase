import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { setLocale } from "@wafflebase/core/i18n";

import App from "@/App";
import { fetchMeOptional } from "@/api/auth";
import { fetchWorkspaces } from "@/api/workspaces";
import { COMPARISONS } from "../compare-data";
import { compareMessages } from "../compare.messages";
import { COMPETITORS } from "../pages";

vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchMeOptional: vi.fn(),
}));
vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchWorkspaces: vi.fn(),
}));

/** The verdict words in a row's two answer cells, Wafflebase first. */
function verdicts(rowName: string) {
  const row = screen.getByRole("rowheader", { name: rowName }).closest("tr")!;
  return within(row)
    .getAllByRole("cell")
    .map(
      (cell) =>
        cell.querySelector("[data-verdict]")?.getAttribute("data-verdict") ??
        "info",
    );
}

async function open(path: string) {
  window.history.pushState({}, "", path);
  render(<App />);
}

describe("comparison pages", () => {
  beforeEach(() => {
    if (!window.matchMedia) {
      window.matchMedia = ((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
    }
    vi.mocked(fetchMeOptional).mockResolvedValue(null);
    vi.mocked(fetchWorkspaces).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    setLocale("en");
  });

  it("leads the Google page with who should pick which", async () => {
    await open("/compare/google-workspace");
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Wafflebase or Google Workspace?",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Pick Google Workspace if" }),
    ).toBeTruthy();
    expect(screen.getByText("Last checked: December 2026")).toBeTruthy();
  });

  it("renders key rows with honest verdicts on both sides", async () => {
    await open("/compare/google-workspace");
    await screen.findByRole("table");
    expect(verdicts("Run it on your own servers")).toEqual(["yes", "no"]);
    // Where Google is stronger, the table says so.
    expect(verdicts("Offline editing")).toEqual(["no", "yes"]);
    expect(verdicts("AI agents through MCP")).toEqual(["yes", "yes"]);
    // Google has mobile apps but no desktop editors.
    expect(verdicts("Desktop and mobile apps")).toEqual(["partial", "partial"]);
  });

  it("opens the next comparison at the top, not where the last one was scrolled", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    await open("/compare/google-workspace");
    await screen.findByRole("table");
    scrollTo.mockClear();
    const other = screen
      .getAllByRole("link", { name: /ONLYOFFICE/ })
      .find((a) => a.getAttribute("href") === "/compare/onlyoffice")!;
    other.click();
    await screen.findByRole("heading", { level: 1, name: /ONLYOFFICE/ });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockRestore();
  });

  it("lists its sources as outbound links", async () => {
    await open("/compare/notion");
    const pricing = await screen.findByRole("link", { name: "Notion pricing" });
    expect(pricing).toHaveAttribute("href", "https://www.notion.com/pricing");
  });

  it("lists every comparison on the index page", async () => {
    await open("/compare/");
    await screen.findByRole("heading", { level: 1, name: "How Wafflebase compares" });
    for (const c of COMPETITORS) {
      expect(
        screen.getByRole("link", { name: new RegExp(`^Wafflebase or ${c.name}`) }),
      ).toHaveAttribute("href", `/compare/${c.slug}`);
    }
  });

  it("answers an unknown comparison with the not-found page", async () => {
    await open("/compare/no-such-suite");
    expect(
      await screen.findByRole("heading", { name: "Page not found" }),
    ).toBeTruthy();
  });

  it("speaks Korean", async () => {
    setLocale("ko");
    await open("/compare/onlyoffice");
    expect(
      await screen.findByRole("rowheader", { name: "직접 운영하는 서버에서 실행" }),
    ).toBeTruthy();
  });
});

describe("comparison data", () => {
  it.each(["en", "ko"] as const)(
    "gives every %s row a competitor note",
    (locale) => {
      const t = compareMessages.in(locale);
      for (const c of COMPETITORS) {
        const notes = t.pages[c.slug].them as Record<string, string>;
        const rows = COMPARISONS[c.slug].groups.flatMap((g) => g.rows);
        for (const row of rows) {
          expect(notes[row.id], `${c.slug}.${row.id}`).toBeTruthy();
        }
        // No orphan notes for rows the page does not show.
        expect(Object.keys(notes).sort()).toEqual(
          rows.map((r) => r.id).sort(),
        );
      }
    },
  );

  it("cites only https sources", () => {
    for (const c of COMPETITORS) {
      expect(COMPARISONS[c.slug].sources.length).toBeGreaterThan(0);
      for (const s of COMPARISONS[c.slug].sources) {
        expect(s.url).toMatch(/^https:\/\//);
      }
    }
  });
});
