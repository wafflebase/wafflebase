/**
 * The comparison pages, as plain data with no imports, because two worlds
 * read it: the app (routes, the footer, the index page) and the build
 * (`comparePages()` in `compare-pages/plugin.ts`, run from vite.config.ts),
 * which writes an HTML entry per page so a plain GET answers 200. Only the
 * English head tags live here; the page copy is in `compare.messages.ts`.
 *
 * `href` has a trailing slash on the index on purpose: the build writes
 * `compare/index.html`, and GitHub Pages redirects `/compare` to `/compare/`.
 * Linking the slash form skips that hop.
 */
export const COMPARE_INDEX = {
  href: "/compare/",
  file: "compare/index.html",
  title: "How Wafflebase compares — Wafflebase",
  description:
    "Fair, dated comparisons of Wafflebase with Google Workspace, ONLYOFFICE and Notion: who should pick which, and where each one is stronger.",
} as const;

export const COMPETITORS = [
  {
    slug: "google-workspace",
    name: "Google Workspace",
    title: "Wafflebase or Google Workspace? — Wafflebase",
    description:
      "An honest comparison of Wafflebase and Google Workspace: hosting, AI agents, editors, apps and developer access, with sources checked December 2026.",
  },
  {
    slug: "onlyoffice",
    name: "ONLYOFFICE",
    title: "Wafflebase or ONLYOFFICE? — Wafflebase",
    description:
      "An honest comparison of Wafflebase and ONLYOFFICE: licenses, Office file fidelity, editors, AI agents and apps, with sources checked December 2026.",
  },
  {
    slug: "notion",
    name: "Notion",
    title: "Wafflebase or Notion? — Wafflebase",
    description:
      "An honest comparison of Wafflebase and Notion: hosting, spreadsheets and slides, wikis and databases, AI agents and apps, with sources checked December 2026.",
  },
] as const;

export type CompetitorSlug = (typeof COMPETITORS)[number]["slug"];

export function competitorHref(slug: CompetitorSlug): string {
  return `/compare/${slug}`;
}

export function competitorFile(slug: CompetitorSlug): string {
  return `compare/${slug}.html`;
}
