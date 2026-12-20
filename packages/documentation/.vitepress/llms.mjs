// Agent-readable output for the docs site: `llms.txt`, `llms-full.txt`, and a
// raw Markdown copy of every page next to its HTML (`developers/mcp.md` beside
// `developers/mcp.html`).
//
// WHY. An agent fetching `/docs/developers/mcp` gets a VitePress shell: nav,
// sidebar, search, hydration scripts. The Markdown is the page. `llms.txt`
// (https://llmstxt.org) is the index an agent reads first; each entry links the
// page's `.md` so the next fetch is clean text too.
//
// GROUPING COMES FROM THE SIDEBAR, read from the resolved site config at build
// time, so a new sidebar section shows up here with no edit to this file. A
// listed page the sidebar does not reach still lands, under "More pages".
//
// WHAT IS LEFT OUT. A page whose frontmatter says `search: false` (the moved-page
// stubs that meta-refresh to their new URL), `draft: true`, `unlisted: true`, or
// `llms: false`. Those also get no `.md` copy and no alternate link.
//
// Plain Node ESM with no dependencies, so `scripts/test/docs-llms.test.mjs` can
// import it without a TypeScript step. `.vitepress/config.ts` calls
// `writeLlmsFiles` from `buildEnd` and `markdownAlternateHref` from
// `transformHead`.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * The scalar keys of a leading YAML frontmatter block, plus the body after it.
 * Only `key: value` lines at column 0 are read: nested blocks such as `head:`
 * are skipped, which is all this file needs.
 */
export function splitFrontmatter(source) {
  const text = source.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!match) return { data: {}, body: text };
  const data = {};
  for (const line of match[1].split("\n")) {
    const kv = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(line);
    if (!kv || kv[2] === "") continue;
    data[kv[1]] = parseScalar(kv[2]);
  }
  return { data, body: text.slice(match[0].length) };
}

