// Keep the Korean pages (`ko/**`) in step with the English ones.
//
// A Korean page is its English page translated in place: same path under
// `ko/`, same headings in the same order, same links, images, tables, and
// commands. This script writes the mechanical half of that, so a translator
// does not have to, and checks the rest.
//
// WRITTEN. Each Korean heading gets the English heading's anchor
// (`## 문서 공유하기 {#share-a-document}`), so `#…` links work in both
// languages and the app's deep links survive a switch. Links to site pages are
// moved under `/ko/`. A container with no title gets the Korean one, since
// VitePress has a single set of default titles ("TIP") for the whole site.
//
// CHECKED. Every listed English page has a Korean one and the reverse; `type`
// and `audience`, heading levels, link and image targets, containers, tables,
// and code blocks match; the title is the sidebar's (`.vitepress/ko.mjs`).
// It cannot see an English sentence reworded in place: STYLE.md ("Korean
// pages") asks for that in the same PR.
//
// Usage (from anywhere in the repository):
//   node packages/documentation/scripts/sync-ko.mjs [page…]          rewrite, then check
//   node packages/documentation/scripts/sync-ko.mjs --check [page…]  check only
// `page` is a path under `ko/` or its English twin, such as `sheets/charts.md`.
// `pnpm verify:docs-ko` (`scripts/test/docs-ko.test.mjs`) runs the check over
// every page; `pnpm verify:fast` and a `verify:self` lane include it.

import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { koLabel } from "../.vitepress/ko.mjs";
import { isListed, pageForLink, splitFrontmatter } from "../.vitepress/llms.mjs";

const PREFIX = "[sync-ko]";
export const DOCS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const CONTAINER_TITLES = {
  tip: "팁",
  info: "참고",
  warning: "주의",
  danger: "위험",
  details: "자세히",
};

/** Every Markdown page of the site, source-relative, sorted. */
export function sitePages(root = DOCS_ROOT, prefix = "") {
  const out = [];
  for (const entry of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    if (["node_modules", ".vitepress", "public", "scripts"].includes(entry.name)) continue;
    const rel = prefix + entry.name;
    if (entry.isDirectory()) out.push(...sitePages(root, `${rel}/`));
    else if (rel.endsWith(".md") && rel !== "README.md" && rel !== "STYLE.md") out.push(rel);
  }
  return out.sort();
}

/**
 * VitePress's heading slug (`slugify` of @mdit-vue/shared), copied because the
 * package is only a transitive dependency.
 */
export function slugify(text) {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036F]/g, "")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase();
}

/** Heading source without its Markdown marks: what the slug is made from. */
const plain = (text) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .trim();

