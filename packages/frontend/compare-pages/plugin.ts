import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadEnv, type Plugin } from "vite";
import {
  COMPARE_INDEX,
  COMPETITORS,
  competitorFile,
  competitorHref,
} from "../src/app/home/compare/pages";

/** What one HTML entry says about itself in its head. */
export type PageHead = {
  /** The served path, e.g. `/compare/notion`. */
  href: string;
  title: string;
  description: string;
};

/** Escapes text for HTML, in an attribute or between tags. */
export const attr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * Replaces one tag's `content`. Throws when the tag is missing, so an
 * index.html edit that renames a tag fails the build instead of shipping a
 * page with the homepage's title.
 */
export function setContent(html: string, key: string, value: string): string {
  const re = new RegExp(
    `(<meta\\s+(?:name|property)="${key}"\\s+content=")[^"]*(")`,
  );
  if (!re.test(html)) throw new Error(`index.html has no ${key} meta tag`);
  // A function replacer: a replacement string would read `$&`, `$1` and
  // the like inside the page copy as patterns.
  return html.replace(re, (_m, open: string, close: string) => `${open}${attr(value)}${close}`);
}

/**
 * The built index.html with its head rewritten for one page: title,
 * description and the link-preview copy, plus `og:url` and a canonical link
 * when the deployment's origin is known (`VITE_FRONTEND_URL`, as
 * `socialCard()` uses it). The body and scripts stay as they are, so the
 * same app boots and its router renders the page.
 */
export function withPageHead(
  html: string,
  page: PageHead,
  frontendUrl?: string,
): string {
  if (!html.includes("<title>Wafflebase</title>")) {
    throw new Error("index.html has no <title>Wafflebase</title>");
  }
  let out = html.replace(
    "<title>Wafflebase</title>",
    () => `<title>${attr(page.title)}</title>`,
  );
  for (const key of ["description", "og:description", "twitter:description"]) {
    out = setContent(out, key, page.description);
  }
  for (const key of ["og:title", "twitter:title"]) {
    out = setContent(out, key, page.title);
  }
  if (frontendUrl) {
    const url = new URL(frontendUrl);
    const base = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
    const canonical = attr(`${base}${page.href}`);
    out = out.replace(
      /(<meta\s+property="og:url"\s+content=")[^"]*(")/,
      (_m, open: string, close: string) => `${open}${canonical}${close}`,
    );
    out = out.replace(
      "</title>",
      () => `</title>\n    <link rel="canonical" href="${canonical}" />`,
    );
  }
  return out;
}

/** Writes `file` under `outDir`, and throws when its name leads out of it. */
export function writePage(outDir: string, file: string, text: string): void {
  const target = path.resolve(outDir, file);
  const rel = path.relative(outDir, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`${file} resolves outside ${outDir}`);
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

/** Every comparison entry: where it is written and what its head says. */
export function comparePageEntries(): { file: string; head: PageHead }[] {
  return [
    {
      file: COMPARE_INDEX.file,
      head: {
        href: COMPARE_INDEX.href,
        title: COMPARE_INDEX.title,
        description: COMPARE_INDEX.description,
      },
    },
    ...COMPETITORS.map((c) => ({
      file: competitorFile(c.slug),
      head: {
        href: competitorHref(c.slug),
        title: c.title,
        description: c.description,
      },
    })),
  ];
}

/**
 * Writes an HTML entry for each comparison page beside index.html
 * (`compare/index.html`, `compare/notion.html`, …). GitHub Pages answers an
 * unknown path with 404.html, which bounces the visitor into the SPA with a
 * 404 status: fine for a person, wrong for a crawler or a shared link
 * preview. A real file at the path answers 200, carries the page's own
 * title and description, and boots the same app, whose router renders the
 * page. A server with an SPA fallback (self-hosting) serves index.html for
 * these paths and gets the same result, minus the per-page head.
 */
export function comparePages(): Plugin {
  let outDir = "";
  let frontendUrl: string | undefined;
  return {
    name: "compare-pages",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      frontendUrl =
        loadEnv(config.mode, config.root, "VITE_").VITE_FRONTEND_URL ||
        undefined;
    },
    writeBundle(_options, bundle) {
      const index = bundle["index.html"];
      if (!index || index.type !== "asset") {
        // Writing nothing would ship /compare/* as 404s without a word.
        throw new Error(
          "compare-pages: the bundle has no index.html asset to copy the comparison pages from",
        );
      }
      const html = String(index.source);
      for (const { file, head } of comparePageEntries()) {
        writePage(outDir, file, withPageHead(html, head, frontendUrl));
      }
    },
  };
}
