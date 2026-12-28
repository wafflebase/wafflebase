---
title: admin-role
target-version: 0.7.2
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Admin Role and Entry Point

## Summary

A deployment names its admins in one environment variable,
`WAFFLEBASE_ADMIN_IDS`. Admins work every queue under `/admin/*`: template
review and gallery reports at `/admin/templates`
([template-gallery.md](template-gallery.md)), and reported chat messages and
comments at `/admin/reports` ([report-and-block.md](report-and-block.md)).
They suspend and restore accounts at `/admin/accounts`
([oidc-login.md](oidc-login.md)).
The account menu shows admins an Admin group that links these pages, with a
count of what waits in each queue. When anything waits, a dot appears on the
sidebar avatar.

### Goals

- One list to configure and explain, not one per queue.
- A way in from the app, so nobody has to remember the URLs.
- No change at all for anyone who is not an admin.

### Non-Goals

- Database roles, per-workspace admins, or an admin console. The allowlist
  stays configuration: the operator who runs the deployment names the people
  who answer for its gallery and its content.
- Separate reviewer and moderator roles. They were two lists until 0.7.1,
  and in practice they named the same people.

## Proposal Details

### The allowlist

`src/admin/admin-ids.ts` holds the only reader. `parseAdminIds` keeps the
old reviewer list's parsing rules: comma-separated positive integers. Anything
else is dropped, so a typo never grants admin to user 0, and an empty list
means nobody. Every consumer goes through `adminIdsFrom(config)`:

| Consumer | Use |
| --- | --- |
| `AdminGuard` | Gates every `/admin/*` route and `POST /templates/:id/review`, stacked after `JwtAuthGuard` |
| `TemplateService` | Public-tier precondition (somebody must be able to review); recipients of `template_review_queued` |
| `TemplateSync` | `--author` must be an admin |
| `ContentReportService` | Recipients of each report; an `error` log when there is nobody |
| `GET /auth/me` | `isAdmin`, display only |

The old `WAFFLEBASE_TEMPLATE_REVIEWER_IDS` and `WAFFLEBASE_MODERATOR_IDS` are
not read, not even as a fallback. `AdminModule` checks them at boot. If one
is still set and `WAFFLEBASE_ADMIN_IDS` is empty, it logs an `error` saying
that nobody can open `/admin/*`. If the new variable is also set, it logs a
`warn` asking the operator to remove the old one.

### The entry point

- `GET /auth/me` returns `isAdmin`. The client uses it only to decide what to
  render. Access is still decided by `AdminGuard` on every request.
- `GET /admin/summary` (admin only) returns `{ templateReviews,
  templateReports, contentReports }`. The counts use the same filters as the
  queue pages but no row limit, so a count can exceed what a capped page
  lists at once. The counts get their own route so that the session check
  every page makes runs no queue queries.
- The account menu (`nav-user.tsx`) adds an **Admin** group for admins only,
  between Documentation and Sign out:
  - Template review → `/admin/templates`, count = reviews + gallery reports
  - Reported content → `/admin/reports`, count = content reports
  - Accounts → `/admin/accounts`, no count: nothing waits there
- The counts are a plain neutral number, capped at 99+ and hidden at zero.
  The avatar dot is the one syrup accent, ringed in the sidebar colour.
- The summary is fetched only when `isAdmin` is true, with one minute of
  staleness. The admin pages invalidate it after every decision.

The account menu, not the workspace sidebar, holds the entry point. The
admin pages live outside any workspace (`/admin/*`, not `/w/:id/…`), and the
account menu is the per-user, cross-workspace surface.

### Risks and Mitigation

- **A deployment upgrades without setting the new variable.** Nobody can
  open `/admin/*`, the public gallery refuses submissions, and reports log
  an `error`. Everything fails closed, and the boot check names the fix.
  The release that ships this must set `WAFFLEBASE_ADMIN_IDS` in its
  deployment.
- **The client shows the group to the wrong person.** It is display only.
  The routes are gated server-side, and a stale `isAdmin` produces a 403
  page, not access.
