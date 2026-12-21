import { sitePagesMessages } from "./site-pages.messages";

/**
 * The privacy, terms and support pages: static files in `public/`
 * (`privacy.html` and so on), not app routes. A plain GET must answer 200
 * with the text (App Store review, crawlers), and GitHub Pages answers an
 * SPA route with 404.html. Link them with plain anchors, not router
 * `Link`s, so the browser asks the server.
 */
function page(id: "privacy" | "terms" | "support") {
  return {
    id,
    href: `/${id}`,
    /** Localized when read, so the module-level list stays locale-safe. */
    get label() {
      return sitePagesMessages()[id];
    },
  } as const;
}

export const SITE_PAGES = [page("privacy"), page("terms"), page("support")];

/**
 * The documentation site, absolute on purpose: `/docs` is a separate
 * VitePress site that only wafflebase.io serves beside the app, so a
 * relative link would 404 on a self-hosted server. (The pages above ship
 * in this app's own `public/`, so they resolve on any server.)
 */
export const DOCUMENTATION_URL = "https://wafflebase.io/docs/";

/**
 * A page of the documentation site, for example `docsUrl("agents/connect")`.
 * Every link into the docs goes through here, so none of them is the
 * root-relative `/docs/...` that 404s on a self-hosted server. The docs-link
 * test reads the literal paths passed to it, so pass a string literal.
 */
export function docsUrl(page = ""): string {
  return `${DOCUMENTATION_URL}${page.replace(/^\/+/, "")}`;
}
