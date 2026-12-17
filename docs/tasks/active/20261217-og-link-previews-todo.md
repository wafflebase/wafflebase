# OG link previews

Links to wafflebase.io render a poor or empty card when shared on Facebook,
Slack and similar. Checked with `facebookexternalhit/1.1` on 2026-12-17:

- `wafflebase.io/` — og:title and og:description, but no og:image or og:url.
- `wafflebase.io/docs/...` — no OG tags at all.
- `wafflebase.io/shared/:id` — GitHub Pages answers 404 with the SPA
  redirect `404.html`; crawlers do not run JS, so they see no OG tags.

## Plan

Three tracks run in parallel (one agent each), one PR.

- [ ] 1. Homepage: og:image (1200×630), og:url, `summary_large_image`
      in `packages/frontend/index.html`, plus the image asset.
- [ ] 2. Docs site: per-page og:title / og:description / og:url and a
      shared og:image via VitePress `transformHead`.
- [ ] 3. Share links: crawlers get per-document OG tags for a shared
      document. Design doc first (`docs/design/`), then implement.
- [ ] Integrate, `pnpm verify:fast`, self-review, PR.

## Review

(filled in after the PR)
