import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@wafflebase/core/i18n";

import { AgentsSection } from "../agents-section";
import { AppsSection } from "../apps-section";
import { ChatSection } from "../chat-section";
import { DeveloperSection } from "../developer-section";
import { Footer } from "../footer";
import { HeroSection } from "../hero-section";
import { JobsSection } from "../jobs-section";
import { NavBar } from "../nav-bar";
import { OwnSection } from "../own-section";
import { RoutesSection } from "../routes-section";

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ theme: "light", resolvedTheme: "light", setTheme: () => {} }),
}));

const SURFACES = {
  NavBar: <NavBar workspacePath={null} />,
  HeroSection: <HeroSection workspacePath={null} />,
  AgentsSection: <AgentsSection />,
  JobsSection: <JobsSection />,
  ChatSection: <ChatSection />,
  DeveloperSection: <DeveloperSection />,
  OwnSection: <OwnSection />,
  AppsSection: <AppsSection />,
  RoutesSection: <RoutesSection />,
  Footer: <Footer />,
};

const DOCS = "https://wafflebase.io/docs/";

function docsLinks(surface: React.ReactElement): string[] {
  const { container } = render(<MemoryRouter>{surface}</MemoryRouter>);
  const hrefs = [...container.querySelectorAll("a")].map((a) => a.href);
  cleanup();
  return hrefs.filter((href) => href.startsWith(DOCS));
}

/**
 * The docs site has a Korean twin of every page under `/docs/ko/`. The
 * locale changes after these modules load, so a link frozen at import time
 * fails here too.
 */
describe("docs links follow the UI language", () => {
  afterEach(() => setLocale("en"));

  it.each(Object.entries(SURFACES))("%s", (_name, surface) => {
    const english = docsLinks(surface);
    expect(english.length).toBeGreaterThan(0);
    expect(english.filter((href) => href.startsWith(`${DOCS}ko/`))).toEqual([]);

    setLocale("ko");
    expect(docsLinks(surface)).toEqual(
      english.map((href) => href.replace(DOCS, `${DOCS}ko/`)),
    );
  });
});
