# Share link cards

Shared-document previews showed the bare `lg` thumbnail (often WebP, no
branding) or a generic picture. Draw a branded 1200×630 card per shared
document in the browser, and redraw the generic `og-image.png` to match.
Design: `docs/design/share-link-previews.md`, "Share cards". Mockups the
user approved: layout A (split, thumbnail right) and D (no thumbnail, type
icon), English fixed text.

## Plan

Three tracks in parallel, one PR.

- [ ] Frontend: `lib/share-card.ts` renderer (A and D), key, upload
      client, Share dialog trigger, tests.
- [ ] Backend: `shareCardId/Key/At` migration, `PUT
      /documents/:id/share-card`, cleanup with thumbnails, payload field,
      `/s/:token/image` serves the card, tests, README.
- [ ] Generic card: redraw `scripts/og-image.svg` in the same layout,
      regenerate `public/og-image.png`.
- [ ] Integrate, `pnpm verify:fast`, self-review, PR.

## Review

(filled in after the PR)
