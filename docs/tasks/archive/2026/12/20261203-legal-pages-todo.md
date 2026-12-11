# Legal Pages (Privacy, Terms, Support) — Task Tracking

App Store submission of the iOS app needs a privacy policy URL and a support
URL. `https://wafflebase.io/privacy`, `/terms` and `/support` all answered
404.

## Findings

- wafflebase.io is GitHub Pages: `publish-ghpage.yml` publishes
  `packages/frontend/dist` (the SPA, plus the VitePress site copied to
  `dist/docs`).
- SPA routes are not real files. GitHub Pages answers them with `404.html`
  (the spa-github-pages redirect script), so `/login` returns HTTP 404 to a
  plain GET. A new React route would therefore be invisible to Apple's
  reviewers and crawlers.
- GitHub Pages serves `name.html` for the extension-less `/name` with 200
  (`/docs/start/getting-started` → 200), so a static file in
  `packages/frontend/public/` gives the short URL with a real 200 response.
- The desktop/iOS shell keeps same-origin pages in its window (no address
  bar or back button) except `/docs`, which it opens in the system browser.

## Plan

- [x] Static `privacy.html`, `terms.html`, `support.html` in
  `packages/frontend/public/` (self-contained HTML/CSS, light/dark, no JS).
- [x] Content written from the code (auth, storage, analytics, push,
  deletion), not from a template. Contact: `support@wafflebase.io`
  (forwarding set up by the maintainer).
- [x] Brand type system per DESIGN.md (Fraunces / Inter / JetBrains Mono via
  the same Google Fonts request the brand surfaces use).
- [x] Homepage footer and login page link to the three pages (plain
  anchors, not router links).
- [x] Desktop/iOS shell opens the three pages in the system browser, like
  `/docs`.
- [x] Test: pages exist, are real HTML with a title, and every footer/login
  link targets an existing public file.
- [x] `pnpm verify:fast`, PR (legal text flagged for maintainer review).

## Review

- URLs after deploy: `/privacy`, `/terms`, `/support` → 200 (static files),
  `/privacy.html` etc. also 200.
- `SITE_PAGES` lives in `site-pages.ts`, not `footer.tsx`: a component
  module that also exports a constant trips `react-refresh`.
- Not a lawyer's text: the maintainer must review before App Store
  submission.
