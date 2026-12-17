# OG link previews

Links to wafflebase.io render a poor or empty card when shared on Facebook,
Slack and similar. Checked with `facebookexternalhit/1.1` on 2026-12-17:

- `wafflebase.io/` — og:title and og:description, but no og:image or og:url.
- `wafflebase.io/docs/...` — no OG tags at all.
- `wafflebase.io/shared/:id` — GitHub Pages answers 404 with the SPA
  redirect `404.html`; crawlers do not run JS, so they see no OG tags.

## Plan

Three tracks run in parallel (one agent each), one PR.

- [x] 1. Homepage: og:image (1200×630), og:url, `summary_large_image`
      in `packages/frontend/index.html`, plus the image asset.
- [x] 2. Docs site: per-page og:title / og:description / og:url and a
      shared og:image via VitePress `transformHead`.
- [x] 3. Share links: crawlers get per-document OG tags for a shared
      document. Design doc first (`docs/design/`), then implement.
- [x] Integrate, `pnpm verify:fast`, self-review, PR.

## Review

PR #1302. Three agents built the tracks in parallel, then two more fixed
self-review round 2 findings.

- Homepage tags come from `social-card/plugin.ts` when the build sets
  `VITE_FRONTEND_URL`; the Pages workflow defaults it to wafflebase.io.
- Docs pages get per-page tags from VitePress `transformHead`.
- Share links: the dialog copies `<api>/s/:token` (design:
  `docs/design/share-link-previews.md`). Crawlers get a card, browsers a
  302 to `/shared/:token`.
- Self-review (3 rounds) added: Sentry URL scrubbing on the backend, no
  card values from `Host`/`X-Forwarded-Proto`, `/shared/` links kept under
  a basename or a same-origin root backend, tests for every crawler token.
- One finding rebutted: redacting `/s/` in the frontend scrubber would
  scrub every sheet id, since `/s/:id` is the SPA sheet route.
- Follow-ups: JPEG card thumbnails (WebP renders poorly on some
  platforms); `Referer` scrubbing in backend Sentry events.
