// @vitest-environment dom-free
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { SITE_PAGES } from "../site-pages";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, "../../../../public");
const docsRoot = path.resolve(here, "../../../../../documentation");

/**
 * The privacy, terms and support pages are static files, because GitHub
 * Pages answers an SPA route with 404.html (HTTP 404) and App Store review
 * needs a real 200 page. Nothing else notices if a file is renamed out from
 * under a footer link, or if a page links an anchor or docs page that is
 * not there.
 */
const pages = SITE_PAGES.map((page) => {
  const name = page.href.replace(/^\//, "");
  return [page.href, path.join(publicDir, `${name}.html`)] as const;
});

const read = (file: string) => readFileSync(file, "utf8");

describe("static site pages", () => {
  it("covers privacy, terms and support", () => {
    expect(SITE_PAGES.map((p) => p.href)).toEqual([
      "/privacy",
      "/terms",
      "/support",
    ]);
  });

  it.each(pages)("%s is a real HTML page in public/", (href, file) => {
    expect(existsSync(file), `missing ${file}`).toBe(true);
    const html = read(file);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toMatch(/<title>[^<]+ — Wafflebase<\/title>/);
    expect(html).toContain(`<link rel="canonical" href="https://wafflebase.io${href}" />`);
    expect(html).toMatch(/<h1>[^<]+<\/h1>/);
    // No script: the page must read the same to a crawler as to a person.
    expect(html).not.toMatch(/<script/i);
  });

  it.each(pages)("%s links only to pages and anchors that exist", (_href, file) => {
    const html = read(file);
    for (const [, target] of html.matchAll(/href="(\/[^"]*)"/g)) {
      const [pathname, anchor] = target.split("#");
      if (pathname === "/" || pathname === "/docs/") continue;
      if (pathname.startsWith("/docs/")) {
        const md = path.join(docsRoot, `${pathname.replace(/^\/docs\//, "")}.md`);
        expect(existsSync(md), `no docs page for ${target}`).toBe(true);
        continue;
      }
      if (pathname === "/settings") continue; // an app route, on purpose
      if (/\.(svg|png)$/.test(pathname)) {
        expect(existsSync(path.join(publicDir, pathname))).toBe(true);
        continue;
      }
      const linked = path.join(publicDir, `${pathname.slice(1)}.html`);
      expect(existsSync(linked), `no page for ${target}`).toBe(true);
      if (anchor) expect(read(linked)).toContain(`id="${anchor}"`);
    }
  });

  it("the login page links every site page", () => {
    const login = read(path.resolve(here, "../../login/page.tsx"));
    expect(login).toContain("SITE_PAGES.map");
  });
});
