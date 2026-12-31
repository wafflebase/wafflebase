// @vitest-environment dom-free
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const homeDir = path.resolve(here, "..");
const docsRoot = path.resolve(here, "../../../../../documentation");

/**
 * The marketing page links into the docs site by URL, and nothing else
 * notices when a docs page moves. A moved page leaves a redirect stub, so an
 * old link still "works" — through a meta refresh that drops the anchor and
 * flashes a "This page moved" page. Pin every `docsUrl("...")` page to a real
 * page that is not one of those stubs.
 */
function docsPageFor(page: string, edition = ""): string | null {
  const route = page.replace(/#.*$/, "");
  if (/\.\w+$/.test(route)) return null; // a file such as llms.txt, not a page
  const candidates = route.endsWith("/") || route === ""
    ? [`${route}index.md`]
    : [`${route}.md`, `${route}/index.md`];
  const hit = candidates.find((c) => existsSync(path.join(docsRoot, edition, c)));
  return hit ? path.join(docsRoot, edition, hit) : null;
}

/** Every `.ts`/`.tsx` source under a folder, tests aside. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const files = sources(homeDir).map(
  (file) => [path.relative(homeDir, file), readFileSync(file, "utf8")] as const,
);

/** The whole app: other features link to the docs through `docsUrl` too. */
const appFiles = sources(path.resolve(homeDir, "..")).map(
  (file) => [path.relative(homeDir, file), readFileSync(file, "utf8")] as const,
);

const links = appFiles.flatMap(([file, text]) =>
  [...text.matchAll(/docsUrl\(["']([^"']*)["']\)/g)]
    .map((m) => [file, m[1]] as const)
    .filter(([, page]) => page !== "..." && !page.endsWith(".txt")),
);

describe("docs links", () => {
  it("finds the links it is meant to check", () => {
    expect(links.length).toBeGreaterThan(5);
  });

  it.each(links)("%s links %s to a docs page that is not a moved-page stub", (_file, page) => {
    const md = docsPageFor(page);
    expect(md, `no docs page for ${page}`).not.toBeNull();
    expect(readFileSync(md!, "utf8")).not.toMatch(/http-equiv: refresh/);
    // A reader in Korean is sent to the twin under `ko/`.
    expect(docsPageFor(page, "ko"), `no Korean docs page for ${page}`).not.toBeNull();
  });

  // `/docs` is served only beside wafflebase.io, so a root-relative link
  // 404s on a self-hosted server; links go through `docsUrl` instead.
  it.each(files)("%s has no root-relative /docs link", (_file, text) => {
    expect(text).not.toMatch(/["']\/docs[/"'#]/);
  });
});
