import path from "node:path";
import { loadEnv, type Plugin } from "vite";
import { attr, comparePageEntries, setContent, withPageHead, writePage } from "../compare-pages/plugin";

/** What a page needs of a public listing (`GET /templates`). */
export type Listing = {
  id: string;
  title: string;
  description?: string | null;
  locale?: string | null;
  thumbnailId?: string | null;
  publishedAt?: string | null;
};

/** The ids name files, so nothing else may pass. */
const LISTING_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const THUMBNAIL_ID = /^[\w-]+\.\w+$/;

const PAGE_SIZE = 50;
const MAX_PAGES = 1000;
const ATTEMPTS = 4;
/** Links in the static body of `/templates`; the sitemap names every listing. */
const INDEX_LINKS = 100;

const GALLERY = {
  title: "Templates — Wafflebase",
  description:
    "Free templates and Korean official forms (공공서식) to fill in online and save as PDF. 공공서식을 브라우저에서 작성하고 PDF로 저장하세요.",
};

const withoutSlash = (url: string) => url.replace(/\/+$/, "");

type Fetch = (url: string) => Promise<Response>;

async function getJson(url: string, get: Fetch, wait: (ms: number) => Promise<void>): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await get(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      if (attempt === ATTEMPTS) throw new Error(`template-pages: GET ${url} failed`, { cause: error });
      // 10, 20 and 40 s: together longer than the API's one-minute rate window.
      await wait(10_000 * 2 ** (attempt - 1));
    }
  }
}

/** Every public listing, newest first. Throws rather than return a part of them. */
export async function fetchListings(
  apiUrl: string,
  get: Fetch = (url) => fetch(url, { signal: AbortSignal.timeout(20_000) }),
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<Listing[]> {
  const listings = new Map<string, Listing>();
  let cursor: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ scope: "public", sort: "recent", limit: String(PAGE_SIZE) });
    if (cursor) query.set("cursor", cursor);
    const body = (await getJson(`${withoutSlash(apiUrl)}/templates?${query}`, get, wait)) as {
      items?: Listing[];
      nextCursor?: string | null;
    };
    if (!Array.isArray(body.items)) throw new Error("template-pages: the listing page has no items");
    // A cursor is given only where more follow. When its listing is withdrawn
    // meanwhile the walk breaks off here, and the pages of all the listings it
    // did not reach would be removed from the site.
    if (cursor && body.items.length === 0) throw new Error("template-pages: the gallery changed while it was read");
    for (const item of body.items) {
      if (!LISTING_ID.test(item.id)) throw new Error(`template-pages: unexpected listing id ${item.id}`);
      listings.set(item.id, item);
    }
    cursor = body.nextCursor;
    if (!cursor) {
      // An empty gallery would delete every page that is published.
      if (listings.size === 0) throw new Error("template-pages: there are no public listings");
      return [...listings.values()];
    }
  }
  throw new Error("template-pages: the gallery does not end");
}

/**
 * Puts `content` in #root under the boot splash. The splash fills the screen,
 * so a visitor sees what they always did until React replaces both, while a
 * crawler that runs no script reads the content.
 */
function withStaticBody(html: string, content: string): string {
  const end = /(<\/div>)(\s*<\/div>\s*<script)/;
  if (!end.test(html)) throw new Error("template-pages: index.html has no boot splash at the end of #root");
  return html.replace(end, (_m, splash: string, rest: string) => `${splash}\n      <main>${content}</main>${rest}`);
}

