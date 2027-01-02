// @vitest-environment dom-free
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { writePage } from "../../compare-pages/plugin";
import { SOCIAL_CARD_MARKER, socialCardTags } from "../../social-card/plugin";
import { fetchListings, templateFiles, type Listing } from "../../template-pages/plugin";

const SITE = "https://wafflebase.io/";
const API = "https://api.example.com";
const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8").replace(
  SOCIAL_CARD_MARKER,
  () => socialCardTags(SITE),
);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const form: Listing = {
  id: id(1),
  title: '위임장 <"A"&B>',
  description: "다른 사람에게 맡길 때 씁니다.",
  locale: "ko",
  thumbnailId: "abc-1.webp",
  publishedAt: "2026-12-31T16:16:10.777Z",
};
const content = (page: string, key: string) =>
  page.match(new RegExp(`(?:property|name)="${key}"\\s+content="([^"]*)"`))?.[1];

describe("templateFiles", () => {
  const bare: Listing = { id: id(2), title: "Plan", locale: "en" };
  const files = templateFiles(html, [form, bare], SITE, API);
  const page = files.get(`t/${form.id}.html`)!;
  const title = "위임장 &lt;&quot;A&quot;&amp;B>";

  it("gives a listing its own head", () => {
    expect(page).toContain(`<title>${title} — Wafflebase</title>`);
    expect(page).toContain(`<link rel="canonical" href="https://wafflebase.io/t/${form.id}" />`);
    expect(page).toContain('<html lang="ko">');
    expect(content(page, "og:url")).toBe(`https://wafflebase.io/t/${form.id}`);
    expect(content(page, "og:description")).toBe(form.description);
    for (const key of ["og:image", "twitter:image"]) {
      expect(content(page, key)).toBe(`${API}/images/abc-1.webp`);
    }
    expect(page).not.toContain("og:image:width");
  });

  it("has the text in #root, after the boot splash, and still loads the app", () => {
    const root = page.slice(page.indexOf('<div id="root">'));
    expect(root.indexOf("Loading…")).toBeLessThan(root.indexOf(`<h1>${title}</h1>`));
    expect(root).toMatch(/<\/main>\s*<\/div>\s*<script/);
    expect(root).toContain('src="/src/main.tsx"');
  });

  it("keeps the site's picture and language for a listing with neither", () => {
    const other = files.get(`t/${bare.id}.html`)!;
    expect(content(other, "og:image")).toBe("https://wafflebase.io/og-image.png");
    expect(other).toContain('<html lang="en">');
  });

  it("does not put a thumbnail id that is not a file name in an address", () => {
    for (const thumbnailId of ["../admin.webp", 'a.webp" onerror="x', "https://evil.example/a.webp"]) {
      const other = templateFiles(html, [{ ...form, thumbnailId }], SITE, API).get(`t/${form.id}.html`)!;
      expect(content(other, "og:image")).toBe("https://wafflebase.io/og-image.png");
      expect(other).not.toContain("<img");
    }
  });

  it("links the gallery and names every page in the sitemap", () => {
    expect(files.get("templates.html")).toContain(`<a href="/t/${form.id}">${title}</a>`);
    const map = files.get("sitemap.xml")!;
    expect(map).toContain("<loc>https://wafflebase.io/templates</loc>");
    expect(map).toContain("<loc>https://wafflebase.io/compare/notion</loc>");
    expect(map).toContain(`<loc>https://wafflebase.io/t/${form.id}</loc><lastmod>2026-12-31</lastmod>`);
    expect(files.get("robots.txt")).toContain("Sitemap: https://wafflebase.io/sitemap.xml");
  });
});

describe("fetchListings", () => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const wait = async () => {};

  it("follows the cursor and tries a failed page again", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(reply({ items: [form], nextCursor: form.id }))
      .mockResolvedValueOnce(reply({}, 503))
      .mockResolvedValueOnce(reply({ items: [form, { id: id(2), title: "b" }], nextCursor: null }));
    expect((await fetchListings(API, get, wait)).map((l) => l.id)).toEqual([id(1), id(2)]);
    expect(get.mock.calls[2][0]).toContain(`cursor=${form.id}`);
  });

  it("throws when the API stays down, the gallery is empty or an id is no id", async () => {
    await expect(fetchListings(API, async () => reply({}, 500), wait)).rejects.toThrow(/failed/);
    await expect(fetchListings(API, async () => reply({ items: [] }), wait)).rejects.toThrow(/no public/);
    await expect(
      fetchListings(API, async () => reply({ items: [{ id: "../x", title: "x" }] }), wait),
    ).rejects.toThrow(/unexpected listing id/);
  });
});

it("writes pages in the build only", () => {
  const dir = mkdtempSync(join(tmpdir(), "template-pages-"));
  try {
    writePage(dir, "t/a.html", "page");
    expect(readFileSync(join(dir, "t/a.html"), "utf8")).toBe("page");
    expect(() => writePage(dir, "t/../../a.html", "page")).toThrow(/outside/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
