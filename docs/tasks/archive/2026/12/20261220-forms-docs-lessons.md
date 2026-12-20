# Lessons: Forms user guide

- Check docs against code, not the design doc: `docs/design/forms/forms.md`
  lists features (embed, QR, pre-fill, close date, webhook event) that were
  never built.
- Parallel doc agents each found code facts the shared inventory got wrong
  (Settings has **Responses**/**Respondents** sections, not "Applies now"
  labels; sheets have no browser export; phone Preview lives in the ⋮ menu).
  Have every agent verify UI labels in the messages files, and reconcile
  their "contradicts the inventory" notes before merging.
- Splitting a page breaks in-app "Learn more" anchors
  (`frontend/src/app/forms/form-glyphs.tsx`) and the tests that pin them;
  grep the app for `docs/<section>` URLs before moving headings.
- VitePress fails the build on dead page links but not on dead `#anchors`;
  check anchors separately.

## Self-review

- Round 1: clean (no blocking). Took two minors: dropped the honeypot's
  behavior from the public API page, added a revisions spec for `form`.
  Checked the cleanUrls minor against the live site (extensionless URLs
  serve the page) and left it. Deferred: home-page copy lists of document
  types, and the public form view returning author-only settings.
- After rebasing onto a main that changed `schema.prisma`, run
  `prisma generate` before pushing; a stale client fails `backend:test` in
  the pre-push hook with "property does not exist" type errors.
