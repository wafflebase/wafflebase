# Share link cards

Shared-document previews showed the bare `lg` thumbnail (often WebP, no
branding) or a generic picture. Draw a branded 1200×630 card per shared
document in the browser, and redraw the generic `og-image.png` to match.
Design: `docs/design/share-link-previews.md`, "Share cards". Mockups the
user approved: layout A (split, thumbnail right) and D (no thumbnail, type
icon), English fixed text.

## Plan

Three tracks in parallel, one PR.

- [x] Frontend: `lib/share-card.ts` renderer (A and D), key, upload
      client, Share dialog trigger, tests.
- [x] Backend: `shareCardId/Key/At` migration, `PUT
      /documents/:id/share-card`, cleanup with thumbnails, payload field,
      `/s/:token/image` serves the card, tests, README.
- [x] Generic card: redraw `scripts/og-image.svg` in the same layout,
      regenerate `public/og-image.png`.
- [x] Integrate, `pnpm verify:fast`, self-review, PR.

## Review

PR #1306. Three agents built the tracks in parallel (frontend renderer,
backend storage and serving, generic card), a fourth added renderer tests
after self-review round 1.

- Cards are drawn in the browser (layout A with the lg thumbnail, D with a
  type icon), keyed on title/type/thumbnail version, uploaded from the
  Share dialog, served from `/s/:token/image` with `?v=c<at>` / `t<at>`.
- `og-image.png` redrawn in the same family.
- Self-review: restored the lg thumbnail fallback for cardless shares,
  added `renderShareCard` tests through a fake canvas, fixed README drift.
  Rebutted the brand-font finding: fonts load only when a Share dialog
  redraws a stale card, the same in-app exception as the template gallery.
- Follow-ups: cards for documents nobody re-shares stay on the thumbnail;
  non-Latin titles use the system UI font.