function parseScalar(raw) {
  const value = raw.replace(/\s+#.*$/, "").trim();
  if (/^".*"$/.test(value)) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

/** Whether a page belongs in `llms.txt` and gets a `.md` copy. */
export function isListed(frontmatter = {}) {
  return !(
    frontmatter.search === false ||
    frontmatter.draft === true ||
    frontmatter.unlisted === true ||
    frontmatter.llms === false
  );
}

/**
 * The `<link rel="alternate" type="text/markdown">` href for a page, or null
 * when the page is not listed. `page` is VitePress's source-relative path.
 */
export function markdownAlternateHref(page, frontmatter, base) {
  if (page === "404.md" || !isListed(frontmatter)) return null;
  return `${base}${page}`;
}

/**
 * The sidebar flattened into ordered sections of `{ text, link }`. Accepts the
 * array form or the `{ "/prefix/": [...] }` form. Multi-sidebar keys run
 * shortest first, so the root ("/") sidebar leads and `/developers/` follows,
 * whatever order the config declares them in. A link already seen keeps its
 * first section.
 */
export function sidebarSections(sidebar) {
  if (!sidebar) return [];
  const groups = Array.isArray(sidebar)
    ? [sidebar]
    : Object.keys(sidebar)
        .map((key, index) => ({ key, index }))
        .sort((a, b) => a.key.length - b.key.length || a.index - b.index)
        .map(({ key }) => {
          const value = sidebar[key];
          return Array.isArray(value) ? value : value?.items ?? [];
        });

  const sections = [];
  const seen = new Set();
  const sectionNamed = (name) => {
    let section = sections.find((s) => s.title === name);
    if (!section) {
      section = { title: name, links: [] };
      sections.push(section);
    }
    return section;
  };
  const collect = (items, into) => {
    for (const item of items ?? []) {
      if (item.link && !/^[a-z][a-z\d+.-]*:/i.test(item.link)) {
        if (!seen.has(item.link)) {
          seen.add(item.link);
          into.links.push({ text: item.text ?? "", link: item.link });
        }
      }
      if (item.items) collect(item.items, into);
    }
  };

  for (const items of groups) {
    for (const item of items) {
      if (item.items && item.text) {
        const section = sectionNamed(item.text);
        if (item.link) collect([{ text: item.text, link: item.link }], section);
        collect(item.items, section);
      } else {
        collect([item], sectionNamed("Pages"));
      }
    }
  }
  return sections.filter((s) => s.links.length > 0);
}

/**
 * The source page (relative to srcDir) a site path such as `/sheets/` or
 * `/sheets/formulas` names, or null. `pages` is a Set of source paths.
 */
export function pageForLink(link, pages) {
  const clean = link.replace(/[?#].*$/, "").replace(/^\/+/, "");
  const candidates =
    clean === "" || clean.endsWith("/")
      ? [`${clean}index.md`]
      : clean.endsWith(".md")
        ? [clean]
        : clean.endsWith(".html")
          ? [clean.replace(/\.html$/, ".md")]
          : [`${clean}.md`, `${clean}/index.md`];
  return candidates.find((c) => pages.has(c)) ?? null;
}

const SCHEME = /^[a-z][a-z\d+.-]*:/i;

/**
 * Rewrite the Markdown links and images in `body` to absolute URLs so the text
 * still works once it leaves the site: a link to a listed page points at its
 * `.md`, anything else (images, unlisted pages) at its URL under the base.
 * Fenced code blocks and inline code spans are left alone. With `selfUrl`, a
 * same-page `#anchor` becomes `selfUrl#anchor`, for text that is concatenated
 * with other pages (llms-full.txt).
 */
export function absolutizeLinks(body, { page, siteUrl, emitted, pages, selfUrl }) {
  const pageDir = path.posix.dirname(page);
  const resolve = (target) => {
    if (target.startsWith("#")) return selfUrl ? `${selfUrl}${target}` : target;
    if (SCHEME.test(target) || target.startsWith("//")) return target;
    const hashAt = target.search(/[?#]/);
    const pathPart = hashAt === -1 ? target : target.slice(0, hashAt);
    const suffix = hashAt === -1 ? "" : target.slice(hashAt);
    const sitePath = path.posix.normalize(
      pathPart.startsWith("/") ? pathPart : `/${pageDir === "." ? "" : `${pageDir}/`}${pathPart}`,
    );
    const source = pageForLink(sitePath, pages);
    const out = source && emitted.has(source) ? source : sitePath.replace(/^\//, "");
    return `${siteUrl}${out}${suffix}`;
  };

  const rewriteProse = (text) =>
    text
      .replace(/(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\s]+)/g, (_, open, target) =>
        target.startsWith("<")
          ? `${open}<${resolve(target.slice(1, -1))}>`
          : `${open}${resolve(target)}`,
      )
      .replace(/^(\s{0,3}\[[^\]\n]+\]:\s*)(\S+)/gm, (_, open, target) => `${open}${resolve(target)}`);

  // Code spans are parked behind placeholders, not split out, so a link whose
  // text is code, like [`docs move`](/developers/cli/documents), still matches.
  const rewriteLine = (line) => {
    const spans = [];
    const parked = line.replace(/(`+)[^`]*?\1(?!`)/g, (span) => {
      spans.push(span);
      return `\u0000${spans.length - 1}\u0000`;
    });
    return rewriteProse(parked).replace(/\u0000(\d+)\u0000/g, (_, i) => spans[Number(i)]);
  };

  const out = [];
  let fence = null;
  for (const line of body.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      out.push(line);
    } else if (marker) {
      fence = marker[1];
      out.push(line);
    } else {
      out.push(rewriteLine(line));
    }
  }
  return out.join("\n");
}

function firstHeading(body) {
  const match = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body);
  return match ? match[1].trim() : null;
}

/** Drop the body's leading `# Title` line, which the page header repeats. */
function withoutLeadingH1(body) {
  return body.replace(/^\s*#[ \t]+[^\n]*\n+/, "");
}

/**
 * Build the agent-readable files in memory.
 *
 * @param {object} options
 * @param {string} options.srcDir     absolute path of the Markdown sources
 * @param {string[]} options.pages    source paths relative to srcDir
 * @param {Record<string,string>} [options.rewrites]  source -> output path
 * @param {string} options.origin     e.g. "https://wafflebase.io"
 * @param {string} options.base       e.g. "/docs/"
 * @param {string} options.title      llms.txt H1
 * @param {string} options.description  the one-line blockquote summary
 * @param {unknown} options.sidebar   themeConfig.sidebar
 * @returns {{ files: Map<string,string>, entries: object[] }}
 *   `files` maps output paths (relative to outDir) to their contents.
 */
export function buildLlmsFiles({ srcDir, pages, rewrites = {}, origin, base, title, description, sidebar }) {
  const siteUrl = `${origin.replace(/\/+$/, "")}${base}`;
  const outPath = (page) => rewrites[page] ?? page;
  // Sidebar links name output paths; map them back to sources.
  const sourceOf = new Map(pages.map((p) => [outPath(p), p]));
  const outSet = new Set(sourceOf.keys());

  const info = new Map();
  for (const page of [...pages].sort()) {
    if (page === "404.md") continue;
    const { data, body } = splitFrontmatter(readFileSync(path.join(srcDir, page), "utf8"));
    if (!isListed(data)) continue;
    info.set(page, {
      page,
      title: String(data.title ?? firstHeading(body) ?? page),
      description: data.description ? String(data.description) : "",
      body,
    });
  }
  const emitted = new Set(info.keys());

  const sections = [];
  const placed = new Set();
  const missing = [];
  for (const section of sidebarSections(sidebar)) {
    const entries = [];
    for (const { link } of section.links) {
      const page = sourceOf.get(pageForLink(link, outSet)) ?? null;
      if (!page) {
        missing.push(link);
        continue;
      }
      if (!emitted.has(page) || placed.has(page)) continue;
      placed.add(page);
      entries.push(info.get(page));
    }
    if (entries.length) sections.push({ title: section.title, entries });
  }
  if (missing.length) {
    throw new Error(
      `[llms] sidebar links with no page in srcDir: ${missing.join(", ")}`,
    );
  }
  const rest = [...emitted].filter((p) => !placed.has(p)).map((p) => info.get(p));
  // The landing page leads "More pages": it is the site's front door.
  rest.sort((a, b) => (a.page === "index.md" ? -1 : b.page === "index.md" ? 1 : 0));
  if (rest.length) sections.push({ title: "More pages", entries: rest });

  const urlOf = (entry) => `${siteUrl}${outPath(entry.page)}`;
  const home = info.get("index.md");
  const lines = [`# ${title}`, "", `> ${description}`, ""];
  if (home?.description && home.description !== description) lines.push(home.description, "");
  lines.push(
    `Every link below is the page's raw Markdown. All pages in one file: ${siteUrl}llms-full.txt`,
    "",
  );
  for (const section of sections) {
    lines.push(`## ${section.title}`, "");
    for (const entry of section.entries) {
      const tail = entry.description ? `: ${entry.description}` : "";
      lines.push(`- [${entry.title}](${urlOf(entry)})${tail}`);
    }
    lines.push("");
  }

  const files = new Map();
  files.set("llms.txt", lines.join("\n"));

  const ordered = sections.flatMap((s) => s.entries);
  const emittedOut = new Set([...emitted].map(outPath));
  const pagesOut = new Set(pages.map(outPath));
  const full = [`# ${title}`, "", `> ${description}`, ""];
  for (const entry of ordered) {
    const context = { page: outPath(entry.page), siteUrl, emitted: emittedOut, pages: pagesOut };
    const body = absolutizeLinks(entry.body, context).trim();
    files.set(outPath(entry.page), `${body}\n`);
    const fullBody = absolutizeLinks(entry.body, { ...context, selfUrl: urlOf(entry) }).trim();
    full.push(
      "---",
      "",
      `# ${entry.title}`,
      "",
      `Source: ${urlOf(entry)}`,
      "",
      withoutLeadingH1(fullBody),
      "",
    );
  }
  files.set("llms-full.txt", full.join("\n"));

  return { files, entries: ordered.map((e) => ({ ...e, url: urlOf(e), file: outPath(e.page) })) };
}

/**
 * Write the files from `buildLlmsFiles` into `outDir`, then read them back and
 * fail the build if `llms.txt` misses a sidebar page or a listed `.md` is not
 * on disk.
 */
export function writeLlmsFiles(options) {
  const { outDir } = options;
  const { files, entries } = buildLlmsFiles(options);
  for (const [rel, contents] of files) {
    const abs = path.join(outDir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, contents);
  }

  const index = readFileSync(path.join(outDir, "llms.txt"), "utf8");
  const problems = [];
  for (const entry of entries) {
    if (!index.includes(`](${entry.url})`)) problems.push(`llms.txt lacks ${entry.url}`);
    try {
      readFileSync(path.join(outDir, entry.file));
    } catch {
      problems.push(`missing ${entry.file}`);
    }
  }
  if (problems.length) throw new Error(`[llms] ${problems.join("; ")}`);
  return { files, entries };
}
