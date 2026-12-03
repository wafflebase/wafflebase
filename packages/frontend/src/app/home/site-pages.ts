/**
 * The privacy, terms and support pages: static files in `public/`
 * (`privacy.html` and so on), not app routes. A plain GET must answer 200
 * with the text (App Store review, crawlers), and GitHub Pages answers an
 * SPA route with 404.html. Link them with plain anchors, not router
 * `Link`s, so the browser asks the server.
 */
export const SITE_PAGES = [
  { label: "Privacy", href: "/privacy" },
  { label: "Terms", href: "/terms" },
  { label: "Support", href: "/support" },
] as const;