const HEADING = /^(#{1,6})[ \t]+(.*?)(?:[ \t]*\{#([^}]+)\})?[ \t]*$/;

/**
 * The parts of a page body the two languages share. `lines` carries each
 * line's text and whether it is inside a fence.
 */
export function outline(body) {
  const lines = [];
  const headings = [];
  const fences = [];
  const containers = [];
  const targets = [];
  const tables = [];
  const used = new Map();
  let fence = null;
  let table = null;
  body.split("\n").forEach((text, index) => {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(text);
    if (fence) {
      lines.push({ text, code: true });
      if (marker && marker[1][0] === fence.mark[0] && marker[1].length >= fence.mark.length && !marker[2].trim()) {
        fence = null;
      } else {
        fence.lines.push(text);
      }
      return;
    }
    if (marker) {
      fence = { mark: marker[1], info: marker[2].trim(), lines: [] };
      fences.push(fence);
      lines.push({ text, code: true });
      return;
    }
    lines.push({ text, code: false });

    const heading = HEADING.exec(text);
    if (heading) {
      let id = heading[3] ?? slugify(plain(heading[2]));
      if (!heading[3]) {
        const n = used.get(id) ?? 0;
        used.set(id, n + 1);
        if (n) id = `${id}-${n}`;
      }
      headings.push({ level: heading[1].length, text: heading[2], id, explicit: Boolean(heading[3]), index });
    }
    const container = /^\s*:{3,}\s*([a-z-]+)/.exec(text);
    if (container) containers.push(container[1]);

    const prose = text.replace(/(`+)[^`]*?\1(?!`)/g, "`x`");
    for (const m of prose.matchAll(/(!?)\[[^\]]*\]\(<?([^)\s>]+)/g)) targets.push(m[1] + m[2]);

    if (/^\s*\|/.test(text)) {
      if (!table) tables.push((table = []));
      // Split on unescaped pipes outside code, keeping the original cells.
      const parked = text.trim().replace(/`[^`]*`/g, (s) => s.replace(/\|/g, "\u0000"));
      const cells = parked.replace(/^\||\|$/g, "").split(/(?<!\\)\|/);
      table.push(cells.map((c) => c.replace(/\u0000/g, "|").trim()));
    } else {
      table = null;
    }
  });
  return { lines, headings, fences, containers, targets, tables };
}

/** A Korean page's link as its English twin has it; full site URLs count too. */
const stripKo = (target) =>
  target.replace(/^(!?)\/ko(?=\/)/, "$1").replace(/^(https:\/\/wafflebase\.io\/docs)\/ko(?=\/)/, "$1");

/** `body` of a Korean page with anchors, `/ko/` links, and container titles. */
export function syncBody(body, englishBody, koPages) {
  const en = outline(englishBody);
  const ko = outline(body);
  const sameHeadings =
    en.headings.length === ko.headings.length &&
    en.headings.every((h, i) => h.level === ko.headings[i].level);
  const lines = ko.lines.map(({ text, code }) => {
    if (code) return text;
    const spans = [];
    return text
      .replace(/^(\s*:{3,}\s*)(tip|info|warning|danger|details)\s*$/, (_, open, kind) => `${open}${kind} ${CONTAINER_TITLES[kind]}`)
      .replace(/(`+)[^`]*?\1(?!`)/g, (span) => `\u0000${spans.push(span) - 1}\u0000`)
      .replace(/(?<!!)(\[[^\]]*\]\()(\/[^)\s]*)/g, (whole, open, target) => {
        if (/^\/ko(\/|$)/.test(target)) return whole;
        const page = pageForLink(`/ko${target}`, koPages);
        return page ? `${open}/ko${target}` : whole;
      })
      .replace(/\u0000(\d+)\u0000/g, (_, i) => spans[Number(i)]);
  });
  if (sameHeadings) {
    ko.headings.forEach((h, i) => {
      if (h.level === 1) return;
      // From the rewritten line, so a link inside the heading keeps its `/ko/`.
      lines[h.index] = `${lines[h.index].replace(/[ \t]*\{#[^}]+\}[ \t]*$/, "").trimEnd()} {#${en.headings[i].id}}`;
    });
  }
  return lines.join("\n");
}

/** Code with its comments dropped, since those may be translated. */
const codeOf = (fence) =>
  fence.lines
    .map((l) => l.replace(/^\s*(#|\/\/|--|;)\s.*$/, "").replace(/\s+(#|\/\/)\s.*$/, "").trimEnd())
    .filter(Boolean)
    .join("\n");

/** Fence languages whose content is prose or sample data a translation changes. */
const PROSE_FENCES = new Set(["", "text", "txt", "md", "markdown", "csv", "mermaid"]);

const firstDifference = (a, b) => {
  const left = [...a].sort();
  const right = [...b].sort();
  const missing = left.filter((x) => !right.includes(x) || count(left, x) > count(right, x));
  const extra = right.filter((x) => !left.includes(x) || count(right, x) > count(left, x));
  return { missing: [...new Set(missing)], extra: [...new Set(extra)] };
};
const count = (list, value) => list.filter((x) => x === value).length;

/** What differs between a Korean page and its English one, in words. */
export function pageProblems(englishSource, koreanSource) {
  const en = splitFrontmatter(englishSource);
  const ko = splitFrontmatter(koreanSource);
  const a = outline(en.body);
  const b = outline(ko.body);
  const problems = [];

  for (const key of ["type", "audience"]) {
    if (en.data[key] !== ko.data[key]) problems.push(`frontmatter ${key} is ${ko.data[key]}, not ${en.data[key]}`);
  }
  // A title with no label is this page's problem, not a reason to stop.
  let title = null;
  try {
    title = koLabel(String(en.data.title));
  } catch (error) {
    problems.push(error.message);
  }
  if (title && ko.data.title !== title) problems.push(`title is "${ko.data.title}", not "${title}"`);
  if (title && b.headings[0]?.text !== title) problems.push(`H1 is "${b.headings[0]?.text}", not "${title}"`);
  if (!/[가-힣]/.test(ko.data.description ?? "")) problems.push("description is not in Korean");

  const shape = (hs) => hs.map((h) => (h.level === 1 ? "h1" : `h${h.level}#${h.id}`));
  const sa = shape(a.headings);
  const sb = shape(b.headings);
  const at = sa.findIndex((x, i) => x !== sb[i]);
  if (at !== -1 || sa.length !== sb.length) {
    const i = at === -1 ? sa.length : at;
    problems.push(`heading ${i + 1} is ${sb[i] ?? "missing"}, not ${sa[i] ?? "there"} ("${a.headings[i]?.text ?? b.headings[i]?.text}")`);
  }

  const links = firstDifference(a.targets, b.targets.map(stripKo));
  for (const t of links.missing) problems.push(`link or image ${t} is missing`);
  for (const t of links.extra) problems.push(`link or image ${t} is not on the English page`);
  for (const t of b.targets) {
    if (t.startsWith("/") && !t.startsWith("/ko/")) {
      problems.push(`link ${t} leaves the Korean pages (if it names a moved-page stub, link the new page in both languages)`);
    }
  }

  // Markdown does not close `**이동…**을`: a mark after punctuation needs a
  // space or punctuation next. The page would show the asterisks.
  for (const { text, code } of b.lines) {
    if (code) continue;
    const prose = text.replace(/(`+)[^`]*?\1(?!`)/g, "`x`");
    // Spans are read left to right, so the gap between two is never taken for one.
    for (const m of prose.matchAll(/\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g)) {
      const inner = m[1] ?? m[2];
      const word = /[\p{L}\p{N}]/u;
      const mark = /[\p{P}\p{S}]/u;
      const chars = [...inner];
      const before = prose[m.index - 1] ?? " ";
      const after = prose[m.index + m[0].length] ?? " ";
      if ((mark.test(chars.at(-1)) && word.test(after)) || (mark.test(chars[0]) && word.test(before))) {
        problems.push(`"${before}${m[0]}${after}" is not bold or italic: put a space or a noun next to the mark`);
      }
    }
  }

  if (a.containers.join() !== b.containers.join()) {
    problems.push(`containers are [${b.containers.join(", ")}], not [${a.containers.join(", ")}]`);
  }

  if (a.fences.map((f) => f.info).join("\n") !== b.fences.map((f) => f.info).join("\n")) {
    problems.push(`code blocks differ: ${b.fences.length}, not ${a.fences.length}, or their languages`);
  } else {
    a.fences.forEach((f, i) => {
      const lang = /^[\w+-]*/.exec(f.info)[0];
      if (!PROSE_FENCES.has(lang) && codeOf(f) !== codeOf(b.fences[i])) {
        problems.push(`code block ${i + 1} (${lang}) differs: \`${f.lines[0]?.trim()}\``);
      }
    });
  }

  if (a.tables.length !== b.tables.length) {
    problems.push(`${b.tables.length} tables, not ${a.tables.length}`);
  } else {
    a.tables.forEach((table, i) => {
      const other = b.tables[i];
      const name = `table ${i + 1} ("${table[0][0]}")`;
      if (table.length !== other.length) {
        problems.push(`${name} has ${other.length - 2} rows, not ${table.length - 2}`);
        return;
      }
      table.forEach((row, r) => {
        if (row.length !== other[r].length) problems.push(`${name} row ${r - 1} has ${other[r].length} cells, not ${row.length}`);
        // A first cell that is one code span is an identifier: a function,
        // flag, field, or tool name. A sentence is a message the app shows,
        // which the Korean page quotes in Korean.
        else if (/^`(?![A-Z][a-z'’]+ )[^`]+`$/.test(row[0]) && row[0] !== other[r][0]) problems.push(`${name} lists ${other[r][0]}, not ${row[0]}`);
      });
    });
  }
  return problems;
}

/** Page -> problems over the whole site, or just `only` (English paths). */
export function koProblems(root = DOCS_ROOT, only = null) {
  const pages = sitePages(root);
  const read = (p) => readFileSync(path.join(root, p), "utf8");
  const english = pages.filter((p) => !p.startsWith("ko/") && isListed(splitFrontmatter(read(p)).data));
  const out = new Map();
  for (const page of only ?? english) {
    const problems = pages.includes(`ko/${page}`) ? pageProblems(read(page), read(`ko/${page}`)) : ["no Korean page"];
    if (problems.length) out.set(`ko/${page}`, problems);
  }
  if (!only) {
    for (const page of pages) {
      if (page.startsWith("ko/") && !english.includes(page.slice(3))) out.set(page, ["no English page"]);
    }
  }
  return out;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const args = process.argv.slice(2);
  const named = args.filter((a) => a !== "--check").map((a) => a.replace(/^ko\//, ""));
  const only = named.length ? named : null;
  const known = new Set(sitePages());
  const unknown = named.filter((p) => !known.has(p));
  if (unknown.length) {
    console.error(`${PREFIX} no such page: ${unknown.join(", ")}`);
    process.exit(2);
  }
  if (!args.includes("--check")) {
    // Links resolve against the English pages, so one page can be synced
    // before the page it links to is translated.
    const all = sitePages().filter((p) => !p.startsWith("ko/"));
    const listed = all.filter((p) => isListed(splitFrontmatter(readFileSync(path.join(DOCS_ROOT, p), "utf8")).data));
    const koPages = new Set(listed.map((p) => `ko/${p}`));
    for (const page of only ?? listed) {
      const file = path.join(DOCS_ROOT, "ko", page);
      if (!existsSync(file)) continue;
      const source = readFileSync(file, "utf8");
      const next = syncBody(source, readFileSync(path.join(DOCS_ROOT, page), "utf8"), koPages);
      if (next !== source) writeFileSync(file, next);
    }
  }
  const problems = koProblems(DOCS_ROOT, only);
  for (const [page, list] of problems) {
    console.error(`${PREFIX} ${page}`);
    for (const p of list) console.error(`  - ${p}`);
  }
  if (problems.size) process.exit(1);
  console.log(`${PREFIX} ok`);
}
