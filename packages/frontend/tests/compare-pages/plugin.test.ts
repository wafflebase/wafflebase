// @vitest-environment dom-free
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  comparePageEntries,
  comparePages,
  withPageHead,
} from "../../compare-pages/plugin";

const indexHtml = readFileSync(resolve(__dirname, "../../index.html"), "utf8");

/** The `content` of the tag whose property/name is `key`. */
function content(html: string, key: string): string | undefined {
  const re = new RegExp(`(?:property|name)="${key}"\\s+content="([^"]*)"`);
  return html.match(re)?.[1];
}

describe("comparePageEntries", () => {
  it("writes the index and one file per competitor", () => {
    expect(comparePageEntries().map((e) => e.file)).toEqual([
      "compare/index.html",
      "compare/google-workspace.html",
      "compare/onlyoffice.html",
      "compare/notion.html",
    ]);
  });
});

describe("withPageHead", () => {
  const entry = comparePageEntries()[3];

  it("rewrites the title and every description tag of the real index.html", () => {
    const html = withPageHead(indexHtml, entry.head);
    expect(html).toContain(`<title>${entry.head.title}</title>`);
    for (const key of ["description", "og:description", "twitter:description"]) {
      expect(content(html, key)).toBe(entry.head.description);
    }
    for (const key of ["og:title", "twitter:title"]) {
      expect(content(html, key)).toBe(entry.head.title);
    }
    expect(html).not.toContain("rel=\"canonical\"");
  });

  it("adds a canonical link and og:url when the origin is known", () => {
    const withCard = indexHtml.replace(
      "<!--SOCIAL_CARD-->",
      `<meta property="og:url" content="https://wafflebase.io/" />`,
    );
    const html = withPageHead(withCard, entry.head, "https://wafflebase.io/");
    expect(html).toContain(
      `<link rel="canonical" href="https://wafflebase.io/compare/notion" />`,
    );
    expect(content(html, "og:url")).toBe("https://wafflebase.io/compare/notion");
  });

  it("fails loudly when index.html loses a tag it rewrites", () => {
    expect(() =>
      withPageHead(indexHtml.replace(/name="twitter:title"/, ""), entry.head),
    ).toThrow(/twitter:title/);
  });

  it("writes `$` sequences in the copy literally", () => {
    // `$&`, `$'`, `` $` `` and `$1` are patterns in a replacement string.
    const tricky = "Costs $& less, $' $` $1 $$ and more";
    const html = withPageHead(indexHtml, {
      ...entry.head,
      title: tricky,
      description: tricky,
    });
    // `&` is escaped as an entity; every `$` survives as written.
    const escaped = tricky.replace(/&/g, "&amp;");
    expect(html).toContain(`<title>${escaped}</title>`);
    expect(content(html, "description")).toBe(escaped);
    expect(content(html, "og:title")).toBe(escaped);
  });
});

describe("comparePages", () => {
  it("fails the build when the bundle has no index.html", () => {
    const plugin = comparePages();
    const writeBundle = plugin.writeBundle as (
      options: unknown,
      bundle: Record<string, unknown>,
    ) => void;
    expect(() => writeBundle.call({}, {}, {})).toThrow(/no index\.html/);
    expect(() =>
      writeBundle.call({}, {}, { "index.html": { type: "chunk" } }),
    ).toThrow(/no index\.html/);
  });
});
