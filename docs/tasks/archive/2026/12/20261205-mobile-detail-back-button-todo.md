# Mobile detail header: Back instead of the sidebar trigger

On a phone (`useIsMobile`, < 768px) a document's detail page is a
drill-down screen, and iOS users expect a Back chevron at the top left, not a
sidebar toggle. Inside a document the sidebar was mostly opened to leave it.

## Policy

- Phone + detail page: the header's leading control is Back; the sidebar
  trigger is gone. List pages (`Layout.tsx`) and wide viewports keep the
  trigger.
- Back goes one step back through the in-app history when there is one
  (`routerIndex() > 0`), through the navigation guard so unsent edits ask
  first. A deep link (shared link, notification, cold start) has no in-app
  entry to go back to, so Back replaces the entry with the document's
  documents list (folder-aware, `useDocumentsPath`).
- With neither history nor a known destination (workspace list pending), the
  button stays inert rather than guessing.

## Items

- [x] Failing tests: `SiteHeader` with `backTo` on a phone renders Back, not
      the trigger; history vs fallback; inert while pending; desktop unchanged
- [x] `MobileBackButton` component + `SiteHeader` `backTo` prop
- [x] Wire `backTo` in sheets, docs, slides (desktop + mobile layout), notes,
      board, file shell; image viewer drops its own Back on a phone
- [x] `pnpm verify:fast`
- [x] Before → After at 393×659
- [x] /self-review (3 rounds; see lessons)
- [x] PR #1255

## Review

- 6 unit tests in `site-header-back.test.tsx` (red before, green after).
- `verify:fast` green. The frontend `tsc -p tsconfig.app.json` errors in
  the detail pages exist on main unchanged (stale engine dists).
- Live at 393×659: a cold `/d/:id` → Back lands on the workspace documents
  list.
- Image viewer: on a phone Back always goes up to the list (`backMode: "up"`),
  matching Esc and the wide header's "Back to documents"; prev/next push an
  entry per image, so retracing would step through every image seen.
- A deep link's Back stays inert until the document itself has loaded
  (`useDocumentListPath`), not only the workspace list.