export function listingPage(html: string, listing: Listing, frontendUrl: string, apiUrl: string): string {
  const description = listing.description?.trim() || GALLERY.description;
  let out = withPageHead(
    html,
    { href: `/t/${listing.id}`, title: `${listing.title} — Wafflebase`, description },
    frontendUrl,
  );
  let picture = "";
  if (listing.thumbnailId && THUMBNAIL_ID.test(listing.thumbnailId)) {
    const src = `${withoutSlash(apiUrl)}/images/${listing.thumbnailId}`;
    for (const key of ["og:image", "twitter:image"]) out = setContent(out, key, src);
    for (const key of ["og:image:alt", "twitter:image:alt"]) out = setContent(out, key, listing.title);
    // They describe og-image.png.
    out = out.replace(/\s*<meta property="og:image:(?:type|width|height)"[^>]*>/g, "");
    picture = `<img src="${attr(src)}" alt="${attr(listing.title)}" loading="lazy" />`;
  }
  if (listing.locale === "ko") out = out.replace('<html lang="en">', '<html lang="ko">');
  return withStaticBody(
    out,
    `<h1>${attr(listing.title)}</h1><p>${attr(description)}</p>${picture}<p><a href="/templates">Templates</a></p>`,
  );
}

export function galleryPage(html: string, listings: Listing[], frontendUrl: string): string {
  const links = listings
    .slice(0, INDEX_LINKS)
    .map(({ id, title }) => `<li><a href="/t/${id}">${attr(title)}</a></li>`)
    .join("");
  return withStaticBody(
    withPageHead(html, { href: "/templates", ...GALLERY }, frontendUrl),
    `<h1>Templates</h1><p>${attr(GALLERY.description)}</p><ul>${links}</ul>`,
  );
}

export function sitemap(listings: Listing[], frontendUrl: string): string {
  const base = withoutSlash(frontendUrl);
  const url = (href: string, date?: string | null) => {
    const day = date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    return `  <url><loc>${attr(base + href)}</loc>${day ? `<lastmod>${day}</lastmod>` : ""}</url>`;
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...["/", "/templates", ...comparePageEntries().map(({ head }) => head.href)].map((href) => url(href)),
    ...listings.map(({ id, publishedAt }) => url(`/t/${id}`, publishedAt)),
    "</urlset>",
    "",
  ].join("\n");
}

/** Every file of the public gallery, by its path in the build. */
export function templateFiles(
  html: string,
  listings: Listing[],
  frontendUrl: string,
  apiUrl: string,
): Map<string, string> {
  return new Map([
    ["templates.html", galleryPage(html, listings, frontendUrl)],
    ...listings.map((l): [string, string] => [`t/${l.id}.html`, listingPage(html, l, frontendUrl, apiUrl)]),
    ["sitemap.xml", sitemap(listings, frontendUrl)],
    ["robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${withoutSlash(frontendUrl)}/sitemap.xml\n`],
  ]);
}

/**
 * Writes a page for the public gallery and for each listing in it, as
 * `comparePages()` does for the comparisons, with a sitemap and robots.txt.
 * Without them GitHub Pages answers these addresses with a 404.
 *
 * Only with `PRERENDER_TEMPLATES=true`, which the wafflebase.io deploy sets:
 * the listings come from the live API, and no other build should need one.
 * A failure fails the build, because `index.html` copies left from an earlier
 * deploy lose their scripts once its assets are pruned.
 */
export function templatePages(): Plugin {
  let outDir = "";
  let env: Record<string, string> = {};
  return {
    name: "template-pages",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      env = loadEnv(config.mode, config.root, "VITE_");
    },
    async writeBundle(_options, bundle) {
      if (process.env.PRERENDER_TEMPLATES !== "true") return;
      const { VITE_FRONTEND_URL: site, VITE_BACKEND_API_URL: api } = env;
      if (!site || !api) {
        throw new Error("template-pages: PRERENDER_TEMPLATES needs VITE_FRONTEND_URL and VITE_BACKEND_API_URL");
      }
      const index = bundle["index.html"];
      if (!index || index.type !== "asset") {
        throw new Error("template-pages: the bundle has no index.html asset to copy the pages from");
      }
      const listings = await fetchListings(api);
      for (const [file, text] of templateFiles(String(index.source), listings, site, api)) {
        writePage(outDir, file, text);
      }
      this.info(`wrote ${listings.length} template pages`);
    },
  };
}
