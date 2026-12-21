# One admin role, and an entry point to the admin pages

Merge the template reviewer and moderator allowlists into one
`WAFFLEBASE_ADMIN_IDS`, and give admins a way into `/admin/templates` and
`/admin/reports` from the account menu, with counts of waiting work.

Decisions (2026-12-21, with the user):

- One role. Two lists were more to configure and explain than they were
  worth; nobody ran them apart.
- The old variables (`WAFFLEBASE_TEMPLATE_REVIEWER_IDS`,
  `WAFFLEBASE_MODERATOR_IDS`) are removed outright, not kept as fallback.
  The server warns at boot when one is still set and the new one is not.
  **The devops bump for the release carrying this must set
  `WAFFLEBASE_ADMIN_IDS`**, or nobody can open the admin pages.
- Entry point in the account menu (`nav-user.tsx`), one "Admin" group;
  syrup dot on the sidebar avatar when anything waits.

## Backend

- [x] `src/admin/admin-ids.ts`: `parseAdminIds`, `adminIdsFrom(config)`;
      parsing moves from `parseReviewerIds` (`template-review.ts`)
- [x] `AdminGuard` replaces `TemplateReviewerGuard` and `ModeratorGuard`
- [x] Every config read moves to the new helper: template service
      (submit check, queued notification), template sync, content report
      service; drop `parseModeratorIds`
- [x] Boot warning when an old variable is set and the new one is not
- [x] `GET /auth/me` adds `isAdmin`
- [x] `GET /admin/summary` (admin only): `{ templateReviews,
      templateReports, contentReports }` counts
- [x] Unit + e2e tests updated

## Frontend

- [x] `User.isAdmin`; `fetchAdminSummary` query, only when admin
- [x] Account menu "Admin" group: Template review (reviews + template
      reports), Reports (content reports); counts like the sidebar badge
- [x] Avatar dot when the total is above zero
- [x] en/ko messages; nav-user tests

## Docs

- [x] backend README, self-hosting configuration / optional features /
      troubleshooting
- [x] design docs: template-gallery, report-and-block, notifications,
      template-catalog-scaling, README index

## Verify

- [x] `pnpm verify:fast`, backend lint, backend e2e for touched specs
- [x] Render the menu and look at it (throwaway Vite page, not committed)

## Review

- One allowlist reader (`src/admin/admin-ids.ts`), one guard
  (`AdminGuard`); `TemplateReviewerGuard`, `ModeratorGuard` and
  `parseModeratorIds` deleted. `AdminModule` owns `GET /admin/summary`
  and the boot check for the retired variables.
- Counts live on their own route, not on `/auth/me`, so the per-page
  session check runs no queue queries. Count methods sit in the owning
  services under the same filters as the queue pages.
- Verified: `pnpm verify:fast` green; backend unit suites for admin,
  auth, template, moderation (1272 + new); e2e `template`,
  `template-sync`, `report-and-block` (61, incl. new summary/isAdmin
  test) against `wafflebase_test`; real `NavUser` rendered in the three
  states (admin with counts, admin with nothing waiting, non-admin);
  `impeccable detect` clean.
- **Release follow-up:** the devops bump for the release carrying this
  must add `WAFFLEBASE_ADMIN_IDS` (and may drop the two old variables).

